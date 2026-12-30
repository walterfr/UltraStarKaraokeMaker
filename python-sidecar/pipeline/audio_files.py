# -*- coding: utf-8 -*-
"""
audio_files.py - which recording is which in a song folder.

    Artist - Title.mp3          what the game plays
    Artist - Title [ORG].mp3    the original recording, with the vocals
    ... [VOC] / [INSTR]         separated tracks (convention of the community)

The kind and the transposition are also written as tags inside the files, so
they survive a cleanup of the logs. Older songs have no tags: for those the
log of the generation still tells what the game file is.
"""

from __future__ import annotations

import re
import shutil
from datetime import datetime
from pathlib import Path

ORG = "[ORG]"
AUDIO_EXTS = (".mp3", ".ogg", ".m4a", ".opus", ".wav", ".flac", ".aac", ".wma")

INSTRUMENTAL, HARMONIES, ORIGINAL = "instrumental", "harmonies", "original"
VOCALS, UNKNOWN = "vocals", "unknown"
SOUND_MODES = (INSTRUMENTAL, HARMONIES, ORIGINAL)

KIND_TAG = "uskmaker_audio"
TRANSPOSE_TAG = "uskmaker_transpose"
# Two copies of one recording differ by codec padding only.
SAME_RECORDING_S = 1.0


def tag_args(kind: str, transpose: int = 0) -> list[str]:
    """ffmpeg arguments that write our tags."""
    return ["-metadata", f"{KIND_TAG}={kind}", "-metadata", f"{TRANSPOSE_TAG}={int(transpose)}"]


def _read_tag(path: Path, name: str) -> str | None:
    try:
        import mutagen
        tags = mutagen.File(str(path)).tags
        if tags is None:
            return None
        for key in tags.keys():
            if key.lower() in (name, f"txxx:{name}"):
                value = tags[key]
                value = getattr(value, "text", value)
                return str(value[0] if isinstance(value, (list, tuple)) else value)
    except Exception:
        pass
    return None


def _from_log(song_dir: Path) -> tuple[str, int] | None:
    """(kind, transpose) of the game file, for songs made before the tags."""
    try:
        log = (song_dir / "pipeline_debug.log").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    found = re.findall(r"\(backtrack=(True|False), transpose=(-?\d+), fonte=(.*)\)", log)
    if not found:
        return None
    backtrack, transpose, source = found[-1]
    if backtrack == "False":
        kind = ORIGINAL
    else:
        kind = HARMONIES if "harmonias" in Path(source.replace("\\", "/")).name else INSTRUMENTAL
    return kind, int(transpose)


def audio_info(path: Path, game_file: str | None = None) -> tuple[str, int]:
    """(kind, transpose) of one file of a song folder."""
    kind = _read_tag(path, KIND_TAG)
    if kind:
        try:
            return kind, int(_read_tag(path, TRANSPOSE_TAG) or 0)
        except ValueError:
            return kind, 0
    name = path.stem.upper()
    for mark, by_name in ((ORG, ORIGINAL), ("[VOC]", VOCALS), ("[INSTR]", INSTRUMENTAL)):
        if mark in name:
            return by_name, 0
    if path.name == game_file:
        return _from_log(path.parent) or (UNKNOWN, 0)
    return UNKNOWN, 0


def duration_s(path: Path) -> float | None:
    try:
        import mutagen
        length = float(mutagen.File(str(path)).info.length)
        if length > 0:
            return length
    except Exception:
        pass
    try:
        import soundfile as sf
        info = sf.info(str(path))
        return info.frames / info.samplerate
    except Exception:
        return None


def song_audio_files(song_dir: Path) -> list[Path]:
    return sorted(
        (p for p in song_dir.iterdir()
         if p.is_file() and p.suffix.lower() in AUDIO_EXTS and not p.name.startswith("_")),
        key=lambda p: p.name.lower(),
    )


def org_files(song_dir: Path) -> list[Path]:
    """Originals with the vocals, the newest first (an undated one is the oldest)."""
    found = [p for p in song_audio_files(song_dir) if ORG in p.stem.upper()]
    return sorted(found, key=lambda p: p.stem.upper().split(ORG)[-1], reverse=True)


def new_org_path(song_dir: Path, base: str, ext: str) -> Path:
    """First free name: "[ORG]", then "[ORG] 2026-12-27_02-21", then "..._2"."""
    if not org_files(song_dir):
        return song_dir / f"{base} {ORG}{ext}"
    stamp = datetime.now().strftime("%Y-%m-%d_%H-%M")
    path, n = song_dir / f"{base} {ORG} {stamp}{ext}", 2
    while path.exists():
        path = song_dir / f"{base} {ORG} {stamp}_{n}{ext}"
        n += 1
    return path


def is_same_recording(a: Path, b: Path) -> bool:
    da, db = duration_s(a), duration_s(b)
    return da is not None and db is not None and abs(da - db) <= SAME_RECORDING_S


def copy_as_org(src: Path, dest: Path) -> None:
    """Byte for byte: no second lossy encoding of the original."""
    part = dest.with_name(f"_part {dest.name}")
    try:
        shutil.copyfile(src, part)
        part.replace(dest)
    finally:
        part.unlink(missing_ok=True)
