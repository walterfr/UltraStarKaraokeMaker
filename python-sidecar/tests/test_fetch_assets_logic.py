"""Leitura e escrita do chart pelo fetch_assets.py (sem rede)."""
import json
import sys
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import fetch_assets  # noqa: E402


def test_header_em_chart_windows_1252(tmp_path):
    txt = tmp_path / "x.txt"
    txt.write_bytes("#TITLE:Coração\n#ENCODING:CP1252\n: 0 1 1 lá\nE\n".encode("cp1252"))
    fetch_assets._upsert_header(txt, "COVER", "c.jpg")
    assert txt.read_text(encoding="utf-8") == "#TITLE:Coração\n#COVER:c.jpg\n: 0 1 1 lá\nE\n"


def _song(tmp_path, headers=""):
    d = tmp_path / "song"
    d.mkdir()
    (d / "y - x.txt").write_text(f"#TITLE:x\n#ARTIST:y\n{headers}: 0 1 1 la\nE\n", encoding="utf-8")
    return d


def _run(monkeypatch, d, want, video_url=None, works=True):
    asked = []

    def download(url, folder):
        asked.append(url)
        if not works:
            return None, None
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "bgvideo.mp4").write_bytes(b"video")
        return folder / "bgvideo.mp4", url
    monkeypatch.setattr(fetch_assets, "download_background_video", download)
    monkeypatch.setattr(fetch_assets, "find_videos", lambda query, duration: [{"id": query}])
    result = {"cover": None, "bg": None, "video": None, "errors": [], "videos": [], "duration": None}
    fetch_assets._download(d, "y", "x", want, "y - x", d / "y - x.txt", result, video_url)
    return result, asked


def test_video_comes_from_the_link_of_the_song(tmp_path, monkeypatch):
    d = _song(tmp_path, "#AUDIOURL:https://youtu.be/AAAAAAAAAAA\n#VIDEOGAP:3\n")
    r, asked = _run(monkeypatch, d, {"video"})
    assert asked == ["https://youtu.be/AAAAAAAAAAA"] and r["video"] == "y - x.mp4" and not r["videos"]
    text = (d / "y - x.txt").read_text(encoding="utf-8")
    assert "#VIDEO:y - x.mp4" in text and "#VIDEOURL:https://youtu.be/AAAAAAAAAAA" in text and "#VIDEOGAP:0" in text
    assert sorted(p.name for p in d.iterdir()) == ["y - x.mp4", "y - x.txt"]


def test_without_a_link_the_user_chooses(tmp_path, monkeypatch):
    d = _song(tmp_path, "#AUDIOURL:https://example.com/a\n")
    r, asked = _run(monkeypatch, d, {"video"})
    assert asked == [] and r["videos"] == [{"id": "y x"}] and r["video"] is None and not r["errors"]
    r, asked = _run(monkeypatch, d, {"video"}, "https://www.youtube.com/watch?v=BBBBBBBBBBB")
    assert asked == ["https://www.youtube.com/watch?v=BBBBBBBBBBB"] and r["video"] == "y - x.mp4"


def test_dead_link_offers_a_choice(tmp_path, monkeypatch):
    d = _song(tmp_path, "#AUDIOURL:https://youtu.be/AAAAAAAAAAA\n")
    r, _ = _run(monkeypatch, d, {"video"}, works=False)
    assert r["videos"] and r["errors"] and r["video"] is None


def test_a_missing_background_leaves_the_cover_alone(tmp_path, monkeypatch):
    d = _song(tmp_path)
    (d / "y - x [CO].jpg").write_bytes(b"mine")

    def metadata(out_cover_path, **_):
        out_cover_path.write_bytes(b"found")
        return types.SimpleNamespace(cover_path=out_cover_path, background_path=None)
    monkeypatch.setattr(fetch_assets, "fetch_metadata", metadata)
    r, _ = _run(monkeypatch, d, {"bg"})
    assert (d / "y - x [CO].jpg").read_bytes() == b"mine" == (d / r["bg"]).read_bytes()


def test_closest_length_comes_first(monkeypatch):
    entries = [{"id": c * 11, "title": c, "duration": n} for c, n in (("a", 400), ("b", None), ("c", 201), ("d", 190))]
    monkeypatch.setattr(fetch_assets.subprocess, "run",
                        lambda *a, **k: types.SimpleNamespace(returncode=0, stdout=json.dumps({"entries": entries})))
    monkeypatch.setattr(fetch_assets, "_preview", lambda *a: None)
    assert [v["title"] for v in fetch_assets.find_videos("q", 200.0)] == ["c", "d", "a", "b"]
