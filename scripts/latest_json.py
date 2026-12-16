#!/usr/bin/env python3
"""Gera o latest.json (manifesto do updater do Tauri) a partir das assinaturas
.sig que já estão no Release, em vez de mesclar com o manifesto anterior: na
v2.14.2 a leitura do anterior falhou em silêncio e o Windows sumiu do OTA.
Qualquer falha aqui derruba o job.

Uso: python scripts/latest_json.py v2.14.2 latest.json   (precisa do gh logado)
"""
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

PLATFORMS = {
    "-setup.exe.sig": ("windows-x86_64", "windows-x86_64-nsis"),
    ".AppImage.sig": ("linux-x86_64", "linux-x86_64-appimage"),
}


def gh(*args: str) -> str:
    return subprocess.run(["gh", *args], check=True, capture_output=True,
                          encoding="utf-8").stdout


def main(tag: str, out: str) -> None:
    repo = os.environ.get("GITHUB_REPOSITORY", "walterfr/UltraStarKaraokeMaker")
    platforms = {}
    with tempfile.TemporaryDirectory() as tmp:
        gh("release", "download", tag, "-R", repo, "--pattern", "*.sig", "--dir", tmp)
        for sig in sorted(Path(tmp).iterdir()):
            for suffix, names in PLATFORMS.items():
                if sig.name.endswith(suffix):
                    url = f"https://github.com/{repo}/releases/download/{tag}/{sig.name[:-4]}"
                    entry = {"signature": sig.read_text("utf-8").strip(), "url": url}
                    platforms.update({name: entry for name in names})
    if not platforms:
        sys.exit(f"nenhuma assinatura conhecida no release {tag}")
    manifest = {
        "version": tag.removeprefix("v"),
        "notes": json.loads(gh("release", "view", tag, "-R", repo, "--json", "body"))["body"],
        "pub_date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": platforms,
    }
    Path(out).write_text(json.dumps(manifest, ensure_ascii=False, indent=2), "utf-8")
    print(manifest["version"], *sorted(platforms))


if __name__ == "__main__":
    main(*sys.argv[1:])
