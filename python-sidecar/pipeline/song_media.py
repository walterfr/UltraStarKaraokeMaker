# -*- coding: utf-8 -*-
"""
song_media.py - the user's own cover, background or video for a FINISHED song,
and the conversion of its video to MP4 (H.264).

    python -m pipeline.song_media set --dir DIR --kind cover|background|video --source FILE
        {"file", "previous"}   the file it replaces stays in the folder with a date
    python -m pipeline.song_media unset --dir DIR --kind cover|background|video
        {"file"}   forgets it; media.rs has put the file in the recycle bin before
    python -m pipeline.song_media convert --dir DIR [--allow-loss]
        {"file", "org", "lossless", "sizeBefore", "sizeAfter"} or {"needsConfirm": codec}

The conversion repackages without any loss when the picture already is H.264 and
encodes again otherwise, never larger than the original, which stays as "[ORG]".
Prints JSON lines: {"progress": 0-100} while converting, then the result or
{"error": code, "file": name}; the window has the texts of the codes. Nothing in
the song changes before the new file is ready.
"""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fetch_assets import _find_audio, _find_chart_txt, _package_value, _read_chart, _update_json, _upsert_header  # noqa: E402
from pipeline.proc_utils import ensure_ffmpeg_on_path, ffmpeg_exe, ffprobe_exe  # noqa: E402

ORG = "[ORG]"
WORK_DIR = "_video_work"  # same name in media.rs, which removes it after a cancel
IMAGE_EXTS = (".jpg", ".jpeg", ".png")
VIDEO_EXTS = (".mp4", ".m4v", ".mkv", ".webm", ".avi", ".mov", ".mpg", ".mpeg", ".wmv", ".flv", ".divx")
# kind -> (chart header, song_data.json field, mark in the file name, link header, link field)
KINDS = {
    "cover": ("COVER", "cover_filename", " [CO]", "COVERURL", "cover_url"),
    "background": ("BACKGROUND", "background_filename", " [BG]", None, None),
    "video": ("VIDEO", "video_filename", "", "VIDEOURL", "video_url"),
}
# These store a picture in fewer bytes than H.264 does: at the same size the
# copy is a little worse, so the user is asked first.
DENSER_CODECS = {"hevc": "H.265 (HEVC)", "av1": "AV1", "vp9": "VP9", "vvc": "H.266 (VVC)"}
CRF = 18  # visually the same as the source
DURATION_TOLERANCE_S = 0.5
STALL_S = 180
NO_WINDOW = {"creationflags": 0x08000000} if os.name == "nt" else {}


class UserError(Exception):
    """A code the window has a text for, and the file it is about."""

    def __init__(self, code: str, file: str = ""):
        super().__init__(code)
        self.code, self.file = code, file


def emit(data: dict) -> None:
    print(json.dumps(data, ensure_ascii=False), file=sys.__stdout__, flush=True)


def _dated(path: Path) -> Path:
    stamp = datetime.now().strftime("%Y-%m-%d_%H-%M")
    new, n = path.with_name(f"{path.stem} {stamp}{path.suffix}"), 2
    while new.exists():
        new = path.with_name(f"{path.stem} {stamp}_{n}{path.suffix}")
        n += 1
    return new


def _rename(src: Path, dest: Path) -> None:
    try:
        os.replace(src, dest)
    except PermissionError:
        raise UserError("locked", src.name)


def _chart(d: Path) -> Path:
    chart = _find_chart_txt(d)
    if chart is None:
        raise UserError("no_chart")
    return chart


def _drop_header(txt: Path, key: str) -> None:
    lines = _read_chart(txt).splitlines()
    kept = [ln for ln in lines if not ln.strip().upper().startswith(f"#{key}:")]
    if len(kept) != len(lines):
        txt.write_text("\n".join(kept) + "\n", encoding="utf-8")


def _write(d: Path, chart: Path, kind: str, name: str, *, new_source: bool, gap: float | None = None) -> None:
    header, field, _, url_header, url_field = KINDS[kind]
    _upsert_header(chart, header, name)
    _update_json(d, field, name)
    if not new_source:
        return
    # link and offset belonged to the previous file
    if url_header:
        _drop_header(chart, url_header)
        _update_json(d, url_field, None)
    if kind == "video":
        if gap is None:
            _drop_header(chart, "VIDEOGAP")
        else:
            _upsert_header(chart, "VIDEOGAP", f"{gap:g}")
        _update_json(d, "video_gap", gap)


# -------------------------------------------------------------------------- set

def _check_image(path: Path) -> None:
    from PIL import Image
    try:
        with Image.open(path) as im:
            ok = im.format in ("JPEG", "PNG")
            im.verify()
    except Exception:
        ok = False
    if not ok:
        raise UserError("image", path.name)


def _video_offset(d: Path, chart: Path, video: Path) -> float | None:
    """Where the music of the video starts in the song; None = unknown (0)."""
    name = _package_value(d, chart, "audio_filename", "MP3")
    audio = d / name if name and (d / name).is_file() else _find_audio(d)
    if audio is None:
        return None
    try:
        from pipeline.video_sync import estimate_video_offset
        gap = estimate_video_offset(audio, video, work_dir=d / WORK_DIR)
        return round(gap, 3) if gap else None
    except Exception:
        traceback.print_exc()
        return None


def set_media(d: Path, kind: str, source: Path) -> dict:
    chart = _chart(d)
    if not source.is_file():
        raise UserError("image" if kind != "video" else "video", source.name)
    ext = source.suffix.lower()
    if kind == "video":
        if ext not in VIDEO_EXTS or probe(source) is None:
            raise UserError("video", source.name)
    else:
        if ext not in IMAGE_EXTS:
            raise UserError("image", source.name)
        _check_image(source)
        ext = ".jpg" if ext == ".jpeg" else ext

    old_name = _package_value(d, chart, KINDS[kind][1], KINDS[kind][0])
    old = d / old_name if old_name else None
    if old and old.is_file() and old.resolve() == source.resolve():
        return {"file": old.name, "previous": None}

    dest = d / f"{chart.stem}{KINDS[kind][2]}{ext}"
    work = d / WORK_DIR
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir()
    try:
        part = work / dest.name
        shutil.copyfile(source, part)
        gap = _video_offset(d, chart, part) if kind == "video" else None
        previous = None
        moved: list[tuple[Path, Path]] = []
        try:
            # the file in use, and any other one that already has the new name
            for p in dict.fromkeys(x for x in (old, dest) if x and x.is_file()):
                if p.resolve() == source.resolve():
                    continue
                kept = _dated(p)
                _rename(p, kept)
                moved.append((kept, p))
                previous = previous or kept.name
            if not dest.exists():  # it does when the chosen file has this very name
                _rename(part, dest)
            _write(d, chart, kind, dest.name, new_source=True, gap=gap)
        except Exception:
            for kept, p in moved:
                with contextlib.suppress(OSError):
                    os.replace(kept, p)
            raise
        return {"file": dest.name, "previous": previous}
    finally:
        shutil.rmtree(work, ignore_errors=True)


def unset_media(d: Path, kind: str) -> dict:
    chart = _chart(d)
    header, field, _, url_header, url_field = KINDS[kind]
    name = _package_value(d, chart, field, header) or ""
    for key in (header, url_header, "VIDEOGAP" if kind == "video" else None):
        if key:
            _drop_header(chart, key)
    for key in (field, url_field, "video_gap" if kind == "video" else None):
        if key:
            _update_json(d, key, None)
    return {"file": name}


def _song_video(d: Path) -> Path:
    name = _package_value(d, _chart(d), "video_filename", "VIDEO")
    if not name or not (d / name).is_file():
        raise UserError("video", name or "")
    return d / name


# ---------------------------------------------------------------------- convert

def probe(path: Path) -> dict | None:
    """Codec, pixel format, size and length of the picture; None = no video."""
    try:
        out = subprocess.run(
            [ffprobe_exe(), "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60, **NO_WINDOW)
        data = json.loads(out.stdout or "{}")
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"
                  and not s.get("disposition", {}).get("attached_pic")), None)
    if video is None:
        return None
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)

    def number(value) -> float:
        try:
            return float(value)
        except (TypeError, ValueError):
            return 0.0
    return {
        "codec": video.get("codec_name", ""), "pix_fmt": video.get("pix_fmt", ""),
        "width": int(video.get("width", 0)), "height": int(video.get("height", 0)),
        "duration": number(data.get("format", {}).get("duration")) or number(video.get("duration")),
        "index": video["index"], "audio": audio.get("codec_name") if audio else None,
    }


def _ffmpeg(args: list[str], duration: float, span: tuple[float, float] | None, cwd: Path) -> bool:
    """Runs ffmpeg; reports `span` (from, to) percent while it goes."""
    cmd = [ffmpeg_exe(), "-y", "-hide_banner", "-nostdin", "-loglevel", "error", "-progress", "pipe:1", *args]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=sys.__stderr__, cwd=str(cwd),
                            text=True, encoding="utf-8", errors="replace", **NO_WINDOW)
    # ffmpeg can wait forever after an encoder error: no news for long = stop
    moved, position = time.monotonic(), ""
    done_reading = threading.Event()

    def watch() -> None:
        while not done_reading.wait(5):
            if time.monotonic() - moved > STALL_S:
                proc.kill()
    threading.Thread(target=watch, daemon=True).start()
    last = -1
    for line in proc.stdout:
        if line.startswith("out_time_us=") and line != position:
            moved, position = time.monotonic(), line
        m = re.match(r"out_time_us=(\d+)", line)
        if m and span and duration > 0:
            done = min(1.0, int(m.group(1)) / 1e6 / duration)
            percent = int(span[0] + (span[1] - span[0]) * done)
            if percent != last:
                last = percent
                emit({"progress": percent})
    done_reading.set()
    return proc.wait() == 0


def _good(path: Path, info: dict) -> bool:
    """The copy plays, is H.264 and lasts as long as the original."""
    new = probe(path) if path.is_file() else None
    if new is None or new["codec"] != "h264":
        return False
    if info["duration"] and abs(new["duration"] - info["duration"]) > DURATION_TOLERANCE_S:
        return False
    for where in (["-t", "3"], ["-sseof", "-3"]):
        r = subprocess.run([ffmpeg_exe(), "-v", "error", "-xerror", *where, "-i", str(path), "-map", "0:v:0", "-f", "null", "-"],
                           capture_output=True, **NO_WINDOW)
        if r.returncode != 0:
            return False
    return True


def convert(d: Path, allow_loss: bool) -> dict:
    chart = _chart(d)
    src = _song_video(d)
    info = probe(src)
    if info is None:
        raise UserError("video", src.name)
    copy_picture = info["codec"] == "h264" and info["pix_fmt"] in ("yuv420p", "yuvj420p")
    if info["codec"] in DENSER_CODECS and not allow_loss:
        return {"needsConfirm": DENSER_CODECS[info["codec"]]}

    limit = src.stat().st_size
    work = d / WORK_DIR
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir()
    try:
        out = work / "out.mp4"
        maps = ["-map", f"0:{info['index']}", "-map", "0:a:0?", "-map_metadata", "0"]
        audio_kbps = 128
        audio = ["-c:a", "copy"] if info["audio"] in ("aac", "mp3") else ["-c:a", "aac", "-b:a", f"{audio_kbps}k"]
        end = ["-movflags", "+faststart", "-f", "mp4"]
        lossless = False
        if copy_picture:
            lossless = (_ffmpeg(["-fflags", "+genpts", "-i", str(src), *maps, "-c:v", "copy", *audio, *end, str(out)],
                                info["duration"], (0, 90), work) and _good(out, info))
        if not lossless:
            # the same frame timing in both passes: with a different number of
            # frames x264 rejects the second one
            picture = ["-fps_mode", "vfr", "-c:v", "libx264", "-preset", "slow", "-pix_fmt", "yuv420p"]
            if info["width"] % 2 or info["height"] % 2:
                picture += ["-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2"]
            source = ["-fflags", "+genpts", "-i", str(src)]
            # -fs: no point in going on once it is larger than the original
            ok = _ffmpeg([*source, *maps, *picture, "-crf", str(CRF), *audio, "-fs", str(limit + 1), *end, str(out)],
                         info["duration"], (0, 45), work)
            if not (ok and out.stat().st_size <= limit and _good(out, info)):
                if not info["duration"]:
                    raise UserError("convert", src.name)
                for share in (0.97, 0.90):
                    sound = 0 if info["audio"] is None else audio_kbps * 1000
                    if audio[1] == "copy":
                        sound = _audio_bitrate(src) or sound
                    rate = int(limit * 8 * share / info["duration"] - sound)
                    if rate < 50_000:
                        raise UserError("convert", src.name)
                    pace = ["-b:v", str(rate), "-passlogfile", "pass"]
                    ok = (_ffmpeg([*source, "-map", f"0:{info['index']}", *picture, *pace, "-pass", "1", "-an", "-f", "mp4", "pass1.mp4"],
                                  info["duration"], (45, 68), work)
                          and _ffmpeg([*source, *maps, *picture, *pace, "-pass", "2", *audio, *end, str(out)],
                                      info["duration"], (68, 97), work))
                    if ok and out.stat().st_size <= limit and _good(out, info):
                        break
                else:
                    raise UserError("convert", src.name)

        # Ready: only quick file operations from here on.
        stem = re.sub(rf"\s*{re.escape(ORG)}.*$", "", src.stem, flags=re.IGNORECASE)
        org = d / f"{stem} {ORG}{src.suffix}"
        if org.exists():
            org = _dated(org)
        new = d / f"{stem}.mp4"
        size = out.stat().st_size
        emit({"progress": 98})  # no cancelling while the files are swapped (MediaTiles.tsx)
        steps: list[tuple[Path, Path]] = []
        try:
            _rename(src, org)
            steps.append((org, src))
            if new.exists():  # an unrelated .mp4 with the name we need
                kept = _dated(new)
                _rename(new, kept)
                steps.append((kept, new))
            _rename(out, new)
            steps.append((new, out))
            _write(d, chart, "video", new.name, new_source=False)
        except Exception:
            for now, before in reversed(steps):
                with contextlib.suppress(OSError):
                    os.replace(now, before)
            raise
        return {"file": new.name, "org": org.name, "lossless": lossless, "sizeBefore": limit, "sizeAfter": size}
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _audio_bitrate(path: Path) -> int | None:
    try:
        out = subprocess.run([ffprobe_exe(), "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=bit_rate",
                              "-of", "default=nw=1:nk=1", str(path)], capture_output=True, text=True, timeout=60, **NO_WINDOW)
        return int(out.stdout.strip())
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["set", "unset", "convert"])
    ap.add_argument("--dir", required=True)
    ap.add_argument("--kind", choices=list(KINDS))
    ap.add_argument("--source")
    ap.add_argument("--allow-loss", action="store_true")
    args = ap.parse_args(argv)
    d = Path(args.dir).absolute()
    with contextlib.redirect_stdout(sys.stderr):
        ensure_ffmpeg_on_path()
        try:
            if args.action == "set":
                result = set_media(d, args.kind, Path(args.source))
            elif args.action == "unset":
                result = unset_media(d, args.kind)
            else:
                result = convert(d, args.allow_loss)
        except UserError as e:
            result = {"error": e.code, "file": e.file}
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            result = {"error": "failed", "file": str(e) or type(e).__name__}
    emit(result)
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
