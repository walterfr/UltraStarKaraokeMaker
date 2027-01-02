"""Own pictures and videos, and the conversion to MP4 (song_media.py), with the real ffmpeg."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fetch_assets import _read_chart  # noqa: E402
from pipeline import song_media as M  # noqa: E402

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None, reason="needs ffmpeg")

TXT = ("#TITLE:T\r\n#ARTIST:A\r\n#MP3:A - T.mp3\r\n#VIDEO:{video}\r\n#VIDEOGAP:1,5\r\n#VIDEOURL:https://x\r\n"
       "#BPM:300\r\n#GAP:0\r\n: 0 4 5 Dzi\r\nE\r\n")


def ff(*args):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *map(str, args)], check=True)


def clip(path, *codec, size="320x180", seconds=4, noise=False):
    src = f"testsrc2=s={size}:r=25:d={seconds}" + (",noise=alls=40:allf=t" if noise else "")
    ff("-f", "lavfi", "-i", src, "-f", "lavfi", "-i", f"sine=440:d={seconds}", *codec, "-shortest", path)


def make(tmp_path, video):
    d = tmp_path / "A - T"
    d.mkdir()
    (d / "A - T.txt").write_text(TXT.format(video=video), encoding="utf-8", newline="")
    (d / "song_data.json").write_text(json.dumps({"video_filename": video, "video_gap": 1.5, "video_url": "https://x"}))
    return d


def run(capsys, *args):
    M.main([str(a) for a in args])
    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    return lines[-1], [x["progress"] for x in lines[:-1]]


@pytest.fixture
def capsys(monkeypatch):
    """emit() writes to the real stdout, past the redirection."""
    import io
    import sys

    class Out:
        def __init__(self):
            self.buf = io.StringIO()
            monkeypatch.setattr(sys, "__stdout__", self.buf)

        def readouterr(self):
            text = self.buf.getvalue()
            self.buf.seek(0)
            self.buf.truncate()
            return type("R", (), {"out": text})
    return Out()


def frames_md5(path):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:v:0", "-f", "md5", "-"], capture_output=True, text=True)
    return r.stdout


def headers(d):
    lines = [ln[1:].split(":", 1) for ln in _read_chart(d / "A - T.txt").splitlines() if ln.startswith("#")]
    return dict(lines)


def test_h264_in_mkv_is_only_repackaged(tmp_path, capsys):
    d = make(tmp_path, "A - T.mkv")
    clip(d / "A - T.mkv", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac")
    before = frames_md5(d / "A - T.mkv")
    r, _ = run(capsys, "convert", "--dir", d)
    assert r["lossless"] and r["file"] == "A - T.mp4" and r["org"] == "A - T [ORG].mkv"
    assert frames_md5(d / "A - T.mp4") == before == frames_md5(d / "A - T [ORG].mkv")
    h = headers(d)
    assert h["VIDEO"] == "A - T.mp4" and h["VIDEOGAP"] == "1,5" and h["VIDEOURL"] == "https://x"
    data = json.loads((d / "song_data.json").read_text())
    assert data["video_filename"] == "A - T.mp4" and data["video_gap"] == 1.5
    assert not (d / M.WORK_DIR).exists()


@pytest.mark.parametrize("codec", [("-c:v", "mpeg4", "-vtag", "xvid", "-q:v", "3"), ("-c:v", "mpeg4", "-b:v", "150k")],
                         ids=["good", "small"])
def test_old_avi_is_encoded_and_never_grows(tmp_path, capsys, codec):
    d = make(tmp_path, "A - T.avi")
    clip(d / "A - T.avi", *codec, "-c:a", "libmp3lame", noise=codec[-1] == "150k", seconds=6)
    before = (d / "A - T.avi").read_bytes()
    r, progress = run(capsys, "convert", "--dir", d)
    assert "error" not in r, r
    assert not r["lossless"] and r["sizeAfter"] <= r["sizeBefore"] == len(before)
    assert (d / "A - T.mp4").stat().st_size == r["sizeAfter"]
    assert (d / "A - T [ORG].avi").read_bytes() == before
    info = M.probe(d / "A - T.mp4")
    assert (info["codec"], info["width"], info["height"]) == ("h264", 320, 180)
    assert abs(info["duration"] - 6) < 0.5
    assert progress == sorted(progress) and progress


def test_odd_size(tmp_path, capsys):
    d = make(tmp_path, "A - T.avi")
    clip(d / "A - T.avi", "-c:v", "ffv1", "-c:a", "pcm_s16le", size="321x181")
    r, _ = run(capsys, "convert", "--dir", d)
    assert r.get("file") == "A - T.mp4", r


def test_denser_codec_asks_first(tmp_path, capsys):
    d = make(tmp_path, "A - T.mp4")
    clip(d / "A - T.mp4", "-c:v", "libx265", "-x265-params", "log-level=error", "-c:a", "aac", noise=True)
    before = {p.name: p.read_bytes() for p in d.iterdir()}
    r, _ = run(capsys, "convert", "--dir", d)
    assert r == {"needsConfirm": "H.265 (HEVC)"}
    assert {p.name: p.read_bytes() for p in d.iterdir()} == before
    r, _ = run(capsys, "convert", "--dir", d, "--allow-loss")
    assert r["file"] == "A - T.mp4" and r["org"] == "A - T [ORG].mp4" and r["sizeAfter"] <= r["sizeBefore"]
    assert M.probe(d / "A - T.mp4")["codec"] == "h264"


def test_a_failure_changes_nothing(tmp_path, capsys, monkeypatch):
    d = make(tmp_path, "A - T.avi")
    clip(d / "A - T.avi", "-c:v", "mpeg4", "-c:a", "libmp3lame")
    before = {p.name: p.read_bytes() for p in d.iterdir()}

    def boom(*a, **k):
        raise PermissionError("chart in use")
    monkeypatch.setattr(M, "_write", boom)
    r, _ = run(capsys, "convert", "--dir", d)
    assert r["error"] == "failed"
    assert {p.name: p.read_bytes() for p in d.iterdir()} == before
    (d / "A - T.avi").write_bytes(b"broken")
    r, _ = run(capsys, "convert", "--dir", d)
    assert r == {"error": "video", "file": "A - T.avi"}


def picture(path, color="red"):
    from PIL import Image
    Image.new("RGB", (40, 40), color).save(path)
    return path


def test_own_cover_keeps_the_previous_one(tmp_path, capsys):
    d = make(tmp_path, "A - T.avi")
    src = picture(tmp_path / "moja okładka.jpeg")
    r, _ = run(capsys, "set", "--dir", d, "--kind", "cover", "--source", src)
    assert r == {"file": "A - T [CO].jpg", "previous": None}
    first = (d / "A - T [CO].jpg").read_bytes()
    assert first == src.read_bytes()
    r, _ = run(capsys, "set", "--dir", d, "--kind", "cover", "--source", picture(tmp_path / "b.png", "blue"))
    assert r["file"] == "A - T [CO].png" and (d / r["previous"]).read_bytes() == first
    assert headers(d)["COVER"] == "A - T [CO].png"
    assert json.loads((d / "song_data.json").read_text())["cover_filename"] == "A - T [CO].png"
    # choosing the file already in use, or the kept one, works too
    assert run(capsys, "set", "--dir", d, "--kind", "cover", "--source", d / "A - T [CO].png")[0]["previous"] is None
    kept = d / r["previous"]
    r, _ = run(capsys, "set", "--dir", d, "--kind", "cover", "--source", kept)
    assert (d / r["file"]).read_bytes() == first and kept.exists()


def test_own_video_drops_the_old_link_and_offset(tmp_path, capsys):
    d = make(tmp_path, "A - T.avi")
    (d / "A - T.avi").write_bytes(b"old")
    clip(tmp_path / "nowe.mp4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac")
    r, _ = run(capsys, "set", "--dir", d, "--kind", "video", "--source", tmp_path / "nowe.mp4")
    assert r["file"] == "A - T.mp4" and (d / r["previous"]).read_bytes() == b"old"
    h = headers(d)
    assert h["VIDEO"] == "A - T.mp4" and "VIDEOURL" not in h and "VIDEOGAP" not in h


def test_wrong_files_are_refused(tmp_path, capsys):
    d = make(tmp_path, "A - T.avi")
    before = {p.name: p.read_bytes() for p in d.iterdir()}
    bad = tmp_path / "x.jpg"
    bad.write_bytes(b"no picture")
    assert run(capsys, "set", "--dir", d, "--kind", "background", "--source", bad)[0]["error"] == "image"
    assert run(capsys, "set", "--dir", d, "--kind", "video", "--source", bad)[0]["error"] == "video"
    assert {p.name: p.read_bytes() for p in d.iterdir()} == before


def test_unset_video_takes_its_link_and_offset(tmp_path, capsys):
    d = make(tmp_path, "v.mp4")
    before = headers(d)
    assert run(capsys, "unset", "--dir", d, "--kind", "video")[0] == {"file": "v.mp4"}
    assert headers(d) == {k: v for k, v in before.items() if not k.startswith("VIDEO")}
    assert ": 0 4 5 Dzi" in _read_chart(d / "A - T.txt")
    data = json.loads((d / "song_data.json").read_text())
    assert not any(data.get(k) for k in ("video_filename", "video_gap", "video_url"))
