"""Experimental stem-fission backend: isolated CLI subprocess, no real model run."""
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import separate  # noqa: E402


def _write_wav(path: Path, data: np.ndarray, sr: int = 44100) -> None:
    sf.write(str(path), data.astype(np.float32), sr, subtype="FLOAT")


def test_stem_fission_cli_and_instrumental_mix(monkeypatch, tmp_path):
    captured = {}

    def fake_run(cmd, **_):
        captured["cmd"] = cmd
        out_dir = Path(cmd[cmd.index("--output-dir") + 1])
        song_name = Path(cmd[1]).stem
        stem_dir = out_dir / song_name
        stem_dir.mkdir(parents=True, exist_ok=True)
        _write_wav(stem_dir / "vocals.wav", np.full((10, 2), 0.5))
        _write_wav(stem_dir / "drums.wav", np.full((10, 2), 0.1))
        _write_wav(stem_dir / "bass.wav", np.full((10, 2), 0.2))
        _write_wav(stem_dir / "other.wav", np.full((10, 2), 0.3))

    monkeypatch.setattr(separate, "_resolve_stem_fission_bin", lambda: "/fake/stem-fission")
    monkeypatch.setattr(separate, "run_subprocess", fake_run)
    monkeypatch.setenv("USKMAKER_STEM_FISSION_QUALITY", "high")

    wav = tmp_path / "song.wav"
    _write_wav(wav, np.zeros((10, 2)))

    stems = separate.separate_vocals(
        wav, tmp_path / "out", model="v1-Large", device="cuda", backend="stem-fission"
    )

    cmd = captured["cmd"]
    assert cmd[0] == "/fake/stem-fission"
    assert cmd[cmd.index("--model") + 1] == "v1-Large"
    assert cmd[cmd.index("--device") + 1] == "cuda"
    assert cmd[cmd.index("--quality") + 1] == "high"
    assert stems.vocals.exists()
    assert stems.instrumental.exists()

    inst, sr = sf.read(str(stems.instrumental), dtype="float32")
    assert sr == 44100
    assert np.allclose(inst, 0.6, atol=1e-5)


def test_env_var_switches_backend_and_model(monkeypatch, tmp_path):
    captured = {}

    def fake_sep(input_wav, out_dir, model="v1-Small", device="cuda", quality=None):
        captured["args"] = (input_wav, out_dir, model, device)
        return separate.Stems(vocals=out_dir / "v.wav", instrumental=out_dir / "i.wav")

    monkeypatch.setenv("USKMAKER_SEPARATOR", "stem-fission")
    monkeypatch.setenv("USKMAKER_STEM_FISSION_MODEL", "v1-Large")
    monkeypatch.setattr(separate, "_separate_with_stem_fission", fake_sep)

    wav = tmp_path / "song.wav"
    wav.write_bytes(b"x")
    separate.separate_vocals(wav, tmp_path / "out", device="cuda")

    assert captured["args"] == (wav, tmp_path / "out", "v1-Large", "cuda")


def test_missing_binary_raises_clear_install_hint(monkeypatch):
    monkeypatch.delenv("USKMAKER_STEM_FISSION_BIN", raising=False)
    monkeypatch.setattr(separate.shutil, "which", lambda _: None)

    with pytest.raises(RuntimeError, match="uv tool install"):
        separate._resolve_stem_fission_bin()


def test_default_demucs_unchanged(monkeypatch, tmp_path):
    called = []

    def fake_run(cmd, **_):
        called.append(cmd)
        stem_dir = tmp_path / "out" / "htdemucs" / "song"
        stem_dir.mkdir(parents=True, exist_ok=True)
        for name in ("vocals.wav", "no_vocals.wav"):
            (stem_dir / name).write_bytes(b"x")

    monkeypatch.delenv("USKMAKER_SEPARATOR", raising=False)
    monkeypatch.setattr(separate, "_mps_available", lambda: False)
    monkeypatch.setattr(separate, "run_subprocess", fake_run)

    wav = tmp_path / "song.wav"
    wav.write_bytes(b"x")
    separate.separate_vocals(wav, tmp_path / "out", device="cpu")

    assert called and called[0][1:3] == ["-m", "demucs"]
