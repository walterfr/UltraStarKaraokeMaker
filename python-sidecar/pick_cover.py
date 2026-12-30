# -*- coding: utf-8 -*-
"""
pick_cover.py - cover candidates to choose from, and applying the chosen one.

USAGE (one JSON on stdout, diagnostics on stderr, network only):
    python pick_cover.py search --out-dir DIR --query "artist title"
        {"items": [{"source", "label", "url", "thumb"}], "video"}   thumb = local file
    python pick_cover.py apply --out-dir DIR --image URL|FILE [--again KINDS]
        {"cover", "bg", "cover_url", "kept"} or {"error": "download"|"image"}
    python pick_cover.py frame --out-dir DIR --kind cover|background --time S [--crop X,Y,SIZE]
        the same answer; a still of the video of the package, cut to a square

The files that were there stay in the folder under a dated name ("kept"), except
the kinds of --again ("cover,background"): those came from the same window.

--image takes a direct image link, a YouTube link (its thumbnail), a Google
Images result link, a "data:image/..." link or a file on disk.
"""
from __future__ import annotations

import argparse
import base64
import contextlib
import hashlib
import io
import json
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qs, unquote_to_bytes, urlparse

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import requests  # noqa: E402

from fetch_assets import (  # noqa: E402
    _base_name, _find_chart_txt, _language, _package_value, _source_url, _update_json, _upsert_header,
)
from pipeline.download import _yt_dlp_base_cmd  # noqa: E402
from pipeline.metadata import _save_cover_image, _youtube_thumbnail, itunes_country  # noqa: E402
from pipeline.proc_utils import ensure_ffmpeg_on_path, ffmpeg_exe  # noqa: E402

_HEADERS = {"User-Agent": "Mozilla/5.0"}
_TIMEOUT = 15
_MAX_BYTES = 20 * 1024 * 1024
_YT_ID = re.compile(r"(?:v=|youtu\.be/|/shorts/|/embed/|/live/)([\w-]{11})")


def _get(url: str) -> bytes:
    with requests.get(url, headers=_HEADERS, timeout=_TIMEOUT, stream=True) as resp:
        resp.raise_for_status()
        data = b""
        for chunk in resp.iter_content(65536):
            data += chunk
            if len(data) > _MAX_BYTES:
                raise ValueError("image too large")
        return data


def _youtube_item(vid: str, label: str, source: str = "YouTube") -> dict:
    return {"source": source, "label": label, "url": f"https://www.youtube.com/watch?v={vid}",
            "thumb_url": f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"}


def _from_youtube(query: str) -> list[dict]:
    cmd = _yt_dlp_base_cmd() + ["--flat-playlist", "-J", f"ytsearch6:{query}"]
    out = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=45)
    entries = json.loads(out.stdout).get("entries") or []
    return [_youtube_item(e["id"], e.get("title") or "") for e in entries if len(e.get("id") or "") == 11]


def _from_itunes(query: str, language: str | None = None) -> list[dict]:
    country = itunes_country(language)
    resp = requests.get("https://itunes.apple.com/search", headers=_HEADERS, timeout=_TIMEOUT,
                        params={"term": query, "media": "music", "entity": "song", "limit": 8,
                                **({"country": country} if country else {})})
    resp.raise_for_status()
    return [{"source": "iTunes", "label": f"{r.get('artistName')} - {r.get('trackName')}",
             "url": r["artworkUrl100"].replace("100x100", "1200x1200"),
             "thumb_url": r["artworkUrl100"].replace("100x100", "300x300")}
            for r in resp.json().get("results") or [] if r.get("artworkUrl100")]


def _from_deezer(query: str) -> list[dict]:
    resp = requests.get("https://api.deezer.com/search", headers=_HEADERS, timeout=_TIMEOUT,
                        params={"q": query, "limit": 8})
    resp.raise_for_status()
    items = []
    for r in resp.json().get("data") or []:
        album = r.get("album") or {}
        if album.get("cover_xl") and album.get("cover_medium"):
            items.append({"source": "Deezer", "label": f"{(r.get('artist') or {}).get('name')} - {r.get('title')}",
                          "url": album["cover_xl"], "thumb_url": album["cover_medium"]})
    return items


def _safe(fn, *args):
    """One source failing must not take the others down."""
    try:
        return fn(*args)
    except Exception as e:  # noqa: BLE001
        print(f"[cover] {fn.__name__}: {e}")
        return None


def search(d: Path, query: str) -> dict:
    items: list[dict] = []
    txt = _find_chart_txt(d)
    own = _YT_ID.search(_source_url(d, txt) or "")
    if own:
        items.append(_youtube_item(own.group(1), "", source="own"))
    if query.strip():
        with ThreadPoolExecutor(3) as pool:
            jobs = [pool.submit(_safe, _from_itunes, query, _language(d, txt)),
                    pool.submit(_safe, _from_deezer, query), pool.submit(_safe, _from_youtube, query)]
            for job in jobs:
                items += job.result() or []
    unique = list({i["thumb_url"]: i for i in reversed(items)}.values())[::-1]

    # The window may only show local files, so the previews are saved to disk.
    cache = Path(tempfile.gettempdir()) / "uskmaker-covers"
    cache.mkdir(exist_ok=True)
    for old in cache.glob("*.jpg"):
        with contextlib.suppress(OSError):
            old.unlink()

    def preview(item: dict) -> dict | None:
        path = cache / (hashlib.sha1(item["thumb_url"].encode(), usedforsecurity=False).hexdigest() + ".jpg")
        data = _safe(_get, item.pop("thumb_url"))
        if not data or not _save_cover_image(data, path, max_side=320):
            return None
        return {**item, "thumb": str(path)}

    with ThreadPoolExecutor(8) as pool:
        video = _video(d, txt)
        return {"items": [i for i in pool.map(preview, unique) if i], "video": str(video) if video else None}


def load_image(image: str) -> tuple[bytes, str | None]:
    """(bytes, public link or None) of whatever the user picked or pasted."""
    image = image.strip()
    if image.startswith("data:image/"):
        head, _, body = image.partition(",")
        return (base64.b64decode(body) if head.endswith(";base64") else unquote_to_bytes(body)), None
    if not re.match(r"https?://", image, re.IGNORECASE):
        return Path(image).read_bytes(), None
    parts = urlparse(image)
    host = (parts.hostname or "").lower()
    if parts.path == "/imgres" and host.startswith("www.google."):
        image = (parse_qs(parts.query).get("imgurl") or [image])[0]
        if not re.match(r"https?://", image, re.IGNORECASE):
            raise ValueError("unsupported link")
    elif host == "youtu.be" or host == "youtube.com" or host.endswith(".youtube.com"):
        thumb = _youtube_thumbnail(image)
        if not thumb:
            raise ValueError("no thumbnail")
        return thumb
    return _get(image), image


def _put(new: Path, dest: Path, keep: bool) -> list[str]:
    """Moves a ready picture into place; the one it replaces gets a dated name."""
    kept = []
    if keep and dest.is_file() and dest.read_bytes() != new.read_bytes():
        stamp, n = datetime.now().strftime("%Y-%m-%d_%H-%M"), 2
        old = dest.with_name(f"{dest.stem} {stamp}{dest.suffix}")
        while old.exists():
            old = dest.with_name(f"{dest.stem} {stamp}_{n}{dest.suffix}")
            n += 1
        dest.replace(old)
        kept.append(old.name)
    new.replace(dest)
    return kept


def _new(dest: Path) -> Path:
    """Where a picture is prepared: the one in use is touched only when it is ready."""
    return dest.with_name(f"_new {dest.name}")


def apply(d: Path, image: str, again: tuple[str, ...] = ()) -> dict:
    try:
        data, url = load_image(image)
    except Exception as e:  # noqa: BLE001
        print(f"[cover] {e}")
        return {"error": "download"}
    base = _base_name(d)
    cover, bg = d / f"{base} [CO].jpg", d / f"{base} [BG].jpg"
    if not _save_cover_image(data, _new(cover)) or not _save_cover_image(data, _new(bg), max_side=1280):
        _new(cover).unlink(missing_ok=True)
        return {"error": "image"}
    kept = _put(_new(cover), cover, "cover" not in again) + _put(_new(bg), bg, "background" not in again)
    txt = _find_chart_txt(d)
    if txt:
        _upsert_header(txt, "COVER", cover.name)
        _upsert_header(txt, "BACKGROUND", bg.name)
    _update_json(d, "cover_filename", cover.name)
    _update_json(d, "background_filename", bg.name)
    _update_json(d, "cover_url", url)
    return {"cover": cover.name, "bg": bg.name, "cover_url": url, "kept": kept}


def _video(d: Path, txt: Path | None) -> Path | None:
    name = _package_value(d, txt, "video_filename", "VIDEO")
    return d / name if name and (d / name).is_file() else None


def grab(video: Path, time: float, dest: Path) -> None:
    """The picture on the screen at `time`: every frame of the last second is
    written over the one before, so the last one that already started stays."""
    start = max(0.0, time - 1)
    subprocess.run(
        [ffmpeg_exe(), "-y", "-v", "error", "-nostdin", "-ss", f"{start:.4f}", "-i", str(video),
         "-map", "0:v:0", "-t", f"{time - start + 0.0005:.4f}", "-update", "1", str(dest)],
        capture_output=True, timeout=120)


def frame(d: Path, kind: str, time: float, crop: list[int] | None, again: tuple[str, ...] = ()) -> dict:
    from PIL import Image

    txt = _find_chart_txt(d)
    video = _video(d, txt)
    if not video:
        return {"error": "image"}
    suffix, header, field, side = {
        "cover": ("[CO]", "COVER", "cover_filename", 600),
        "background": ("[BG]", "BACKGROUND", "background_filename", 1280),
    }[kind]
    dest = d / f"{_base_name(d)} {suffix}.jpg"
    with tempfile.TemporaryDirectory() as tmp:
        still = Path(tmp) / "frame.bmp"
        grab(video, time, still)
        if not still.is_file():
            return {"error": "image"}
        data = io.BytesIO()
        with Image.open(still) as im:
            if crop:
                x, y, size = crop
                im = im.crop((x, y, min(im.width, x + size), min(im.height, y + size)))
            im.convert("RGB").save(data, "PNG")
        if not _save_cover_image(data.getvalue(), _new(dest), max_side=side):
            return {"error": "image"}
    kept = _put(_new(dest), dest, kind not in again)
    if txt:
        _upsert_header(txt, header, dest.name)
    _update_json(d, field, dest.name)
    if kind == "cover":
        _update_json(d, "cover_url", None)  # it pointed to the previous cover
    return {
        "cover": _package_value(d, txt, "cover_filename", "COVER"),
        "bg": _package_value(d, txt, "background_filename", "BACKGROUND"),
        "cover_url": _package_value(d, None, "cover_url", ""),
        "kept": kept,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["search", "apply", "frame"])
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--query", default="")
    ap.add_argument("--image", default="")
    ap.add_argument("--kind", choices=["cover", "background"], default="cover")
    ap.add_argument("--time", type=float, default=0.0)
    ap.add_argument("--crop", help="x,y,size in pixels of the video")
    ap.add_argument("--again", default="", help="cover,background: chosen in this window before, not worth keeping")
    args = ap.parse_args()
    again = tuple(args.again.split(","))
    with contextlib.redirect_stdout(sys.stderr):
        d = Path(args.out_dir)
        if args.action == "search":
            result = search(d, args.query)
        elif args.action == "apply":
            result = apply(d, args.image, again)
        else:
            ensure_ffmpeg_on_path()
            result = frame(d, args.kind, args.time, [int(v) for v in args.crop.split(",")] if args.crop else None, again)
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
