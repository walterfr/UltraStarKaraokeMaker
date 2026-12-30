"""
realign.py - âncora manual da revisão (item C6 do AGENTS.md).

O usuário marca o início certo de 1 ou mais linhas na tela de revisão e pede
"Realinhar com âncoras". Aqui o CTC refaz SÓ o trecho entre a primeira e a
última âncora, com cada âncora como fronteira de bloco (mesma maquinaria do
.lrc aprovado: ctc_align.lrc_blocks + align_blocks), e as notas desse trecho
são regeradas pelo build_notes (sílabas, melisma, pitch) como na geração.

Fronteiras do trecho, para nenhuma linha fora dele piorar:
  - linhas antes da 1ª âncora e depois da linha da última âncora ficam
    intocadas (inclusive edições que o usuário já fez nelas);
  - âncora k cobre as linhas [k, k+1) entre o seu tempo e o da próxima; a
    linha da ÚLTIMA âncora vai do tempo dela até o início (atual) da linha
    seguinte - é o espaço livre que existe sem mexer no que vem depois;
  - âncora que invadiria a linha anterior ou a seguinte é recusada com erro
    (melhor pedir outra âncora do que sobrepor notas em silêncio).
Uma âncora só já funciona: realinha aquela linha dentro do seu espaço.

Não separa de novo: usa a voz do pacote (repitch.resolve_package_vocal_audio:
_work/stems -> [VOC] -> o áudio do pacote, que é a mistura quando o usuário
deixou "Remover intermediários" ligado - o CTC sobre a mistura é pior, mas é
o mesmo fallback do repitch).

Uso via CLI (chamado pelo comando Tauri `realign_song`):
    python -m pipeline.realign --dir "C:/caminho/pacote"
lê <dir>/_realign_in.json = {"song": <song_data>, "anchors": [{"line", "time"}]}
e imprime UMA linha JSON {"notes", "phrase_breaks_after_index", "lines"}.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import asdict
from pathlib import Path

from .align import SOURCE_CONFIRMED
from .beatgrid import BeatGrid
from .i18n import set_ui_lang, t
from .lyric_tags import TaggedWord

MIN_LAST_BLOCK_S = 0.3  # espaço mínimo para a linha da última âncora


def line_ranges(n_notes: int, breaks: list[int]) -> list[tuple[int, int]]:
    """(1ª nota, última nota) de cada linha - o mesmo recorte de
    src/review/suspectLines.ts (lineRanges), para os índices de linha da
    revisão baterem com os daqui."""
    cuts = sorted({b for b in breaks if 0 <= b < n_notes - 1})
    out, start = [], 0
    for b in cuts:
        out.append((start, b))
        start = b + 1
    if start < n_notes:
        out.append((start, n_notes - 1))
    return out


def line_words(notes: list[dict], rng: tuple[int, int]) -> list[tuple[str, int]]:
    """(palavra, cantor) da linha a partir do texto das notas. Sílabas de uma
    palavra vêm concatenadas e o espaço marca a fronteira (convenção do
    build_notes); "~" é continuação de melisma e não é letra. O idioma da nota
    (letra com "[EN]") segue com a palavra."""
    words: list[tuple[str, int]] = []
    cur, singer, lang = "", 0, None

    def add() -> None:
        words.append((TaggedWord(cur, lang) if lang else cur, singer))

    for n in notes[rng[0]:rng[1] + 1]:
        for ch in str(n.get("text", "")).replace("~", ""):
            if ch.isspace():
                if cur:
                    add()
                cur = ""
            else:
                if not cur:
                    singer = int(n.get("singer", 0) or 0)
                    lang = n.get("lang")
                cur += ch
    if cur:
        add()
    return words


def plan_region(song: dict, anchors: list[dict], audio_dur: float) -> dict:
    """
    Valida as âncoras e devolve o trecho a realinhar: linhas [first, last],
    janela [t0, t_end) em segundos, palavras/fins de linha/cantores e os
    inícios de bloco (índice da palavra, tempo RELATIVO a t0).
    ValueError com mensagem para o usuário se as âncoras não servem.
    """
    notes = song["notes"]
    grid = BeatGrid(bpm=float(song["bpm"]))
    gap = float(song.get("gap_ms", 0) or 0)
    lines = line_ranges(len(notes), song.get("phrase_breaks_after_index", []))
    anchors = sorted({int(a["line"]): float(a["time"]) for a in anchors}.items())
    if not anchors:
        raise ValueError(t("realign.no_anchors"))
    for (la, ta), (lb, tb) in zip(anchors, anchors[1:]):
        if tb <= ta:
            raise ValueError(t("realign.out_of_order", a=la + 1, b=lb + 1))
    first, last = anchors[0][0], anchors[-1][0]
    if first < 0 or last >= len(lines):
        raise ValueError(t("realign.bad_line"))

    def sec(beat: float) -> float:
        return grid.beat_to_seconds(beat, gap)

    t0 = anchors[0][1]
    # a cauda da linha anterior pode passar da âncora (o splice encurta);
    # uma NOTA dela começando depois da âncora não
    if first > 0 and sec(notes[lines[first - 1][1]]["start_beat"]) >= t0:
        raise ValueError(t("realign.hits_prev", line=first + 1))
    t_end = sec(notes[lines[last + 1][0]]["start_beat"]) if last + 1 < len(lines) else audio_dur
    if t_end - anchors[-1][1] < MIN_LAST_BLOCK_S:
        raise ValueError(t("realign.hits_next", line=last + 1))

    words, line_ends, singers, starts = [], [], [], []
    anchor_at = dict(anchors)
    for li in range(first, last + 1):
        lw = line_words(notes, lines[li])
        if not lw:
            continue
        if li in anchor_at:
            starts.append((len(words), anchor_at[li] - t0))
        for k, (w, sg) in enumerate(lw):
            words.append(w)
            line_ends.append(k == len(lw) - 1)
            singers.append(sg)
    return {
        "first_note": lines[first][0], "last_note": lines[last][1],
        "lines": last - first + 1, "t0": t0, "t_end": t_end,
        "t0_beat": grid.seconds_to_beat(t0, gap),
        "words": words, "line_ends": line_ends, "singers": singers, "starts": starts,
    }


def anchor_blocks(n_words: int, starts: list[tuple[int, float]], dur: float):
    """
    ÚNICO ponto que traduz as âncoras em blocos do CTC. Hoje: a partição dura
    do .lrc aprovado, sem recuo no 1º bloco (a âncora é o início conferido).
    De propósito NÃO usa o ctc_align.align_anchored (folga do C3): a âncora
    manual é o usuário dizendo "a linha começa aqui", e o trecho já é cortado
    na 1ª âncora. Só religar lá se o teste no app mostrar início atrasado por
    toque impreciso (aí a folga exige recuar também o corte do trecho).
    """
    from .ctc_align import lrc_blocks
    return lrc_blocks(n_words, starts, dur, pad=0.0)


def align_region(em, frame_s: float, dictionary: dict, region: dict, language: str) -> list:
    """WordTimings do trecho (tempos ABSOLUTOS) a partir das emissões da
    janela [t0, t_end). None se o CTC não coube em bloco nenhum. A 1ª palavra
    de cada linha ancorada sai "confirmed" (some das linhas suspeitas)."""
    from .ctc_align import (
        SEP_KEY, align_blocks, attach_syllable_starts, fill_missing,
        flag_low_confidence_lines, to_word_timings, tokenize_words,
    )

    words = region["words"]
    word_tokens, _ = tokenize_words(words, dictionary, language)
    blocks = anchor_blocks(len(words), region["starts"], region["t_end"] - region["t0"])
    times, token_times = align_blocks(
        em, frame_s, blocks, word_tokens, region["line_ends"], dictionary.get("*"),
        dictionary["-"], return_tokens=True, sep_id=dictionary.get(SEP_KEY),
    )
    if all(x is None for x in times):
        return None
    timings = to_word_timings(words, region["line_ends"], region["singers"], fill_missing(times))
    attach_syllable_starts(timings, token_times, dictionary, language)
    flag_low_confidence_lines(timings)
    for i, _ in region["starts"]:
        timings[i].source = SOURCE_CONFIRMED
    t0 = region["t0"]
    for w in timings:
        w.start += t0
        w.end += t0
        if w.syllable_starts:
            w.syllable_starts = [s + t0 for s in w.syllable_starts]
    return timings


def splice(song: dict, region: dict, new_notes: list[dict],
           new_breaks: list[int]) -> tuple[list[dict], list[int]]:
    """
    Troca as notas do trecho pelas novas e refaz os índices de quebra. Nota
    nova que passaria do início da linha seguinte é encurtada até ele (a
    sustentação da última palavra não sabe dela), e a cauda da linha anterior
    que passaria da 1ª âncora é encurtada até ela.
    """
    from .build_song import fix_rounding_overlaps
    from .ultrastar_writer import Note

    notes, a, b = song["notes"], region["first_note"], region["last_note"]
    notes = [dict(n) for n in notes]  # não mexe na música de quem chamou
    for n in notes[:a]:
        if n["start_beat"] + n["duration_beats"] > region["t0_beat"]:
            n["duration_beats"] = max(1, region["t0_beat"] - n["start_beat"])
    if b + 1 < len(notes):
        nxt = notes[b + 1]["start_beat"]
        for n in new_notes:
            if n["start_beat"] + n["duration_beats"] > nxt:
                n["duration_beats"] = max(1, nxt - n["start_beat"])
    out = notes[:a] + new_notes + notes[b + 1:]
    shift = len(new_notes) - (b - a + 1)
    old = song.get("phrase_breaks_after_index", [])
    breaks = sorted(
        {x for x in old if x < a}
        | {a + x for x in new_breaks}
        | {a + len(new_notes) - 1}
        | {x + shift for x in old if x > b}
    )
    # o arredondamento segundos->beat na emenda pode encostar 1 beat; mesma
    # correção da geração, só que sobre os dicts (sem perder campo nenhum)
    objs = [Note(**{k: n[k] for k in Note.__dataclass_fields__ if k in n}) for n in out]
    fix_rounding_overlaps(objs)
    for n, o in zip(out, objs):
        n["start_beat"], n["duration_beats"] = o.start_beat, o.duration_beats
    return out, breaks


def realign_song(song: dict, anchors: list[dict], vocals_path: Path, device: str) -> dict:
    """Cola das partes acima com o modelo e o áudio de verdade (GPU/CPU)."""
    import whisperx

    from .build_song import build_notes
    from .ctc_align import SAMPLE_RATE, STAR_LOGP, compute_emissions, ctc_model_for
    from .pitch import PitchExtractor

    language = song.get("language") or "pt"
    audio = whisperx.load_audio(str(vocals_path))
    region = plan_region(song, anchors, len(audio) / SAMPLE_RATE)
    if not region["words"]:
        raise ValueError(t("realign.no_words"))
    model, dictionary = ctc_model_for(language, device)
    clip = audio[int(region["t0"] * SAMPLE_RATE):int(region["t_end"] * SAMPLE_RATE)]
    em, frame_s = compute_emissions(model, clip, device)
    em[:, dictionary["*"]] = STAR_LOGP
    timings = align_region(em, frame_s, dictionary, region, language)
    if timings is None:
        raise ValueError(t("realign.failed"))

    grid = BeatGrid(bpm=float(song["bpm"]))
    notes, breaks = build_notes(timings, vocals_path, grid, int(song.get("gap_ms", 0) or 0),
                                PitchExtractor(), language=language)
    out, out_breaks = splice(song, region, [asdict(n) for n in notes], breaks)
    return {"notes": out, "phrase_breaks_after_index": out_breaks, "lines": region["lines"]}


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    set_ui_lang(os.environ.get("USKMAKER_LANG"))
    parser = argparse.ArgumentParser(description="Realinha um trecho do pacote entre âncoras manuais")
    parser.add_argument("--dir", required=True, help="Diretório do pacote")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    args = parser.parse_args()

    out_dir = Path(args.dir)
    payload = json.loads((out_dir / "_realign_in.json").read_text(encoding="utf-8"))
    song = payload["song"]

    from .proc_utils import ensure_ffmpeg_on_path
    from .repitch import resolve_package_vocal_audio
    import main as app_main  # resolve_device: mesmas regras de GPU da geração

    ensure_ffmpeg_on_path()
    vocals = resolve_package_vocal_audio(out_dir, song)
    if vocals is None:
        print(t("realign.no_audio", path=out_dir), file=sys.stderr)
        return 1
    try:
        result = realign_song(song, payload["anchors"], vocals, app_main.resolve_device(args.device))
    except ValueError as e:
        print(str(e), file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
