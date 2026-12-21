"""Leitura e escrita do chart pelo fetch_assets.py (sem rede)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import fetch_assets  # noqa: E402


def test_header_em_chart_windows_1252(tmp_path):
    txt = tmp_path / "x.txt"
    txt.write_bytes("#TITLE:Coração\n#ENCODING:CP1252\n: 0 1 1 lá\nE\n".encode("cp1252"))
    fetch_assets._upsert_header(txt, "COVER", "c.jpg")
    assert txt.read_text(encoding="utf-8") == "#TITLE:Coração\n#COVER:c.jpg\n: 0 1 1 lá\nE\n"
