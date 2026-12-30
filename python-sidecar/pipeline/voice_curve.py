"""
voice_curve.py - the measured line of the voice, drawn under the notes in Review.

The generator keeps one pitch per note; this is the whole SwiftF0 measurement,
one value every 16 ms, saved as "_voice_curve.json" in the package folder:

    {"step", "p", "c"}

`p` is the pitch in hundredths of a semitone from C4 (null: nobody sings), in
the key of the notes; `c` the confidence, 0-100. It is the raw measurement: the
interface removes single wrong jumps (src/review/voiceCurve.ts).

USAGE (one JSON on stdout), for packages made before this file existed:
    python -m pipeline.voice_curve --dir DIR --vocals FILE
"""
from __future__ import annotations

import argparse
import contextlib
import json
import math
import sys
from pathlib import Path

from .pitch import _MIDI_C4, PitchExtractor

FILE_NAME = "_voice_curve.json"
STEP_S = 0.016  # one SwiftF0 frame
# Below this the detector is only guessing: shown as nothing at all.
MIN_CONFIDENCE = 0.25


def measure(vocals: Path, transpose: int = 0, extractor: PitchExtractor | None = None) -> dict:
    """The curve of a file with only the voice. `transpose`: semitones of the package."""
    import soundfile as sf

    extractor = extractor or PitchExtractor(confidence_threshold=MIN_CONFIDENCE)
    track = extractor.extract_word_track(str(vocals), 0.0, sf.info(str(vocals)).duration)
    p: list[int | None] = []
    c: list[int] = []
    for time, hz, conf, voiced in zip(track.timestamps, track.pitch_hz, track.confidence, track.voicing):
        i = round(float(time) / STEP_S)
        while len(p) <= i:
            p.append(None)
            c.append(0)
        if voiced and hz > 0:
            p[i] = round((69 + 12 * math.log2(float(hz) / 440.0) - _MIDI_C4 + transpose) * 100)
            c[i] = round(float(conf) * 100)
    return {"step": STEP_S, "p": p, "c": c}


def write(package: Path, curve: dict) -> None:
    (package / FILE_NAME).write_text(json.dumps(curve, separators=(",", ":")), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True)
    ap.add_argument("--vocals", required=True)
    args = ap.parse_args(argv)
    with contextlib.redirect_stdout(sys.stderr):
        curve = measure(Path(args.vocals))
        with contextlib.suppress(OSError):  # a read-only folder: measured again next time
            write(Path(args.dir), curve)
    print(json.dumps(curve, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
