"""Applying a chosen cover (no network)."""
import base64
import io
import json
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pick_cover  # noqa: E402

CHART = "#TITLE:x\n#ARTIST:y\n: 0 1 1 la\nE\n"


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (1600, 900), "red").save(buf, "PNG")
    return buf.getvalue()


def _package(tmp_path: Path) -> Path:
    d = tmp_path / "pkg"
    d.mkdir()
    (d / "y - x.txt").write_text(CHART, encoding="utf-8")
    (d / "song_data.json").write_text('{"notes": [1], "cover_filename": null}', encoding="utf-8")
    return d


def test_file_becomes_cover_and_background(tmp_path):
    d = _package(tmp_path)
    src = tmp_path / "obrazek.png"
    src.write_bytes(_png())
    assert pick_cover.apply(d, str(src))["cover"] == "y - x [CO].jpg"
    assert Image.open(d / "y - x [CO].jpg").size[0] == 600
    assert Image.open(d / "y - x [BG].jpg").size[0] == 1280
    text = (d / "y - x.txt").read_text(encoding="utf-8")
    assert "#COVER:y - x [CO].jpg\n" in text and "#BACKGROUND:y - x [BG].jpg\n" in text
    assert text.endswith(": 0 1 1 la\nE\n")
    data = json.loads((d / "song_data.json").read_text(encoding="utf-8"))
    assert data["cover_filename"] == "y - x [CO].jpg" and data["notes"] == [1]


def test_previous_pictures_are_kept(tmp_path):
    d = _package(tmp_path)
    (d / "y - x [CO].jpg").write_bytes(b"my cover")
    src = tmp_path / "a.png"
    src.write_bytes(_png())
    r = pick_cover.apply(d, str(src))
    [kept] = r["kept"]  # there was no background
    assert kept.startswith("y - x [CO] 2") and (d / kept).read_bytes() == b"my cover"
    assert pick_cover.apply(d, str(src))["kept"] == []  # the same picture

    Image.new("RGB", (50, 50), "blue").save(tmp_path / "b.png")
    assert pick_cover.apply(d, str(tmp_path / "b.png"), ("cover", "background"))["kept"] == []
    assert len(pick_cover.apply(d, str(src))["kept"]) == 2
    assert pick_cover.apply(d, str(tmp_path / "missing.png"))["error"] == "download"
    assert not list(d.glob("_new*")) and len(list(d.glob("*.jpg"))) == 5


def test_bad_image_changes_nothing(tmp_path):
    d = _package(tmp_path)
    bad = tmp_path / "strona.html"
    bad.write_text("<html>", encoding="utf-8")
    assert pick_cover.apply(d, str(bad)) == {"error": "image"}
    assert pick_cover.apply(d, str(tmp_path / "brak.jpg")) == {"error": "download"}
    assert (d / "y - x.txt").read_text(encoding="utf-8") == CHART


def test_pasted_links(monkeypatch):
    png = _png()
    assert pick_cover.load_image("data:image/png;base64," + base64.b64encode(png).decode()) == (png, None)
    monkeypatch.setattr(pick_cover, "_get", lambda url: url.encode())
    link = "https://www.google.com/imgres?imgurl=https%3A%2F%2Fa.pl%2Fb.jpg&x=1"
    assert pick_cover.load_image(link) == (b"https://a.pl/b.jpg", "https://a.pl/b.jpg")
    monkeypatch.setattr(pick_cover, "_youtube_thumbnail", lambda url: (b"yt", "thumb"))
    assert pick_cover.load_image("https://youtu.be/lP2dnpRbEmE") == (b"yt", "thumb")


def test_language_comes_from_the_package(tmp_path):
    d = _package(tmp_path)
    txt = d / "y - x.txt"
    assert pick_cover._language(d, txt) is None
    txt.write_text("#LANGUAGE:Polish\n" + CHART, encoding="utf-8")
    assert pick_cover._language(d, txt) == "Polish"
    (d / "song_data.json").write_text('{"language": "pt"}', encoding="utf-8")
    assert pick_cover._language(d, txt) == "pt"


def test_frame_of_the_video(tmp_path):
    if not shutil.which("ffmpeg"):
        return
    d = _package(tmp_path)
    clip = ["-f", "lavfi", "-i", "color=red:s=640x360:r=25:d=2", "-f", "lavfi", "-i", "color=blue:s=640x360:r=25:d=2"]
    subprocess.run(["ffmpeg", "-v", "error", *clip, "-filter_complex", "[0][1]concat=n=2", "-c:v", "mpeg4", "-q:v", "2",
                    str(d / "v.mp4")], check=True)
    assert pick_cover.frame(d, "cover", 1, None) == {"error": "image"}  # no #VIDEO yet
    (d / "y - x.txt").write_text("#VIDEO:v.mp4\n" + CHART, encoding="utf-8")

    r = pick_cover.frame(d, "cover", 1.96, [140, 0, 360])
    assert r["cover"] == "y - x [CO].jpg" and r["bg"] is None
    cover = Image.open(d / r["cover"]).convert("RGB")
    assert cover.size == (360, 360) and cover.getpixel((9, 9))[0] > 200  # the last red frame
    r = pick_cover.frame(d, "background", 2.0, None)
    bg = Image.open(d / r["bg"]).convert("RGB")
    assert bg.size == (640, 360) and bg.getpixel((9, 9))[2] > 200  # the first blue one
    assert "#BACKGROUND:y - x [BG].jpg\n" in (d / "y - x.txt").read_text(encoding="utf-8")
    pick_cover.frame(d, "background", 0, None)
    pick_cover.frame(d, "background", 99, None)
