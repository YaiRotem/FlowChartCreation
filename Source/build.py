#!/usr/bin/env python3
"""Build the single-file app: src/ -> dist/FlowChartCreation/FlowChartCreation.html

  src/index.html      the page frame (About block, markup, boot watchdog) with placeholders
  src/styles.css      the styles                                   -> /*__CSS__*/
  src/app/NN_*.js     the application, joined in file-name order   -> /*__APP__*/
  src/engine/*.js     checker, layout, arrows, live editing        -> /*__SIMPLE__*/ /*__LEVELS__*/ ...
  node_modules        Mermaid and jsPDF                            -> /*__MERMAID__*/ /*__JSPDF__*/
  server_src/*.md     the four guides (shown inside the app)       -> /*__DOCS__*/

VERSION is the one place for the version number: the build copies it into server.py, fcc_mcp.py and BUILD.md.
The build stops when the twins disagree: the workflow checker (simple.js / workflow_text.py) and the live-editing
rules (live.js / server.py).
"""
import datetime, json, pathlib, re, subprocess, sys

root = pathlib.Path(__file__).resolve().parent
SRC = root / "src"
APP_VERSION = (root / "VERSION").read_text(encoding="utf-8").strip()
assert re.fullmatch(r"\d+\.\d+(\.\d+)?", APP_VERSION), "VERSION must look like 3.0.0"


def sync_version():
    """Copy VERSION into the files that carry it (they ship on their own, so they keep a literal copy)."""
    spots = [(root / "server_src" / "server.py", r'^VERSION = "[^"]*"', f'VERSION = "{APP_VERSION}"'),
             (root / "server_src" / "fcc_mcp.py", r'^NAME, VERSION = "flowchartcreation", "[^"]*"', f'NAME, VERSION = "flowchartcreation", "{APP_VERSION}"'),
             (root / "BUILD.md", r"^# FlowChartCreation – source and build \(v[^)]*\)", f"# FlowChartCreation – source and build (v{APP_VERSION})")]
    for path, pat, new in spots:
        text = path.read_text(encoding="utf-8")
        out, n = re.subn(pat, new, text, count=1, flags=re.M)
        if n != 1:
            raise SystemExit(f"BUILD STOPPED: no version line found in {path.name}")
        if out != text:
            path.write_text(out, encoding="utf-8", newline="\n")


def twins_guard():
    """Refuse to build if the browser and Python twins disagree."""
    here = root / "parity"
    subprocess.run(["node", str(here / "run_js.js")], check=True)
    r = subprocess.run([sys.executable, str(here / "compare.py")], capture_output=True, text=True)
    print(r.stdout.strip())
    if r.returncode != 0:
        raise SystemExit("BUILD STOPPED: the browser and Python workflow checkers give different results – fix them first.")
    r = subprocess.run([sys.executable, str(here / "ot_parity.py")], capture_output=True, text=True)
    print(r.stdout.strip())
    if r.returncode != 0:
        raise SystemExit("BUILD STOPPED: the browser and server live-editing rules give different results – fix them first.")


def docs_json():
    """The four guides, embedded so the app can show them offline (follows the app language)."""
    rd = lambda n: (root / "server_src" / n).read_text(encoding="utf-8")
    d = {"readme": {"en": rd("README.md"), "he": rd("README_HE.md")}, "agents": {"en": rd("AGENT_GUIDE.md"), "he": rd("AGENT_GUIDE_HE.md")}}
    return json.dumps(d, ensure_ascii=False).replace("</", "<\\/")


def lib(path, export=None):
    """A script to inline: '</script' escaped; the Node-only export line (used by the parity tests) removed."""
    js = (root / path).read_text(encoding="utf-8")
    if export:
        js, n = re.subn(r"^if \(typeof module !== 'undefined'\) module\.exports = " + export + r";[ \t]*$", "", js, flags=re.M)
        if n != 1:
            raise SystemExit(f"BUILD STOPPED: export line of {path} not found")
    return re.sub(r"</(script)", r"<\\/\1", js, flags=re.I)


def app_js():
    parts = sorted((SRC / "app").glob("[0-9][0-9]_*.js"))
    if not parts:
        raise SystemExit("BUILD STOPPED: no application files in src/app")
    return "".join(p.read_text(encoding="utf-8") for p in parts)


def build():
    sync_version()
    twins_guard()
    page = (SRC / "index.html").read_text(encoding="utf-8")
    mver = json.loads((root / "node_modules/mermaid/package.json").read_text())["version"]
    jver = json.loads((root / "node_modules/jspdf/package.json").read_text())["version"]
    css = (SRC / "styles.css").read_text(encoding="utf-8").rstrip("\n")
    fill = [("/*__CSS__*/", css), ("/*__APP__*/", app_js().rstrip("\n")),
            ("/*__MERMAID__*/", lib("node_modules/mermaid/dist/mermaid.min.js")),
            ("/*__SIMPLE__*/", lib("src/engine/simple.js", "Simple")), ("/*__ARROWS__*/", lib("src/engine/arrows.js", "Arrows")),
            ("/*__LEVELS__*/", lib("src/engine/levels.js", "Levels")), ("/*__LIVE__*/", lib("src/engine/live.js", "LiveOT")),
            ("/*__DOCS__*/", docs_json()), ("/*__JSPDF__*/", lib("node_modules/jspdf/dist/jspdf.umd.min.js"))]
    for key, value in fill:
        if page.count(key) != 1:
            raise SystemExit(f"BUILD STOPPED: placeholder {key} must appear once in src/index.html")
        page = page.replace(key, value)
    out = (page.replace("__APP_VERSION__", APP_VERSION).replace("__BUILD_DATE__", datetime.date.today().isoformat())
               .replace("__MERMAID_VERSION__", mver).replace("__JSPDF_VERSION__", jver))
    # "Document-safe" file: control characters (and U+FFFE/U+FFFF) cannot be stored in Word/XML and are dropped by tools
    # such as CodeDoc. They only occur inside JS string/regex literals, where a \uXXXX escape means the same thing.
    unsafe = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\x7f￾￿]")
    n_unsafe = len(unsafe.findall(out))
    out = unsafe.sub(lambda m: "\\u%04x" % ord(m.group()), out)
    assert "\r" not in out, "raw CR found"
    dist = root / "dist" / "FlowChartCreation"; dist.mkdir(parents=True, exist_ok=True)
    (dist / "FlowChartCreation.html").write_text(out, encoding="utf-8", newline="\n")
    print("built", APP_VERSION, len(out) // 1024, "KB  mermaid", mver, "jspdf", jver, "| escaped", n_unsafe, "control chars")


if __name__ == "__main__":
    build()
