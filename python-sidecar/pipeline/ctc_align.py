"""
ctc_align.py
Alinhamento GLOBAL letra<->áudio por CTC (experimental, 30/09/2026).

O align.py parte da transcrição LIVRE do Whisper e só usa a letra real nos
vãos que ele não reconheceu. Aqui é o contrário: a letra inteira é alinhada
de uma vez contra as emissões de um modelo acústico calculadas UMA vez sobre
a música toda (Viterbi de forced alignment, torchaudio.functional.forced_align).
Não existe "palavra que o Whisper não ouviu": toda palavra da letra recebe um
lugar no áudio, e a ordem da letra é garantida pela própria busca.

Modelo: MMS_FA do torchaudio (wav2vec2 multilíngue treinado para forced
alignment em ~1100 idiomas, vocabulário latino a-z + apóstrofo). Para os
idiomas de LANG_CTC_MODELS, um wav2vec2 próprio do idioma no lugar dele. Idiomas com
outro alfabeto precisariam de romanização (uroman) - fora do escopo por ora:
quando a letra não cabe no vocabulário, `align_lyrics_ctc_to_audio` devolve None e o
chamador fica com o caminho de sempre.

Token "*" (star): o MMS_FA traz um token coringa que absorve áudio que não
é letra (ad-lib, coro, respiração). Opcionalmente é inserido entre as linhas
da letra, para o que se canta entre uma linha e outra não ter que ser
"engolido" pelas palavras vizinhas.
"""

from __future__ import annotations

import re
import unicodedata
from pathlib import Path

import numpy as np

from .align import SOURCE_CTC, SOURCE_CTC_LOW
from .lyric_tags import word_language
from .numerals import expand_numeral

# Linha cuja média de score CTC das palavras fica abaixo disto é marcada
# SOURCE_CTC_LOW. MEDIDO (30/09/2026, 8 músicas, 407 linhas, 40 com erro
# mediano > 1 s): < 0,10 marca 20% das linhas e pega 85% das erradas
# (precisão 0,41 contra 10% de base). Abaixo disso a cobertura cai rápido
# (0,05: pega 47%); acima, marca linha boa demais (0,20: 33% das linhas).
LOW_LINE_SCORE = 0.10

SAMPLE_RATE = 16000

# Letras que o NFKD não decompõe em base + acento, mas que têm leitura latina
# óbvia pro vocabulário a-z.
_SPECIAL_FOLDS = {"ß": "ss", "æ": "ae", "ø": "o", "œ": "oe", "đ": "d", "ł": "l",
                  "þ": "th", "ð": "d", "ı": "i"}

# Custo (log-prob por quadro) do token coringa "*". O torchaudio usa 0
# (probabilidade 1: o coringa é "de graça", melhor que qualquer letra ou o
# blank), e isso deixa o Viterbi espremer uma linha inteira em poucos quadros
# e cobrir o resto com "*" quando a evidência acústica da linha é fraca.
STAR_LOGP = 0.0

# fração máxima de letras (da letra inteira) fora do vocabulário antes de
# desistir - acima disso não é "um símbolo perdido", é outro alfabeto
MAX_UNMAPPED_FRAC = 0.05

# Como o .lrc restringe o CTC (item C3 do AGENTS.md): "hard" = partição dura
# no tempo de cada linha (lrc_blocks, o de sempre); "soft" = Viterbi global com
# o início de cada linha numa janela de ±LRC_ANCHOR_TOL_S (align_anchored).
# LRC_MODE vale para o .lrc NÃO aprovado (LRCLIB): "soft" desde 04/12, medido
# no app inteiro (55 músicas, eval/library_replay.py --aligner app --lrc gold):
# empata com .lrc exato (0,955 x 0,955, 0 x 0) e ganha com ±2 s por linha
# (0,851 -> 0,865, 11 x 4). LRC_MODE_APPROVED vale para o .lrc aprovado e o
# strict_lrc: fica "hard" (o usuário confirmou os tempos ou pediu limites
# estritos; não medido no app inteiro) - decisão do Walter, 04/12.
LRC_MODE = "soft"
LRC_MODE_APPROVED = "hard"
LRC_ANCHOR_TOL_S = 1.0


def _fold(c: str) -> str:
    c = _SPECIAL_FOLDS.get(c, c)
    return "".join(x for x in unicodedata.normalize("NFKD", c) if not unicodedata.combining(x))


def _word_chars(word: str, language: str, keep: frozenset[str] | set[str] = frozenset()) -> str:
    """Palavra -> só os caracteres que o modelo conhece (minúsculas, sem acento,
    números por extenso). Pode devolver "" (palavra só de pontuação).
    Letras em `keep` (o vocabulário do modelo) não perdem o acento: o modelo
    sueco conhece å/ä/ö, o MMS_FA não."""
    language = word_language(word, language)
    w = word.lower().replace("’", "'").replace("`", "'")
    digits = re.sub(r"[^\w']", "", w)
    if any(c.isdigit() for c in digits):
        w = " ".join(expand_numeral(digits, language))
    return "".join(c if c in keep else _fold(c) for c in w)


_RESERVED = frozenset("-*|")  # blank, coringa, separador de palavras


def tokenize_words(
    words: list[str], dictionary: dict[str, int], language: str
) -> tuple[list[list[int]], float]:
    """
    Converte cada palavra em ids do vocabulário. Devolve (tokens por palavra,
    fração de letras descartadas por estarem fora do vocabulário).
    """
    per_word: list[list[int]] = []
    letters = unmapped = 0
    for word in words:
        ids = []
        for c in _word_chars(word, language, dictionary.keys()):
            # "-" é o blank e "*" o coringa no vocabulário do MMS_FA: o hífen
            # de "rock-n-roll" não pode virar o token blank
            if c in dictionary and c not in _RESERVED:
                ids.append(dictionary[c])
                letters += 1
            elif c.isalpha():
                unmapped += 1
                letters += 1
        per_word.append(ids)
    frac = unmapped / letters if letters else 1.0
    return per_word, frac


def build_targets(
    word_tokens: list[list[int]],
    line_ends: list[bool],
    star_id: int | None,
    sep_id: int | None = None,
) -> tuple[list[int], list[tuple[int, int]]]:
    """
    Sequência-alvo do CTC + faixa [ini, fim) de cada palavra dentro dela.
    Com `star_id`, um token coringa entra antes da 1ª palavra, depois de cada
    fim de linha e no fim - ele não pertence a palavra nenhuma. O da ponta é
    o que importa mais: sem ele, a introdução instrumental que vaza no stem
    precisa ser "explicada" por letra, e as primeiras palavras grudam no 0 s
    (medido em "Nothing Else Matters": "So close" em 0,0 s, gold 61 s).

    Com `sep_id`, o separador de palavras do modelo ("|" nos wav2vec2 do
    Hugging Face) entra entre duas palavras da mesma linha - também fora das
    palavras. Na troca de linha quem separa é o coringa.
    """
    targets: list[int] = [star_id] if star_id is not None else []
    ranges: list[tuple[int, int]] = []
    for k, ids in enumerate(word_tokens):
        if sep_id is not None and ids and ranges and targets and targets[-1] not in (star_id, sep_id):
            targets.append(sep_id)
        start = len(targets)
        targets.extend(ids)
        ranges.append((start, len(targets)))
        if star_id is not None and line_ends[k]:
            targets.append(star_id)
    if star_id is not None and targets[-1] != star_id:
        targets.append(star_id)
    return targets, ranges


MAX_INTRA_WORD_GAP_S = 0.8
MAX_PREMATURE_PREFIX_S = 0.4
MIN_TRIMMED_SUFFIX_S = 0.10


def _trim_premature_word_prefix(
    spans: list[tuple[int, int, float]], frame_s: float
) -> list[tuple[int, int, float]]:
    """
    Quando o CTC prende a(s) primeira(s) letra(s) de uma palavra na cauda vocal
    da linha anterior antes de uma pausa longa (> 0,8 s) e alinha o resto da
    palavra segundos depois (caso real: "wanna" com "wan" em 213,5 s e "na" em
    216,2 s; "missing" com "miss" em 88,3 s e "ing" em 93,6 s), descarta o
    prefixo prematuro curto (<= 0,4 s) para a palavra não esticar por segundos
    de silêncio ou melisma da linha anterior.

    Guarda contra melisma real (ex.: "pa~rt", "ri~ng", "keep", "far", "amar"):
    se a cauda pós-gap (`spans[k+1:]`) tiver duração <= 0,10 s (1-5 quadros,
    apenas a consoante final fechando a nota sustentada), preserva o início.
    """
    if len(spans) < 2 or frame_s <= 0:
        return spans
    for k in range(len(spans) - 1):
        gap_s = (spans[k + 1][0] - spans[k][1]) * frame_s
        prefix_dur_s = (spans[k][1] - spans[0][0]) * frame_s
        suffix_dur_s = (spans[-1][1] - spans[k + 1][0]) * frame_s
        if (
            gap_s > MAX_INTRA_WORD_GAP_S
            and prefix_dur_s <= MAX_PREMATURE_PREFIX_S
            and suffix_dur_s > MIN_TRIMMED_SUFFIX_S
        ):
            return spans[k + 1 :]
    return spans


def spans_to_word_times(
    token_spans: list[tuple[int, int, float]],
    ranges: list[tuple[int, int]],
    frame_s: float,
) -> list[tuple[float, float, float] | None]:
    """
    (ini_frame, fim_frame, score) por token alvo -> (start_s, end_s, score) por
    palavra. Palavra sem nenhum token (só pontuação) vira None. Score da
    palavra = média dos scores dos seus tokens ponderada pela duração.
    """
    out: list[tuple[float, float, float] | None] = []
    for a, b in ranges:
        if a == b:
            out.append(None)
            continue
        spans = _trim_premature_word_prefix(token_spans[a:b], frame_s)
        dur = sum(e - s for s, e, _ in spans)
        score = sum((e - s) * sc for s, e, sc in spans) / dur if dur else 0.0
        out.append((spans[0][0] * frame_s, spans[-1][1] * frame_s, float(score)))
    return out


def word_token_times(
    token_spans: list[tuple[int, int, float]],
    ranges: list[tuple[int, int]],
    frame_s: float,
) -> list[list[tuple[float, float]]]:
    """(ini_s, fim_s) de cada letra alinhada, agrupadas por palavra."""
    return [
        [(sp[0] * frame_s, sp[1] * frame_s) for sp in _trim_premature_word_prefix(token_spans[a:b], frame_s)]
        for a, b in ranges
    ]


def syllable_starts(
    syllables: list[str],
    token_times: list[tuple[float, float]],
    dictionary: dict[str, int],
    language: str,
) -> list[float] | None:
    """
    Início de cada sílaba = instante em que o CTC alinhou a 1ª letra dela.
    As letras de cada sílaba são contadas com a MESMA tokenização da palavra
    (tokenize_words), então a soma tem que bater com as letras alinhadas da
    palavra; se não bater (número por extenso, hífen, etc.), ou alguma sílaba
    ficar sem letra, devolve None e quem chama fica com a divisão de antes.
    """
    if len(syllables) < 2:
        return None
    per_syl, _ = tokenize_words(syllables, dictionary, language)
    counts = [len(t) for t in per_syl]
    if 0 in counts or sum(counts) != len(token_times):
        return None
    starts, k = [], 0
    for c in counts:
        starts.append(token_times[k][0])
        k += c
    if any(b <= a for a, b in zip(starts, starts[1:])):
        return None
    return starts


def fill_missing(times: list[tuple[float, float, float] | None]) -> list[tuple[float, float, float, bool]]:
    """Palavras sem token herdam um ponto entre as vizinhas medidas (duração
    zero-ish). Devolve (start, end, score, medido). Garante monotonicidade
    estrita para que nenhuma palavra comece antes do fim da anterior."""
    out: list[tuple[float, float, float, bool]] = []
    last_end = 0.0
    n = len(times)
    for k, t in enumerate(times):
        if t is not None:
            s = max(t[0], last_end)
            e = max(s + 0.02, max(t[1], s))
            out.append((s, e, t[2], True))
            last_end = e
            continue
        nxt = next((times[j][0] for j in range(k + 1, n) if times[j] is not None), last_end)
        s = last_end
        e = max(s + 0.02, min(max(nxt, s + 0.02), s + 0.05))
        out.append((s, e, 0.0, False))
        last_end = e
    return out


# ---------------- partes que precisam de torch/modelo ----------------

_MODEL_CACHE: dict = {}


def _get_mms_model(device: str):
    key = device
    if key not in _MODEL_CACHE:
        from torchaudio.pipelines import MMS_FA
        model = MMS_FA.get_model(with_star=True).to(device).eval()
        _MODEL_CACHE[key] = (model, MMS_FA.get_dict(star="*"))
    return _MODEL_CACHE[key]


# Separador de palavras no `dictionary` de um modelo do Hugging Face (o "|"
# dos wav2vec2 CTC). O MMS_FA não tem.
SEP_KEY = "|"


class _HFCTCModel:
    """
    wav2vec2 CTC do Hugging Face com a MESMA interface do modelo MMS_FA
    with_star do torchaudio, para o compute_emissions servir aos dois:
    `model(x) -> (emissões [1, T, C+1], None)`, com uma última coluna do
    coringa "*" fixa em 0 - o compute_emissions renormaliza todas menos ela.
    """

    def __init__(self, model, normalize: bool):
        self.model = model
        self.normalize = normalize

    def __call__(self, x):
        import torch
        if self.normalize:  # do_normalize do feature extractor do modelo
            x = (x - x.mean(dim=-1, keepdim=True)) / torch.sqrt(x.var(dim=-1, keepdim=True) + 1e-7)
        logits = self.model(x).logits
        return torch.cat([logits, torch.zeros_like(logits[..., :1])], dim=-1), None


# Commit fixo de cada modelo do Hugging Face: sem ele o from_pretrained baixa
# o que estiver no `main` do repositório no dia - um modelo diferente do que
# foi medido, sem aviso. É o commit com que LANG_CTC_MODELS foi medido.
HF_MODEL_REVISIONS = {
    "KBLab/wav2vec2-large-voxrex-swedish": "ca70e31c06a2617bf7fe3b4fb5d387d2b19b2983",
}


def _get_hf_model(name: str, device: str):
    """
    (modelo, dicionário) de um wav2vec2 CTC do Hugging Face, no formato do
    _get_mms_model: letras em minúsculas, "-" = blank (o <pad>), "*" = a
    coluna extra do coringa e SEP_KEY = o separador de palavras. Só modelo
    com commit em HF_MODEL_REVISIONS (KeyError se não tiver).
    """
    key = (name, device)
    if key not in _MODEL_CACHE:
        from transformers import Wav2Vec2FeatureExtractor, Wav2Vec2ForCTC, Wav2Vec2CTCTokenizer
        rev = HF_MODEL_REVISIONS[name]
        tok = Wav2Vec2CTCTokenizer.from_pretrained(name, revision=rev)
        fe = Wav2Vec2FeatureExtractor.from_pretrained(name, revision=rev)
        model = Wav2Vec2ForCTC.from_pretrained(name, revision=rev).to(device).eval()
        vocab = tok.get_vocab()
        dictionary = {k.lower(): v for k, v in vocab.items()
                      if len(k) == 1 and k != tok.word_delimiter_token}
        dictionary["-"] = tok.pad_token_id
        dictionary["*"] = model.config.vocab_size
        dictionary[SEP_KEY] = vocab[tok.word_delimiter_token]
        _MODEL_CACHE[key] = (_HFCTCModel(model, fe.do_normalize), dictionary)
    return _MODEL_CACHE[key]


def get_ctc_model(device: str, model_name: str | None = None):
    """`model_name` None = MMS_FA; senão um wav2vec2 CTC do Hugging Face."""
    return _get_mms_model(device) if model_name is None else _get_hf_model(model_name, device)


# Modelo acústico do idioma, no lugar do MMS_FA multilíngue. Sueco: o mesmo
# wav2vec2 do KBLab que o WhisperX já usa no caminho do Whisper (ou seja, quem
# gera em sueco já o baixa), e o vocabulário dele tem å/ä/ö - o MMS_FA só tem
# a-z, e "så"/"sa", "för"/"for" viravam a mesma coisa.
#
# MEDIDO (01/10/2026, 7 músicas suecas com chart feito à mão, mesmos stems;
# a 8ª da amostra tem o chart deslocado e ficou de fora): palavras a até 1 s,
# mediana 0,981 -> 1,000 (média 0,947 -> 0,982); p90 do erro de início
# 145 -> 123 ms; fim da palavra 95 -> 86 ms. O MMS_FA errava linhas inteiras
# por segundos em 2 das 7 (p90 2,0 s e 1,3 s -> 0,2 s e 0,6 s); em 1 das 7 o
# sueco foi pior (p90 160 -> 722 ms). A mediana do erro de início fica 7 ms
# pior (44 -> 51 ms). E o score dele é mais alto: nenhuma das 8 passou de 35%
# de palavras de confiança baixa (o MMS_FA passou numa, que ia cair pro
# Whisper), então o LOW_LINE_SCORE e o limite do retorno valem como estão.
LANG_CTC_MODELS = {"sv": "KBLab/wav2vec2-large-voxrex-swedish"}


def ctc_model_for(language: str, device: str):
    """
    (modelo, dicionário) para o idioma. Se o modelo do idioma não carrega (sem
    internet no primeiro uso, por exemplo), fica o MMS_FA - ainda é o CTC, e o
    caminho do Whisper precisaria do mesmo modelo para alinhar.
    """
    name = LANG_CTC_MODELS.get(language)
    if name is not None:
        try:
            return get_ctc_model(device, name)
        except Exception as e:  # noqa: BLE001 - qualquer falha de download/carga
            from .i18n import t as _t
            print(_t("align.ctc_model_fallback", model=name, err=e))
    return get_ctc_model(device)


def compute_emissions(
    model, audio: np.ndarray, device: str,
    chunk_s: float = 30.0, context_s: float = 2.0,
):
    """
    Log-probabilidades por quadro sobre o áudio INTEIRO, em blocos de
    `chunk_s` com `context_s` de contexto de cada lado (descartado na
    costura) - música de 5 min não cabe de uma vez na atenção do wav2vec2.
    Devolve (emissions [T, C] float32 na CPU, segundos por quadro).
    """
    import torch

    n = len(audio)
    wav = torch.from_numpy(np.ascontiguousarray(audio, dtype=np.float32))
    chunk = int(chunk_s * SAMPLE_RATE)
    ctx = int(context_s * SAMPLE_RATE)
    pieces = []
    stride = None
    with torch.inference_mode():
        for s in range(0, n, chunk):
            e = min(n, s + chunk)
            s0, e0 = max(0, s - ctx), min(n, e + ctx)
            x = wav[s0:e0].unsqueeze(0).to(device)
            em, _ = model(x)
            em = em[0].float().cpu()
            per_frame = (e0 - s0) / em.shape[0]  # amostras por quadro (~320)
            stride = stride or per_frame
            a = int(round((s - s0) / per_frame))
            b = int(round((e - s0) / per_frame))
            pieces.append(em[a:b])
    emissions = torch.cat(pieces, dim=0)
    # O modelo "with_star" do torchaudio devolve log-probs das letras + uma
    # coluna final do "*" fixa em 0 (probabilidade 1). Renormaliza só as
    # letras (sem o "*"), pra coluna do coringa poder receber um custo
    # próprio em align (ver STAR_LOGP).
    emissions[:, :-1] = torch.log_softmax(emissions[:, :-1], dim=-1)
    return emissions, (stride or 320.0) / SAMPLE_RATE


def ctc_viterbi(log_probs: np.ndarray, targets: list[int], blank: int = 0,
                state_window: tuple[np.ndarray, np.ndarray] | None = None) -> list[tuple[int, int, float]]:
    """
    Forced alignment CTC (Viterbi) sobre `log_probs` [T, C]: o caminho mais
    provável que emite exatamente `targets`, com blanks opcionais entre eles.
    Devolve um (ini_quadro, fim_quadro, score) por token alvo; score = média
    da probabilidade do token nos quadros dele (mesmo contrato do
    torchaudio.functional.merge_tokens).

    Implementação própria em vez do torchaudio.functional.forced_align: ele
    foi descontinuado e SAI no torchaudio 2.9 (aviso do próprio torchaudio
    2.8). Estados = alvo intercalado com blanks (2L+1); a cada quadro um
    estado vem de si mesmo, do anterior, ou de dois antes quando pula um
    blank entre tokens diferentes.

    `state_window` = (lo, hi), um par de quadros por estado (2L+1): o estado s
    só pode ser ocupado em lo[s] <= t < hi[s] (ver align_anchored). Sem caminho
    possível dentro das janelas, devolve [].
    """
    lp = np.asarray(log_probs, dtype=np.float32)
    T = lp.shape[0]
    L = len(targets)
    S = 2 * L + 1
    ext = np.full(S, blank, dtype=np.int64)
    ext[1::2] = targets
    # pular o blank só entre tokens diferentes (repetido exige blank no meio)
    can_skip = np.zeros(S, dtype=bool)
    can_skip[3::2] = ext[3::2] != ext[1:-2:2]

    neg = np.float32(-1e30)
    lo, hi = state_window if state_window is not None else (None, None)
    score = np.full(S, neg, dtype=np.float32)
    score[0] = lp[0, blank]
    if S > 1:
        score[1] = lp[0, ext[1]]
    if lo is not None:
        score = np.where((lo <= 0) & (0 < hi), score, neg)
    back = np.zeros((T, S), dtype=np.int8)  # 0 = fica, 1 = veio de s-1, 2 = de s-2
    for t in range(1, T):
        stay = score
        step = np.concatenate(([neg], score[:-1]))
        skip = np.where(can_skip, np.concatenate(([neg, neg], score[:-2])), neg)
        best = np.maximum(stay, np.maximum(step, skip))
        back[t] = np.where(best == stay, 0, np.where(best == step, 1, 2))
        score = best + lp[t, ext]
        if lo is not None:
            score = np.where((lo <= t) & (t < hi), score, neg)

    s_ = int(S - 1 if S == 1 or score[S - 1] >= score[S - 2] else S - 2)
    if score[s_] < neg / 2:  # nenhum caminho cabe nas janelas
        return []
    path = np.empty(T, dtype=np.int64)
    for t in range(T - 1, -1, -1):
        path[t] = s_
        s_ -= int(back[t, s_])

    spans: list[tuple[int, int, float]] = []
    probs = np.exp(lp[np.arange(T), ext[path]])
    for j in range(L):
        frames = np.nonzero(path == 2 * j + 1)[0]
        if frames.size == 0:  # não acontece com caminho válido
            return []
        spans.append((int(frames[0]), int(frames[-1]) + 1, float(probs[frames].mean())))
    return spans


def forced_align_spans(emissions, targets: list[int], blank: int = 0,
                       state_window=None) -> list[tuple[int, int, float]]:
    """Viterbi; um (ini, fim, score) por token alvo, em quadros."""
    em = emissions.numpy() if hasattr(emissions, "numpy") else emissions
    return ctc_viterbi(em, targets, blank=blank, state_window=state_window)


def _align_block(emissions, frame_s, t0, t1, word_tokens, line_ends, star_id, blank, sep_id=None):
    """
    Alinha um bloco de palavras dentro de [t0, t1). Devolve (tempos por
    palavra, tempos das letras por palavra), ou None se não cabe.
    """
    targets, ranges = build_targets(word_tokens, line_ends, star_id, sep_id)
    if not ranges:
        return [], []
    f0 = max(0, int(t0 / frame_s))
    f1 = min(emissions.shape[0], int(np.ceil(t1 / frame_s)))
    if not targets:
        return [None] * len(ranges), [[] for _ in ranges]
    repeats = sum(1 for a, b in zip(targets, targets[1:]) if a == b)
    if f1 - f0 < len(targets) + repeats:
        return None
    spans = forced_align_spans(emissions[f0:f1], targets, blank=blank)
    if len(spans) != len(targets):
        return None
    shifted = [(s + f0, e + f0, sc) for s, e, sc in spans]
    return spans_to_word_times(shifted, ranges, frame_s), word_token_times(shifted, ranges, frame_s)


def align_blocks(
    emissions, frame_s: float, blocks: list[tuple[int, int, float, float]],
    word_tokens: list[list[int]], line_ends: list[bool],
    star_id: int | None, blank: int, return_tokens: bool = False, sep_id: int | None = None,
):
    """
    Alinha cada bloco na sua janela. Bloco que não cabe na janela (mais
    tokens que quadros) é fundido com o vizinho e tentado de novo - no limite
    vira o alinhamento global de antes. Com `return_tokens`, devolve também
    os tempos das letras de cada palavra (ver word_token_times).
    """
    blocks = list(blocks)
    results: list[tuple[list, list]] = []
    k = 0
    while k < len(blocks):
        i0, i1, t0, t1 = blocks[k]
        res = _align_block(emissions, frame_s, t0, t1, word_tokens[i0:i1],
                           line_ends[i0:i1], star_id, blank, sep_id)
        if res is not None:
            results.append(res)
            k += 1
            continue
        if k + 1 < len(blocks):
            n0, n1, u0, u1 = blocks[k + 1]
            blocks[k:k + 2] = [(i0, n1, t0, max(t1, u1))]
        elif k > 0:
            p0, p1, u0, u1 = blocks[k - 1]
            blocks[k - 1:k + 1] = [(p0, i1, u0, max(t1, u1))]
            results.pop()
            k -= 1
        else:
            # nem o global coube
            empty = [None] * (i1 - i0)
            return (empty, [[] for _ in empty]) if return_tokens else empty
    times = [t for r, _ in results for t in r]
    if return_tokens:
        return times, [tt for _, r in results for tt in r]
    return times


def lrc_blocks(
    n_words: int,
    line_starts: list[tuple[int, float]],
    audio_dur: float,
    pad: float = 0.3,
) -> list[tuple[int, int, float, float]]:
    """
    Blocos (i0, i1, t0, t1) a partir dos inícios de linha de um .lrc.
    Cada bloco delimita uma linha entre o seu início e o início da próxima
    linha (particionamento estrito, sem sobreposição entre versos adjacentes).
    Evita que o final de uma linha invada o áudio do verso seguinte e cause
    colisão ou inversão de notas no piano roll.

    `pad` vale SÓ para o primeiro bloco, e só quando ele começa na palavra 0:
    recua o início em `pad` s (não há verso anterior para invadir). Todos os
    outros blocos começam exatamente no tempo do .lrc e terminam onde o
    próximo começa. Palavras antes da primeira linha casada viram um bloco
    próprio de 0 s até essa linha.
    """
    starts: list[tuple[int, float]] = []
    for i, t in sorted(line_starts):
        if 0 < i < n_words and (not starts or t > starts[-1][1]):
            starts.append((i, t))
        elif i == 0 and not starts:
            starts.append((0, t))
    if not starts:
        return [(0, n_words, 0.0, audio_dur)]
    blocks: list[tuple[int, int, float, float]] = []
    if starts[0][0] > 0:
        blocks.append((0, starts[0][0], 0.0, starts[0][1]))
    for k, (i, t) in enumerate(starts):
        nxt_i, nxt_t = starts[k + 1] if k + 1 < len(starts) else (n_words, audio_dur)
        t_start = max(0.0, t - pad) if k == 0 and starts[0][0] == 0 else t
        t_end = nxt_t
        blocks.append((i, nxt_i, t_start, t_end))
    return blocks


def align_anchored(
    emissions, frame_s: float, anchors: list[tuple[int, float, float]],
    word_tokens: list[list[int]], line_ends: list[bool],
    star_id: int | None, blank: int, sep_id: int | None = None,
):
    """
    CTC global (UM Viterbi sobre a música toda, sem partição) com âncoras de
    início de linha: cada âncora (índice da palavra, tempo s, tolerância s)
    obriga a 1ª letra da palavra a começar em [tempo - tol, tempo + tol]. Fora
    disso o Viterbi é livre, e a ordem da letra continua garantida por ele (a
    linha k só começa depois da k-1). Item C3 do AGENTS.md: o .lrc da
    comunidade erra o tempo, e a partição dura do lrc_blocks prende a linha no
    tempo errado; aqui o erro do .lrc só custa algo se passar de `tol`. Também
    serve à âncora manual (C6).

    Âncora cuja janela termina antes do início da janela de uma âncora
    anterior (tempos invertidos no .lrc) é descartada. Devolve (tempos por
    palavra, tempos das letras por palavra), ou None se a letra não cabe nas
    janelas - o chamador decide o plano B.
    """
    targets, ranges = build_targets(word_tokens, line_ends, star_id, sep_id)
    T = emissions.shape[0]
    repeats = sum(1 for a, b in zip(targets, targets[1:]) if a == b)
    if not ranges or not targets or T < len(targets) + repeats:
        return None
    S = 2 * len(targets) + 1
    lo = np.zeros(S, dtype=np.int64)
    hi = np.full(S, T, dtype=np.int64)
    floor_lo = 0
    for i, t, tol in sorted(anchors):
        j = next((k for k in range(max(i, 0), len(ranges)) if ranges[k][0] < ranges[k][1]), None)
        if j is None:
            continue
        first = int(np.ceil(max(0.0, t - tol) / frame_s))   # 1º quadro em que a linha pode entrar
        last = int((t + tol) / frame_s)                      # último
        if last <= floor_lo or first >= T:
            continue
        s0 = 2 * ranges[j][0] + 1  # estado da 1ª letra da palavra
        lo[s0:] = np.maximum(lo[s0:], first)
        hi[:s0] = np.minimum(hi[:s0], last)  # antes dela, tudo sai até `last`
        floor_lo = max(floor_lo, first)
    em = emissions.numpy() if hasattr(emissions, "numpy") else emissions
    spans = ctc_viterbi(em, targets, blank=blank, state_window=(lo, hi))
    if len(spans) != len(targets):
        return None
    return spans_to_word_times(spans, ranges, frame_s), word_token_times(spans, ranges, frame_s)


def flag_low_confidence_lines(timings: list, threshold: float = LOW_LINE_SCORE) -> int:
    """
    Marca SOURCE_CTC_LOW nas palavras de linhas (pelo is_line_end) cuja média
    de score fica abaixo de `threshold`. Só mexe em palavras SOURCE_CTC.
    Devolve quantas palavras foram marcadas.
    """
    flagged = 0
    line: list = []
    for k, wt in enumerate(timings):
        line.append(wt)
        if wt.is_line_end or k == len(timings) - 1:
            ctc = [w for w in line if w.source == SOURCE_CTC]
            if ctc and sum(w.score for w in line) / len(line) < threshold:
                for w in ctc:
                    w.source = SOURCE_CTC_LOW
                    flagged += 1
            line = []
    return flagged


# "Palavra em silêncio": pico do envelope RMS do stem vocal (quadros de 20 ms,
# dB relativos ao percentil 95 da música) abaixo de -30 dB sob a palavra.
# MEDIDO (13/11/2026, 51 músicas, 2880 linhas): palavra em silêncio está errada
# (> 1 s) em 95% dos casos; por linha marca 4,8%, precisão 0,74, recall 0,22.
SILENCE_FLOOR_DB = -30.0
SILENCE_HOP_S = 0.02

# Início de linha do CTC a mais disto do Whisper = linha suspeita. MEDIDO
# (13/11/2026): "discorda > 1 s OU silêncio" marca 23,5% das linhas, precisão
# 0,52, recall 0,75 (flag de score: 0,42 / 0,61).
LINE_DISAGREE_S = 1.0


def _frame_db(audio: np.ndarray, sample_rate: int = SAMPLE_RATE) -> np.ndarray | None:
    """dB por quadro de SILENCE_HOP_S, relativo ao percentil 95 da música.
    None se o áudio é menor que um quadro."""
    hop = int(sample_rate * SILENCE_HOP_S)
    n = len(audio) // hop if hop else 0
    if n == 0:
        return None
    frames = np.asarray(audio[:n * hop], dtype=np.float32).reshape(n, hop)
    db = 10.0 * np.log10((frames ** 2).mean(axis=1) + 1e-12)
    return db - np.percentile(db, 95)


def words_on_silence(
    timings: list, audio: np.ndarray, sample_rate: int = SAMPLE_RATE,
    floor_db: float = SILENCE_FLOOR_DB,
) -> list[bool]:
    """
    Um bool por palavra: True se não há voz no áudio (mono, float) sob ela -
    ver SILENCE_FLOOR_DB. Palavra depois do fim do áudio conta como silêncio.
    Áudio vazio ou menor que um quadro: tudo False (não dá pra medir).
    """
    db = _frame_db(audio, sample_rate)
    if db is None:
        return [False] * len(timings)
    out = []
    for w in timings:
        a = max(0, int(w.start / SILENCE_HOP_S))
        seg = db[a:max(a + 1, int(w.end / SILENCE_HOP_S))]
        out.append(len(seg) == 0 or float(seg.max()) < floor_db)
    return out


# C5: repetição cantada que falta na letra (refrão escrito uma vez só,
# "[Refrão x2]"). Trecho com voz sem palavra alinhada perto (uncovered_voice)
# onde um par de linhas seguidas da letra encaixa bem no CTC = a música canta
# de novo algo que a letra só escreve uma vez. Só avisa; não mexe no
# alinhamento. MEDIDO (03/12/2026, eval/chorus_check.py, 55 músicas, CTC cru
# sobre as emissões em cache, letra do gold com os blocos repetidos de 2+
# linhas apagados): acusa 7% das letras completas (4/55), 53% das letras sem
# o maior bloco repetido (27/51) e 65% das sem nenhuma repetição (33/51). O
# estágio 1 do detect_missing_lyrics_gaps (vão >= 6 s com RMS) acusa 84% das
# completas; o aviso "letra termina antes do áudio" (> 10 s), 36%.
REPEAT_VOICE_FLOOR_DB = -20.0
REPEAT_PAD_S = 0.3
REPEAT_JOIN_S = 2.0
REPEAT_MIN_VOICED_S = 6.0
REPEAT_MIN_SCORE = 0.25
REPEAT_MAX_STRETCHES = 2


def uncovered_voice(
    timings: list, audio: np.ndarray, sample_rate: int = SAMPLE_RATE,
) -> list[tuple[float, float, float]]:
    """
    Trechos com voz (>= REPEAT_VOICE_FLOOR_DB, ver _frame_db) a mais de
    REPEAT_PAD_S de qualquer palavra: (início, fim, segundos com voz), com
    quadros a até REPEAT_JOIN_S um do outro no mesmo trecho. Maiores primeiro.
    """
    db = _frame_db(audio, sample_rate)
    if db is None:
        return []
    free = db >= REPEAT_VOICE_FLOOR_DB
    for w in timings:
        free[max(0, int((w.start - REPEAT_PAD_S) / SILENCE_HOP_S)):
             int((w.end + REPEAT_PAD_S) / SILENCE_HOP_S) + 1] = False
    idx = np.flatnonzero(free)
    if idx.size == 0:
        return []
    groups = np.split(idx, np.flatnonzero(np.diff(idx) * SILENCE_HOP_S > REPEAT_JOIN_S) + 1)
    out = [(g[0] * SILENCE_HOP_S, g[-1] * SILENCE_HOP_S, g.size * SILENCE_HOP_S) for g in groups]
    return sorted(out, key=lambda x: -x[2])


def unwritten_repeats(
    timings: list, audio: np.ndarray, emissions, frame_s: float,
    line_tokens: list[list[int]], star_id: int, blank: int,
) -> list[tuple[float, float, int, float]]:
    """
    (início, fim, i, score) de cada um dos REPEAT_MAX_STRETCHES maiores
    trechos de uncovered_voice com REPEAT_MIN_VOICED_S+ de voz em que as
    linhas i e i+1 da letra (tokens de cada linha) encaixam com score médio
    por letra >= REPEAT_MIN_SCORE. `emissions` = as do alinhamento, com o
    coringa já no custo de produção.
    """
    em = emissions.numpy() if hasattr(emissions, "numpy") else np.asarray(emissions)
    pairs: dict[tuple, int] = {}
    for i in range(len(line_tokens) - 1):
        if line_tokens[i] and line_tokens[i + 1]:
            pairs.setdefault((tuple(line_tokens[i]), tuple(line_tokens[i + 1])), i)
    out = []
    for t0, t1, voiced in uncovered_voice(timings, audio)[:REPEAT_MAX_STRETCHES]:
        if voiced < REPEAT_MIN_VOICED_S:
            break
        f0, f1 = max(0, int((t0 - 0.5) / frame_s)), min(len(em), int((t1 + 0.5) / frame_s))
        best, best_i = 0.0, -1
        for (a, b), i in pairs.items():
            tg = [star_id, *a, star_id, *b, star_id]
            if 2 * len(tg) > f1 - f0:
                continue
            spans = ctc_viterbi(em[f0:f1], tg, blank)
            if spans:
                sc = float(np.mean([s[2] for s, k in zip(spans, tg) if k != star_id]))
                if sc > best:
                    best, best_i = sc, i
        if best >= REPEAT_MIN_SCORE:
            out.append((t0, t1, best_i, best))
    return out


def line_start_disagreement(timings: list, other_timings: list) -> list[float | None]:
    """
    Um valor por LINHA de `timings` (pelo is_line_end): |início da 1ª palavra
    em `timings` - início da palavra de MESMO índice em `other_timings`|, em
    segundos. As duas listas vêm da mesma letra; tamanhos diferentes = None em
    todas as linhas.
    """
    firsts = [k for k in range(len(timings)) if k == 0 or timings[k - 1].is_line_end]
    if len(timings) != len(other_timings):
        return [None] * len(firsts)
    from .align import SOURCE_INTERPOLATED

    # palavra INTERPOLADA do outro alinhador não foi medida no áudio: discordar
    # dela não diz nada (medido: nesses casos o CTC acerta 68% e o Whisper 7%)
    return [
        None if _w_get(other_timings[k], "source") == SOURCE_INTERPOLATED
        else abs(float(timings[k].start) - float(_w_get(other_timings[k], "start")))
        for k in firsts
    ]


def reflag_lines(
    timings: list, silent: list[bool] | None = None,
    disagreement: list[float | None] | None = None,
    disagree_s: float = LINE_DISAGREE_S,
) -> int:
    """
    Refaz a marca de confiança por linha com os sinais de `words_on_silence`
    e `line_start_disagreement`. Só mexe em palavras SOURCE_CTC/SOURCE_CTC_LOW.
      - linha COM valor de discordância: LOW se e só se discorda > `disagree_s`
        ou tem palavra em silêncio (também LIMPA o LOW de score quando os dois
        alinhadores concordam e não há silêncio);
      - linha sem valor: mantém o que tem e marca LOW se tem palavra em silêncio.
    Devolve quantas palavras mudaram de source.
    """
    changed = 0
    start = li = 0
    for k, wt in enumerate(timings):
        if not (wt.is_line_end or k == len(timings) - 1):
            continue
        sil = silent is not None and any(silent[start:k + 1])
        d = disagreement[li] if disagreement is not None else None
        if d is not None:
            new = SOURCE_CTC_LOW if (d > disagree_s or sil) else SOURCE_CTC
        else:
            new = SOURCE_CTC_LOW if sil else None
        for w in timings[start:k + 1] if new else ():
            if w.source in (SOURCE_CTC, SOURCE_CTC_LOW) and w.source != new:
                w.source = new
                changed += 1
        start, li = k + 1, li + 1
    return changed


def fuse_lines(
    timings: list, other_timings: list, silent: list[bool],
    disagreement: list[float | None], disagree_s: float = LINE_DISAGREE_S,
) -> int:
    """
    C1, fusão por linha. O erro do CTC vem em rajada (deslocamento de seção):
    uma sequência de linhas que começam a mais de `disagree_s` do outro
    alinhador (Whisper) e em que ALGUMA tem palavra do CTC em silêncio troca,
    inteira, para os tempos/score/source das palavras do outro - só se a
    rajada dele couber entre o fim da linha anterior e o início da seguinte e
    vier em ordem (monotonicidade). Discordar sem silêncio não basta: aí o
    CTC é quem acerta na maioria (medido em 03/12, ver AGENTS.md C1).
    `silent`/`disagreement` são os de words_on_silence/line_start_disagreement
    sobre `timings`. Muda `timings` no lugar; devolve quantas LINHAS trocou.
    """
    from .align import SOURCE_INTERPOLATED

    if not timings or len(timings) != len(other_timings):
        return 0
    bounds, start = [], 0
    for k, w in enumerate(timings):
        if w.is_line_end or k == len(timings) - 1:
            bounds.append((start, k + 1))
            start = k + 1
    swapped = li = 0
    while li < len(bounds):
        lj = li
        while lj < len(bounds) and (disagreement[lj] or 0.0) > disagree_s:
            lj += 1
        if lj == li:
            li += 1
            continue
        a, b, n = bounds[li][0], bounds[lj - 1][1], lj - li  # rajada = linhas li..lj-1
        li = lj
        if not any(silent[a:b]):
            continue
        starts = [float(_w_get(w, "start")) for w in other_timings[a:b]]
        ends = [float(_w_get(w, "end")) for w in other_timings[a:b]]
        lo = timings[a - 1].end if a else 0.0
        hi = timings[b].start if b < len(timings) else float("inf")
        if starts[0] < lo or max(ends) > hi or starts != sorted(starts):
            continue
        for w, o, s, e in zip(timings[a:b], other_timings[a:b], starts, ends):
            w.start, w.end = s, e
            w.score = float(_w_get(o, "score", 0.0) or 0.0)
            w.source = _w_get(o, "source")
            w.anchored = w.source != SOURCE_INTERPOLATED
            w.syllable_starts = None  # as sílabas medidas eram do CTC
        swapped += n
    return swapped


def _w_get(w, key: str, default=None):
    return w.get(key, default) if isinstance(w, dict) else getattr(w, key, default)


def low_confidence_frac(timings: list) -> float:
    """Fração das palavras em linha de confiança baixa (ou não medidas)."""
    from .align import SOURCE_INTERPOLATED
    bad = sum(1 for w in timings if _w_get(w, "source") in (SOURCE_CTC_LOW, SOURCE_INTERPOLATED))
    return bad / max(len(timings), 1)


def mean_word_score(timings: list) -> float:
    """Score médio por palavra (0..1)."""
    if not timings:
        return 0.0
    return sum(float(_w_get(w, "score", 0.0) or 0.0) for w in timings) / len(timings)


def should_try_whisper_fallback(
    ctc_timings: list | None,
    low_frac_threshold: float = 0.20,
    mean_score_threshold: float = 0.25,
) -> bool:
    """
    Indica quando vale rodar o Whisper para arbitrar contra o CTC (após eventual
    resgate 4b): quando a fração de baixa confiança passa de `low_frac_threshold`
    ou o score médio global por palavra fica abaixo de `mean_score_threshold`.
    """
    if not ctc_timings:
        return True
    return (
        low_confidence_frac(ctc_timings) > low_frac_threshold
        or mean_word_score(ctc_timings) < mean_score_threshold
    )


def prefer_whisper_over_ctc(
    ctc_timings: list | None,
    whisper_timings: list | None,
    severe_low_frac: float = 0.35,
    max_whisper_interp_frac: float = 0.08,
    min_disagree_score_gap: float = 0.25,
) -> bool:
    """
    Arbitragem entre alinhamento CTC e Whisper sem ground truth (medido em n=54
    do seed-set):
      - Se o próprio Whisper colapsou (`w_interp >= c_low`), NUNCA troca o CTC
        pelo Whisper (evita regressões catastróficas como 4 Non Blondes, Weezer,
        Beatles I'll Follow The Sun e RHCP By The Way).
      - Acima de `severe_low_frac` (0,35), aceita o Whisper desde que tenha menos
        palavras interpoladas que `c_low`.
      - Em incerteza moderada (`low <= 0,35`), só troca pelo Whisper se o Whisper
        estiver limpo (`w_interp < max_whisper_interp_frac`, 8%) E, nas palavras
        em que os dois discordam em > 1,0 s, o score médio do Whisper superar o
        do CTC em pelo menos `min_disagree_score_gap` (0,25).
    `w_interp` conta como não medidas também as realinhadas de um Whisper sem
    âncora (align.unmeasured_count): o colapso "100% realign" não vence o CTC.
    """
    from .align import unmeasured_count

    if not ctc_timings:
        return bool(whisper_timings)
    if not whisper_timings:
        return False

    c_low = low_confidence_frac(ctc_timings)
    w_interp = unmeasured_count(whisper_timings) / max(len(whisper_timings), 1)

    if w_interp >= c_low and c_low > 0:
        return False
    if c_low > severe_low_frac:
        return w_interp < c_low
    if w_interp >= max_whisper_interp_frac:
        return False

    m = min(len(ctc_timings), len(whisper_timings))
    dis_c, dis_w = [], []
    for i in range(m):
        cw, ww = ctc_timings[i], whisper_timings[i]
        t_c = float(_w_get(cw, "start", 0.0) or 0.0)
        t_w = float(_w_get(ww, "start", 0.0) or 0.0)
        if abs(t_c - t_w) > 1.0:
            dis_c.append(float(_w_get(cw, "score", 0.0) or 0.0))
            dis_w.append(float(_w_get(ww, "score", 0.0) or 0.0))

    if not dis_c:
        return False
    gap = (sum(dis_w) / len(dis_w)) - (sum(dis_c) / len(dis_c))
    return gap > min_disagree_score_gap


def detect_line_collapse(
    pairs: list[tuple[int, float, float]],
    min_lrc_gap: float = 1.8,
    max_ctc_gap: float = 0.8,
) -> bool:
    """
    Detecta versos com espaçamento normal no .lrc (>= 1,8 s) comprimidos pelo CTC em <= 0,8 s
    (colapso clássico de Trellis em vocais com drive, screaming, Metal ou Rock pesado).
    """
    for k in range(len(pairs) - 1):
        _, ctc1, lrc1 = pairs[k]
        _, ctc2, lrc2 = pairs[k + 1]
        if (lrc2 - lrc1) >= min_lrc_gap and (ctc2 - ctc1) <= max_ctc_gap:
            return True
    return False


def verified_lrc_blocks(
    times: list[tuple[float, float, float] | None],
    lyric_lines: list[tuple[str, int]],
    lrc_lines: list[tuple[float, str]],
    n_words: int,
    audio_dur: float,
    pad: float = 1.5,
    drift_threshold: float = 2.0,
    force: bool = False,
) -> list[tuple[int, int, float, float]] | None:
    """lrc_blocks sobre os inícios de verified_lrc_starts (docstring lá)."""
    starts = verified_lrc_starts(times, lyric_lines, lrc_lines, audio_dur,
                                 drift_threshold=drift_threshold, force=force)
    return None if starts is None else lrc_blocks(n_words, starts, audio_dur, pad=pad)


def verified_lrc_starts(
    times: list[tuple[float, float, float] | None],
    lyric_lines: list[tuple[str, int]],
    lrc_lines: list[tuple[float, str]],
    audio_dur: float,
    drift_threshold: float = 2.0,
    force: bool = False,
) -> list[tuple[int, float]] | None:
    """
    Para um .lrc NÃO aprovado manualmente (ex.: vindo do LRCLIB): confirma se
    os tempos do .lrc batem com o alinhamento CTC global (a menos de um
    deslocamento constante de até 15 s) em pelo menos 40% das linhas (e >= 5
    linhas). Se confirmar E alguma linha tiver derivado mais que
    `drift_threshold` s (ex.: ponte precedida de pausa instrumental em que o
    Viterbi global puxou o verso 15 s pra trás, caso real "Jimmy Eat World -
    A Praise Chorus"), devolve os inícios de linha (índice da palavra, tempo
    já corrigido pelo deslocamento) para restringir as linhas desgarradas à
    janela certa - em blocos (verified_lrc_blocks/lrc_blocks: partição
    estrita) ou em âncoras com folga (align_anchored, LRC_MODE "soft").

    Se for detectado colapso de linhas (detect_line_collapse) ou force=True,
    os inícios são adotados para impedir que versos continuem comprimidos.
    """
    from . import align as A

    if not lrc_lines or A.lrc_duration_mismatch(lrc_lines, audio_dur):
        return None
    matched = A.match_lrc_to_lines([t for t, _ in lyric_lines], lrc_lines)
    if len(matched) < A.LRC_OFFSET_MIN_LINES:
        return None

    if force:
        return [(lyric_lines[li][1], max(0.0, t)) for li, t in matched.items()]

    diffs: list[float] = []
    pairs: list[tuple[int, float, float]] = []
    for li, (_, start_word) in enumerate(lyric_lines):
        t_lrc = matched.get(li)
        if t_lrc is None or start_word >= len(times):
            continue
        wt = times[start_word]
        if wt is None:
            continue
        diffs.append(wt[0] - t_lrc)
        pairs.append((start_word, wt[0], t_lrc))

    if len(diffs) < A.LRC_OFFSET_MIN_LINES:
        return None

    sorted_diffs = sorted(diffs)
    best_lo = best_hi = j = 0
    tol = 0.75
    for i in range(len(sorted_diffs)):
        while sorted_diffs[i] - sorted_diffs[j] > 2 * tol:
            j += 1
        if i - j > best_hi - best_lo:
            best_lo, best_hi = j, i
    cluster = sorted_diffs[best_lo : best_hi + 1]

    is_collapsed = detect_line_collapse(pairs)
    if (
        len(cluster) < A.LRC_OFFSET_MIN_LINES
        or len(cluster) / len(diffs) < A.LRC_OFFSET_MIN_AGREE_FRAC
    ):
        if not is_collapsed:
            return None
        offset = float(np.median(cluster)) if cluster else 0.0
    else:
        offset = float(np.median(cluster))

    if abs(offset) > A.LRC_OFFSET_MAX_SHIFT_S:
        offset = 0.0
    if abs(offset) < A.LRC_OFFSET_MIN_SHIFT_S:
        offset = 0.0

    has_drift = is_collapsed or any(
        abs(ctc_s - (t_lrc + offset)) > drift_threshold for _, ctc_s, t_lrc in pairs
    )
    if not has_drift:
        return None

    return [(lyric_lines[li][1], max(0.0, t + offset)) for li, t in matched.items()]


def align_lyrics_ctc_to_audio(
    vocals_wav: Path,
    lyrics_path: Path,
    language: str,
    device: str = "cuda",
    synced_lyrics_path: Path | None = None,
    strict_lrc: bool = False,
    lrc_mode: str | None = None,
):
    """
    Ponto de entrada do app (main.py, Etapa 4): list[WordTiming] alinhada por
    CTC global, com linhas de confiança baixa marcadas SOURCE_CTC_LOW. None se
    a letra não cabe no vocabulário do modelo (outro alfabeto) - o chamador
    cai no align.align_lyrics_to_audio de sempre.

    Um .lrc APROVADO pelo usuário ([uskmapproved:1]) ou com strict_lrc=True
    define os blocos direto. Um .lrc não aprovado (LRCLIB) passa primeiro pelo
    alinhamento global e vira blocos se houver linha desgarrada (> 2 s de
    desvio) ou se for detectado colapso de versos (comum em Rock/Metal).

    `lrc_mode` (None = LRC_MODE no .lrc não aprovado, LRC_MODE_APPROVED no
    aprovado/strict_lrc): "hard" = blocos em partição estrita (ver
    lrc_blocks): cada linha vai do seu tempo no .lrc até o da próxima, sem
    folga entre versos; o `pad` (0,3 s aprovado, 0,5 s strict_lrc, 1,5 s não
    aprovado) só recua o início do primeiro bloco, quando ele começa na
    palavra 0. "soft" = um Viterbi global com cada início de linha numa janela
    de ±LRC_ANCHOR_TOL_S (align_anchored); se não couber, cai no "hard".
    """
    import whisperx

    from . import align as A
    from .i18n import t as _t

    audio = whisperx.load_audio(str(vocals_wav))
    words, line_ends, singers = A._load_lyrics_words_with_line_ends(lyrics_path, language)
    if not words:
        return None
    model, dictionary = ctc_model_for(language, device)
    word_tokens, unmapped = tokenize_words(words, dictionary, language)
    if unmapped > MAX_UNMAPPED_FRAC:
        return None
    star_id = dictionary["*"]
    audio_dur = len(audio) / SAMPLE_RATE

    starts = None
    lrc_text = None
    approved_lrc = False
    if synced_lyrics_path is not None and Path(synced_lyrics_path).exists():
        lrc_text = Path(synced_lyrics_path).read_text(encoding="utf-8")
        if A.lrc_is_approved(lrc_text) or strict_lrc:
            approved_lrc = True
            lyric_lines = A._lyric_lines_with_start_index(lyrics_path, language)
            matched = A.match_lrc_to_lines([t for t, _ in lyric_lines], A.parse_lrc(lrc_text))
            starts = [(lyric_lines[li][1], t) for li, t in matched.items()]
            print(_t("align.ctc_lrc_blocks", n=len(starts)))

    em, frame_s = compute_emissions(model, audio, device)
    em[:, star_id] = STAR_LOGP
    args = (word_tokens, line_ends, star_id, dictionary["-"])
    sep_id = dictionary.get(SEP_KEY)

    def lrc_align(starts, pad, mode):
        if mode == "soft":
            res = align_anchored(em, frame_s, [(i, t, LRC_ANCHOR_TOL_S) for i, t in starts],
                                 *args, sep_id=sep_id)
            if res is not None:
                return res
        return align_blocks(em, frame_s, lrc_blocks(len(words), starts, audio_dur, pad=pad),
                            *args, return_tokens=True, sep_id=sep_id)

    if starts is not None:
        times, token_times = lrc_align(starts, 0.5 if strict_lrc else 0.3,
                                       lrc_mode or LRC_MODE_APPROVED)
    else:
        times, token_times = align_blocks(em, frame_s, [(0, len(words), 0.0, audio_dur)],
                                          *args, return_tokens=True, sep_id=sep_id)
    if lrc_text and not approved_lrc and not all(t is None for t in times):
        lyric_lines = A._lyric_lines_with_start_index(lyrics_path, language)
        rescued_starts = verified_lrc_starts(times, lyric_lines, A.parse_lrc(lrc_text), audio_dur)
        if rescued_starts is not None:
            print(_t("align.ctc_lrc_blocks", n=len(rescued_starts)))
            rescued_times, rescued_token_times = lrc_align(rescued_starts, 1.5, lrc_mode or LRC_MODE)
            if not all(t is None for t in rescued_times):
                times, token_times = rescued_times, rescued_token_times
    if all(t is None for t in times):
        return None
    timings = to_word_timings(words, line_ends, singers, fill_missing(times))
    attach_syllable_starts(timings, token_times, dictionary, language)
    flag_low_confidence_lines(timings)
    try:  # C5: só avisa - falha aqui não pode derrubar o alinhamento
        line_tokens, line_text, cur_t, cur_w = [], [], [], []
        for w, tk, end in zip(words, word_tokens, line_ends):
            cur_t += tk
            cur_w.append(w)
            if end:
                line_tokens.append(cur_t)
                line_text.append(" ".join(cur_w))
                cur_t, cur_w = [], []
        for t0, t1, i, _ in unwritten_repeats(timings, audio, em, frame_s, line_tokens,
                                              star_id, dictionary["-"]):
            print(_t("align.unwritten_repeat",
                     start=f"{int(t0 // 60)}:{int(t0 % 60):02d}",
                     end=f"{int(t1 // 60)}:{int(t1 % 60):02d}",
                     text=f"{line_text[i]} / {line_text[i + 1]}"))
    except Exception as e:  # noqa: BLE001
        print(f"[unwritten_repeats] {e!r}")
    return timings


def attach_syllable_starts(timings: list, token_times: list, dictionary: dict[str, int],
                           language: str) -> int:
    """
    Preenche WordTiming.syllable_starts a partir das letras alinhadas, com a
    MESMA divisão silábica do build_song (split_word_syllables sem as sílabas
    só de pontuação). Devolve quantas palavras receberam.
    """
    from .syllabify import split_word_syllables

    n = 0
    for wt, tt in zip(timings, token_times):
        lang = word_language(wt.word, language)
        syls = [x for x in split_word_syllables(wt.word, lang) if any(c.isalnum() for c in x)]
        wt.syllable_starts = syllable_starts(syls, tt, dictionary, lang) if tt else None
        n += wt.syllable_starts is not None
    return n


def to_word_timings(words, line_ends, singers, res):
    from .align import WordTiming, SOURCE_INTERPOLATED
    return [
        WordTiming(word=w, start=s, end=e, score=sc, is_line_end=le, anchored=m,
                   source=SOURCE_CTC if m else SOURCE_INTERPOLATED, singer=sg)
        for w, (s, e, sc, m), le, sg in zip(words, res, line_ends, singers)
    ]
