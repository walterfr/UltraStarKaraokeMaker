# -*- coding: utf-8 -*-
"""Legenda do YouTube -> .lrc (fetch_youtube_subs). VTT sintético, texto inventado."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fetch_youtube_subs import pick_track, vtt_to_lrc

MANUAL = """WEBVTT
Kind: captions
Language: pt

1
00:00:05.000 --> 00:00:08.000
[Música]

2
00:00:10.500 --> 00:00:13.000
♪ Lanterna azul no cais &amp; sal ♪

3
00:00:13.000 --> 00:00:15.000
lá lá

4
00:00:15.000 --> 00:00:17.000
lá lá

5
00:01:02.250 --> 00:01:05.000 align:start position:0%
Barco de papel
sem vento
"""

# Formato da automática: cada cue repete a linha anterior e acrescenta a
# nova com tempo por palavra; cues de 10 ms fazem a transição.
AUTO = """WEBVTT
Kind: captions
Language: en

00:00:01.000 --> 00:00:03.000 align:start position:0%
 
pebble<00:00:01.400><c> river</c><00:00:01.800><c> glows</c>

00:00:03.000 --> 00:00:03.010 align:start position:0%
pebble river glows


00:00:03.010 --> 00:00:05.000 align:start position:0%
pebble river glows
copper<00:00:03.500><c> moon</c><00:00:04.000><c> hums</c>

00:00:05.000 --> 00:00:05.010 align:start position:0%
copper moon hums


00:00:05.010 --> 00:00:07.000 align:start position:0%
copper moon hums
[Music]
"""


def test_manual_keeps_real_repeats_and_drops_marks():
    assert vtt_to_lrc(MANUAL).splitlines() == [
        "[00:10.50]Lanterna azul no cais & sal",
        "[00:13.00]lá lá",
        "[00:15.00]lá lá",
        "[01:02.25]Barco de papel",
        "[01:02.25]sem vento",
    ]


def test_auto_rolling_captions_are_deduplicated():
    assert vtt_to_lrc(AUTO, rolling=True).splitlines() == [
        "[00:01.00]pebble river glows",
        "[00:03.01]copper moon hums",
    ]


def test_empty_or_marks_only():
    assert vtt_to_lrc("") == ""
    assert vtt_to_lrc("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n[Music]\n") == ""


def test_pick_prefers_manual_then_original_auto():
    vtt = [{"ext": "vtt", "url": "x"}]
    assert pick_track({"pt-BR": vtt}, {"pt-orig": vtt}, "pt") == ("manual", "pt-BR", vtt)
    # automática traduzida para "pt" perde para a original do vídeo
    assert pick_track({}, {"pt": vtt, "en-orig": vtt}, "pt") == ("auto", "en", vtt)
    assert pick_track({"en": vtt}, {"es": vtt}, "es") == ("auto", "es", vtt)
    assert pick_track(None, None, "pt") is None
