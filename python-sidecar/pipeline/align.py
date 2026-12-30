"""
align.py
Etapa 4 (o coração do diferencial do USKMaker): alinhar a LETRA JÁ FORNECIDA
pelo usuário ao áudio vocal isolado, obtendo timestamp de início/fim por
palavra. Isso é "forced alignment", diferente de "transcrição" (o UltraSinger
transcreve do zero; aqui, o texto já é conhecido e confiável).

HISTÓRICO DE ESTRATÉGIAS:

1ª ABORDAGEM (mapeamento proporcional) - descartada: dividia a letra real em
pedaços e substituía o texto de cada segmento do Whisper proporcionalmente
por CONTAGEM de palavras. Palavras curtas/comuns ("e", "a", "o") podiam
"grudar" no timestamp de uma ocorrência ERRADA em outro lugar da música.
Confirmado em dois testes reais (Sangue Latino, "20 e poucos anos").

2ª ABORDAGEM (âncora + interpolação, 06/07/2026): o Whisper transcreve
LIVREMENTE e essa transcrição própria é alinhada (timestamps acústicos
reais); difflib.SequenceMatcher casa a transcrição com a letra real; cada
palavra casada vira "âncora" com timestamp medido; as demais são
interpoladas linearmente entre âncoras vizinhas. Erro fica confinado a
janelas pequenas, mas trechos longos sem âncora ficavam com distribuição
uniforme (irreal) e qualquer palavra que o Whisper grafasse diferente
("tá" vs "está") perdia a âncora sem necessidade.

3ª ABORDAGEM (atual, 09/07/2026) - refinamento em quatro passes:
  1. ÂNCORAS EXATAS: como antes (SequenceMatcher sobre palavras
     normalizadas), timestamps medidos pelo whisperx para todo match exato.
  2. ÂNCORAS FUZZY: dentro dos blocos que o diff marcou como "replace"
     (Whisper ouviu ALGO ali, mas grafou diferente), casa palavras
     quase-iguais (similaridade de caracteres, pareamento monotônico por
     programação dinâmica). Insight: se o Whisper ouviu "cara" onde a letra
     diz "casa", o EVENTO ACÚSTICO é o mesmo - o timestamp é bom, só a
     grafia difere. Recupera "pra"/"para", "tá"/"está", plurais etc.
  3. REALINHAMENTO ACÚSTICO DOS GAPS: para cada sequência de palavras ainda
     sem âncora, roda whisperx.align() de novo SÓ na janela de áudio entre
     as âncoras vizinhas, com o texto real que falta. O wav2vec2 faz forced
     alignment de verdade dentro da janela - a palavra passa a ser MEDIDA,
     não estimada. Resolve inclusive o caso de pausa instrumental no meio
     do gap (a interpolação linear espalhava palavras pela pausa; o
     alinhador acústico as localiza do lado certo).
  4. INTERPOLAÇÃO PONDERADA (último fallback): o que ainda restar é
     interpolado entre âncoras vizinhas com peso proporcional ao nº de
     sílabas (aproximado por grupos de vogais) - "coração" ganha mais tempo
     que "e" - em vez da distribuição uniforme antiga.

DESCOBERTA IMPORTANTE (validada em teste real - "Sangue Latino", 05/07/2026):
- O score de confiança do whisperx.align() vem sistematicamente baixo
  (às vezes 0.00-0.35) em trechos CANTADOS, mesmo quando o timestamp está
  correto. O modelo fonético (wav2vec2 CTC) foi treinado em fala; vogais
  esticadas, vibrato e variação de pitch derrubam a confiança sem indicar
  erro real de timing. NÃO use o score sozinho como critério de descarte -
  trate como "baixa certeza fonética", candidato a checagem manual.
- Palavras INTERPOLADAS (fallback final) sempre recebem score=0.0 -
  sinal DIFERENTE do score fonético baixo: "não foi medida, foi estimada".

DESCOBERTA CRÍTICA #2 (teste real - "Sangue Latino", 05/07/2026, 2ª rodada):
- O .txt sem NENHUM marcador de quebra de linha ("-") carrega mas as notas
  NÃO rolam na tela de canto (UltraStar Deluxe E Play). Corrigido propagando
  qual palavra é a ÚLTIMA de cada linha da letra original (is_line_end).

TODO conhecido:
- Alternativa mais "pura" de forced alignment (sem depender do Whisper para
  segmentação): Montreal Forced Aligner (MFA) ou aeneas. Só vale investigar
  se o passe de realinhamento acústico ainda deixar casos ruins em PT-BR.

Uso isolado (teste manual):
    python -m pipeline.align --vocals ./work/stems/htdemucs/musica/vocals.wav \
        --lyrics ./work/lyrics.txt --language pt --out ./work/align.json
"""

from __future__ import annotations

import argparse
import difflib
import json
import re
import unicodedata
from dataclasses import dataclass, asdict
from pathlib import Path

import numpy as np

# "_t" e não "t": neste módulo `t` é nome de variável local (tempo) em vários
# laços - importar como `t` seria pedir para uma sombra silenciosa.
from .i18n import t as _t
from .lyric_tags import TaggedWord, is_header, split_languages, strip_marks, word_language
from .numerals import expand_numeral

# Fontes de timestamp, da mais confiável para a menos:
SOURCE_ANCHOR = "anchor"          # match exato com a transcrição livre (medido)
SOURCE_FUZZY = "fuzzy"            # match aproximado de grafia (medido)
SOURCE_REALIGN = "realign"        # 2º passe de forced alignment na janela (medido)
SOURCE_LRC = "lrc"                # início de linha do .lrc (LRCLIB) - semi-medido
SOURCE_INTERPOLATED = "interpolated"  # estimado entre vizinhos (NÃO medido)
SOURCE_CTC = "ctc"                # forced alignment global da letra (ctc_align.py) - medido
SOURCE_CTC_LOW = "ctc_low"        # idem, numa linha de confiança baixa - conferir
SOURCE_CONFIRMED = "confirmed"    # conferido pelo usuário na revisão (tecla K / âncora C6)


@dataclass
class WordTiming:
    word: str
    start: float  # segundos
    end: float    # segundos
    score: float  # confiança FONÉTICA do alinhamento (0-1) quando MEDIDA
    # pelo whisperx. Quando INTERPOLADA é sempre 0.0 - um sinal diferente
    # do score fonético baixo, significa "estimada, não medida".
    is_line_end: bool = False  # True se esta é a última palavra de uma
    # linha/frase da letra original - usado pelo build_song.py para saber
    # onde inserir os marcadores de quebra de frase ("-") no .txt final.
    anchored: bool = True  # True = timestamp MEDIDO no áudio (âncora exata,
    # fuzzy ou realinhamento de janela); False = interpolado/estimado.
    source: str = SOURCE_ANCHOR  # qual passe produziu o timestamp - ver
    # constantes SOURCE_* acima. Diagnóstico/revisão manual futura.
    singer: int = 0  # 0 = solo/sem tag; 1 = P1; 2 = P2; 3 = ambos. Vem da
    # tag P1:/P2:/P1&P2: no início da linha da letra (só usado em modo dueto).
    syllable_starts: list[float] | None = None  # início MEDIDO de cada sílaba
    # (alinhamento CTC por letra, ctc_align.attach_syllable_starts). None = o
    # build_song divide a palavra como antes (energia/pitch).


# Tag de cantor no INÍCIO de uma linha da letra, para duetos: "P1:", "P2:",
# "P1&P2:" (e variações "P1&2", "P1+P2", "P3", "both", "ambos"). Só o começo
# da linha; o ":" é obrigatório pra não confundir com uma letra que comece com
# "P1" de verdade. A tag é sempre REMOVIDA do texto cantado (mesmo fora do modo
# dueto), pra "P1:" nunca virar uma palavra pro alinhador.
_SINGER_TAG_RE = re.compile(
    r"^\s*(p\s*1\s*&\s*p?\s*2|p\s*1\s*\+\s*p?\s*2|p\s*3|both|ambos|p\s*1|p\s*2)"
    r"\s*:\s*",
    re.IGNORECASE,
)


def _parse_singer_tag(line: str) -> tuple[int | None, str]:
    """
    Se a linha começa com uma tag de cantor, devolve (cantor, linha_sem_tag);
    senão (None, linha). Cantor: 1=P1, 2=P2, 3=ambos.
    """
    m = _SINGER_TAG_RE.match(line)
    if not m:
        return None, line
    tag = re.sub(r"\s+", "", m.group(1)).lower()
    if "&" in tag or "+" in tag or tag in ("p3", "both", "ambos"):
        singer = 3
    elif tag == "p2":
        singer = 2
    else:  # p1
        singer = 1
    return singer, line[m.end():]


def count_singer_tagged_lines(lyrics_path: Path) -> int:
    """Quantas linhas da letra trazem uma tag de cantor explícita (P1:/P2:/
    P1&P2:). Usado pra avisar quando a caixa de dueto está marcada mas a letra
    não tem tag nenhuma - ou o contrário."""
    text = lyrics_path.read_text(encoding="utf-8")
    return sum(
        1 for line in text.splitlines()
        if _parse_singer_tag(strip_marks(line.strip()))[0] is not None
    )


def is_kana_char(c: str) -> bool:
    cp = ord(c)
    return (0x3040 <= cp <= 0x309F) or (0x30A0 <= cp <= 0x30FF)


def segment_line_words(line: str, language: str | None = None) -> list[str]:
    """
    Segmenta uma linha de letra em palavras.
    Para idiomas ocidentais/espaçados, equivale a `line.split()`.
    Para escritas sem espaços (Japonês/Chinês / CJK), aplica segmentação
    morfológica (wakachigaki via pykakasi para japonês ou por ideograma
    para chinês) para evitar colapso de versos inteiros em nota única.
    """
    if not line:
        return []
    from .syllabify import is_cjk_char

    if not any(is_cjk_char(c) for c in line):
        return line.split()

    lang = (language or "").lower()
    has_kana = any(is_kana_char(c) for c in line)

    if has_kana or lang == "ja":
        try:
            from pykakasi import kakasi
            kks = kakasi()
            tokens = [item["orig"].strip() for item in kks.convert(line) if item["orig"].strip()]
            if tokens:
                return tokens
        except Exception:
            pass

    tokens: list[str] = []
    buf = ""
    for c in line:
        if c.isspace():
            if buf:
                tokens.append(buf)
                buf = ""
        elif is_cjk_char(c):
            if buf:
                tokens.append(buf)
                buf = ""
            tokens.append(c)
        else:
            buf += c
    if buf:
        tokens.append(buf)
    return tokens


def _sung_lines(text: str, language: str | None) -> list[tuple[int, str, list[str]]]:
    """
    (singer, text, words) of every sung line, without singer tags,
    language tags and section headers (lyric_tags.py). The only reader of the
    lyrics, so that word indices are the same everywhere. The language and the
    singer go on until the next tag; before the first singer tag it is P1 (o
    dueto costuma abrir nele).
    """
    out: list[tuple[int, str, list[str]]] = []
    singer = 1
    lang: str | None = None
    for line in text.splitlines():
        line = line.strip()
        if not line or is_header(line):
            continue
        pieces, lang = split_languages(line, lang)
        words: list[str] = []
        texts: list[str] = []
        for i, (piece_lang, piece) in enumerate(pieces):
            if i == 0:
                tag, piece = _parse_singer_tag(piece)
                if tag is not None:
                    singer = tag
            piece_words = segment_line_words(piece, piece_lang or language)
            if piece_lang and piece_lang != (language or "").lower():
                piece_words = [TaggedWord(w, piece_lang) for w in piece_words]
            words += piece_words
            texts.append(piece.strip())
        if words:
            out.append((singer, " ".join(t for t in texts if t), words))
    return out


def _load_lyrics_words_with_line_ends(
    lyrics_path: Path,
    language: str | None = None,
) -> tuple[list[str], list[bool], list[int]]:
    """
    Lê o arquivo de letra e retorna três listas paralelas:
      - as palavras, na ordem em que aparecem (sem tag de cantor)
      - um bool por palavra: True se ela é a ÚLTIMA palavra da sua linha
        (onde deve entrar um marcador de quebra de frase "-" no .txt final).
      - um int por palavra: o cantor da linha (0 solo, 1 P1, 2 P2, 3 ambos).
        Uma linha sem tag HERDA o cantor da anterior (você marca o começo de
        cada parte e o resto continua); antes da 1ª tag, o padrão é P1. O
        campo só é usado em modo dueto, mas as tags são sempre removidas.
    """
    text = lyrics_path.read_text(encoding="utf-8")
    words: list[str] = []
    line_ends: list[bool] = []
    singers: list[int] = []

    for singer, _, line_words in _sung_lines(text, language):
        for i, w in enumerate(line_words):
            words.append(w)
            line_ends.append(i == len(line_words) - 1)
            singers.append(singer)

    return words, line_ends, singers


_LRC_TS_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")
_ENHANCED_TS_RE = re.compile(r"<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>")


def parse_lrc(text: str) -> list[tuple[float, str]]:
    """
    Faz o parse de uma letra sincronizada .lrc (formato LRCLIB) numa lista
    ordenada de (segundos, texto_da_linha). Ignora linhas de metadado
    ([ar:], [ti:], [length:] etc. - o "tag" ali dentro é alfabético, não um
    timestamp) e linhas sem texto (só o timestamp). Uma mesma linha pode ter
    vários timestamps (refrão repetido) - cada um vira uma entrada.
    Higieniza e remove tags intra-linha <mm:ss.xx> (Enhanced LRC / Karaokê).
    """
    out: list[tuple[float, str]] = []
    for raw in text.splitlines():
        stamps = list(_LRC_TS_RE.finditer(raw))
        if not stamps:
            continue
        # o texto é o que vem depois do último timestamp da linha
        content = strip_marks(raw[stamps[-1].end():].strip())
        if not content:
            continue
        # Limpa timestamps intra-linha do formato Enhanced LRC (<mm:ss.xx>)
        clean_content = _ENHANCED_TS_RE.sub("", content)
        clean_content = " ".join(clean_content.split())
        if not clean_content:
            continue
        for m in stamps:
            minutes = int(m.group(1))
            seconds = int(m.group(2))
            frac_raw = m.group(3) or "0"
            # normaliza a fração para milissegundos (2 dígitos = centésimos)
            frac = float(f"0.{frac_raw}")
            out.append((minutes * 60 + seconds + frac, clean_content))
    out.sort(key=lambda p: p[0])
    return out


def parse_enhanced_lrc_words(text: str) -> list[tuple[float, str]]:
    """
    Extrai timestamps no nível de palavra de um Enhanced LRC (<mm:ss.xx> Palavra).
    Retorna lista ordenada de (segundos, palavra).
    """
    out: list[tuple[float, str]] = []
    for raw in text.splitlines():
        stamps = list(_LRC_TS_RE.finditer(raw))
        if not stamps:
            continue
        content = strip_marks(raw[stamps[-1].end():].strip())
        if not content or "<" not in content:
            continue
        tokens = re.split(r"(<(?:\d{1,2}):(?:\d{2})(?:[.:](?:\d{1,3}))?>)", content)
        current_ts: float | None = None
        for tok in tokens:
            tok = tok.strip()
            if not tok:
                continue
            m = _ENHANCED_TS_RE.match(tok)
            if m:
                minutes = int(m.group(1))
                seconds = int(m.group(2))
                frac_raw = m.group(3) or "0"
                frac = float(f"0.{frac_raw}")
                current_ts = minutes * 60 + seconds + frac
            elif current_ts is not None:
                for w in tok.split():
                    out.append((current_ts, w))
    out.sort(key=lambda p: p[0])
    return out


def _lyric_lines_with_start_index(lyrics_path: Path, language: str | None = None) -> list[tuple[str, int]]:
    """
    Retorna, para cada linha NÃO vazia da letra, o par (texto_da_linha,
    índice da PRIMEIRA palavra da linha na lista global de palavras). Usa
    exatamente a mesma segmentação de _load_lyrics_words_with_line_ends
    (strip + split), então os índices batem com aquela lista de palavras.
    """
    text = lyrics_path.read_text(encoding="utf-8")
    lines: list[tuple[str, int]] = []
    word_idx = 0
    for _, line, line_words in _sung_lines(text, language):
        lines.append((line, word_idx))
        word_idx += len(line_words)
    return lines


def _normalize_line(text: str) -> str:
    """Normaliza uma LINHA inteira para comparar letra real x linha do .lrc."""
    return re.sub(r"[^\wÀ-ÿ]+", " ", text.lower()).strip()


def match_lrc_to_lines(
    lyric_lines: list[str],
    lrc_lines: list[tuple[float, str]],
) -> dict[int, float]:
    """
    Casa as linhas da letra real com as linhas do .lrc (na ordem), devolvendo
    um dicionário {índice_da_linha_da_letra: tempo_de_início_em_s}.

    Usa difflib sobre o texto normalizado das linhas e aproveita só os blocos
    "equal" (correspondência confiável 1:1) - assim linhas de metadado,
    refrões escritos de forma diferente ou pequenas divergências simplesmente
    não recebem âncora, em vez de casar errado.
    """
    if not lyric_lines or not lrc_lines:
        return {}
    a = [_normalize_line(t) for t in lyric_lines]
    b = [_normalize_line(t) for _, t in lrc_lines]
    matcher = difflib.SequenceMatcher(None, a, b, autojunk=False)
    result: dict[int, float] = {}
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag != "equal":
            continue
        for off in range(i2 - i1):
            result[i1 + off] = lrc_lines[j1 + off][0]
    return result


# Piso de reconhecimento abaixo do qual o .lrc passa a MANDAR nos inícios de
# linha, em vez de só preencher vãos (ver seed_line_anchors / measured_recall).
#
# É o MESMO 0,60 que o main.py usa para avisar o usuário ("o Whisper pode ter
# ancorado no lugar errado"), e de propósito: o aviso e a correção têm que
# disparar no mesmo ponto. Não faz sentido dizer que as âncoras são suspeitas
# e continuar preferindo-as ao .lrc. O número lá foi escolhido por curva
# medida (n=60): as 5 falhas reais tinham 0,16-0,589, as 51 boas mediana 0,89.
LRC_OVERRIDE_RECALL_FLOOR = 0.60


def measured_recall(anchors: list[Anchor | None]) -> float:
    """
    Fração da letra que o Whisper de fato reconheceu: âncoras exatas + fuzzy
    sobre o total de palavras. Medida ANTES do realinhamento e do .lrc, que
    é quando ela responde "quanto do que ancorou veio da letra de verdade".
    """
    if not anchors:
        return 0.0
    measured = sum(
        1 for a in anchors
        if a is not None and a[3] in (SOURCE_ANCHOR, SOURCE_FUZZY)
    )
    return measured / len(anchors)


def seed_line_anchors(
    anchors: list[Anchor | None],
    lyric_lines: list[tuple[str, int]],
    lrc_lines: list[tuple[float, str]],
    tolerance: float = 0.6,
    override_measured: bool = False,
) -> int:
    """
    Semeia âncoras de linha (LRCLIB) na PRIMEIRA palavra de cada linha da
    letra que ainda não tem timestamp medido, respeitando monotonicidade em
    relação às âncoras vizinhas já existentes. Muta `anchors` in-place e
    retorna quantas âncoras foram semeadas.

    Por padrão só entra onde o Whisper NÃO mediu nada (anchors[i] is None) -
    as âncoras exatas/fuzzy do áudio são mais precisas que o início de linha
    do .lrc e têm prioridade. O valor do .lrc brilha justamente nos vãos que o
    Whisper deixou (trechos mal transcritos, sem match), encurtando as janelas
    de interpolação e dando limites corretos ao realinhamento acústico.

    `override_measured=True` inverte essa prioridade nos inícios de linha.

    POR QUE ISSO PRECISA EXISTIR (relato real, 03/09/2026, "Cause & Effect -
    Inside Out", eletrônica de 1994): a premissa "a âncora do Whisper é mais
    precisa que o .lrc" vale enquanto o Whisper ENTENDEU a música. Naquele
    caso ele reconheceu 38% das palavras, e a própria checagem contra o .lrc
    demoveu 45 âncoras dele por implausíveis - ou seja, o .lrc estava
    demonstravelmente mais certo que o Whisper. Mesmo assim, em todo início
    de linha onde o Whisper tinha ancorado (mesmo errado), o .lrc não entrava:
    a fonte confiável cedia lugar à duvidosa, exatamente onde não devia.

    O modo só é ligado quando DUAS condições valem juntas (ver o chamador):
    reconhecimento abaixo do piso E duração do .lrc batendo com o áudio. Com
    reconhecimento bom nada muda, então música que já funciona não regride.
    """
    line_texts = [t for t, _ in lyric_lines]
    matched = match_lrc_to_lines(line_texts, lrc_lines)
    if not matched:
        return 0

    n = len(anchors)
    seeded = 0
    for line_idx, (_, start_word) in enumerate(lyric_lines):
        t = matched.get(line_idx)
        if t is None or start_word >= n:
            continue
        if anchors[start_word] is not None and not override_measured:
            continue
        # âncora medida imediatamente anterior/posterior (não-None)
        prev_end = None
        for k in range(start_word - 1, -1, -1):
            if anchors[k] is not None:
                prev_end = anchors[k][1]
                break
        next_start = None
        for k in range(start_word + 1, n):
            if anchors[k] is not None:
                next_start = anchors[k][0]
                break
        # Monotonicidade: o tempo do .lrc precisa caber entre os vizinhos.
        #
        # No modo override esse teste é PULADO de propósito: os vizinhos são
        # justamente as âncoras do Whisper que não estamos confiando, e deixá-
        # las vetar o .lrc devolveria o problema que o modo existe para
        # resolver. Os tempos do .lrc já são monotônicos entre si por
        # construção (uma letra sincronizada avança no tempo), então a ordem
        # continua garantida.
        if not override_measured:
            if prev_end is not None and t < prev_end - tolerance:
                continue
            if next_start is not None and t > next_start + tolerance:
                continue
        end = t + 0.25
        if next_start is not None and not override_measured:
            end = min(end, max(t + 0.02, next_start - 0.02))
        anchors[start_word] = (t, end, 0.0, SOURCE_LRC)
        seeded += 1
    return seeded


_LRC_APPROVED_RE = re.compile(r"\[uskmapproved:\s*1\s*\]", re.IGNORECASE)


def lrc_is_approved(text: str) -> bool:
    """
    Diz se este .lrc foi CONFERIDO DE OUVIDO pelo usuário na tela de revisão
    (tabela "Tempos da letra") e gravado na biblioteca de letras aprovadas.

    A marca é a tag `[uskmapproved:1]` que o app escreve no topo do arquivo.
    Tag alfabética: o `parse_lrc` aqui do lado a ignora sozinho, então o mesmo
    arquivo continua sendo um .lrc comum para todo o resto do código.

    POR QUE ISSO MUDA TUDO: as defesas deste módulo (duração implícita, piso
    de reconhecimento, demoção de âncoras) existem porque o LRCLIB é um palpite
    de terceiros e pode ser de OUTRA gravação. Uma letra aprovada não é
    palpite: uma pessoa ouviu a música e conferiu os inícios de linha nesta
    gravação. Desconfiar dela seria trocar uma medida humana por uma
    heurística - exatamente o contrário do que as heurísticas existem para
    fazer.
    """
    return _LRC_APPROVED_RE.search(text) is not None


def lrc_duration_mismatch(
    lrc_lines: list[tuple[float, str]],
    audio_duration: float,
    hard_margin: float = 5.0,
    min_coverage: float = 0.5,
) -> bool:
    """
    Detecta letra sincronizada (LRCLIB) de uma gravação DIFERENTE da que
    estamos processando. O app busca só por artista/título (App.tsx,
    `lrclib.net/api/get` sem parâmetro `duration`) - o LRCLIB é crowdsourced
    e pode devolver qualquer versão submetida (ao vivo, remix, cover,
    edição estendida) sem nada garantir que é a MESMA gravação do áudio
    baixado. Duas checagens baratas, só com NÚMEROS (sem casar texto):

    1. IMPOSSÍVEL: a última linha do LRC acontece DEPOIS do fim do NOSSO
       áudio (+ folga de `hard_margin` s pro fade-out/outro natural após a
       última linha cantada) - não pode ser a mesma gravação.
    2. TRUNCADA/CURTA DEMAIS: a última linha do LRC cobre menos de
       `min_coverage` da duração do áudio - sinal de versão mais curta
       (single edit vs. álbum/ao vivo estendido).

    MEDIDO (27/07/2026, biblioteca gold, 56 músicas com LRC encontrado):
    37/56 (66%) tinham >15s de diferença entre a última linha do LRC e o
    fim real do áudio; pelo menos 4 eram IMPOSSÍVEIS (LRC mais longo que o
    áudio) - prova direta de gravação errada. Filosofia igual à do resto do
    módulo (`_whisper_token_unreliable` etc.): melhor perder uma âncora
    possivelmente boa do que arriscar uma errada.

    LIMITAÇÃO CONHECIDA: não pega o caso mais sutil de uma versão com a
    MESMA duração total mas timing internamente deslocado (ex.: intro de
    tamanho diferente que empurra tudo igual). Isso exigiria casar texto
    (`match_lrc_to_lines`) e comparar contra âncoras já medidas - tentado,
    mas o casamento por linhas curtas/genéricas contamina o resultado sem
    filtro extra; não implementado aqui.
    """
    if not lrc_lines or audio_duration <= 0:
        return False
    last = lrc_lines[-1][0]
    if last > audio_duration + hard_margin:
        return True
    return (last / audio_duration) < min_coverage


# Deslocamento CONSTANTE do .lrc (29/09/2026): letra do LRCLIB com os tempos
# certos entre si, mas todos adiantados/atrasados pelo mesmo tanto - típico de
# letra sincronizada numa edição com introdução um pouco diferente. A checagem
# de duração (lrc_duration_mismatch) não pega (a diferença é de ~1 s) e a
# demoção por linha também não (tolerância de 3 s). Caso real: "Mauro Scocco -
# Till dom ensamma" (sueco, reconhecimento de 58%): o .lrc estava 1,3 s
# ADIANTADO na música inteira; como o reconhecimento ficou abaixo do piso, os
# inícios do .lrc passaram por cima das âncoras medidas e 22 das 50 linhas
# saíram 1,3 s cedo - conferido contra o ataque real da voz no stem de vocal,
# onde as âncoras do Whisper batiam na mosca (erro ~0,05 s).
#
# Estimativa: nas linhas cuja 1ª palavra tem âncora EXATA do Whisper, a
# diferença âncora - início no .lrc. O deslocamento é o MAIOR AGRUPAMENTO
# dessas diferenças (todas dentro de uma janela de 1 s), não a mediana geral:
# refrão repetido faz o Whisper casar a linha com OUTRA repetição, e essas
# diferenças caem espalhadas a ±2-27 s. Medido no caso real (41 linhas,
# stems de duas separações diferentes): 26 linhas entre +1,1 e +1,6 s e 15
# espalhadas - com "maioria concordando com a mediana" a decisão oscilava
# entre 57% e 63% conforme a separação do Demucs; o agrupamento acha +1,2-1,3
# s nas duas. Só corrige quando o sinal é inequívoco: agrupamento com linhas
# suficientes, fração relevante do total e desvio grande demais para ser o
# "toque adiantado" normal de quem sincroniza à mão. A letra boa de teste
# ("Kansas - Dust in the Wind", +0,17 s, espalhada) não é mexida.
LRC_OFFSET_MIN_LINES = 5
LRC_OFFSET_AGREE_TOL_S = 0.5  # meia-largura da janela do agrupamento
LRC_OFFSET_MIN_AGREE_FRAC = 0.4
LRC_OFFSET_MIN_SHIFT_S = 0.4
# Teto do deslocamento: o mesmo limite de duração que o app usa ao escolher a
# letra no LRCLIB (MAX_DURATION_DIFF_S = 15 em App.tsx). Era 5 s, por
# prudência; com a confirmação pelo áudio abaixo, o teto deixou de ser a rede
# de segurança. Medido num benchmark de 20 músicas contra charts feitos à mão
# (29/09/2026): letras sincronizadas noutra edição com introdução diferente
# vieram -10,6 s (Lorde - Royals), +6,7 s (Lena Philipsson - Dansa i neon) e
# -7,9 s (Ed Sheeran - Thinking Out Loud), constantes na música inteira - e
# com reconhecimento baixo arrastaram o chart inteiro (12-21% das palavras a
# <=0,3 s do chart humano).
LRC_OFFSET_MAX_SHIFT_S = 15.0


def estimate_lrc_offset(
    anchors: list[Anchor | None],
    lyric_lines: list[tuple[str, int]],
    lrc_lines: list[tuple[float, str]],
) -> float | None:
    """
    Deslocamento constante (s) a SOMAR aos tempos do .lrc para casar com o
    áudio, ou None quando não há evidência clara de deslocamento. Usa só as
    âncoras exatas ("anchor") da 1ª palavra de linhas casadas com o .lrc.
    """
    matched = match_lrc_to_lines([t for t, _ in lyric_lines], lrc_lines)
    diffs = []
    for line_idx, (_, start_word) in enumerate(lyric_lines):
        t = matched.get(line_idx)
        if t is None or start_word >= len(anchors):
            continue
        a = anchors[start_word]
        if a is None or a[3] != SOURCE_ANCHOR:
            continue
        diffs.append(a[0] - t)
    if len(diffs) < LRC_OFFSET_MIN_LINES:
        return None
    # maior agrupamento: janela deslizante de largura 2*TOL sobre as diferenças ordenadas
    diffs.sort()
    best_lo, best_hi, j = 0, 0, 0
    for i in range(len(diffs)):
        while diffs[i] - diffs[j] > 2 * LRC_OFFSET_AGREE_TOL_S:
            j += 1
        if i - j > best_hi - best_lo:
            best_lo, best_hi = j, i
    cluster = diffs[best_lo:best_hi + 1]
    if len(cluster) < LRC_OFFSET_MIN_LINES or len(cluster) / len(diffs) < LRC_OFFSET_MIN_AGREE_FRAC:
        return None
    offset = float(np.median(cluster))
    if not (LRC_OFFSET_MIN_SHIFT_S <= abs(offset) <= LRC_OFFSET_MAX_SHIFT_S):
        return None
    return offset


# Confirmação pelo ÁUDIO (29/09/2026): as âncoras do Whisper nesta etapa ainda
# não foram limpas, e em música repetitiva elas podem formar um agrupamento
# falso. Caso real: "Herreys - Diggi-Loo Diggi-Ley" (sueco, 35% de
# reconhecimento) deu um agrupamento em -1,09 s; o .lrc cru estava certo
# (+0,10 s do chart feito à mão) e o deslocamento o deixou ~1 s errado. A
# evidência independente do Whisper é o próprio vocal: início de linha de um
# .lrc certo cai onde a voz VOLTA depois de uma pausa. Medido no stem de vocal
# (inícios de linha a <=0,25 s de um ataque de voz):
#   Till dom ensamma (deslocamento real +1,31 s): 2% sem deslocar, 26% deslocado
#   Diggi-Loo Diggi-Ley (falso -1,09 s):          7% sem deslocar, 10% deslocado
# Só aplica quando o deslocamento melhora isso com folga.
LRC_OFFSET_ONSET_TOL_S = 0.25
LRC_OFFSET_MIN_ONSET_GAIN = 0.10


def vocal_onsets(audio: np.ndarray, sample_rate: int = 16000) -> np.ndarray:
    """
    Instantes (s) em que a voz começa depois de uma pausa: energia em quadros
    de 10 ms, voz = acima de -35 dB do pico, sustentada por >= 80 ms e
    precedida de >= 150 ms de silêncio. Feito para o stem de vocal.
    """
    hop = sample_rate // 100
    n = len(audio) // hop
    if n < 30:
        return np.array([])
    x = np.asarray(audio[: n * hop], dtype=np.float64)
    energy = np.add.reduceat(x * x, np.arange(0, n * hop, hop)) / hop
    db = 10 * np.log10(energy + 1e-12)
    voiced = db > db.max() - 35
    c = np.concatenate([[0], np.cumsum(voiced)])
    frames = np.arange(15, n - 8)
    sustained = (c[frames + 8] - c[frames]) == 8        # quadros f..f+7 com voz
    after_pause = (c[frames] - c[frames - 15]) == 0     # quadros f-15..f-1 sem voz
    return frames[sustained & after_pause] / 100.0


def lrc_offset_confirmed_by_onsets(
    onsets: np.ndarray,
    lrc_lines: list[tuple[float, str]],
    offset: float,
) -> bool:
    """O deslocamento põe claramente mais inícios de linha em ataques reais de voz?"""
    if len(onsets) < 5 or not lrc_lines:
        return False
    starts = np.array([t for t, _ in lrc_lines])

    def agreement(shift: float) -> float:
        dist = np.abs(onsets[None, :] - (starts + shift)[:, None]).min(axis=1)
        return float(np.mean(dist <= LRC_OFFSET_ONSET_TOL_S))

    return agreement(offset) >= agreement(0.0) + LRC_OFFSET_MIN_ONSET_GAIN


def shift_lrc_lines(lrc_lines: list[tuple[float, str]], offset: float) -> list[tuple[float, str]]:
    """Desloca todos os inícios do .lrc por `offset` segundos (sem ficar negativo)."""
    return [(max(0.0, t + offset), text) for t, text in lrc_lines]


def demote_anchors_conflicting_with_lrc(
    anchors: list[Anchor | None],
    lyric_lines: list[tuple[str, int]],
    lrc_lines: list[tuple[float, str]],
    tolerance: float = 3.0,
    audio_duration: float | None = None,
) -> int:
    """
    Usa os inícios de linha do .lrc casados (mesmo casamento usado por
    `seed_line_anchors`) como "postes de referência" no tempo pra flagrar
    âncoras JÁ MEDIDAS que caem longe demais de onde a palavra deveria
    estar - não só a 1ª palavra de cada linha, qualquer palavra entre dois
    postes conhecidos, por interpolação linear entre eles.

    Sem isto, uma âncora errada isolada (ex.: a palavra comum "en" casada
    ~9s cedo demais - caso real observado quando vocal de apoio sobrepõe o
    lead e o Whisper ouve algo espúrio que parece bater com uma palavra
    comum) fica intocada e envenena a interpolação/realinhamento ao redor
    dela inteira, mesmo não sendo a 1ª palavra da sua linha (que é tudo que
    `seed_line_anchors` cobre). `tolerance` é folgada (segundos) porque o
    início de linha do .lrc já tem sua própria imprecisão - isto pega
    apenas divergências grandes demais pra serem coincidência.

    PONTO CEGO REAL (encontrado num teste de verdade, "Ama De Mi Sol",
    13/07/2026): palavras dentro da ÚLTIMA linha da letra (ou depois do
    último poste medido) não tinham "próximo poste" pra comparar e ficavam
    de fora da checagem inteira - justo onde o coro sobrepondo o vocal
    principal mais precisa dela. `audio_duration`, quando informado, vira
    um poste sintético no fim (índice = nº de palavras, tempo = duração do
    áudio), fechando esse buraco sem precisar de outra linha de letra
    depois. Sem `audio_duration`, mantém o comportamento de antes (ignora
    palavras sem poste dos dois lados).
    """
    line_texts = [t for t, _ in lyric_lines]
    matched = match_lrc_to_lines(line_texts, lrc_lines)
    if not matched:
        return 0

    n = len(anchors)
    posts: list[tuple[int, float]] = []
    for line_idx, (_, start_word) in enumerate(lyric_lines):
        t = matched.get(line_idx)
        if t is not None and start_word < n:
            posts.append((start_word, t))
    if audio_duration is not None and (not posts or audio_duration > posts[-1][1]):
        posts.append((n, audio_duration))
    if len(posts) < 2:
        return 0

    demoted = 0
    for word_idx in range(n):
        a = anchors[word_idx]
        if a is None:
            continue

        prev_post: tuple[int, float] | None = None
        next_post: tuple[int, float] | None = None
        for p_idx, p_time in posts:
            if p_idx <= word_idx:
                prev_post = (p_idx, p_time)
            elif next_post is None:
                next_post = (p_idx, p_time)
                break
        if prev_post is None or next_post is None or next_post[0] <= prev_post[0]:
            continue  # sem referência dos dois lados, sem base suficiente pra julgar

        prev_idx, prev_time = prev_post
        next_idx, next_time = next_post
        frac = (word_idx - prev_idx) / (next_idx - prev_idx)
        expected = prev_time + frac * (next_time - prev_time)

        if abs(a[0] - expected) > tolerance:
            anchors[word_idx] = None
            demoted += 1

    return demoted


def _normalize_word(word: str) -> str:
    """
    Normaliza uma palavra para comparação (minúsculas, sem pontuação),
    preservando acentos - remover acentos criaria falsos positivos entre
    palavras diferentes em português (ex.: "e" vs "é").
    """
    return re.sub(r"[^\wÀ-ÿ]", "", word.lower())


_VOWEL_GROUP_RE = re.compile(r"[aeiouyáàâãäéèêëíìîïóòôõöúùûü]+", re.IGNORECASE)


def _syllable_weight(word: str, language: str = "pt") -> int:
    """
    Estimativa barata do nº de sílabas (grupos de vogais) para ponderar a
    interpolação - não precisa ser hifenização perfeita, só capturar que
    "coração" dura mais que "e". Mínimo 1.

    Números contam pelo que se CANTA, não pelo que se escreve: "20" não tem
    vogal e pesaria 1, quando "vinte" leva 2 sílabas - e "1985" leva 8, não 1.
    """
    language = word_language(word, language)
    norm = _normalize_word(word)
    spelled = " ".join(expand_numeral(norm, language))
    return max(1, len(_VOWEL_GROUP_RE.findall(spelled)))


# Cada âncora é (start, end, score, source); None = ainda sem timestamp medido.
Anchor = tuple[float, float, float, str]


def _fold_accents(word: str) -> str:
    """
    Remove acentos SÓ para a comparação fuzzy ("tá" deve casar com "está").
    O match EXATO continua preservando acentos (ver _normalize_word) - lá,
    remover acentos criaria falsos positivos em palavras de 1 letra ("e" vs
    "é"); aqui, palavras de 1 letra já ficam fora do fuzzy.
    """
    return "".join(
        c for c in unicodedata.normalize("NFD", word) if unicodedata.category(c) != "Mn"
    )


def _fuzzy_pairs(
    whisper_block: list[str],
    real_block: list[str],
    threshold: float = 0.6,
) -> list[tuple[int, int]]:
    """
    Pareamento monotônico ótimo (programação dinâmica, estilo LCS) entre dois
    blocos de palavras normalizadas, maximizando a soma das similaridades de
    caracteres acima de `threshold`. Retorna pares (idx_whisper, idx_real).

    Palavras vazias ficam de fora. Palavras de 1 caractere PARTICIPAM (ao
    contrário de versões antigas desta função): `ratio()` entre duas
    strings de tamanho 1 só pode dar 0.0 ou 1.0 - não existe "quase igual"
    degenerado aqui, então isto só recupera o caso legítimo de grafias
    diferentes pro MESMO caractere pós dobra de acento (ex.: "í" vs "i",
    que o passe de âncora exata não casa por preservar acento).
    """
    n, m = len(whisper_block), len(real_block)
    if n == 0 or m == 0 or n * m > 250_000:
        return []

    whisper_folded = [_fold_accents(w) for w in whisper_block]
    real_folded = [_fold_accents(w) for w in real_block]

    sims = [[0.0] * m for _ in range(n)]
    for i, a in enumerate(whisper_folded):
        if len(a) < 1:
            continue
        for j, b in enumerate(real_folded):
            if len(b) < 1:
                continue
            r = difflib.SequenceMatcher(None, a, b).ratio()
            if r >= threshold:
                sims[i][j] = r

    # dp[i][j] = melhor soma usando whisper_block[i:] e real_block[j:]
    dp = [[0.0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            best = max(dp[i + 1][j], dp[i][j + 1])
            if sims[i][j] > 0.0:
                best = max(best, sims[i][j] + dp[i + 1][j + 1])
            dp[i][j] = best

    pairs: list[tuple[int, int]] = []
    i = j = 0
    while i < n and j < m:
        if sims[i][j] > 0.0 and abs(dp[i][j] - (sims[i][j] + dp[i + 1][j + 1])) < 1e-9:
            pairs.append((i, j))
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            i += 1
        else:
            j += 1
    return pairs


def _whisper_token_unreliable(word: dict) -> bool:
    """
    True se o TOKEN do Whisper contém dígito.

    O vocabulário do wav2vec2 tem 46 tokens e NENHUM dígito (medido), então ao
    "alinhar" um "17" ele não casa com frame de áudio nenhum e devolve um
    timestamp lixo (o mesmo piscar de ~40 ms de f8c40a1). Uma âncora fundada
    nesse timestamp é PIOR que âncora nenhuma: entra como nossa fonte de MAIOR
    confiança (SOURCE_ANCHOR/FUZZY) com um tempo inventado, e envenena a
    interpolação e a janela do realinhamento ao redor.

    Recusar a âncora deixa a palavra cair no realinhamento (passe 3), que já
    expande o número por extenso (ver _alignment_tokens) e mede direito.

    CASO REAL medido (biblioteca gold, 1 em 8 músicas): "Joan Jett - I Love
    Rock-n-Roll", o Whisper escreveu "17" ("about seventeen"). Achado ao
    revisar o whisper-timestamped, que lista "converting numbers to words" como
    desvantagem conhecida da abordagem wav2vec. Ver issue #8.

    (Símbolos como "%"/"€" têm o mesmo problema mas são raros e não medidos -
    ficam como gap conhecido menor; por isso o gate é só dígito, não um
    "char fora do vocabulário".)
    """
    return any(c.isdigit() for c in word.get("word", ""))


def compute_anchors(
    whisper_words: list[dict],
    real_words: list[str],
) -> list[Anchor | None]:
    """
    Passes 1 e 2: âncoras exatas (SequenceMatcher) + âncoras fuzzy dentro
    dos blocos "replace", seguidas da demoção de âncoras suspeitas.

    Retorna uma lista paralela a `real_words`: (start, end, score, source)
    para palavras com timestamp medido, None para as demais.

    AQUI NÃO SE EXPANDE NÚMERO POR EXTENSO - e isso é deliberado, medido, não
    esquecimento. A tentação é óbvia (a letra diz "20", o Whisper transcreve
    "vinte", e casar os dois daria uma âncora medida de graça), mas o efeito
    real é o oposto: em "20 e poucos anos", expandir aqui derrubou as âncoras
    exatas de 166 para 100 e jogou 109 das 181 palavras +43,8 s pra frente.
    O motivo é o difflib: sem o match, "Que os meus | 20 | e poucos anos" são
    dois blocos curtos; com o match vira UM bloco de 7 tokens, e como o
    SequenceMatcher ancora a recursão no bloco mais longo, ele passou a travar
    na repetição ERRADA do refrão (a música canta o refrão mais vezes do que a
    letra o lista). Ou seja: expandir aqui não cria informação, só alonga um
    bloco ambíguo - e a ambiguidade de refrão repetido é global, sem janela que
    a contenha.

    O número é tratado onde é seguro: no realinhamento de janela (passe 3), que
    roda entre duas âncoras vizinhas e não pode fugir do lugar. Ver
    realign_gap_windows e pipeline/numerals.py.
    """
    whisper_norm = [_normalize_word(w.get("word", "")) for w in whisper_words]
    real_norm = [_normalize_word(w) for w in real_words]

    matcher = difflib.SequenceMatcher(None, whisper_norm, real_norm, autojunk=False)
    anchors: list[Anchor | None] = [None] * len(real_words)

    def _anchor_from(w: dict, source: str) -> Anchor:
        return (
            float(w.get("start", 0.0)),
            float(w.get("end", 0.0)),
            float(w.get("score", 0.0)),
            source,
        )

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            for offset in range(i2 - i1):
                w = whisper_words[i1 + offset]
                if _whisper_token_unreliable(w):
                    continue  # dígito no token -> timestamp lixo, ver função
                anchors[j1 + offset] = _anchor_from(w, SOURCE_ANCHOR)
        elif tag == "replace":
            # O Whisper OUVIU algo neste trecho, só grafou diferente - se a
            # grafia for parecida, o evento acústico é o mesmo e o timestamp
            # medido vale ("cara" ouvido onde a letra diz "casa").
            for bi, bj in _fuzzy_pairs(whisper_norm[i1:i2], real_norm[j1:j2]):
                w = whisper_words[i1 + bi]
                if _whisper_token_unreliable(w):
                    continue
                anchors[j1 + bj] = _anchor_from(w, SOURCE_FUZZY)

    _demote_suspicious_anchors(anchors, real_norm)
    return anchors


def _demote_suspicious_anchors(
    anchors: list[Anchor | None],
    real_norm: list[str],
    min_isolation_gap: int = 3,
    score_floor: float = 0.3,
) -> None:
    """
    Demove (vira None) âncoras EXATAS de palavras muito curtas (<= 2 chars)
    que estão isoladas no meio de um gap grande E têm score fonético baixo:
    um "e"/"de" casado sozinho dentro de um trecho que o Whisper inteiro
    errou tem boa chance de ser a ocorrência errada, e uma âncora errada
    envenena a interpolação E parte a janela do realinhamento acústico no
    lugar errado. Sem ela, o passe de realinhamento mede o trecho inteiro
    de uma vez.

    O gate de `score` (adicionado depois do bug real da palavra "Y" ficar
    "grudada" perto da âncora anterior em vez do timestamp medido correto)
    evita jogar fora uma âncora isolada mas CONFIANTE - só demove quando a
    isolação E a baixa confiança concordam que o match é suspeito.
    """
    n = len(anchors)
    for j in range(n):
        a = anchors[j]
        if a is None or a[3] != SOURCE_ANCHOR or len(real_norm[j]) > 2:
            continue
        if a[2] >= score_floor:
            continue  # medido com confiança - não é o padrão de match "grudado" que isto existe pra pegar
        if (j > 0 and anchors[j - 1] is not None) or (j + 1 < n and anchors[j + 1] is not None):
            continue  # não está isolada
        # tamanho do gap ao redor (vizinhos None contíguos de cada lado)
        before = 0
        k = j - 1
        while k >= 0 and anchors[k] is None:
            before += 1
            k -= 1
        after = 0
        k = j + 1
        while k < n and anchors[k] is None:
            after += 1
            k += 1
        if before >= min_isolation_gap and after >= min_isolation_gap:
            anchors[j] = None


def timings_from_anchors(
    anchors: list[Anchor | None],
    real_words: list[str],
    language: str = "pt",
    audio_end: float | None = None,
) -> list[WordTiming]:
    """
    Passe 4 (fallback final): converte âncoras em WordTiming, interpolando
    as palavras sem âncora entre as âncoras vizinhas com peso proporcional
    ao nº estimado de sílabas. Processa gap a gap (não palavra a palavra).

    `audio_end` (segundos) limita o encadeamento pra frente ao fim da música.
    Sem ele o comportamento é o antigo - útil pros testes puros, mas quem
    tiver o áudio à mão deve passar: ver o caso "Supergrass - Alright" no
    comentário lá embaixo.
    """
    n = len(real_words)
    results: list[WordTiming | None] = [None] * n

    for idx in range(n):
        a = anchors[idx]
        if a is not None:
            start, end, score, source = a
            results[idx] = WordTiming(
                word=real_words[idx], start=start, end=end,
                score=score, anchored=True, source=source,
            )

    # processa cada run contígua de índices sem âncora
    idx = 0
    while idx < n:
        if results[idx] is not None:
            idx += 1
            continue
        run_start = idx
        while idx < n and results[idx] is None:
            idx += 1
        run = list(range(run_start, idx))

        prev_idx = run_start - 1  # ancorado ou -1
        next_idx = idx            # ancorado ou n

        weights = [_syllable_weight(real_words[k], language) for k in run]

        if prev_idx >= 0 and next_idx < n:
            prev_end = anchors[prev_idx][1]
            next_start = anchors[next_idx][0]
            span = max(0.05 * (len(run) + 1), next_start - prev_end)
            # reserva uma "respiração" média antes da âncora seguinte, para
            # não colar a última palavra interpolada na próxima medida
            breath = sum(weights) / len(weights)
            total = sum(weights) + breath
            t = prev_end
            for k, w in zip(run, weights):
                dur = span * w / total
                results[k] = WordTiming(
                    word=real_words[k], start=t, end=t + dur,
                    score=0.0, anchored=False, source=SOURCE_INTERPOLATED,
                )
                t += dur
        elif prev_idx >= 0:
            # fim da música sem âncora seguinte: encadeia para frente a
            # partir da última âncora, ~0.15s por sílaba.
            #
            # O encadeamento é limitado pelo FIM DO ÁUDIO quando ele é
            # conhecido. Sem isso a corrente vaza pra fora da música: no caso
            # real "Supergrass - Alright" (medido no harness), o Whisper
            # transcreveu tão mal ("eat blond tea" no lugar de "keep our
            # teeth") que só a última frase virou âncora - e as 163 palavras
            # seguintes foram encadeadas até 207,6s num áudio de 199s. Nota
            # depois do fim da música é lixo objetivo: o jogo mostra nota sem
            # ter o que cantar. Quando não cabe, comprime pra caber - continua
            # sendo estimativa ruim (é interpolação), mas ao menos DENTRO da
            # música.
            t = anchors[prev_idx][1]
            durs = [min(0.8, max(0.2, 0.15 * w)) for w in weights]
            if audio_end is not None:
                sobra = audio_end - t
                preciso = sum(durs)
                if preciso > sobra > 0:
                    fator = sobra / preciso
                    durs = [d * fator for d in durs]
            for k, dur in zip(run, durs):
                results[k] = WordTiming(
                    word=real_words[k], start=t, end=t + dur,
                    score=0.0, anchored=False, source=SOURCE_INTERPOLATED,
                )
                t += dur
        elif next_idx < n:
            # início da música sem âncora anterior: encadeia para trás,
            # terminando na primeira âncora
            t = anchors[next_idx][0]
            for k, w in zip(reversed(run), reversed(weights)):
                dur = min(0.8, max(0.2, 0.15 * w))
                start = max(0.0, t - dur)
                results[k] = WordTiming(
                    word=real_words[k], start=start, end=t,
                    score=0.0, anchored=False, source=SOURCE_INTERPOLATED,
                )
                t = start
        else:
            # nenhuma âncora em toda a música - não deveria acontecer (o
            # realinhamento de janela cobre esse caso antes), evita crash.
            # Mesmo limite do caso acima: não vazar pra fora do áudio.
            t = 0.0
            durs = [min(0.8, max(0.2, 0.15 * w)) for w in weights]
            if audio_end is not None and sum(durs) > audio_end > 0:
                fator = audio_end / sum(durs)
                durs = [d * fator for d in durs]
            for k, dur in zip(run, durs):
                results[k] = WordTiming(
                    word=real_words[k], start=t, end=t + dur,
                    score=0.0, anchored=False, source=SOURCE_INTERPOLATED,
                )
                t += dur

    return results  # type: ignore[return-value]


def anchor_and_interpolate(
    whisper_words: list[dict],
    real_words: list[str],
    language: str = "pt",
) -> list[WordTiming]:
    """
    Estratégia completa SEM o passe acústico de janela (passes 1, 2 e 4).
    Mantida como função pura (testável sem GPU); o realinhamento acústico
    (passe 3) é aplicado por cima em align_lyrics_to_audio.
    """
    anchors = compute_anchors(whisper_words, real_words)
    return timings_from_anchors(anchors, real_words, language)


def _trim_silence_bounds(
    audio,
    win_start_sample: int,
    win_end_sample: int,
    sample_rate: int = 16000,
    energy_threshold: float = 0.01,
    frame_ms: float = 20.0,
) -> tuple[int, int]:
    """
    Aperta [win_start_sample, win_end_sample) pros limites reais de energia
    vocal (RMS por quadro de `frame_ms`), descartando silêncio/pausa nas
    pontas antes de mandar a janela pro forced alignment (whisperx.align).

    Por quê: uma palavra curta e isolada (ex.: "Y") cercada de silêncio real
    antes dela faz o CTC "espalhar" a palavra em direção ao início da
    janela em vez do início real do canto - a janela cheia de silêncio não
    dá ao alinhador nenhum sinal de ONDE dentro dela o áudio realmente
    começa. Aparar o silêncio resolve isso sem mudar a lógica do alinhador.

    Nunca devolve uma janela vazia/inválida: sem nenhum quadro acima do
    threshold, devolve os limites originais inalterados (ex.: janela sem
    áudio vocal nenhum - deixa o resto do pipeline lidar com isso como já
    fazia antes desta função existir).
    """
    frame_len = max(1, int(sample_rate * frame_ms / 1000))
    segment = audio[win_start_sample:win_end_sample]
    if segment.size < frame_len:
        return win_start_sample, win_end_sample

    n_frames = segment.size // frame_len
    frames = segment[: n_frames * frame_len].reshape(n_frames, frame_len)
    rms = np.sqrt(np.mean(frames.astype(np.float64) ** 2, axis=1))
    voiced = np.where(rms >= energy_threshold)[0]

    if voiced.size == 0:
        return win_start_sample, win_end_sample

    # 1 quadro de folga antes do ataque detectado, pra nunca cortar em cima
    # do próprio começo do som (ataque de consoante costuma ter energia
    # menor que a vogal que segue, mas ainda faz parte da palavra).
    first = max(0, int(voiced[0]) - 1)
    last = int(voiced[-1]) + 1

    new_start = win_start_sample + first * frame_len
    new_end = min(win_end_sample, win_start_sample + last * frame_len)
    return new_start, new_end


def _alignment_tokens(word: str, language: str) -> list[str]:
    """
    Tokens que representam `word` para o forced alignment: os números viram
    extenso ("20" -> ["vinte"]), o resto passa intacto (com a pontuação
    original - o whisperx já a descarta sozinho).
    """
    language = word_language(word, language)
    norm = _normalize_word(word)
    pieces = expand_numeral(norm, language)
    return pieces if pieces != [norm] else [word]


def _collapse_expanded_words(
    raw_out: list[dict],
    origin: list[int],
    n_words: int,
) -> list[dict] | None:
    """
    Junta os tokens expandidos de volta em uma medida por palavra do usuário:
    a palavra começa no primeiro token e termina no último ("mil novecentos e
    oitenta e cinco" -> um único intervalo para "1985").

    Devolve None se algum token ficou sem timestamp - aí a run inteira volta
    pra interpolação, que é o comportamento seguro já existente.
    """
    grouped: list[dict | None] = [None] * n_words
    for w, pos in zip(raw_out, origin):
        ws, we = w.get("start"), w.get("end")
        if ws is None or we is None:
            return None
        cur = grouped[pos]
        if cur is None:
            grouped[pos] = dict(w)
        else:
            cur["start"] = min(float(cur["start"]), float(ws))
            cur["end"] = max(float(cur["end"]), float(we))
            cur["score"] = min(float(cur.get("score", 0.0)), float(w.get("score", 0.0)))
    if any(g is None for g in grouped):
        return None
    return grouped  # type: ignore[return-value]


def realign_gap_windows(
    timings: list[WordTiming],
    align_model,
    align_metadata: dict,
    audio,
    device: str,
    language: str = "pt",
) -> int:
    """
    Passe 3: para cada run contígua de palavras INTERPOLADAS, roda
    whisperx.align() na janela de áudio entre as palavras medidas vizinhas,
    com o texto real que falta - forced alignment de verdade, localizado.
    Muta `timings` in-place; retorna quantas palavras foram promovidas a
    SOURCE_REALIGN.

    Janela = [fim da última palavra MEDIDA antes da run, início da primeira
    palavra MEDIDA depois]. Sem vizinho medido, usa o começo/fim do áudio -
    o que cobre inclusive o caso extremo de música inteira sem âncora
    (vira um forced alignment global).
    """
    import whisperx  # import local: função só roda no caminho com GPU/modelo

    sample_rate = 16000  # whisperx.audio.SAMPLE_RATE
    audio_duration = float(len(audio)) / sample_rate

    n = len(timings)
    promoted = 0
    idx = 0
    while idx < n:
        if timings[idx].source != SOURCE_INTERPOLATED:
            idx += 1
            continue
        run_start = idx
        while idx < n and timings[idx].source == SOURCE_INTERPOLATED:
            idx += 1
        run = list(range(run_start, idx))

        win_start = timings[run_start - 1].end if run_start > 0 else 0.0
        win_end = timings[idx].start if idx < n else audio_duration
        win_start = max(0.0, min(win_start, audio_duration))
        win_end = max(0.0, min(win_end, audio_duration))

        # aperta a janela pro trecho com energia vocal de verdade antes de
        # mandar pro CTC - evita que silêncio nas pontas (pausa antes de
        # uma palavra curta isolada) empurre o resultado pro início/fim da
        # janela em vez do início real do canto.
        win_start_sample, win_end_sample = _trim_silence_bounds(
            audio, int(win_start * sample_rate), int(win_end * sample_rate), sample_rate
        )
        win_start = win_start_sample / sample_rate
        win_end = win_end_sample / sample_rate

        # Texto para o CTC com os números POR EXTENSO: o vocabulário do
        # wav2vec2 não tem dígito nenhum, então mandar "20" não casa com frame
        # de áudio algum e o alinhamento colapsa a palavra num piscar de ~40 ms
        # (medido em "20 e poucos anos": nota 260 ms atrasada e 6,5x curta).
        # `origin` devolve cada token à palavra do usuário que o gerou.
        cmp_tokens: list[str] = []
        origin: list[int] = []
        for pos, k in enumerate(run):
            for piece in _alignment_tokens(timings[k].word, language):
                cmp_tokens.append(piece)
                origin.append(pos)

        # janela precisa de espaço mínimo para o CTC ter o que medir
        # (conta os tokens expandidos - "1985" ocupa bem mais que uma palavra)
        if win_end - win_start < 0.10 + 0.08 * len(cmp_tokens):
            continue

        segment = {
            "start": win_start,
            "end": win_end,
            "text": " ".join(cmp_tokens),
        }
        try:
            result = whisperx.align(
                [segment], align_model, align_metadata, audio, device,
                interpolate_method="nearest", return_char_alignments=False,
            )
        except Exception:
            continue  # janela problemática não pode derrubar a pipeline

        raw_out = [w for seg in result.get("segments", []) for w in seg.get("words", [])]
        if len(raw_out) != len(cmp_tokens):
            continue  # mapeamento ambíguo - fica com a interpolação

        words_out = _collapse_expanded_words(raw_out, origin, len(run))
        if words_out is None:
            continue

        # valida antes de aplicar: timestamps presentes, dentro da janela
        # (com folga) e monotônicos
        new_times: list[tuple[float, float, float]] = []
        ok = True
        last_start = win_start - 0.001
        for w in words_out:
            ws, we = w.get("start"), w.get("end")
            if ws is None or we is None:
                ok = False
                break
            ws, we = float(ws), float(we)
            if ws < win_start - 0.5 or we > win_end + 0.5 or ws < last_start:
                ok = False
                break
            last_start = ws
            new_times.append((ws, max(we, ws + 0.02), float(w.get("score", 0.0))))
        if not ok:
            continue

        for k, (ws, we, score) in zip(run, new_times):
            timings[k].start = ws
            timings[k].end = we
            timings[k].score = score
            timings[k].anchored = True
            timings[k].source = SOURCE_REALIGN
            promoted += 1

    return promoted


# Realinhamento SEM âncora não é medida. Com quase nenhuma palavra casada na
# transcrição livre, o passe 3 (realign_gap_windows) vira um forced alignment
# global numa janela só, e o CTC espreme a letra inteira no trecho com
# energia: as palavras saem "realign", nenhuma "interpolated", e quem compara
# alinhamentos pela contagem de interpoladas (resgates 4b/4d/4c, arbitragem
# com o CTC) escolhe o colapso. Medido (03/12/2026, G2): Blood On The Dance
# Floor com Roformer de vocais, 4b no lead quase mudo -> 376 realign + 1
# âncora, 0 interpoladas, 377 palavras em 57 s, w_1s 0,74 -> 0,02; Manu Chao
# Clandestino (Roformer karaoke) 100% realign -> w_1s 0. Nos 456 alinhamentos
# Whisper em cache só esses dois ficam abaixo de 5% de âncoras; o próximo
# tem 10,8% (Supergrass, que já falha por interpolação).
MIN_ANCHORED_FRAC = 0.05


def unmeasured_count(timings: list) -> int:
    """
    Palavras sem medida confiável, para COMPARAR alinhamentos do Whisper:
    as interpoladas e, quando menos de MIN_ANCHORED_FRAC das palavras foi
    ancorada (anchor/fuzzy/lrc), também as realinhadas. Aceita WordTiming
    ou dict (cache do harness).
    """
    src = [w.get("source") if isinstance(w, dict) else w.source for w in timings]
    unmeasured = src.count(SOURCE_INTERPOLATED)
    anchored = sum(s in (SOURCE_ANCHOR, SOURCE_FUZZY, SOURCE_LRC) for s in src)
    if anchored < MIN_ANCHORED_FRAC * len(src):
        unmeasured += src.count(SOURCE_REALIGN)
    return unmeasured


def alignment_stats(timings: list[WordTiming]) -> dict:
    """Resumo por fonte + maiores runs ainda interpoladas (diagnóstico)."""
    counts = {s: 0 for s in (SOURCE_ANCHOR, SOURCE_FUZZY, SOURCE_REALIGN, SOURCE_LRC,
                             SOURCE_INTERPOLATED, SOURCE_CTC, SOURCE_CTC_LOW)}
    for t in timings:
        counts[t.source] = counts.get(t.source, 0) + 1

    runs: list[int] = []
    cur = 0
    for t in timings:
        if t.source == SOURCE_INTERPOLATED:
            cur += 1
        elif cur:
            runs.append(cur)
            cur = 0
    if cur:
        runs.append(cur)
    runs.sort(reverse=True)

    return {"total": len(timings), "by_source": counts, "interpolated_runs": runs[:5]}


# Caches de modelo em nível de módulo: num processo de vida longa (server.py),
# os modelos pesados do WhisperX (Whisper + wav2vec2) são carregados UMA vez e
# reusados nas músicas seguintes - é daqui que vem o ganho de "modelos quentes"
# da fila. Num run avulso (python main.py) o processo morre no fim e o cache
# simplesmente não chega a ser reaproveitado - sem prejuízo. Os modelos são
# stateless entre chamadas (transcribe/align não guardam estado da música
# anterior), então cachear é seguro.
_WHISPER_CACHE: dict = {}

# Passado SEMPRE no `.transcribe()`. Sem ele, a 2ª música da fila num idioma
# diferente da 1ª morre com "ValueError: '50359' is not a valid task": ao
# trocar de idioma, o whisperx 3.8.7rc1 reconstrói o tokenizer com
# `task = task or self.tokenizer.task`, só que o `.task` do tokenizer do
# faster-whisper é o ID do token (50359), não a string "transcribe".
# Reproduzido 30/09/2026 (modelo cacheado: en ok, sv falha; carga nova em sv
# ok) - pegou as 3 músicas suecas de um lote do harness depois de 5 em inglês.
WHISPER_TASK = "transcribe"
_ALIGN_CACHE: dict = {}


def _get_whisper_model(size: str, device: str, compute_type: str, language: str | None = None,
                       vad_options: dict | None = None):
    """
    `language` só afeta o PRIMEIRO load (silencia o log "No language
    specified..." do whisperx, que confundiu um usuário a achar que o idioma
    escolhido estava sendo ignorado - issue #9). NÃO entra na chave do cache:
    trocar de idioma entre músicas da MESMA fila não recarrega o modelo (caro,
    ~GB) - o `.transcribe(..., language=...)` de cada chamada já reconstrói o
    tokenizer sozinho quando o idioma muda (whisperx/asr.py, FasterWhisperPipeline.transcribe).
    MAS só se a chamada passar `task="transcribe"` explícito - ver
    WHISPER_TASK logo abaixo.

    `vad_options` (onset/offset da detecção de voz do pyannote) É DIFERENTE:
    fica gravado no objeto da pipeline em `load_model()` e o `.transcribe()`
    NÃO tem como sobrescrever por chamada (ao contrário do idioma) - por isso
    ENTRA na chave do cache, senão um pedido de VAD sensível devolveria o
    modelo já cacheado com o VAD default de outra chamada.
    """
    import whisperx
    vad_key = tuple(sorted(vad_options.items())) if vad_options else None
    key = (size, device, compute_type, vad_key)
    if key not in _WHISPER_CACHE:
        _WHISPER_CACHE[key] = whisperx.load_model(size, device, compute_type=compute_type,
                                                  language=language, vad_options=vad_options)
    return _WHISPER_CACHE[key]


def _get_align_model(language: str, device: str):
    import whisperx
    key = (language, device)
    if key not in _ALIGN_CACHE:
        _ALIGN_CACHE[key] = whisperx.load_align_model(language_code=language, device=device)
    return _ALIGN_CACHE[key]


def transcribe_words(
    audio,
    language: str,
    device: str = "cuda",
    whisper_model_size: str = "medium",
    vad_options: dict | None = None,
    whisper_device: str | None = None,
) -> list[dict]:
    """
    Passos 1-2 da estratégia: transcrição LIVRE do Whisper + alinhamento
    wav2vec2 da própria transcrição. Devolve as palavras do Whisper com
    timestamps ({"word", "start", "end", "score"}), ainda sem letra real.
    """
    import whisperx

    # Transcrição e alinhamento podem ir para devices diferentes: o Whisper
    # roda no CTranslate2, o alinhamento no torch (ver resolve_whisper_device
    # em main.py - GPU AMD/ROCm). Sem `whisper_device`, os dois usam `device`.
    whisper_device = whisper_device or device

    # float16 é ótimo na GPU (RTX 4060), mas o faster-whisper NÃO suporta
    # float16 na CPU - lá o correto é int8. (Na GPU, use "int8" se faltar VRAM.)
    compute_type = "float16" if whisper_device == "cuda" else "int8"

    # 1) Transcrição LIVRE (sem substituir nada) - queremos saber o que o
    #    Whisper de fato reconheceu no áudio, com timestamps de alta
    #    confiança para o que ele acertar.
    whisper_model = _get_whisper_model(whisper_model_size, whisper_device, compute_type, language, vad_options)
    transcription = whisper_model.transcribe(audio, language=language, task=WHISPER_TASK)

    # 2) Alinha a transcrição PRÓPRIA do Whisper (não a letra real) - dá
    #    timestamps precisos para tudo que foi efetivamente reconhecido.
    align_model, metadata = _get_align_model(language, device)
    aligned = whisperx.align(
        transcription["segments"], align_model, metadata, audio, device, return_char_alignments=False
    )

    whisper_words: list[dict] = []
    for seg in aligned["segments"]:
        for w in seg.get("words", []):
            whisper_words.append(w)
    return whisper_words


def align_lyrics_to_audio(
    vocals_wav: Path,
    lyrics_path: Path,
    language: str = "pt",
    device: str = "cuda",
    whisper_model_size: str = "medium",
    realign_gaps: bool = True,
    synced_lyrics_path: Path | None = None,
    vad_options: dict | None = None,
    whisper_device: str | None = None,
    strict_lrc: bool = False,
) -> list[WordTiming]:
    """
    Retorna uma lista de WordTiming na ordem da letra fornecida, usando a
    estratégia de 4 passes (ver docstring do módulo).

    Se `synced_lyrics_path` apontar para uma letra sincronizada .lrc (vinda do
    LRCLIB), os tempos de início de cada linha são semeados como âncoras nos
    vãos que o Whisper não mediu - encurta a interpolação e dá limites melhores
    ao realinhamento acústico.

    `vad_options` (ex.: `{"vad_onset": 0.3, "vad_offset": 0.2}`) deixa a
    detecção de voz do pyannote mais sensível que o default do whisperx
    (0.5/0.363) - útil pra vocal baixo/breathy que o VAD marca como "sem
    fala". MEDIDO (30/07/2026, 51 charts de terceiros na gold): NÃO é seguro
    como default global (empate no agregado, mas piora música que já estava
    boa - onset de 87,3→88,3ms, mas com casos individuais bem piores). Use só
    como resgate condicional (ver Etapa 4d em main.py), nunca como padrão.
    """
    import whisperx

    audio = whisperx.load_audio(str(vocals_wav))
    whisper_words = transcribe_words(
        audio, language, device, whisper_model_size, vad_options, whisper_device
    )
    align_model, metadata = _get_align_model(language, device)

    # 3) Âncoras exatas + fuzzy sobre a letra real.
    real_words, line_end_flags, singer_flags = _load_lyrics_words_with_line_ends(
        lyrics_path, language
    )
    anchors = compute_anchors(whisper_words, real_words)

    # 3b) Âncoras de linha do .lrc (LRCLIB), se houver: primeiro DEMOVE
    #     âncoras já medidas que estão implausivelmente longe de onde a
    #     letra sincronizada diz que a palavra deveria estar (corta a
    #     poluição de matches espúrios ANTES dela envenenar a interpolação
    #     ao redor), depois preenche os vãos que o Whisper não mediu.
    if synced_lyrics_path is not None and Path(synced_lyrics_path).exists():
        lrc_text = Path(synced_lyrics_path).read_text(encoding="utf-8")
        lrc_lines = parse_lrc(lrc_text)
        lyric_lines = _lyric_lines_with_start_index(lyrics_path, language)
        audio_duration = float(len(audio)) / 16000  # whisperx.audio.SAMPLE_RATE
        approved = lrc_is_approved(lrc_text) or strict_lrc

        # Guarda-chuva: o LRCLIB é buscado só por artista/título (sem
        # duração), pode devolver a letra de OUTRA gravação (ao vivo, remix,
        # edição estendida) - ver lrc_duration_mismatch. Medido: 66% das
        # letras encontradas na biblioteca gold divergiam >15s na duração.
        #
        # Uma letra APROVADA pelo usuário pula essa checagem e todo o resto da
        # desconfiança: ela foi conferida de ouvido NESTA gravação (ver
        # lrc_is_approved).
        if approved:
            print(_t("align.lrc_approved"))
            # Semeia PRIMEIRO (mesma ordem do modo de baixo reconhecimento):
            # os inícios aprovados entram como verdade e passam a limitar as
            # janelas do realinhamento; a demoção depois limpa as âncoras do
            # Whisper que brigam com eles.
            seeded = seed_line_anchors(anchors, lyric_lines, lrc_lines,
                                       override_measured=True)
            if seeded:
                print(_t("align.approved_seeded", n=seeded))
            demoted = demote_anchors_conflicting_with_lrc(
                anchors, lyric_lines, lrc_lines, audio_duration=audio_duration
            )
            if demoted:
                print(_t("align.approved_demoted", n=demoted))
        elif lrc_duration_mismatch(lrc_lines, audio_duration):
            print(_t("align.lrc_mismatch"))
        else:
            # .lrc com deslocamento constante (ver estimate_lrc_offset): corrige
            # ANTES de qualquer uso - senão ele demove âncoras certas e, com
            # reconhecimento baixo, ainda passa por cima delas nos inícios.
            lrc_offset = estimate_lrc_offset(anchors, lyric_lines, lrc_lines)
            if lrc_offset is not None:
                if lrc_offset_confirmed_by_onsets(vocal_onsets(audio), lrc_lines, lrc_offset):
                    lrc_lines = shift_lrc_lines(lrc_lines, lrc_offset)
                    print(_t("align.lrc_offset", offset=lrc_offset))
                else:
                    print(_t("align.lrc_offset_rejected", offset=lrc_offset))
            # Quem manda nos inícios de linha depende de QUANTO o Whisper
            # entendeu. Com reconhecimento normal, a âncora medida é mais
            # precisa que o início de linha do .lrc e continua ganhando. Abaixo
            # do piso, as âncoras são reconhecidamente suspeitas (é a mesma
            # condição que faz o app avisar o usuário) e o .lrc - já validado
            # contra a duração do áudio logo acima - passa a ser a fonte boa.
            recall = measured_recall(anchors)
            trust_lrc = recall < LRC_OVERRIDE_RECALL_FLOOR

            if trust_lrc:
                print(_t("align.lrc_trusted", recall=100 * recall))
                # Semeia PRIMEIRO: os postes do .lrc entram como verdade, e só
                # depois a demoção limpa as âncoras do Whisper que brigam com
                # eles. Na ordem inversa, a demoção julgaria contra postes que
                # ainda não existem nos inícios de linha.
                seeded = seed_line_anchors(anchors, lyric_lines, lrc_lines,
                                           override_measured=True)
                if seeded:
                    print(_t("align.lrc_seeded_priority", n=seeded))
                demoted = demote_anchors_conflicting_with_lrc(anchors, lyric_lines, lrc_lines, audio_duration=audio_duration)
                if demoted:
                    print(_t("align.lrc_demoted", n=demoted))
            else:
                demoted = demote_anchors_conflicting_with_lrc(anchors, lyric_lines, lrc_lines, audio_duration=audio_duration)
                if demoted:
                    print(_t("align.lrc_demoted", n=demoted))

                seeded = seed_line_anchors(anchors, lyric_lines, lrc_lines)
                if seeded:
                    print(_t("align.lrc_seeded", n=seeded))

    # o fim do áudio limita o encadeamento das palavras sem âncora - sem isso
    # a interpolação vaza pra depois da música (ver timings_from_anchors)
    word_timings = timings_from_anchors(
        anchors, real_words, language, audio_end=len(audio) / 16000.0
    )

    # 4) Realinhamento acústico das janelas ainda interpoladas (reusa o
    #    modelo wav2vec2 já carregado).
    if realign_gaps:
        promoted = realign_gap_windows(
            word_timings, align_model, metadata, audio, device, language
        )
        if promoted:
            print(_t("align.realigned", n=promoted))

    for wt, is_end, singer in zip(word_timings, line_end_flags, singer_flags):
        wt.is_line_end = is_end
        wt.singer = singer

    return word_timings


def transcribe_lyrics(
    vocals_wav: Path,
    language: str = "pt",
    device: str = "cuda",
    whisper_model_size: str = "medium",
    whisper_device: str | None = None,
) -> list[str]:
    """
    Transcreve o áudio vocal diretamente em linhas de texto usando Whisper.
    Usado como fallback quando o usuário não fornece nenhuma letra oficial.
    Retorna a lista de linhas de texto transcritas.
    """
    import whisperx

    whisper_device = whisper_device or device
    compute_type = "float16" if whisper_device == "cuda" else "int8"
    audio = whisperx.load_audio(str(vocals_wav))
    whisper_model = _get_whisper_model(whisper_model_size, whisper_device, compute_type, language)
    transcription = whisper_model.transcribe(audio, language=language, task=WHISPER_TASK)

    lines: list[str] = []
    for seg in transcription.get("segments", []):
        text = seg.get("text", "").strip()
        if text:
            lines.append(text)
    return lines


# Idioma por votação (item D3; ideia do UltraSinger PR #332). O Whisper sem
# idioma olha só os primeiros 30 s, que numa música costumam ser intro.
LANG_VOTE_FRAME_S = 0.1
LANG_VOTE_WINDOW_S = 30.0
LANG_VOTE_MAX_WINDOWS = 5
LANG_VOTE_MIN_VOICED_S = 5.0
LANG_VOTE_SILENCE_DB = -30.0  # quadro com RMS abaixo do p95 - 30 dB é silêncio


def voiced_windows(audio: np.ndarray, sr: int = 16000,
                   max_windows: int | None = LANG_VOTE_MAX_WINDOWS) -> list[np.ndarray]:
    """
    Tira os quadros de 100 ms em silêncio do stem de voz, emenda o resto e
    corta em janelas de 30 s (a última só se tiver 5 s+). Com mais janelas que
    `max_windows`, pega espaçadas pela música. Menos de 5 s de canto: [].
    """
    hop = int(sr * LANG_VOTE_FRAME_S)
    n = len(audio) // hop
    if n == 0:
        return []
    frames = np.asarray(audio[: n * hop], dtype=np.float32).reshape(n, hop)
    rms = np.sqrt((frames.astype(np.float64) ** 2).mean(axis=1))
    ref = float(np.percentile(rms, 95))
    if ref <= 1e-5:
        return []
    voiced = frames[rms >= ref * 10 ** (LANG_VOTE_SILENCE_DB / 20)].reshape(-1)
    min_len = int(LANG_VOTE_MIN_VOICED_S * sr)
    if len(voiced) < min_len:
        return []
    win = int(LANG_VOTE_WINDOW_S * sr)
    chunks = [voiced[i:i + win] for i in range(0, len(voiced), win)]
    if len(chunks) > 1 and len(chunks[-1]) < min_len:
        chunks.pop()
    if max_windows and len(chunks) > max_windows:
        idx = np.linspace(0, len(chunks) - 1, max_windows).round().astype(int)
        chunks = [chunks[i] for i in idx]
    return chunks


def vote_language(window_probs: list[dict[str, float]]) -> tuple[str, float] | None:
    """Soma as probabilidades por idioma das janelas: (idioma, média) ou None."""
    if not window_probs:
        return None
    total: dict[str, float] = {}
    for probs in window_probs:
        for lang, p in probs.items():
            total[lang] = total.get(lang, 0.0) + p
    lang = max(total, key=total.get)
    return lang, total[lang] / len(window_probs)


def window_language_probs(model, chunk: np.ndarray) -> dict[str, float]:
    """Probabilidade de cada idioma numa janela (só o encoder do Whisper).
    `model` é o WhisperModel do faster-whisper (`pipeline.model` do whisperx)."""
    from whisperx.audio import N_SAMPLES, log_mel_spectrogram

    n_mels = model.feat_kwargs.get("feature_size") or 80
    seg = log_mel_spectrogram(chunk[:N_SAMPLES], n_mels=n_mels,
                              padding=max(0, N_SAMPLES - len(chunk)))
    enc = model.encode(seg)
    return {tok[2:-2]: float(p) for tok, p in model.model.detect_language(enc)[0]}


def detect_language_by_vote(
    vocals_wav: Path,
    language: str,
    device: str = "cuda",
    whisper_model_size: str = "medium",
    whisper_device: str | None = None,
) -> tuple[str, float] | None:
    """
    Idioma do stem de voz por votação (eval/lang_vote.py, 04/12: 57/57 contra
    o #LANGUAGE do gold, contra 51/57 nos primeiros 30 s). `language` só vai
    para o 1º load do modelo (o mesmo cache da transcrição; ver
    `_get_whisper_model`). None com menos de 5 s de canto.
    """
    import whisperx

    whisper_device = whisper_device or device
    compute_type = "float16" if whisper_device == "cuda" else "int8"
    windows = voiced_windows(whisperx.load_audio(str(vocals_wav)))
    if not windows:
        return None
    model = _get_whisper_model(whisper_model_size, whisper_device, compute_type, language).model
    return vote_language([window_language_probs(model, w) for w in windows])


def detect_missing_lyrics_gaps(
    word_timings: list[WordTiming],
    vocals_wav: Path,
    language: str = "pt",
    device: str = "cuda",
    whisper_model_size: str = "medium",
    lead_vocals_wav: Path | None = None,
    min_gap_s: float = 6.0,
    min_rms: float = 0.012,
    whisper_device: str | None = None,
    work_dir: Path | None = None,
) -> list[tuple[str, str, str]]:
    """
    Detecção em 2 estágios de possíveis trechos faltantes na letra:
      1º estágio (barato): busca intervalos sem palavras com duração >= min_gap_s
         e confere se há energia vocal mensurável (RMS >= min_rms) no áudio de vocais;
      2º estágio (confirmação com Whisper): confere no stem de vocal principal (se disponível)
         e roda Whisper no trecho fatiado. Se reconhecer 2 ou mais palavras, confirma voz e
         retorna aviso (inicio_fmt, fim_fmt, texto_transcrito).

    NÃO altera nem insere notas automaticamente (não corrompe letras oficiais).
    """
    import soundfile as sf
    import whisperx

    if not word_timings or not vocals_wav.exists():
        return []

    try:
        info = sf.info(str(vocals_wav))
        total_duration = info.duration
        sr = info.samplerate
    except Exception:
        return []

    candidate_gaps: list[tuple[float, float]] = []
    first_start = word_timings[0].start
    if first_start >= min_gap_s:
        candidate_gaps.append((0.0, first_start))

    for i in range(len(word_timings) - 1):
        gap = word_timings[i + 1].start - word_timings[i].end
        if gap >= min_gap_s:
            candidate_gaps.append((word_timings[i].end, word_timings[i + 1].start))

    last_end = word_timings[-1].end
    if total_duration - last_end >= min_gap_s:
        candidate_gaps.append((last_end, total_duration))

    if not candidate_gaps:
        return []

    # Estágio 1: Checagem rápida de RMS no stem de vocais
    suspicious_slices: list[tuple[float, float, float, float]] = []
    try:
        with sf.SoundFile(str(vocals_wav)) as f:
            for g_start, g_end in candidate_gaps:
                c_start = max(0.0, g_start + 0.5)
                c_end = min(total_duration, g_end - 0.5)
                if c_end - c_start < 2.0:
                    continue
                start_frame = int(c_start * sr)
                num_frames = int((c_end - c_start) * sr)
                f.seek(start_frame)
                block = f.read(num_frames)
                if block.size == 0:
                    continue
                rms = float(np.sqrt(np.mean(block ** 2)))
                if rms >= min_rms:
                    suspicious_slices.append((g_start, g_end, c_start, c_end))
    except Exception:
        return []

    if not suspicious_slices:
        return []

    # Estágio 2: Confirmação com Whisper nos trechos suspeitos
    # Usa lead_vocals_wav se fornecido (para evitar falsos positivos de backing/coro)
    audio_for_whisper = lead_vocals_wav if (lead_vocals_wav and lead_vocals_wav.exists()) else vocals_wav

    whisper_device = whisper_device or device
    compute_type = "float16" if whisper_device == "cuda" else "int8"
    whisper_model = _get_whisper_model(whisper_model_size, whisper_device, compute_type, language)

    full_audio_16k = whisperx.load_audio(str(audio_for_whisper))

    warnings: list[tuple[str, str, str]] = []
    for g_start, g_end, c_start, c_end in suspicious_slices:
        idx_start = int(c_start * 16000)
        idx_end = int(c_end * 16000)
        slice_16k = full_audio_16k[idx_start:idx_end]
        if len(slice_16k) < 16000 * 1.5:
            continue

        try:
            res = whisper_model.transcribe(slice_16k, language=language, task=WHISPER_TASK)
            snippet_words = []
            for seg in res.get("segments", []):
                txt = seg.get("text", "").strip()
                if txt:
                    snippet_words.append(txt)
            snippet_text = " ".join(snippet_words).strip()
            if len(snippet_text.split()) >= 2:
                s_min, s_sec = int(g_start // 60), int(g_start % 60)
                e_min, e_sec = int(g_end // 60), int(g_end % 60)
                warnings.append((f"{s_min}:{s_sec:02d}", f"{e_min}:{e_sec:02d}", snippet_text))
        except Exception:
            continue

    return warnings


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Etapa 4: forced alignment letra<->áudio (teste isolado)")
    parser.add_argument("--vocals", required=True, help="Arquivo .wav do vocal isolado")
    parser.add_argument("--lyrics", required=True, help="Arquivo .txt com a letra (uma linha por frase)")
    parser.add_argument("--language", default="pt")
    parser.add_argument("--device", default="cuda", choices=["cuda", "cpu"])
    parser.add_argument("--whisper_model", default="medium")
    parser.add_argument("--no-realign", action="store_true",
                        help="Desliga o passe de realinhamento acústico das janelas (para comparar)")
    parser.add_argument("--out", default="./work/align.json")
    args = parser.parse_args()

    timings = align_lyrics_to_audio(
        Path(args.vocals), Path(args.lyrics), args.language, args.device,
        args.whisper_model, realign_gaps=not args.no_realign,
    )

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps([asdict(t) for t in timings], ensure_ascii=False, indent=2), encoding="utf-8")

    stats = alignment_stats(timings)
    by = stats["by_source"]
    line_ends = sum(1 for t in timings if t.is_line_end)
    print(
        f"[OK] {stats['total']} palavras: {by[SOURCE_ANCHOR]} âncora exata, "
        f"{by[SOURCE_FUZZY]} fuzzy, {by[SOURCE_REALIGN]} realinhadas (2º passe), "
        f"{by[SOURCE_INTERPOLATED]} interpoladas; {line_ends} fins de linha. Salvo em {out_path}"
    )
    if by[SOURCE_INTERPOLATED]:
        pct = 100 * by[SOURCE_INTERPOLATED] / stats["total"]
        print(f"[INFO] {pct:.1f}% interpoladas (maiores sequências: {stats['interpolated_runs']}).")
        for t in timings:
            if t.source == SOURCE_INTERPOLATED:
                print(f"   '{t.word}' @ {t.start:.2f}s (interpolada)")
