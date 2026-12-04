# -*- coding: utf-8 -*-
"""
I3 (vídeo local vira #VIDEO) e I4 (entrada que já é voz pula a separação).

I3: "é vídeo" = há stream de vídeo que NÃO é capa (disposition.attached_pic).
Sem essa guarda, mp3/m4a/flac com capa embutida viravam #VIDEO de uma imagem
parada - o bug do UltraSinger PR #330. As mídias são sintéticas (ffmpeg); sem
ffmpeg/ffprobe esses testes são pulados.

I4: instrumental = silêncio da mesma duração (não o próprio áudio: o YARG
tocaria a voz duas vezes) e o resgate 4c (2ª separação) não roda.

Rodar:  python -m pytest tests/ -v
"""
import shutil
import subprocess
import sys
import types
import wave
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import main
from pipeline import download
from pipeline.download import SourceAudio, get_source_audio, has_video_stream, is_real_video
from pipeline.proc_utils import ffmpeg_exe, ffprobe_exe
from pipeline.separate import vocals_only_stems


def test_capa_embutida_nao_e_video():
    capa = {"codec_type": "video", "disposition": {"attached_pic": 1}}
    audio = {"codec_type": "audio", "disposition": {"attached_pic": 0}}
    assert not is_real_video([audio, capa])
    assert not is_real_video([audio])
    assert not is_real_video([])


def test_stream_de_video_de_verdade_e_video():
    assert is_real_video([{"codec_type": "audio"}, {"codec_type": "video", "disposition": {"attached_pic": 0}}])
    assert is_real_video([{"codec_type": "video"}])  # sem disposition = não é capa


def test_ffprobe_quebrado_conta_como_audio(monkeypatch, tmp_path):
    monkeypatch.setattr(download, "ffprobe_exe", lambda: str(tmp_path / "nao-existe.exe"))
    assert has_video_stream(tmp_path / "x.mp4") is False


def _tools_ok() -> bool:
    for exe in (ffmpeg_exe(), ffprobe_exe()):
        if not (Path(exe).exists() or shutil.which(exe)):
            return False
    return True


def _ff(*args):
    subprocess.run([ffmpeg_exe(), "-y", "-v", "error", *args], check=True, capture_output=True)


@pytest.fixture(scope="module")
def media(tmp_path_factory):
    if not _tools_ok():
        pytest.skip("ffmpeg/ffprobe ausentes")
    d = tmp_path_factory.mktemp("media")
    tone = ["-f", "lavfi", "-i", "sine=frequency=440:duration=1"]
    _ff(*tone, str(d / "tom.wav"))
    _ff("-f", "lavfi", "-i", "color=c=blue:s=64x48:d=1", "-frames:v", "1", str(d / "capa.png"))
    _ff(*tone, "-i", str(d / "capa.png"), "-map", "0:a", "-map", "1:v", "-c:a", "libmp3lame",
        "-c:v", "mjpeg", "-disposition:v", "attached_pic", str(d / "com_capa.mp3"))
    _ff("-f", "lavfi", "-i", "color=c=red:s=64x48:d=1", *tone, "-c:v", "libx264",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(d / "clipe.mp4"))
    return d


def test_has_video_stream_em_midias_reais(media):
    assert has_video_stream(media / "clipe.mp4")
    assert not has_video_stream(media / "com_capa.mp3")
    assert not has_video_stream(media / "tom.wav")


def test_fonte_local_video_vira_video_path_e_audio_com_capa_nao(media, tmp_path):
    src = get_source_audio(None, str(media / "clipe.mp4"), tmp_path / "a")
    assert src.video_path == media / "clipe.mp4" and src.audio_wav.exists()
    src = get_source_audio(None, str(media / "com_capa.mp3"), tmp_path / "b")
    assert src.video_path is None and src.audio_wav.exists()


def _duration(path: Path) -> float:
    with wave.open(str(path)) as w:
        return w.getnframes() / w.getframerate()


def test_vocals_only_stems_instrumental_e_silencio_da_mesma_duracao(media, tmp_path):
    stems = vocals_only_stems(media / "tom.wav", tmp_path / "stems")
    # vocals.wav direto em stems/: é onde a Revisão (main.rs) procura primeiro
    assert stems.vocals == tmp_path / "stems" / "vocals.wav"
    assert stems.vocals.read_bytes() == (media / "tom.wav").read_bytes()
    assert abs(_duration(stems.instrumental) - _duration(stems.vocals)) < 0.05
    with wave.open(str(stems.instrumental)) as w:
        assert not any(w.readframes(w.getnframes()))  # tudo zero


def _run_whisper_stage(monkeypatch, vocals_only: bool) -> int:
    separations = []
    monkeypatch.setattr(main, "align_lyrics_to_audio", lambda *a, **k: ["w"] * 10)
    monkeypatch.setattr(main, "unmeasured_count", lambda wt: len(wt))  # tudo interpolado

    def fake_separate(*a, **k):
        separations.append(a)
        raise RuntimeError("falha não-fatal")

    monkeypatch.setattr(main, "separate_vocals", fake_separate)
    monkeypatch.setattr(main, "resolve_whisper_device", lambda d: d)
    monkeypatch.setattr(main, "resolve_whisper_model", lambda m, d: "medium")
    stems = types.SimpleNamespace(vocals=Path("vocals.wav"), instrumental=Path("no_vocals.wav"))
    source = SourceAudio(audio_wav=Path("in.wav"), vocals_only=vocals_only)
    # duet=True pula o 4b (isolate_lead_vocal) - aqui só interessa o 4c
    main._align_with_whisper(stems, source, Path("work"), "letra.txt", "pt", "cpu", True, "auto", None)
    return len(separations)


def test_4c_resepara_so_quando_houve_separacao(monkeypatch):
    assert _run_whisper_stage(monkeypatch, vocals_only=False) == 1
    assert _run_whisper_stage(monkeypatch, vocals_only=True) == 0
