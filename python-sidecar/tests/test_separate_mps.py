"""Demucs on the Apple GPU: macOS only, with fallback to CPU (no Demucs run)."""
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import separate  # noqa: E402


def _run(monkeypatch, tmp_path, *, mps, fail=(), device="cpu"):
    """Devices Demucs was called with; a device in `fail` makes it crash."""
    used = []

    def fake(cmd, **_):
        dev = cmd[cmd.index("-d") + 1]
        used.append(dev)
        if dev in fail:
            raise subprocess.CalledProcessError(1, cmd)
        stems = tmp_path / "out" / "htdemucs" / "song"
        stems.mkdir(parents=True, exist_ok=True)
        for name in ("vocals.wav", "no_vocals.wav"):
            (stems / name).write_bytes(b"x")

    monkeypatch.setattr(separate, "_mps_available", lambda: mps)
    monkeypatch.setattr(separate, "run_subprocess", fake)
    wav = tmp_path / "song.wav"
    wav.write_bytes(b"x")
    separate.separate_vocals(wav, tmp_path / "out", model="htdemucs", device=device)
    return used


def test_uses_mps_when_available(monkeypatch, tmp_path):
    assert _run(monkeypatch, tmp_path, mps=True) == ["mps"]


def test_falls_back_to_cpu(monkeypatch, tmp_path):
    assert _run(monkeypatch, tmp_path, mps=True, fail=("mps",)) == ["mps", "cpu"]


def test_other_systems_are_unchanged(monkeypatch, tmp_path):
    assert _run(monkeypatch, tmp_path, mps=False) == ["cpu"]
    assert _run(monkeypatch, tmp_path, mps=True, device="cuda") == ["cuda"]
    with pytest.raises(subprocess.CalledProcessError):
        _run(monkeypatch, tmp_path, mps=False, fail=("cpu",))


def test_mps_is_never_probed_outside_macos(monkeypatch):
    monkeypatch.setattr(separate.sys, "platform", "linux")
    assert separate._mps_available() is False
