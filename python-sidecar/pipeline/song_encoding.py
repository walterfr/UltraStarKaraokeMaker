# -*- coding: utf-8 -*-
"""
song_encoding.py - finds song files (.txt) that the game shows with wrong
characters and rewrites them as UTF-8.

    python -m pipeline.song_encoding check --plan FILE      changes nothing
        {"dir", "fields"} -> {"checked", "unreadable", "files": [...]}
    python -m pipeline.song_encoding preview --plan FILE    one file, other encoding
        {"file", "encoding", "fields"} -> one row of the list
    python -m pipeline.song_encoding convert --plan FILE
        {"files": [{"file", "encoding", "md5"}], "fields"} -> {"done", "changed", "failed"}

"fields": header entries the user wants removed, "" = every one without a value.
The input is a JSON file, because thousands of songs do not fit in a command
line. Prints JSON lines: {"progress": n}, then the result or {"error": text}.
Every file keeps its previous version next to it, "Song.txt.<date>.bak".
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
import shutil
import sys
import traceback
from datetime import datetime
from pathlib import Path

from . import text_encoding as E

MAX_BYTES = 8 * 1024 * 1024
MAX_DEPTH = 32
JSON_NAME = "song_data.json"


def emit(value: dict) -> None:
    print(json.dumps(value, ensure_ascii=False), file=sys.__stdout__, flush=True)


def md5(data: bytes) -> str:
    return hashlib.md5(data, usedforsecurity=False).hexdigest()


def read(path: Path) -> bytes | None:
    try:
        return path.read_bytes() if path.stat().st_size <= MAX_BYTES else None
    except OSError:
        return None


def song_files(d: Path, depth: int = 0):
    try:
        entries = sorted(os.scandir(d), key=lambda e: e.name.lower())
    except OSError:
        return
    for e in entries:
        with contextlib.suppress(OSError):
            if e.is_dir(follow_symlinks=False):
                if depth < MAX_DEPTH:
                    yield from song_files(Path(e.path), depth + 1)
            elif e.name.lower().endswith(".txt") and not e.name.startswith("_"):
                yield Path(e.path)


def row(path: Path, data: bytes, fields: list[str], encoding: str | None = None) -> dict | None:
    a = E.analyze(data)
    if a.status == E.NO_SONG:
        return None
    out = {"file": str(path), "status": a.status, "artist": "", "title": path.stem, "encoding": "",
           "now": "", "then": "", "fields": [], "bom": a.bom, "wrongTag": a.wrong_tag, "md5": md5(data)}
    if a.status == E.UNREADABLE and not encoding:
        return out
    out["encoding"] = encoding or a.encoding
    text, ok = E.decode(data, out["encoding"])
    if encoding:  # chosen by the user, so nothing is uncertain any more
        out["status"] = E.CONVERT if ok else E.UNCERTAIN
    out["fields"] = E.useless_fields(text, fields)[1]
    if out["status"] == E.OK and out["fields"]:
        out["status"] = E.CONVERT
    out["artist"], title = E.names_of(text)
    out["title"] = title or path.stem
    if out["status"] != E.OK:
        out["now"], out["then"] = E.sample(E.as_the_game(data), text)
    return out


def check(d: Path, fields: list[str]) -> dict:
    rows, checked, unreadable = [], 0, 0
    for n, f in enumerate(song_files(d)):
        if n % 25 == 0:
            emit({"progress": n})
        data = read(f)
        if data is None:
            unreadable += 1
            continue
        r = row(f, data, fields)
        if r is None:
            continue
        checked += 1
        unreadable += r["status"] == E.UNREADABLE
        if r["status"] != E.OK:
            rows.append(r)
    return {"checked": checked, "unreadable": unreadable, "files": rows}


def backup(path: Path) -> None:
    """The game only reads .txt, so a .bak never shows up as a second song.
    song_data.json, which the review screen reads first, is kept with it."""
    stamp = datetime.now().strftime("%Y-%m-%d_%H-%M")
    originals = [p for p in (path.with_name(JSON_NAME), path) if p.is_file()]
    name, n = stamp, 2
    while any(p.with_name(f"{p.name}.{name}.bak").exists() for p in originals):
        name = f"{stamp}_{n}"
        n += 1
    for p in originals:
        shutil.copyfile(p, p.with_name(f"{p.name}.{name}.bak"))


def convert(files: list[dict], fields: list[str]) -> dict:
    done, changed, failed = 0, 0, []
    for n, item in enumerate(files):
        if n % 5 == 0:
            emit({"progress": n})
        path = Path(item["file"])
        data = read(path)
        if data is not None and md5(data) != item["md5"]:
            changed += 1  # edited since the check
            continue
        made = E.convert(data, item["encoding"], fields) if data is not None else None
        part = path.with_name(path.name + ".tmp")
        try:
            if made is None:
                raise OSError(f"not readable as {item['encoding']}")
            backup(path)
            part.write_bytes(made[0])
            part.replace(path)  # there is always a complete file
            done += 1
        except OSError as e:
            print(f"{path}: {e}", file=sys.stderr)
            with contextlib.suppress(OSError):
                part.unlink(missing_ok=True)
            failed.append(path.name)
    return {"done": done, "changed": changed, "failed": failed}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["check", "preview", "convert"])
    ap.add_argument("--plan", required=True)
    args = ap.parse_args(argv)
    try:
        plan = json.loads(Path(args.plan).read_text(encoding="utf-8"))
        fields = plan.get("fields") or []
        if args.action == "check":
            result = check(Path(plan["dir"]), fields)
        elif args.action == "preview":
            path = Path(plan["file"])
            result = row(path, path.read_bytes(), fields, plan["encoding"])
        else:
            result = convert(plan["files"], fields)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        result = {"error": str(e) or type(e).__name__}
    emit(result)
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
