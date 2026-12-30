# -*- coding: utf-8 -*-
"""
check_updates.py - what "Update AI tools" would change.

    python -m pipeline.check_updates

Asks uv for the plan of the same command the setup script runs (step 6: same
requirements, same protection of the installed torch) with --dry-run, so
nothing is installed. Keep both in step.

Prints {"changes": [{"name", "from", "to"}]}, {"unsupported": true} (AMD
cards, whose setup uses other indexes) or {"error": true}
(details on stderr).
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from update_ytdlp import find_uv  # noqa: E402

NO_WINDOW = {"creationflags": 0x08000000} if os.name == "nt" else {}
_TORCH = re.compile(r"^(torch|torchaudio|torchvision)==")


def torch_pins(freeze: str) -> list[str]:
    return [line.strip() for line in freeze.splitlines() if _TORCH.match(line.strip())]


def build_args(pins: list[str], windows: bool) -> list[str] | None:
    """Packages and options after "uv pip install"; None = cannot be checked."""
    build = next((p.split("+", 1)[1] for p in pins if p.startswith("torch==") and "+" in p), "")
    if "rocm" in build:
        return None
    gpu = build.startswith("cu")
    args = [f"audio-separator[{'gpu' if gpu else 'cpu'}]>=0.44.0"]
    if gpu and windows:
        args.append("onnxruntime-gpu<1.21.0")
    if not windows and build:
        args += ["--extra-index-url", f"https://download.pytorch.org/whl/{build}", "--index-strategy", "unsafe-best-match"]
    return args


def parse_plan(output: str) -> list[dict]:
    """The " - name==1" / " + name==2" lines of uv, paired by name."""
    old: dict[str, str] = {}
    new: dict[str, str] = {}
    for line in re.sub(r"\x1b\[[0-9;]*m", "", output).splitlines():
        m = re.match(r"^\s*([-+])\s+([A-Za-z0-9._-]+)==(\S+)", line)
        if m:
            (old if m[1] == "-" else new)[m[2]] = m[3]
    return [{"name": n, "from": old.get(n), "to": v} for n, v in sorted(new.items()) if old.get(n) != v]


def check(python_exe: str) -> dict:
    uv = find_uv()
    if not uv:
        print("uv or torch not found", file=sys.stderr)
        return {"error": True}

    def run(*args: str, cwd: str | None = None) -> subprocess.CompletedProcess:
        return subprocess.run([uv, "pip", *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                              errors="replace", timeout=300, env={**os.environ, "NO_COLOR": "1"}, **NO_WINDOW)

    pins = torch_pins(run("freeze", "--python", python_exe).stdout)
    if not pins:
        print("uv or torch not found", file=sys.stderr)
        return {"error": True}
    extra = build_args(pins, os.name == "nt")
    if extra is None:
        return {"unsupported": True}
    req = str(Path(__file__).resolve().parent.parent / "requirements.txt")
    # uv splits the value of -c on spaces: a relative name has none
    with tempfile.TemporaryDirectory() as tmp:
        Path(tmp, "keep-torch.txt").write_text("\n".join(pins) + "\n", encoding="ascii")
        r = run("install", "--python", python_exe, "--dry-run", "--upgrade", "-c", "keep-torch.txt", "-r", req, *extra, cwd=tmp)
    if r.returncode != 0:
        print(r.stderr[-2000:], file=sys.stderr)
        return {"error": True}
    return {"changes": parse_plan(r.stderr + "\n" + r.stdout)}


if __name__ == "__main__":
    try:
        result = check(sys.executable)
    except Exception as e:  # noqa: BLE001 - never a traceback for the interface
        print(repr(e), file=sys.stderr)
        result = {"error": True}
    print(json.dumps(result, ensure_ascii=False))
