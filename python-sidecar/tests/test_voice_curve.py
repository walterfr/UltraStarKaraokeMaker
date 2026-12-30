"""The line of the voice for Review: from SwiftF0 frames to the saved curve."""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import voice_curve as V  # noqa: E402
from pipeline.pitch import PitchTrack  # noqa: E402


class _Extractor:
    def extract_word_track(self, audio_path, start_s, end_s):
        return PitchTrack(
            timestamps=np.array([0.0, 0.016, 0.048]),
            pitch_hz=np.array([261.626, 440.0, 440.0]),
            confidence=np.array([0.9, 0.5, 0.1]),
            voicing=np.array([True, True, False]),
        )


def _wav(tmp_path):
    import soundfile as sf
    path = tmp_path / "vocals.wav"
    sf.write(str(path), np.zeros(1600), 16000)
    return path


def test_pitch_is_relative_to_c4_and_silence_is_null(tmp_path):
    curve = V.measure(_wav(tmp_path), extractor=_Extractor())
    assert curve == {"step": V.STEP_S, "p": [0, 900, None, None], "c": [90, 50, 0, 0]}


def test_the_curve_follows_a_transposed_package(tmp_path):
    curve = V.measure(_wav(tmp_path), transpose=-2, extractor=_Extractor())
    assert curve["p"][:2] == [-200, 700]


def test_written_next_to_the_chart_and_read_back(tmp_path, capsys, monkeypatch):
    monkeypatch.setattr(V, "PitchExtractor", lambda **_: _Extractor())
    assert V.main(["--dir", str(tmp_path), "--vocals", str(_wav(tmp_path))]) == 0
    printed = json.loads(capsys.readouterr().out)
    assert printed == json.loads((tmp_path / V.FILE_NAME).read_text(encoding="utf-8"))
    assert printed["p"][1] == 900
