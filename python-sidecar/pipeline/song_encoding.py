# -*- coding: utf-8 -*-
"""
song_encoding.py - finds song files (.txt) that the game shows with wrong
characters and rewrites them as UTF-8.

    python -m pipeline.song_encoding ACTION --plan FILE

  check    lists the songs of the folders; changes nothing.
  preview  one file read with another encoding.
  convert  corrects the chosen files, with a backup.
  copy     copies all song files (.txt only).
  backups  lists the backups.
  open     the files of a backup and what happened to them since.
  restore  puts the chosen ones back.

Backups go to "songs_encoding_backup" next to the song folder, one folder per
run with an index, so a whole run can be taken back. The input is a JSON file,
because thousands of songs do not fit in a command line; the last line printed
is the result (or {"error": code or text}), the ones before are {"progress": n}.
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
import sys
import traceback
from datetime import datetime
from pathlib import Path

from . import text_encoding as E

BACKUP_DIR = "songs_encoding_backup"
FULL_SUFFIX = "_full"
INDEX, LOG = "backup.ini", "log.txt"
MAX_BYTES = 8 * 1024 * 1024
MAX_DEPTH = 32


def emit(value: dict) -> None:
    print(json.dumps(value, ensure_ascii=False, separators=(",", ":")), file=sys.__stdout__, flush=True)


def md5(data: bytes) -> str:
    return hashlib.md5(data, usedforsecurity=False).hexdigest()


def read(path: Path) -> bytes | None:
    try:
        return path.read_bytes() if path.stat().st_size <= MAX_BYTES else None
    except OSError:
        return None


def replace(path: Path, data: bytes) -> bool:
    """There is always a complete file, even if the computer stops."""
    part = path.with_name(path.name + ".tmp")
    try:
        if path.exists() and not os.access(path, os.W_OK):
            return False
        part.write_bytes(data)
        part.replace(path)
        return True
    except OSError:
        with contextlib.suppress(OSError):
            part.unlink(missing_ok=True)
        return False


def song_files(dirs: list[Path]):
    seen: set[str] = set()

    def walk(d: Path, depth: int):
        try:
            entries = sorted(os.scandir(d), key=lambda e: e.name.lower())
        except OSError:
            return
        for e in entries:
            try:
                if e.is_dir():
                    if e.name != BACKUP_DIR and depth < MAX_DEPTH:
                        yield from walk(Path(e.path), depth + 1)
                elif e.name.lower().endswith(".txt") and not e.name.startswith("_"):
                    yield Path(e.path)
            except OSError:
                continue
    for d in dirs:
        for f in walk(d, 0):
            key = os.path.normcase(str(f))
            if key not in seen:
                seen.add(key)
                yield f


def row(path: Path, data: bytes, unwanted: list[str], encoding: str | None = None) -> dict | None:
    a = E.analyze(data)
    if a.status == E.NO_SONG:
        return None
    name = path.stem
    if a.status == E.UNREADABLE and not encoding:
        return {"file": str(path), "status": a.status, "artist": "", "title": name, "encoding": "", "now": "", "then": "",
                "fields": [], "bom": a.bom, "wrongTag": "", "md5": md5(data)}
    enc = encoding or a.encoding
    text, ok = E.decode(data, enc)
    status = a.status
    if encoding:  # chosen by the user, so nothing is uncertain any more
        status = E.CONVERT if ok else E.UNCERTAIN
    _, fields, _ = E.useless_fields(text, unwanted)
    if status == E.OK and fields:
        status = E.CONVERT
    now = E.as_the_game(data)
    artist, title = E.names_of(text)
    before, after = E.sample(now, text) if status != E.OK else ("", "")
    return {"file": str(path), "status": status, "artist": artist, "title": title or name, "encoding": enc,
            "now": before, "then": after, "fields": fields, "bom": a.bom, "wrongTag": a.wrong_tag, "md5": md5(data)}


def check(dirs: list[Path], unwanted: list[str]) -> dict:
    rows, checked, unreadable = [], 0, 0
    for n, f in enumerate(song_files(dirs)):
        if n % 25 == 0:
            emit({"progress": n})
        data = read(f)
        r = row(f, data, unwanted) if data is not None else None
        if data is None:
            unreadable += 1
        if r is None:
            continue
        checked += 1
        unreadable += r["status"] == E.UNREADABLE
        if r["status"] != E.OK:
            rows.append(r)
    return {"checked": checked, "unreadable": unreadable, "files": rows}


# --------------------------------------------------------------------- backups

def stamp() -> str:
    return datetime.now().strftime("%Y-%m-%d_%H-%M-%S")


def backup_base(preferred: Path, dirs: list[Path]) -> Path | None:
    """Never inside a song folder: the game would load the copies as songs."""
    base = Path(os.path.abspath(preferred))
    while True:
        inside = next((d for d in map(lambda d: Path(os.path.abspath(d)), dirs) if base == d or d in base.parents), None)
        if inside is None:
            return base / BACKUP_DIR
        if inside.parent == inside:
            return None  # the root of a drive
        base = inside.parent


class Backup:
    """Index, log and copies of one run."""

    def __init__(self, base: Path | None, kind: str, log: Path | None = None):
        self.dir = None
        if base is not None:
            name = stamp() + (FULL_SUFFIX if kind == "full" else "")
            n = 1
            while (base / name).exists():
                n += 1
                name = f"{stamp()}-{n}{FULL_SUFFIX if kind == 'full' else ''}"
            self.dir = base / name
            (self.dir / "files").mkdir(parents=True)
            self._index = open(self.dir / INDEX, "w", encoding="utf-8", newline="\r\n")
            self._index.write("[Backup]\nVersion=2\n" + ("Type=full\n" if kind == "full" else "")
                              + f"Created={datetime.now():%Y-%m-%d %H:%M:%S}\n")
            log = self.dir / LOG
        assert log is not None
        log.parent.mkdir(parents=True, exist_ok=True)
        self.log_path = log
        self._log = open(log, "w", encoding="utf-8", newline="\r\n")
        self._log.write(f"USKMaker - file encoding\n{datetime.now():%Y-%m-%d %H:%M:%S}\n\n")
        self.count = 0

    def log(self, line: str) -> None:
        with contextlib.suppress(OSError):
            self._log.write(line + "\n")

    def save(self, file: Path, data: bytes, **values: str) -> None:
        """The copy is on the disk before the song is touched."""
        if self.dir is None:
            return
        self.count += 1
        name = f"{self.count:05d}_{file.name}"
        (self.dir / "files" / name).write_bytes(data)
        self._index.write(f"\n[File{self.count}]\nOriginal={os.path.abspath(file)}\nBackup={name}\n")
        self.note(**values)
        self._index.flush()
        os.fsync(self._index.fileno())

    def note(self, **values: str) -> None:
        if self.dir is not None:
            for k, v in values.items():
                self._index.write(f"{k}={v}\n")
            self._index.flush()

    def close(self) -> None:
        self._log.close()
        if self.dir is not None:
            self._index.close()


def read_index(d: Path) -> tuple[bool, list[dict]]:
    data = read(d / INDEX)
    if data is None:
        return False, []
    full, files, cur = False, [], None
    for line in data.decode("utf-8-sig", errors="replace").splitlines():
        if line.startswith("[File"):
            cur = {}
            files.append(cur)
        elif line.startswith("["):
            cur = None
        elif "=" in line:
            k, v = line.split("=", 1)
            if cur is not None:
                cur.setdefault(k, v)
            elif k == "Type" and v == "full":
                full = True
    return full, files


def list_backups(base: Path | None) -> list[dict]:
    out = []
    for d in sorted((p for p in base.iterdir() if p.is_dir()), key=lambda p: p.name, reverse=True) if base and base.is_dir() else []:
        full, files = read_index(d)
        if files:
            out.append({"dir": str(d), "name": d.name, "count": len(files), "full": full})
    return out


# --------------------------------------------------------------------- convert

def convert(plan: dict) -> dict:
    dirs = [Path(d) for d in plan["dirs"]]
    unwanted = plan.get("fields") or []
    base = backup_base(Path(plan["backupBase"]), dirs) if plan.get("backup", True) else None
    if plan.get("backup", True) and base is None:
        raise RuntimeError("no_backup")
    try:
        b = Backup(base, "", None if base else Path(plan["logDir"]) / f"file_encoding_{stamp()}.txt")
    except OSError as e:
        raise RuntimeError("no_backup") from e
    done = changed = failed = 0
    try:
        for n, item in enumerate(plan["files"]):
            if n % 5 == 0:
                emit({"progress": n})
            f = Path(item["file"])
            data = read(f)
            if data is None:
                failed += 1
                b.log(f"FAILED {f}: file cannot be read")
                continue
            if md5(data) != item["md5"]:
                changed += 1
                b.log(f"SKIPPED {f}: changed since the check")
                continue
            made = E.convert(data, item["encoding"], unwanted)
            if made is None:
                failed += 1
                b.log(f"FAILED {f}: text does not match the encoding {item['encoding']}")
                continue
            new, removed = made
            a = E.analyze(data)
            source = item["encoding"] + (" with BOM" if item["encoding"] == E.UTF8 and a.bom else "")
            source += f" with wrong tag #ENCODING:{a.wrong_tag}" if a.wrong_tag else ""
            try:
                b.save(f, data, From=source, To="UTF-8", Fields=", ".join(x[1:].split(":")[0].strip().upper() for x in removed),
                       OriginalMD5=md5(data), ConvertedMD5=md5(new))
            except OSError:
                failed += 1
                b.log(f"FAILED {f}: backup cannot be written, file is unchanged")
                continue
            if not replace(f, new):
                failed += 1
                b.log(f"FAILED {f}: file cannot be written")
                continue
            done += 1
            b.log(f"{f}: {source} -> UTF-8")
            for x in removed:
                b.log(f"  removed: {x}")
        b.log(f"\nConverted: {done}, changed since the check: {changed}, failed: {failed}")
    finally:
        b.close()
    return {"done": done, "changed": changed, "failed": failed, "log": str(b.log_path), "backup": str(b.dir) if b.dir else None}


def copy_all(plan: dict) -> dict:
    dirs = [Path(d) for d in plan["dirs"]]
    base = backup_base(Path(plan["backupBase"]), dirs)
    if base is None:
        raise RuntimeError("no_backup")
    try:
        b = Backup(base, "full")
    except OSError as e:
        raise RuntimeError("no_backup") from e
    done = failed = 0
    try:
        for n, f in enumerate(song_files(dirs)):
            if n % 25 == 0:
                emit({"progress": n})
            data = read(f)
            if data is not None and E.analyze(data).status == E.NO_SONG:
                continue
            try:
                if data is None:
                    raise OSError("file cannot be read")
                b.save(f, data, OriginalMD5=md5(data))
                done += 1
                b.log(str(f))
            except OSError as e:
                failed += 1
                b.log(f"FAILED {f}: {e}")
        b.log(f"\nCopied: {done}, failed: {failed}")
    finally:
        b.close()
    return {"done": done, "changed": 0, "failed": failed, "log": str(b.log_path), "backup": str(b.dir)}


# --------------------------------------------------------------------- restore

def _steps(base: Path) -> dict[str, list[tuple[str, str]]]:
    """Every conversion ever made here: file -> (before, after)."""
    out: dict[str, list[tuple[str, str]]] = {}
    for b in list_backups(base):
        for f in read_index(Path(b["dir"]))[1]:
            if f.get("OriginalMD5") and f.get("ConvertedMD5"):
                out.setdefault(os.path.normcase(f.get("Original", "")), []).append((f["OriginalMD5"], f["ConvertedMD5"]))
    return out


def _reached_by_tool(start: set[str], steps: list[tuple[str, str]], target: str) -> bool:
    known, grew = set(start) - {""}, True
    while grew:
        grew = False
        for a, b in steps:
            if (a in known) != (b in known):
                known |= {a, b}
                grew = True
    return target in known


def open_backup(d: Path) -> dict:
    full, files = read_index(d)
    if not files:
        raise RuntimeError("bad_backup")
    steps = _steps(d.parent)
    rows = []
    for n, f in enumerate(files):
        if n % 25 == 0:
            emit({"progress": n})
        rows.append(_restore_row(d, n, f, steps))
    rows.sort(key=lambda r: r["file"].lower())
    return {"dir": str(d), "full": full, "files": rows}


def _restore_row(d: Path, n: int, f: dict, steps: dict) -> dict:
    path = Path(f.get("Original", ""))
    name = Path(f.get("Backup", "")).name
    out = {"id": n, "file": str(path), "artist": "", "title": path.stem, "state": "damaged", "selected": False, "current": "",
           "from": f.get("From", ""), "fields": f.get("Fields", ""), "what": []}
    saved = read(d / "files" / name) if name else None
    if not path.is_absolute() or saved is None or md5(saved) != f.get("OriginalMD5"):
        return out
    old = E.analyze(saved)
    old_text = E.decode(saved, old.encoding)[0]
    data = read(path) if path.is_file() else None
    new_text, new = "", None
    if data is not None:
        out["current"] = md5(data)
        new = E.analyze(data)
        new_text = E.decode(data, new.encoding)[0]
    artist, title = E.names_of(new_text)
    if not title:
        artist, title = E.names_of(old_text)
    out["artist"], out["title"] = artist, title or path.stem

    made = f.get("ConvertedMD5", "")
    if made:
        source = out["from"]
        if source.startswith("UTF-8 with wrong tag"):
            out["fields"], source = out["fields"] or "ENCODING", ""
        out["from"] = source
        out["what"] = (["encoding"] if source not in ("", "UTF-8") else []) + (["fields"] if out["fields"] else [])
    else:
        out["from"] = old.encoding + (" with BOM" if old.encoding == E.UTF8 and old.bom else "")
        if new is not None and out["current"] != f["OriginalMD5"]:
            cut = lambda s: (lambda ls: ("".join(ls[:E._header_lines(ls)]), "".join(ls[E._header_lines(ls):])))(E.lines_of(s))  # noqa: E731
            (h0, b0), (h1, b1) = cut(old_text), cut(new_text)
            out["what"] = (["encoding"] if (old.encoding, old.bom) != (new.encoding, new.bom) else []) + \
                (["fields"] if h0 != h1 else []) + (["text"] if b0 != b1 else [])

    if not path.parent.is_dir():
        out["state"] = "noFolder"
    elif not path.exists():
        out["state"] = "missing"
    elif data is None:
        out["state"] = "damaged"
    elif out["current"] == f["OriginalMD5"]:
        out["state"] = "original"
    elif out["current"] == made:
        out["state"] = "ready"
    elif _reached_by_tool({f["OriginalMD5"], made}, steps.get(os.path.normcase(str(path)), []), out["current"]):
        out["state"] = "tool"
    else:
        out["state"] = "changed"
    # changes made by the user are not replaced unless he says so
    out["selected"] = out["state"] in ("ready", "tool", "missing")
    return out


class _Log:
    def __init__(self, path: Path):
        self.path = path
        self._f = open(path, "w", encoding="utf-8", newline="\r\n")

    def log(self, line: str) -> None:
        with contextlib.suppress(OSError):
            self._f.write(line + "\n")

    def close(self) -> None:
        self._f.close()


def restore(plan: dict) -> dict:
    d = Path(plan["dir"])
    _, files = read_index(d)
    if not files:
        raise RuntimeError("bad_backup")
    log = _Log(d / f"restore_{stamp()}.txt")
    log.log(f"USKMaker - file encoding\nRestore {d}\n")
    done = changed = failed = 0
    try:
        for k, item in enumerate(plan["files"]):
            if k % 5 == 0:
                emit({"progress": k})
            f = files[int(item["id"])]
            path = Path(f["Original"])
            saved = read(d / "files" / Path(f["Backup"]).name)
            if saved is None or md5(saved) != f.get("OriginalMD5"):
                failed += 1
                log.log(f"FAILED {path}: backup is missing or damaged")
                continue
            if not path.parent.is_dir():
                failed += 1
                log.log(f"FAILED {path}: folder does not exist any more")
                continue
            data = read(path) if path.is_file() else None
            if (md5(data) if data is not None else "") != item["current"]:
                changed += 1
                log.log(f"SKIPPED {path}: changed since the list was shown")
                continue
            if not replace(path, saved):
                failed += 1
                log.log(f"FAILED {path}: file cannot be written")
                continue
            done += 1
            log.log(f"{path}: restored")
        log.log(f"\nRestored: {done}, not selected: {len(files) - len(plan['files'])}, failed: {failed + changed}")
    finally:
        log.close()
    return {"done": done, "changed": changed, "failed": failed, "log": str(log.path), "backup": str(d)}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["check", "preview", "convert", "copy", "backups", "open", "restore"])
    ap.add_argument("--plan", required=True)
    args = ap.parse_args(argv)
    try:
        plan = json.loads(Path(args.plan).read_text(encoding="utf-8"))
        with contextlib.redirect_stdout(sys.stderr):
            if args.action == "check":
                result = check([Path(d) for d in plan["dirs"]], plan.get("fields") or [])
            elif args.action == "preview":
                f = Path(plan["file"])
                result = row(f, f.read_bytes(), plan.get("fields") or [], plan["encoding"])
            elif args.action == "convert":
                result = convert(plan)
            elif args.action == "copy":
                result = copy_all(plan)
            elif args.action == "backups":
                base = backup_base(Path(plan["backupBase"]), [Path(d) for d in plan["dirs"]])
                result = {"base": str(base) if base else None, "backups": list_backups(base)}
            elif args.action == "open":
                result = open_backup(Path(plan["dir"]))
            else:
                result = restore(plan)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        result = {"error": str(e) or type(e).__name__}
    emit(result)
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
