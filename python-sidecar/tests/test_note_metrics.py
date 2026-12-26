# -*- coding: utf-8 -*-
"""note_metrics (J3): F1 de sílaba/nota/quadro com notas sintéticas."""
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_ROOT / "eval"))

import note_metrics  # noqa: E402
from note_metrics import note_scores  # noqa: E402

GOLD = [(1.0, 1.5, 0, "la ", "normal"), (2.0, 2.5, 4, "li", "normal"),
        (2.5, 3.0, 5, "~", "normal"), (4.0, 4.5, 7, "lo ", "golden")]


def test_identical_is_perfect():
    s = note_scores(GOLD, GOLD)
    for k in ("syllable_f1", "onset_f1", "note_f1", "note_f1_abs", "note_f1_off",
              "frame_f1", "pitch_exact", "pitch_exact_abs"):
        assert s[k] == 1.0, k


def test_octave_off_counts_only_in_abs():
    # o jogo compara módulo 12: uma oitava acima ainda acerta
    hyp = [(s, e, p + 12, t, k) for s, e, p, t, k in GOLD]
    s = note_scores(hyp, GOLD)
    assert s["note_f1"] == 1.0 and s["pitch_exact"] == 1.0 and s["frame_f1"] == 1.0
    assert s["note_f1_abs"] == 0.0 and s["pitch_exact_abs"] == 0.0


def test_onset_tolerance_is_100ms():
    hyp = [(s + 0.09, e, p, t, k) for s, e, p, t, k in GOLD]
    assert note_scores(hyp, GOLD)["note_f1"] == 1.0
    hyp = [(s + 0.15, e, p, t, k) for s, e, p, t, k in GOLD]
    s = note_scores(hyp, GOLD)
    assert s["note_f1"] == 0.0 and s["syllable_f1"] == 0.0
    assert 0.8 < s["frame_f1"] < 1.0  # o tempo de nota quase todo ainda bate


def test_wrong_pitch_keeps_onset_and_syllable():
    hyp = [(s, e, p + 1, t, k) for s, e, p, t, k in GOLD]
    s = note_scores(hyp, GOLD)
    assert s["onset_f1"] == 1.0 and s["syllable_f1"] == 1.0
    assert s["note_f1"] == 0.0 and s["frame_f1"] == 0.0 and s["pitch_exact"] == 0.0


def test_offset_tolerance_and_extra_notes():
    # fim 300 ms depois: passa no note_f1, falha no note_f1_off
    hyp = [(s, e + 0.3, p, t, k) for s, e, p, t, k in GOLD]
    s = note_scores(hyp, GOLD)
    assert s["note_f1"] == 1.0 and s["note_f1_off"] == 0.0
    # 4 notas certas + 4 a mais: P = 0,5, R = 1, F1 = 2/3
    extra = GOLD + [(s + 10, e + 10, p, t, k) for s, e, p, t, k in GOLD]
    assert note_scores(extra, GOLD)["note_f1"] == round(2 / 3, 3)


def test_syllables_skip_holds_and_count_freestyle():
    # sem o "~": sílabas iguais, nota a menos; "F" do app conta como sílaba
    hyp = [n for n in GOLD if n[3] != "~"]
    hyp[0] = hyp[0][:4] + ("freestyle",)
    s = note_scores(hyp, GOLD)
    assert s["syllable_f1"] == 1.0
    assert s["note_f1"] == round(2 * 2 / (4 + 2), 3)


def test_one_to_one_matching():
    # duas notas nossas no mesmo início: só uma casa
    hyp = [GOLD[0], GOLD[0]]
    assert note_scores(hyp, GOLD[:1])["note_f1"] == round(2 / 3, 3)


def test_empty():
    s = note_scores([], GOLD)
    assert s["note_f1"] == 0.0 and s["frame_f1"] == 0.0 and s["pitch_exact"] == 0.0


def test_chart_notes_from_parsed_chart():
    import usdx_parse
    chart = usdx_parse.parse("#BPM:300\n#GAP:1000\n: 0 2 3 la\nF 4 2 0  li\nE\n")
    ns = note_metrics.chart_notes(chart)
    assert ns[0] == (1.0, 1.1, 3, "la", "normal")
    assert ns[1][4] == "freestyle"


def test_rap_only_gold_has_no_pitch_metrics():
    rap = [(s, e, p, t, "rap") for s, e, p, t, _ in GOLD]
    s = note_scores(GOLD, rap)
    assert s["note_f1"] is None and s["frame_f1"] is None and s["pitch_exact"] is None
    assert s["syllable_f1"] == 1.0
