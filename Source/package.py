#!/usr/bin/env python3
"""Assemble dist/FlowChartCreation from the build + server_src, write CHECKSUMS.sha256, zip it."""
import hashlib, pathlib, shutil, zipfile
root = pathlib.Path(__file__).parent; src = root / "server_src"; dist = root / "dist" / "FlowChartCreation"
html = (dist / "FlowChartCreation.html").read_bytes()
shutil.rmtree(dist); dist.mkdir(parents=True)
(dist / "FlowChartCreation.html").write_bytes(html)
files = ["server.py", "chart_store.py", "fcc_tray.py", "fcc_names.py", "workflow_text.py", "fcc_mcp.py", "agents.bat", "agents.sh", "mcp_config_example.json", "AGENT_GUIDE.md", "AGENT_GUIDE_HE.md", "start_server.bat", "start_server.sh", "verify_files.bat", "verify_files.sh", "update_checksums.bat", "update_checksums.sh",
         "README.md", "README_HE.md", "LICENSE", "THIRD_PARTY_LICENSES.txt"]
for f in files: shutil.copy2(src / f, dist / f)
(dist / "docs").mkdir()
for f in sorted((src / "docs").glob("*.png")): shutil.copy2(f, dist / "docs" / f.name)
for f in dist.glob("*.sh"): f.chmod(0o755)
entries = sorted(p.relative_to(dist).as_posix() for p in dist.rglob("*") if p.is_file())
lines = [f"{hashlib.sha256((dist / e).read_bytes()).hexdigest()}  {e}" for e in entries]
(dist / "CHECKSUMS.sha256").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
z = root / "dist" / "FlowChartCreation.zip"
with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for p in sorted(dist.rglob("*")):
        if p.is_file():
            zi = zipfile.ZipInfo.from_file(p, "FlowChartCreation/" + p.relative_to(dist).as_posix())
            zi.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(zi, p.read_bytes())
print("\n".join(lines)); print("zip", z.stat().st_size // 1024, "KB")
