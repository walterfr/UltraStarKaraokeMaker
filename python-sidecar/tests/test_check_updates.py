"""The plan shown before "Update AI tools" (check_updates.py)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import check_updates as C  # noqa: E402

PLAN = """Resolved 6 packages in 150ms
Would uninstall 2 packages
 - idna==3.7
 + idna==3.22
 - rich==13.7.0
 + rich==15.0.0
 + six==1.17.0
 - torch==2.8.0+cu126
 + torch==2.8.0+cu126
"""


def test_plan_of_uv():
    assert C.parse_plan(PLAN) == [
        {"name": "idna", "from": "3.7", "to": "3.22"},
        {"name": "rich", "from": "13.7.0", "to": "15.0.0"},
        {"name": "six", "from": None, "to": "1.17.0"},
    ]
    assert C.parse_plan("Checked 6 packages in 0.07ms\nWould make no changes\n") == []


def test_same_packages_as_the_setup_script():
    ps1 = (Path(__file__).resolve().parents[2] / "scripts" / "setup-sidecar.ps1").read_text(encoding="utf-8-sig")
    pins = C.torch_pins("rich==1\ntorch==2.8.0+cu126\ntorchcodec==0.7\ntorchaudio==2.8.0+cu126\n")
    assert pins == ["torch==2.8.0+cu126", "torchaudio==2.8.0+cu126"]
    for package in C.build_args(pins, windows=True):
        assert f'"{package}"' in ps1
    assert C.build_args(["torch==2.8.0+cpu"], windows=True) == ["audio-separator[cpu]>=0.44.0"]
    assert C.build_args(["torch==2.9.1+rocm7.13.0a20260421"], windows=True) is None
    assert "https://download.pytorch.org/whl/cu126" in C.build_args(pins, windows=False)
