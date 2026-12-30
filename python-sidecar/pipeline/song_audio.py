# -*- coding: utf-8 -*-
"""
song_audio.py - lists and rebuilds the sound of a FINISHED song.

    python -m pipeline.song_audio list --dir DIR
    python -m pipeline.song_audio rebuild --dir DIR --source FILE_OR_LINK --mode instrumental
                                 --format mp3 [--stems] [--allow-length]

Notes, lyrics and timing are never touched: in the .txt and song_data.json only
the names of the sound files change, and only when they are different.
Prints ONE JSON line to stdout; everything else goes to stderr.
"""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import shutil
import sys
import traceback
from pathlib import Path

from .audio_files import (
    AUDIO_EXTS, HARMONIES, INSTRUMENTAL, ORG, ORIGINAL, SOUND_MODES, UNKNOWN, VOCALS,
    audio_info, copy_as_org, duration_s, new_org_path, org_files, song_audio_files,
)
from .i18n import set_ui_lang, t

# A different version of the song (radio edit, live) is off by more than this.
LENGTH_WARN_S = 2.0
WORK_DIR = "_audio_work"


class UserError(Exception):
    """Message meant for the screen, without a traceback."""


# ------------------------------------------------------------------ chart files

def find_chart(d: Path) -> Path | None:
    from fetch_assets import _find_chart_txt
    return _find_chart_txt(d)


def _decode(data: bytes) -> tuple[str, str]:
    """Text and the encoding to write it back with (BOM included)."""
    for enc in ("utf-8-sig" if data.startswith(b"\xef\xbb\xbf") else "utf-8", "cp1252"):
        try:
            return data.decode(enc), enc
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1"), "latin-1"


def _header(line: str) -> tuple[str, str] | None:
    s = line.strip().lstrip("\ufeff")
    if not s.startswith("#") or ":" not in s:
        return None
    key, value = s[1:].split(":", 1)
    return key.strip().upper(), value.strip()


def read_headers(txt: Path) -> dict[str, str]:
    text, _ = _decode(txt.read_bytes())
    return dict(h for h in map(_header, text.splitlines()) if h)


def update_headers(txt: Path, values: dict[str, str | None]) -> None:
    """Sets (or, with None, removes) headers; every other byte stays the same."""
    text, enc = _decode(txt.read_bytes())
    eol = "\r\n" if "\r\n" in text else "\n"
    out, seen, last = [], set(), 0
    for line in text.splitlines(keepends=True):
        head = _header(line)
        if head and head[0] in values:
            key = head[0]
            if key in seen or values[key] is None:
                seen.add(key)
                continue
            seen.add(key)
            end = line[len(line.rstrip("\r\n")):]
            line = f"#{key}:{values[key]}{end}"
        out.append(line)
        if head:
            last = len(out)
    missing = [f"#{k}:{v}{eol}" for k, v in values.items() if v is not None and k not in seen]
    out[last:last] = missing
    new = "".join(out)
    if new == text:
        return
    try:
        data = new.encode(enc)
    except UnicodeEncodeError:
        data = new.encode("utf-8")
    part = txt.with_name(f"_part {txt.name}")
    part.write_bytes(data)
    part.replace(txt)


def update_song_json(d: Path, values: dict[str, str | None]) -> None:
    path = d / "song_data.json"
    if not path.is_file():
        return
    data = json.loads(path.read_text(encoding="utf-8"))
    if all(data.get(k) == v for k, v in values.items()):
        return
    data.update(values)
    part = path.with_name("_part song_data.json")
    part.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    part.replace(path)


def game_file_name(d: Path, chart: Path | None) -> str | None:
    headers = read_headers(chart) if chart else {}
    return headers.get("AUDIO") or headers.get("MP3")


# ------------------------------------------------------------------------- list

def list_audio(d: Path) -> dict:
    chart = find_chart(d)
    game = game_file_name(d, chart)
    orgs = org_files(d)
    files = []
    for p in song_audio_files(d):
        kind, shift = audio_info(p, game)
        files.append({"file": p.name, "path": str(p), "duration": duration_s(p), "kind": kind, "transpose": shift,
                      "inGame": p.name == game, "org": p in orgs})
    # originals first (newest on top), then the game file, then the rest
    files.sort(key=lambda f: (0, orgs.index(d / f["file"])) if f["org"] else (1 if f["inGame"] else 2, 0))
    headers = read_headers(chart) if chart else {}
    return {"files": files, "hasStems": bool(headers.get("VOCALS") or headers.get("INSTRUMENTAL"))}


# ---------------------------------------------------------------------- rebuild

def rebuild(d: Path, source: str, mode: str, fmt: str, stems_wanted: bool, allow_length: bool) -> dict:
    import main as gen  # heavy: only here
    from .proc_utils import ensure_ffmpeg_on_path

    ensure_ffmpeg_on_path()
    chart = find_chart(d)
    if chart is None:
        raise UserError(t("audio.no_chart", path=d))
    game_name = game_file_name(d, chart)
    game = d / game_name if game_name else None
    has_game = bool(game and game.is_file())
    base = Path(game_name).stem if game_name else chart.stem
    game_kind, game_shift = audio_info(game, game_name) if has_game else (UNKNOWN, 0)

    url = source if source.startswith(("http://", "https://")) else None
    file = None if url else Path(source)
    if file and not file.is_file():
        raise UserError(t("audio.no_source", path=file))
    inside = bool(file and file.parent.resolve() == d.resolve())
    src_kind, src_shift = (ORIGINAL, 0)
    if inside:
        src_kind, src_shift = audio_info(file, game_name)
    if src_kind in (INSTRUMENTAL, HARMONIES, VOCALS):
        raise UserError(t("audio.no_voice", file=file.name))

    work = d / WORK_DIR
    shutil.rmtree(work, ignore_errors=True)
    try:
        wav = gen.get_source_audio(url, str(file) if file else None, work / "raw").audio_wav

        old_len = duration_s(game) if has_game else None
        new_len = duration_s(wav)
        if not allow_length and old_len and new_len and abs(old_len - new_len) > LENGTH_WARN_S:
            return {"lengthMismatch": [old_len, new_len]}

        # The notes follow the game file: another recording has to be moved to
        # the same key (songs generated with a transposition).
        shift = game_shift - src_shift
        new: dict[str, Path] = {}

        def convert(src: Path, name: str, kind: str) -> None:
            part = work / name
            gen.convert_audio(src, part, audio_format=fmt, pitch_semitones=shift,
                              kind=kind, total_shift=game_shift)
            new[name] = part

        final_name = f"{base}.{fmt}"
        voc_name, instr_name = f"{base} [VOC].{fmt}", f"{base} [INSTR].{fmt}"
        sound = wav
        if mode != ORIGINAL or stems_wanted:
            stems = gen.separate_vocals(wav, work / "stems", device=gen.resolve_device("auto"))
            if mode != ORIGINAL:
                sound = stems.instrumental
            if mode == HARMONIES:
                backing = gen.isolate_backing_vocals(stems.vocals, work / "backing")
                sound = work / "mix.wav"
                gen.mix_backing_into_instrumental(stems.instrumental, backing, sound)
            if stems_wanted:
                convert(stems.vocals, voc_name, VOCALS)
                convert(stems.instrumental, instr_name, INSTRUMENTAL)
        convert(sound, final_name, mode)

        # Everything is ready: from here on only quick file operations.
        orgs = org_files(d)
        saved_org = None
        if has_game and not orgs and game_kind in (ORIGINAL, UNKNOWN) and game.suffix.lower() in AUDIO_EXTS:
            dest = new_org_path(d, base, game.suffix.lower())
            if game_shift and audio_info(game)[0] == UNKNOWN:
                # no tag to tell that this copy is transposed: write it
                gen.convert_audio(game, dest, audio_format=dest.suffix[1:], kind=ORIGINAL,
                                  total_shift=game_shift)
            else:
                copy_as_org(game, dest)
            saved_org = dest.name
        if not inside:
            if file and file.suffix.lower() in AUDIO_EXTS:
                dest = new_org_path(d, base, file.suffix.lower())
                copy_as_org(file, dest)
            else:
                dest = new_org_path(d, base, f".{fmt}")
                gen.convert_audio(wav, dest, audio_format=fmt, kind=ORIGINAL)
            saved_org = dest.name

        for name, part in new.items():
            try:
                os.replace(part, d / name)
            except PermissionError:
                raise UserError(t("audio.locked", file=name))
        headers = {"MP3": final_name, "VOCALS": None, "INSTRUMENTAL": None}
        if "AUDIO" in read_headers(chart):
            headers["AUDIO"] = final_name
        fields = {"mp3_filename": final_name, "vocals_filename": None, "instrumental_filename": None}
        if stems_wanted:
            headers.update(VOCALS=voc_name, INSTRUMENTAL=instr_name)
            fields.update(vocals_filename=voc_name, instrumental_filename=instr_name)
        if url:
            headers["AUDIOURL"] = fields["audio_url"] = url
        update_headers(chart, headers)
        update_song_json(d, fields)
        if not inside:
            # separated tracks of the previous recording would mislead the editor
            shutil.rmtree(d / "_work" / "stems", ignore_errors=True)
            (d / "_voice_curve.json").unlink(missing_ok=True)
        return {"file": final_name, "org": saved_org, "mode": mode,
                "previous": game_name if has_game and game_name != final_name else None}
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main(argv: list[str] | None = None) -> int:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    set_ui_lang(os.environ.get("USKMAKER_LANG"))
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["list", "rebuild"])
    ap.add_argument("--dir", required=True)
    ap.add_argument("--source")
    ap.add_argument("--mode", choices=SOUND_MODES)
    ap.add_argument("--format", choices=["mp3", "ogg"], default="mp3")
    ap.add_argument("--stems", action="store_true")
    ap.add_argument("--allow-length", action="store_true")
    args = ap.parse_args(argv)
    d = Path(args.dir)
    with contextlib.redirect_stdout(sys.stderr):
        try:
            result = list_audio(d) if args.action == "list" else rebuild(
                d, args.source, args.mode, args.format, args.stems, args.allow_length)
        except UserError as e:
            result = {"error": str(e)}
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            result = {"error": str(e) or type(e).__name__}
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
