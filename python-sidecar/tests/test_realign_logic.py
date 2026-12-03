# -*- coding: utf-8 -*-
"""
Testes do realinhamento com âncoras manuais (pipeline/realign.py, item C6).
Sem modelo e sem GPU: emissões sintéticas (picos por quadro) no lugar do
MMS_FA. Letra inventada.
"""
import sys
import types
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipeline import realign as R  # noqa: E402

DICT = {"-": 0, "a": 1, "b": 2, "o": 3, "s": 4, "i": 5, "t": 6, "*": 7}
# bpm 300 -> 1 beat = 0,05 s; gap 0


def _song():
    n = lambda b, d, txt, **kw: {"start_beat": b, "duration_beats": d, "pitch": 0,  # noqa: E731
                                  "text": txt, "note_type": ":", "source": "ctc", "score": 0.9,
                                  "singer": 0, **kw}
    return {
        "bpm": 300.0, "gap_ms": 0, "language": "pt",
        "notes": [
            n(0, 4, "ab "), n(10, 4, "ba "),                      # linha 0: 0,0-0,7 s
            n(100, 4, "so"), n(104, 2, "~ "), n(110, 4, "os "),   # linha 1: 5,0 s (atrasada)
            n(200, 4, "it ", extra="fica"),                       # linha 2: 10,0 s
        ],
        "phrase_breaks_after_index": [1, 4],
    }


def _peaky(T, peaks):
    lp = np.full((T, len(DICT)), -10.0, dtype=np.float32)
    lp[:, 0] = -0.01
    lp[:, DICT["*"]] = 0.0
    for f, ch in peaks.items():
        lp[f] = -10.0
        lp[f, DICT[ch]] = -0.01
    return lp


def test_line_ranges_and_words_follow_the_review_convention():
    s = _song()
    assert R.line_ranges(6, [1, 4]) == [(0, 1), (2, 4), (5, 5)]
    assert R.line_ranges(6, [4, 1, 1, 5]) == [(0, 1), (2, 4), (5, 5)]  # dup/última nota
    # sílabas concatenadas, "~" não é letra, espaço fecha a palavra
    assert R.line_words(s["notes"], (2, 4)) == [("so", 0), ("os", 0)]
    notes = [{"text": "Ma"}, {"text": "ri ", "singer": 2}, {"text": " a", "singer": 1}]
    assert R.line_words(notes, (0, 2)) == [("Mari", 0), ("a", 1)]


def test_plan_region_one_anchor_uses_the_gap_up_to_the_next_line():
    r = R.plan_region(_song(), [{"line": 1, "time": 2.0}], audio_dur=12.0)
    assert (r["first_note"], r["last_note"], r["lines"]) == (2, 4, 1)
    assert r["t0"] == 2.0 and r["t_end"] == pytest.approx(10.0)
    assert r["words"] == ["so", "os"] and r["line_ends"] == [False, True]
    assert r["starts"] == [(0, 0.0)]


def test_plan_region_rejects_anchors_that_would_overlap_untouched_lines():
    s = _song()
    with pytest.raises(ValueError):  # antes do fim da linha 0 (0,7 s)
        R.plan_region(s, [{"line": 1, "time": 0.5}], 12.0)
    with pytest.raises(ValueError):  # em cima do início da linha 2 (10 s)
        R.plan_region(s, [{"line": 1, "time": 9.9}], 12.0)
    with pytest.raises(ValueError):  # ordem de linha x ordem de tempo
        R.plan_region(s, [{"line": 1, "time": 6.0}, {"line": 2, "time": 3.0}], 12.0)
    with pytest.raises(ValueError):
        R.plan_region(s, [], 12.0)


def test_align_region_keeps_each_line_inside_its_anchor_block():
    s = _song()
    r = R.plan_region(s, [{"line": 1, "time": 2.0}, {"line": 2, "time": 6.0}], audio_dur=10.0)
    assert r["starts"] == [(0, 0.0), (2, 4.0)]
    # janela [2, 10) a 0,1 s/quadro. "it" tem um eco falso dentro do bloco
    # da linha 1 (quadro 20 = 4,0 s) e o verdadeiro no bloco dela (45 = 6,5 s)
    em = _peaky(80, {5: "s", 6: "o", 10: "o", 11: "s", 20: "i", 21: "t", 45: "i", 46: "t"})
    tim = R.align_region(em, 0.1, DICT, r, "pt")
    assert [w.word for w in tim] == ["so", "os", "it"]
    assert tim[0].start == pytest.approx(2.5)   # tempos absolutos (t0 somado)
    assert tim[1].start == pytest.approx(3.0)
    assert tim[2].start == pytest.approx(6.5)
    assert [w.source for w in tim] == ["confirmed", "ctc", "confirmed"]


def test_splice_replaces_only_the_region_and_clips_into_the_next_line():
    s = _song()
    r = R.plan_region(s, [{"line": 1, "time": 2.0}], 12.0)
    new = [{"start_beat": 40, "duration_beats": 4, "pitch": 1, "text": "so ", "note_type": ":",
            "source": "confirmed", "score": 0.9, "singer": 0},
           {"start_beat": 60, "duration_beats": 500, "pitch": 1, "text": "os ", "note_type": ":",
            "source": "ctc", "score": 0.9, "singer": 0}]
    notes, breaks = R.splice(s, r, new, [1])
    assert notes[:2] == _song()["notes"][:2]
    assert notes[2]["start_beat"] == 40
    assert notes[3]["duration_beats"] == 200 - 60     # encostou no início da linha 2
    assert notes[4] == _song()["notes"][5]            # campo extra preservado
    assert breaks == [1, 3]
    assert R.line_ranges(len(notes), breaks) == [(0, 1), (2, 3), (4, 4)]


def test_splice_trims_the_previous_line_tail_that_crosses_the_first_anchor():
    # cauda de nota sustentada pelo CTC passando da âncora: encurta, não recusa
    s = _song()
    r = R.plan_region(s, [{"line": 1, "time": 0.6}], 12.0)  # "ba" vai de 0,5 a 0,7 s
    new = [{"start_beat": 12, "duration_beats": 4, "pitch": 1, "text": "so ", "note_type": ":",
            "source": "confirmed", "score": 0.9, "singer": 0}]
    notes, _ = R.splice(s, r, new, [0])
    assert notes[1]["duration_beats"] == 2 and notes[1]["start_beat"] == 10
    assert s["notes"][1]["duration_beats"] == 4  # a entrada não muda


def test_realign_song_end_to_end_without_gpu(monkeypatch, tmp_path):
    """Cola inteira (plan -> CTC -> build_notes -> splice) com o modelo e o
    áudio trocados por sintéticos; o pitch roda de verdade sobre um seno."""
    sf = pytest.importorskip("soundfile")
    pytest.importorskip("swift_f0")
    from pipeline import ctc_align

    sr = 16000
    tt = np.arange(12 * sr) / sr
    wav = tmp_path / "vocals.wav"
    sf.write(wav, (0.3 * np.sin(2 * np.pi * 220 * tt)).astype(np.float32), sr)

    monkeypatch.setitem(sys.modules, "whisperx",
                        types.SimpleNamespace(load_audio=lambda p: np.zeros(12 * sr, np.float32)))
    monkeypatch.setattr(ctc_align, "ctc_model_for", lambda lang, dev: (None, dict(DICT)))
    em = _peaky(80, {5: "s", 6: "o", 10: "o", 11: "s"})
    monkeypatch.setattr(ctc_align, "compute_emissions", lambda m, a, d: (em.copy(), 0.1))

    out = R.realign_song(_song(), [{"line": 1, "time": 2.0}], wav, "cpu")
    notes, breaks = out["notes"], out["phrase_breaks_after_index"]
    lines = R.line_ranges(len(notes), breaks)
    assert len(lines) == 3 and out["lines"] == 1
    assert notes[:2] == _song()["notes"][:2] and notes[-1] == _song()["notes"][-1]
    mid = notes[lines[1][0]:lines[1][1] + 1]
    assert mid[0]["start_beat"] == 50          # 2,5 s, não mais 5,0 s
    assert mid[0]["source"] == "confirmed"
    assert all(n["start_beat"] + n["duration_beats"] <= 200 for n in mid)
    assert "".join(n["text"] for n in mid).replace("~", "").split() == ["so", "os"]
