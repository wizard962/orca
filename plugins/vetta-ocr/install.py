"""Install from a temporary copy so packaging never alters Orca's approved files."""

import os
import shutil
import subprocess
import sys
import tempfile
import venv
from pathlib import Path

root = Path.home() / ".local/share/vetta-ocr/runtime-v1"
source = Path(__file__).resolve().parent
windows = os.name == "nt"
bin_dir = root / ("Scripts" if windows else "bin")
python = bin_dir / ("python.exe" if windows else "python")
if not python.exists():
    venv.create(root, with_pip=True)
with tempfile.TemporaryDirectory() as tmp:
    shutil.copytree(source / "vetta_ocr", Path(tmp) / "vetta_ocr")
    shutil.copy(source / "pyproject.toml", tmp)
    subprocess.run(
        [python, "-I", "-m", "pip", "install", *sys.argv[1:], tmp], check=True
    )
if not windows:
    link = Path.home() / ".local/bin/vetta-ocr-mcp"
    link.parent.mkdir(parents=True, exist_ok=True)
    target = bin_dir / link.name
    if not link.is_symlink() or link.readlink() != target:
        link.symlink_to(target)
    bin_dir = link.parent
print("Add to Orca's PATH:", bin_dir)
print("Model setup:", python, "-I -m vetta_ocr.models download")
