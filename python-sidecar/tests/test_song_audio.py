# -*- coding: utf-8 -*-
"""Sound of a finished song: the [ORG] copy, the list and the rebuild.
Real files and real ffmpeg; only the AI separation is replaced."""
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import pytest

sf = pytest.importorskip("soundfile")
pytest.importorskip("librosa")
if not shutil.which("ffmpeg"):
    pytest.skip("needs ffmpeg", allow_module_level=True)

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import main as gen
from pipeline import audio_files as af
from pipeline import song_audio
from pipeline.i18n import set_ui_lang
from pipeline.separate import Stems

SR = 44100
TXT = ("#TITLE:T\r\n#ARTIST:Zespół\r\n#MP3:A - T.mp3\r\n#AUDIO:A - T.mp3\r\n#BPM:300\r\n#GAP:0\r\n"
       "#MYTAG:keep\r\n: 0 4 5 Dzi\r\n: 4 4 5 siaj \r\nE\r\n")


@pytest.fixture(autouse=True)
def english(monkeypatch):
    monkeypatch.setenv("USKMAKER_LANG", "en")
    set_ui_lang("en")
    yield
    set_ui_lang(None)


def tone(path, freq, seconds=6.0):
    ts = np.arange(int(SR * seconds)) / SR
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), 0.4 * np.sin(2 * np.pi * freq * ts), SR)
    return path


def pitch(path):
    """Loudest frequency of the file."""
    import subprocess
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", "8000", "-"],
                         capture_output=True, check=True).stdout
    y = np.frombuffer(raw, dtype=np.float32)
    y = y[8000:8000 * 4]
    return float(np.argmax(np.abs(np.fft.rfft(y))) * 8000 / len(y))


@pytest.fixture
def song(tmp_path, monkeypatch):
    """440 Hz = the original; separation gives 220 (voice) and 880 (music)."""
    d = tmp_path / "A - T"
    wav = tone(tmp_path / "src.wav", 440)
    d.mkdir()
    gen.convert_audio(wav, d / "A - T.mp3", audio_format="mp3")
    (d / "A - T.txt").write_bytes(TXT.encode("utf-8"))
    (d / "song_data.json").write_text(json.dumps(
        {"mp3_filename": "A - T.mp3", "notes": [1, 2], "title": "T"}), encoding="utf-8")

    def separate(_wav, out, device=None):
        return Stems(vocals=tone(out / "v.wav", 220), instrumental=tone(out / "i.wav", 880))

    monkeypatch.setattr(gen, "resolve_device", lambda d: "cpu")
    monkeypatch.setattr(gen, "separate_vocals", separate)
    monkeypatch.setattr(gen, "isolate_backing_vocals", lambda v, out: tone(out / "b.wav", 330))
    return d


def run(d, *args, capsys):
    capsys.readouterr()
    assert song_audio.main([args[0], "--dir", str(d), *args[1:]]) == 0
    return json.loads(capsys.readouterr().out.strip().splitlines()[-1])


def test_removes_the_voice_and_keeps_the_original(song, capsys):
    before = (song / "A - T.mp3").read_bytes()
    r = run(song, "rebuild", "--source", str(song / "A - T.mp3"), "--mode", "instrumental", "--format", "mp3", capsys=capsys)
    assert r == {"file": "A - T.mp3", "org": "A - T [ORG].mp3", "mode": "instrumental", "previous": None}
    assert (song / "A - T [ORG].mp3").read_bytes() == before
    assert pitch(song / "A - T.mp3") == pytest.approx(880, abs=3)
    # chart and song data: not one byte changed
    assert (song / "A - T.txt").read_bytes() == TXT.encode("utf-8")
    assert json.loads((song / "song_data.json").read_text())["notes"] == [1, 2]
    assert sorted(p.name for p in song.iterdir()) == ["A - T [ORG].mp3", "A - T.mp3", "A - T.txt", "song_data.json"]

    files = run(song, "list", capsys=capsys)["files"]
    assert [(f["file"], f["kind"], f["inGame"], f["org"]) for f in files] == [
        ("A - T [ORG].mp3", "original", False, True), ("A - T.mp3", "instrumental", True, False)]
    assert files[0]["duration"] == pytest.approx(6, abs=0.2)

    # and back to the original, from the copy
    r = run(song, "rebuild", "--source", files[0]["path"], "--mode", "original", "--format", "mp3", capsys=capsys)
    assert r["org"] is None and pitch(song / "A - T.mp3") == pytest.approx(440, abs=3)
    assert (song / "A - T [ORG].mp3").read_bytes() == before


def test_another_format_updates_only_the_names(song, capsys):
    r = run(song, "rebuild", "--source", str(song / "A - T.mp3"), "--mode", "harmonies", "--format", "ogg", "--stems", capsys=capsys)
    assert r["file"] == "A - T.ogg" and r["previous"] == "A - T.mp3"
    text = (song / "A - T.txt").read_bytes().decode("utf-8")
    assert "#MP3:A - T.ogg\r\n#AUDIO:A - T.ogg\r\n" in text
    assert "#VOCALS:A - T [VOC].ogg\r\n" in text and "#INSTRUMENTAL:A - T [INSTR].ogg\r\n" in text
    assert "#MYTAG:keep\r\n" in text and text.endswith(": 0 4 5 Dzi\r\n: 4 4 5 siaj \r\nE\r\n")
    data = json.loads((song / "song_data.json").read_text())
    assert (data["mp3_filename"], data["vocals_filename"]) == ("A - T.ogg", "A - T [VOC].ogg")
    listing = run(song, "list", capsys=capsys)
    assert listing["hasStems"] and {f["file"]: f["kind"] for f in listing["files"]} == {
        "A - T [ORG].mp3": "original", "A - T.ogg": "harmonies", "A - T.mp3": "unknown",
        "A - T [VOC].ogg": "vocals", "A - T [INSTR].ogg": "instrumental"}


def test_other_recording_is_kept_with_a_date_and_a_wrong_length_asks(song, tmp_path, capsys):
    (song / "_work" / "stems").mkdir(parents=True)
    run(song, "rebuild", "--source", str(song / "A - T.mp3"), "--mode", "instrumental", "--format", "mp3", capsys=capsys)
    assert (song / "_work" / "stems").exists()
    other = tone(tmp_path / "live.wav", 500, seconds=12)
    before = (song / "A - T.mp3").read_bytes()
    args = ("rebuild", "--source", str(other), "--mode", "original", "--format", "mp3")
    r = run(song, *args, capsys=capsys)
    assert [round(x) for x in r["lengthMismatch"]] == [6, 12]
    assert (song / "A - T.mp3").read_bytes() == before and len(af.org_files(song)) == 1
    r = run(song, *args, "--allow-length", capsys=capsys)
    assert r["org"].startswith("A - T [ORG] 20") and r["org"].endswith(".wav")
    assert [p.name for p in af.org_files(song)] == [r["org"], "A - T [ORG].mp3"]
    assert not (song / "_work" / "stems").exists()


def test_file_without_the_voice_is_refused(song, capsys):
    run(song, "rebuild", "--source", str(song / "A - T.mp3"), "--mode", "instrumental", "--format", "mp3", capsys=capsys)
    r = run(song, "rebuild", "--source", str(song / "A - T.mp3"), "--mode", "original", "--format", "mp3", capsys=capsys)
    assert "original with vocals" in r["error"]
    assert "not found" in run(song, "rebuild", "--source", "brak.mp3", "--mode", "original", capsys=capsys)["error"]


def test_failure_changes_nothing(song, capsys, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("no memory")
    monkeypatch.setattr(gen, "separate_vocals", boom)
    before = {p.name: p.read_bytes() for p in song.iterdir()}
    r = run(song, "rebuild", "--source", str(song / "A - T.mp3"), "--mode", "instrumental", capsys=capsys)
    assert r == {"error": "no memory"}
    assert {p.name: p.read_bytes() for p in song.iterdir()} == before


def test_transposed_song_stays_in_its_key(song, tmp_path, capsys):
    """Notes were moved by +2: the original has to be moved before use."""
    gen.convert_audio(tmp_path / "src.wav", song / "A - T.mp3", audio_format="mp3", pitch_semitones=2, kind="instrumental")
    gen.convert_audio(tmp_path / "src.wav", song / "A - T [ORG].mp3", audio_format="mp3", kind="original")
    run(song, "rebuild", "--source", str(song / "A - T [ORG].mp3"), "--mode", "original", "--format", "mp3", capsys=capsys)
    assert pitch(song / "A - T.mp3") == pytest.approx(440 * 2 ** (2 / 12), rel=0.01)
    assert af.audio_info(song / "A - T.mp3") == ("original", 2)


def test_songs_made_before_the_tags_are_recognised_by_the_log(song, capsys):
    log = song / "pipeline_debug.log"
    log.write_text("x Convertendo áudio final para .ogg (backtrack=False, transpose=0, fonte=C:\\a\\audio.wav)\n", encoding="utf-8")
    assert run(song, "list", capsys=capsys)["files"][0]["kind"] == "original"
    log.write_text("x (backtrack=True, transpose=0, fonte=C:\\a\\no_vocals.wav)\n", encoding="utf-8")
    assert run(song, "list", capsys=capsys)["files"][0]["kind"] == "instrumental"


def test_chart_in_windows_1252_keeps_its_encoding(song, capsys):
    raw = "#TITLE:Café\n#MP3:A - T.mp3\n#BPM:300\n: 0 4 5 é\nE\n".encode("cp1252")
    (song / "A - T.txt").write_bytes(raw)
    run(song, "rebuild", "--source", str(song / "A - T.mp3"), "--mode", "original", "--format", "ogg", capsys=capsys)
    assert (song / "A - T.txt").read_bytes() == raw.replace(b"A - T.mp3", b"A - T.ogg")
