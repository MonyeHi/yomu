"""Build the single-file reader and update its distributable skill copies."""
from pathlib import Path
from shutil import copyfile, copytree
import subprocess
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

repo = Path(__file__).resolve().parents[1]
src = repo / "src"
skill = repo / "skills" / "study-with-yomu"
subprocess.run([sys.executable, str(src / "build.py")], check=True)
for name in ("app", "study", "specs", "agent", "archive", "github", "board"):
    copyfile(src / f"{name}.js", skill / "scripts" / f"{name}.js")
html = (src / "dist" / "index.html").read_text()
(skill / "assets" / "yomu.html").write_text(html)
(repo / "docs" / "index.html").write_text(html.replace('name="yomu-edition" content="local"', 'name="yomu-edition" content="pages"', 1))

# Ship real files so plugin hosts can unpack the skill without resolving symlinks.
copytree(skill, repo / "plugins" / "yomu" / "skills" / skill.name, dirs_exist_ok=True)

# ChatGPT accepts a ZIP with the manifests and skills at the archive root.
plugin = repo / "plugins" / "yomu"
with ZipFile(repo / "docs" / "yomu-plugin.zip", "w") as bundle:
    for file in sorted(path for path in plugin.rglob("*") if path.is_file()):
        entry = ZipInfo(file.relative_to(plugin).as_posix(), date_time=(2026, 1, 1, 0, 0, 0))
        entry.compress_type = ZIP_DEFLATED
        entry.external_attr = 0o100644 << 16
        bundle.writestr(entry, file.read_bytes())
