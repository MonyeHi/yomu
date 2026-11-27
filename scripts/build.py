"""Build the single-file reader and update its distributable skill copies."""
from pathlib import Path
from shutil import copyfile
import subprocess
import sys

repo = Path(__file__).resolve().parents[1]
src = repo / "src"
skill = repo / "skills" / "study-with-yomu"
subprocess.run([sys.executable, str(src / "build.py")], check=True)
for name in ("app", "study", "specs", "agent", "archive", "github"):
    copyfile(src / f"{name}.js", skill / "scripts" / f"{name}.js")
for out in (repo / "docs" / "index.html", skill / "assets" / "yomu.html"):
    out.parent.mkdir(parents=True, exist_ok=True)
    copyfile(src / "dist" / "index.html", out)
