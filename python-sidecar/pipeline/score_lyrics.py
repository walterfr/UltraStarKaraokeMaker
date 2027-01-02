"""
score_lyrics.py - the words under the notes of a score, as lines to sing.

A score has only syllables. The lines are cut where the singer breathes: at a
rest or a punctuation mark, and before a capital letter. Every verse is
followed by the refrain, as it is sung.

USAGE (one JSON on stdout: {"title", "author", "lyrics"} or {"error"}):
    python -m pipeline.score_lyrics --file SCORE.musicxml
"""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import re
import sys
import traceback
from pathlib import Path

from .i18n import set_ui_lang, t
from .musicxml import REFRAIN, Score, ScoreError, ScoreNote, Section, read_score

REST = 0.45  # quarter notes of silence that end a phrase
MIN_PHRASE_NOTES = 4
MAX_WORDS = 10  # two short phrases become one line up to this length


def _lead(section: Section) -> list[ScoreNote]:
    """The voice with the most words."""
    return max(section.notes.values(), key=lambda ns: sum(any(n.lyrics.values()) for n in ns))


def _lines(section: Section, stanza: int) -> list[str]:
    notes = _lead(section)
    pieces: list[tuple[str, bool]] = []  # (text, a rest follows)
    text, size, silent = "", 0, 0.0
    for i, n in enumerate(notes):
        text += n.lyrics.get(stanza, "")
        size += 1
        after = notes[i + 1] if i + 1 < len(notes) else None
        silent = after.start - (n.start + n.length) if after else 1.0
        going_on = after is not None and any(after.lyrics.values()) is False  # the syllable is still sung
        word_ends = text.endswith(" ")
        stop = silent >= REST or bool(re.search(r"[,.;:!?…]\W*$", text))
        if after is None or (stop and word_ends and not going_on and size >= MIN_PHRASE_NOTES):
            if text.strip():
                pieces.append((text.strip(), silent >= REST))
            text, size = "", 0

    out: list[str] = []
    open_line = False
    for piece, rest in pieces:
        words = len(piece.split())
        new = piece[:1].isupper() and out and len(out[-1].split()) >= 4
        if open_line and not new and len(out[-1].split()) + words <= MAX_WORDS:
            out[-1] += " " + piece
        else:
            out.append(piece)
        open_line = not rest
    return out


def lyrics_of(score: Score) -> str:
    """Verses and refrain in singing order, with an empty line between them."""
    verses: list[list[str]] = []
    refrain: list[str] = []
    for s in score.sections:
        for k in range(len(s.lines)):
            lines = _lines(s, k + 1)
            if s.kind == REFRAIN:
                refrain = refrain or lines
            elif lines and lines not in verses:
                verses.append(lines)
    blocks = [b for v in verses for b in (v, refrain) if b] or ([refrain] if refrain else [])
    return "\n\n".join("\n".join(b) for b in blocks)


def main(argv: list[str] | None = None) -> int:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True)
    args = ap.parse_args(argv)
    set_ui_lang(os.environ.get("USKMAKER_LANG"))
    with contextlib.redirect_stdout(sys.stderr):
        try:
            score = read_score(Path(args.file))
            lyrics = lyrics_of(score)
            if not lyrics:
                raise ScoreError(t("score.no_words"))
            result = {"title": score.title, "author": score.author, "lyrics": lyrics}
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            result = {"error": str(e) or type(e).__name__}
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
