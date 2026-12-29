# -*- coding: utf-8 -*-
"""
pick_cover.py - cover candidates to choose from, and applying the chosen one.

USAGE (one JSON on stdout, diagnostics on stderr, network only):
    python pick_cover.py search --out-dir DIR --query "artist title"
        {"items": [{"source", "label", "url", "thumb"}]}   thumb = local file
    python pick_cover.py apply --out-dir DIR --image URL|FILE
        {"cover", "bg", "cover_url"} or {"error": "download"|"image"}

--image takes a direct image link, a YouTube link (its thumbnail), a Google
Images result link, a "data:image/..." link or a file on disk.
"""
from __future__ import annotations

import argparse
import base64
import contextlib
import hashlib
import json
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import parse_qs, unquote_to_bytes, urlparse

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import requests  # noqa: E402

from fetch_assets import _base_name, _find_chart_txt, _language, _source_url, _update_json, _upsert_header  # noqa: E402
from pipeline.download import _yt_dlp_base_cmd  # noqa: E402
from pipeline.metadata import _save_cover_image, _youtube_thumbnail, itunes_country  # noqa: E402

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
        return {"items": [i for i in pool.map(preview, unique) if i]}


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


def apply(d: Path, image: str) -> dict:
    try:
        data, url = load_image(image)
    except Exception as e:  # noqa: BLE001
        print(f"[cover] {e}")
        return {"error": "download"}
    base = _base_name(d)
    cover, bg = d / f"{base} [CO].jpg", d / f"{base} [BG].jpg"
    if not _save_cover_image(data, cover) or not _save_cover_image(data, bg, max_side=1280):
        return {"error": "image"}
    txt = _find_chart_txt(d)
    if txt:
        _upsert_header(txt, "COVER", cover.name)
        _upsert_header(txt, "BACKGROUND", bg.name)
    _update_json(d, "cover_filename", cover.name)
    _update_json(d, "background_filename", bg.name)
    _update_json(d, "cover_url", url)
    return {"cover": cover.name, "bg": bg.name, "cover_url": url}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["search", "apply"])
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--query", default="")
    ap.add_argument("--image", default="")
    args = ap.parse_args()
    with contextlib.redirect_stdout(sys.stderr):
        d = Path(args.out_dir)
        result = search(d, args.query) if args.action == "search" else apply(d, args.image)
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
