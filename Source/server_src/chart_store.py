"""FlowChartCreation – the charts folder: one readable .flowchart file per chart, in real subfolders.

    charts/<folder>/<name>.flowchart     the charts (this is the truth; the files can be edited, moved and copied by hand)
    charts/_app/                         helper data that can be rebuilt (state/<id>.json, settings.json)
    charts/_history/                     versions/<id>/<rev>.json, audit/<id>.jsonl, migrated.json
    charts/_deleted/                     deleted charts, with the folder they were in

Rules that protect the charts: a file is only replaced when its content is still the one that was last read; a file that
cannot be read is never written to; new files never take the place of existing ones; deleting means moving to _deleted.
Python 3.8+ standard library only.
"""
from __future__ import annotations

import errno
import hashlib
import json
import os
import re
import secrets
import shutil
import stat
import sys
import tempfile
import time
import unicodedata
from collections import deque
from pathlib import Path

ID_RE = re.compile(r"^[a-z0-9-]{1,64}$")
EXT = ".flowchart"
THEMES = ("dark", "default", "forest", "neutral")
BGS = ("dark", "light", "transparent")
TEXT_DIRS = ("auto", "rtl", "ltr")
SECTION_TEXT = ("inside", "above", "left", "right")
DIR_WORDS = {"TD": "top to bottom", "BT": "bottom to top", "LR": "left to right", "RL": "right to left"}
WORD_DIRS = {**{v: k for k, v in DIR_WORDS.items()}, "td": "TD", "tb": "TD", "bt": "BT", "lr": "LR", "rl": "RL"}
COLOR_TYPES = ("start", "step", "decision", "end", "data", "io", "sub")
HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
DASH_RE = re.compile(r"^-{10,}[ \t]*$")
SUB_RE = re.compile(r"^={10,}[ \t]*sub-flow[ \t]*={10,}[ \t]*$", re.I | re.M)
SUB_LINE = "=" * 20 + " sub-flow " + "=" * 20
KNOWN_KEYS = ("name", "shared", "direction", "updated", "id", "type", "text direction", "theme", "background", "show notes",
              "section text", "depth limit", "author", "colors")
MAX_STEM = 80
MAX_DEPTH = 6
MAX_VERSIONS = 200            # full copies kept per chart (oldest dropped first)
MAX_FILE = 20_000_000         # a larger file is reported, not read
EMPTY_MSG = "This file is empty (0 KB) – nothing was saved in it"


class FormatError(ValueError):
    """The file cannot be understood. code: empty | encoding | format | backup | big | unreadable"""
    def __init__(self, msg: str, code: str = "format") -> None:
        super().__init__(msg); self.code = code


class PathError(ValueError):
    """A folder or chart path that is not allowed. code: folder_bad | folder_deep | folder_not_found | folder_name | folder_exists | folder_into_itself"""
    def __init__(self, msg: str, code: str = "folder_bad") -> None:
        super().__init__(msg); self.code = code


class ChangedOnDisk(OSError):
    """The file was changed by another program since it was read."""


def disk_code(e: OSError) -> str:
    """A stable name for what went wrong on the disk (see the error codes in server.py)."""
    if isinstance(e, ChangedOnDisk):
        return "changed_on_disk"
    win = getattr(e, "winerror", None)
    if e.errno in (errno.ENOSPC, getattr(errno, "EDQUOT", errno.ENOSPC)) or win in (39, 112):
        return "disk_full"
    if isinstance(e, PermissionError) or e.errno == errno.EROFS or win in (5, 32, 33):
        return "file_locked"
    return "disk_error"


# ----------------------------------------------------------------- values
def clean_text(s: str) -> str:
    """One kind of line end, and only characters that can be stored as UTF-8 (halves of emoji are joined or replaced)."""
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    try:
        s.encode("utf-8")
    except UnicodeEncodeError:
        s = s.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")
    return s


def clean_line(s: object, limit: int) -> str:
    return re.sub("[\x00-\x1f\x7f\x85" + chr(0x2028) + chr(0x2029) + "]", " ", clean_text(s)).strip()[:limit].strip() if isinstance(s, str) else ""


def clean_colors(v: object) -> dict | None:
    """Block colours of a chart: {block type: {"fill": "#rrggbb", "stroke": "#rrggbb"}} (only valid entries are kept)."""
    if not isinstance(v, dict):
        return None
    out: dict = {}
    for k in COLOR_TYPES:
        x = v.get(k)
        if isinstance(x, dict):
            e = {c: x[c].lower() for c in ("fill", "stroke") if isinstance(x.get(c), str) and HEX_RE.match(x[c])}
            if e:
                out[k] = e
    return out or None


def clean_sub_links(v: object) -> dict:
    """{normalised sub-flow name: {"id": shared diagram id, "rev": the version this chart last accepted}}"""
    out: dict = {}
    if isinstance(v, dict):
        for k, x in list(v.items())[:200]:
            if isinstance(k, str) and len(k) <= 120 and isinstance(x, dict) and isinstance(x.get("id"), str) and ID_RE.match(x["id"]):
                out[k] = {"id": x["id"], "rev": x["rev"] if isinstance(x.get("rev"), int) else None}
    return out


def _num(v: object, default: float) -> float:
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 else default


def clean_doc(d: dict, base: dict | None = None) -> dict:
    """The chart fields from a JSON object; fields that are missing or not valid come from base, or get their default."""
    b = base or {}
    mode = d.get("mode") if d.get("mode") in ("simple", "mermaid") else b.get("mode") or ("simple" if isinstance(d.get("src"), str) else "mermaid")
    if mode == "simple" and not isinstance(d.get("src"), str) and not (b.get("mode") == "simple" and isinstance(b.get("src"), str)):
        mode = "mermaid"
    src = clean_text(d["src"]) if isinstance(d.get("src"), str) and (mode == "simple" or d["src"].strip()) else b.get("src")   # a Mermaid chart keeps the simple text it came from
    code = clean_text(d["code"]) if isinstance(d.get("code"), str) else None
    if code is None:   # the old generated code belongs to the old text
        code = (b.get("code") or "") if mode == "mermaid" or src == b.get("src") else ""

    def pick(key: str, allowed: tuple, default: str) -> str:
        return d[key] if isinstance(d.get(key), str) and d[key] in allowed else b.get(key) or default
    lim = d.get("depthLimit") if "depthLimit" in d else b.get("depthLimit")
    return {
        "name": clean_line(d.get("name"), 80) or b.get("name") or "",
        "mode": mode, "src": (src or "") if mode == "simple" else src or None, "code": code,
        "dir": pick("dir", tuple(DIR_WORDS), "TD"), "textDir": pick("textDir", TEXT_DIRS, "auto"),
        "theme": pick("theme", THEMES, "dark"), "bg": pick("bg", BGS, "dark"),
        "colors": clean_colors(d["colors"]) if "colors" in d else b.get("colors"),
        "showNotes": d["showNotes"] if isinstance(d.get("showNotes"), bool) else b.get("showNotes") is not False,
        "sectionText": pick("sectionText", SECTION_TEXT, "inside"),
        "depthLimit": lim if isinstance(lim, int) and not isinstance(lim, bool) and 1 <= lim <= 20 else None,
        "author": clean_line(d["author"], 60) if isinstance(d.get("author"), str) else b.get("author") or "",
        "subLinks": clean_sub_links(d["subLinks"]) if "subLinks" in d else b.get("subLinks") or {},
    }


CONTENT_KEYS = ("name", "mode", "dir", "textDir", "theme", "bg", "colors", "showNotes", "sectionText", "depthLimit", "author")


def text_of(doc: dict | None) -> str:
    if not doc:
        return ""
    return (doc.get("src") or "") if doc.get("mode") == "simple" else (doc.get("code") or "")


def same_content(a: dict | None, b: dict | None, keys: tuple = CONTENT_KEYS) -> bool:
    return bool(a) and bool(b) and text_of(a) == text_of(b) and all((a.get(k) or None) == (b.get(k) or None) for k in keys)


# ----------------------------------------------------------------- the file format
def _block(doc: dict, shared: bool, extra: list, when: float) -> str:
    rows: list = [("name", doc.get("name") or ""), ("shared", "yes" if shared else "no"), ("direction", DIR_WORDS[doc.get("dir") or "TD"]),
                  ("updated", time.strftime("%Y-%m-%d %H:%M", time.localtime(when))), ("id", doc["id"])]
    if doc.get("mode") != "simple":
        rows.append(("type", "mermaid"))
    if (doc.get("textDir") or "auto") != "auto":
        rows.append(("text direction", doc["textDir"]))
    if (doc.get("theme") or "dark") != "dark":
        rows.append(("theme", doc["theme"]))
    if (doc.get("bg") or "dark") != "dark":
        rows.append(("background", doc["bg"]))
    if doc.get("showNotes") is False:
        rows.append(("show notes", "no"))
    if (doc.get("sectionText") or "inside") != "inside":
        rows.append(("section text", doc["sectionText"]))
    if doc.get("depthLimit"):
        rows.append(("depth limit", str(doc["depthLimit"])))
    if doc.get("author"):
        rows.append(("author", doc["author"]))
    if doc.get("colors"):
        rows.append(("colors", json.dumps(doc["colors"], ensure_ascii=False)))
    lines = [f"{k + ':':<10} {v}" for k, v in rows] + [line for line in extra]
    return "\n".join(lines) + "\n" + "-" * 40 + "\n" + text_of(doc) + "\n"


def json_file(doc: dict, shared: bool, extra: list | None = None) -> bytes:
    keep = {k: v for k, v in doc.items() if k not in ("rev", "owner")}
    return (json.dumps({"app": "FlowChartCreation", "format": 2, "doc": {**keep, "shared": bool(shared), **({"header": extra} if extra else {})}}, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def to_file(doc: dict, shared: bool, extra: list | None = None, when: float | None = None) -> bytes:
    """The bytes of a chart file. A text that the readable format cannot hold exactly is written in the old JSON format."""
    if not SUB_RE.search(text_of(doc)):
        data = _block(doc, shared, extra or [], when or time.time()).encode("utf-8")
        try:
            back = parse_file(data, "")
            if len(back) == 1 and back[0]["doc"]["id"] == doc["id"] and back[0]["shared"] == bool(shared) and same_content(back[0]["doc"], doc):
                return data
        except FormatError:
            pass
    return json_file(doc, shared, extra)


def decode(data: bytes) -> str:
    if not data.strip(b"\x00 \t\r\n"):
        raise FormatError(EMPTY_MSG, "empty")
    try:
        if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
            text = data.decode("utf-16")       # "Unicode" in old versions of Notepad
        else:
            text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise FormatError("The text is not saved as UTF-8. Open it in Notepad and choose Save as → Encoding: UTF-8", "encoding")
    if "\x00" in text:
        raise FormatError("This is not a text file (or the file is damaged)", "format")
    return text.replace("\r\n", "\n").replace("\r", "\n")


def _parse_block(text: str, stem: str) -> dict:
    lines = text.split("\n")
    end = next((i for i, ln in enumerate(lines) if DASH_RE.match(ln)), None)
    if end is None:
        raise FormatError("This is not a chart file: the line of dashes between the details and the chart text is missing", "format")
    head: dict = {}; extra: list = []; shared: list = []
    for ln in lines[:end]:
        if not ln.strip():
            continue
        k, sep, v = ln.partition(":")
        key = re.sub(r"\s+", " ", k).strip().lower()
        if sep and key in KNOWN_KEYS:
            if key == "shared":
                shared.append(v.strip().lower() in ("yes", "true", "on", "1", "כן"))
            head.setdefault(key, v.strip())
        else:
            extra.append(ln.rstrip())
    if extra and not head:
        raise FormatError("This is not a chart file: there are no chart details at the top", "format")
    body = "\n".join(lines[end + 1:])
    if body.endswith("\n"):
        body = body[:-1]
    mermaid = head.get("type", "").lower() == "mermaid"
    raw: dict = {"name": head.get("name", ""), "mode": "mermaid" if mermaid else "simple", "code" if mermaid else "src": body,
                 "dir": WORD_DIRS.get(re.sub(r"\s+", " ", head.get("direction", "")).lower(), "TD"), "textDir": head.get("text direction", "").lower(),
                 "theme": head.get("theme", "").lower(), "bg": head.get("background", "").lower(),
                 "showNotes": head.get("show notes", "").lower() not in ("no", "false", "off", "0", "לא"),
                 "sectionText": head.get("section text", "").lower(), "author": head.get("author", "")}
    if head.get("depth limit", "").isdigit() and len(head["depth limit"]) < 4:
        raw["depthLimit"] = int(head["depth limit"])
    if head.get("colors"):
        try:
            raw["colors"] = json.loads(head["colors"])
        except ValueError:
            extra.append("colors (not valid): " + head["colors"])
    doc = clean_doc(raw)
    return _parsed(doc, head.get("id", "").lower(), bool(shared) and all(shared), extra, stem)


def _parsed(doc: dict, did: object, shared: bool, extra: list, stem: str) -> dict:
    doc["id"] = did if isinstance(did, str) and ID_RE.match(did) else None
    named = bool(doc["name"])
    doc["name"] = doc["name"] or stem[:80] or "Untitled"
    return {"doc": doc, "shared": shared, "extra": extra, "named": named}


def parse_file(data: bytes, stem: str = "") -> list[dict]:
    """The charts in a file: the chart itself, then its bundled sub-flows. Raises FormatError.
    Each: {"doc": chart fields (id may be None), "shared": bool, "extra": unknown header lines, "named": bool}"""
    text = decode(data)
    if not text.lstrip().startswith("{"):
        parts, at = [], 0
        for m in SUB_RE.finditer(text):
            parts.append(text[at:m.start()]); at = min(len(text), m.end() + 1)
        parts.append(text[at:])
        return [_parse_block(p, stem if i == 0 else f"{stem} – sub-flow {i}") for i, p in enumerate(parts)]
    try:
        o = json.loads(text)
    except (ValueError, RecursionError):
        raise FormatError("The file is damaged: it looks like a chart in the old format, but it cannot be read", "format")
    if not isinstance(o, dict):
        raise FormatError("This is not a chart file", "format")
    if o.get("kind") == "library":
        raise FormatError("This is a backup of many charts – bring it in with Import in the app", "backup")
    raws = [o["doc"]] + [x for x in (o.get("subflows") if isinstance(o.get("subflows"), list) else [])] if isinstance(o.get("doc"), dict) else [o]
    out = []
    for i, r in enumerate(raws):
        if not isinstance(r, dict) or not (isinstance(r.get("src"), str) or isinstance(r.get("code"), str)):
            raise FormatError("This is not a chart file: the chart text is missing", "format")
        p = _parsed(clean_doc(r), r.get("id"), r.get("shared") is True, [x for x in r["header"] if isinstance(x, str) and "\n" not in x] if isinstance(r.get("header"), list) else [], stem if i == 0 else f"{stem} – sub-flow {i}")
        p["doc"]["created"] = r.get("created")
        out.append(p)
    return out


# ----------------------------------------------------------------- names and paths
RESERVED = re.compile(r"^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$", re.I)


def safe_name(name: str, limit: int = MAX_STEM) -> str:
    """A file or folder name that Windows, macOS and Linux accept, and that the app does not use itself (_… and .…)."""
    s = unicodedata.normalize("NFC", clean_text(name))
    s = re.sub(r'[<>:"/\\|?*]', "-", s)
    s = "".join(" " if unicodedata.category(c) in ("Cc", "Zl", "Zp") else "" if unicodedata.category(c) == "Cf" and c not in "\u200c\u200d" else c for c in s)
    s = re.sub(r"\s+", " ", s).lstrip(" ._")[:limit]
    while len(s.encode("utf-8")) > 200:
        s = s[:-1]
    s = s.rstrip(" .")
    base, dot, rest = s.partition(".")
    if RESERVED.match(base.strip()):
        s = (base.strip() + "_" + dot + rest)[:limit].rstrip(" .")
    return s or "Untitled"


def fold(name: str) -> str:
    return unicodedata.normalize("NFC", name).casefold()


def is_link(st: os.stat_result) -> bool:
    return stat.S_ISLNK(st.st_mode) or getattr(st, "st_reparse_tag", 0) == 0xA0000003   # symbolic link or Windows junction


def move_new(src: str, dst: str) -> None:
    """Rename without ever replacing an existing file (FileExistsError instead)."""
    if os.name == "nt":
        return retry(lambda: os.rename(src, dst))     # Windows refuses when dst exists
    try:
        os.link(src, dst)
    except FileExistsError:
        raise
    except OSError:                                    # a disk without hard links: take the name first, then move onto our own empty file
        os.close(os.open(dst, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
        try:
            os.rename(src, dst)
        except OSError:
            os.unlink(dst); raise
        return
    os.unlink(src)


def retry(fn):
    """Windows: a virus scanner, an indexer or a sync tool may hold the file for a moment."""
    for i in range(12):
        try:
            return fn()
        except FileExistsError:
            raise
        except PermissionError:
            if os.name != "nt" or i == 11:
                raise
            time.sleep(0.05 + 0.03 * i)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write_json(p: Path, data: object, sync: bool = True) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f".tmp-{secrets.token_hex(4)}-{p.name}")
    try:
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, indent=1); f.flush()
            if sync:
                os.fsync(f.fileno())
        retry(lambda: os.replace(tmp, p))
    finally:
        if tmp.exists():
            tmp.unlink()


def read_json(p: Path) -> object:
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


class Entry:
    """One chart file that the app knows."""
    __slots__ = ("id", "rel", "hash", "sig", "doc", "shared", "extra", "seq", "run", "missing", "live", "viewed", "moved", "name")

    def __init__(self, did: str, rel: str) -> None:
        self.id, self.rel = did, rel
        self.hash = ""; self.sig = None
        self.doc: dict | None = None     # None: known from the last run, file not read yet
        self.shared = False
        self.extra: list = []
        self.seq = 0
        self.run: dict | None = None     # the open 10-minute version of the same person's work
        self.missing = 0.0
        self.live = 0
        self.viewed = False              # an old version was opened: keep the present one
        self.moved = ("", 0.0)
        self.name = ""

    @property
    def folder(self) -> str:
        return self.rel.rpartition("/")[0]

    @property
    def stem(self) -> str:
        return self.rel.rpartition("/")[2][:-len(EXT)]


class ChartStore:
    """All charts, in memory and on disk. Every method is called with self.lock held (the methods take it themselves).

    compile(doc) -> {"code", "subLinks", "depthLimit"}   fills in what the readable file does not hold
    on_event(kind, entry, previous doc, detail)           found | edited | renamed | moved | deleted – outside the app"""

    def __init__(self, root: Path, lock, compile=None, on_event=None, writable: bool = True) -> None:
        self.root = Path(root); self.lock = lock
        self.compile = compile; self.on_event = on_event; self.writable = writable
        self.app = self.root / "_app"; self.history = self.root / "_history"; self.trash_dir = self.root / "_deleted"
        self.entries: dict[str, Entry] = {}
        self.folders: list[str] = []
        self.problems: dict[str, dict] = {}        # path -> {path, error, code, sig, since}
        self.fixed_problems: list[dict] = []       # from the migration
        self.seen: dict[str, tuple] = {}           # new files: wait until two looks in a row find the same size and time
        self.first_seq = self.seq = int(time.time() * 1000)   # keeps growing across restarts
        self.removed: deque = deque(maxlen=5000)

    # -- small helpers
    def path(self, rel: str) -> Path:
        return self.root.joinpath(*rel.split("/")) if rel else self.root

    def bump(self, e: Entry) -> None:
        self.seq += 1; e.seq = self.seq

    def _drop(self, e: Entry) -> None:
        self.entries.pop(e.id, None); self.seq += 1; self.removed.append((self.seq, e.id))

    def state_path(self, did: str) -> Path:
        return self.app / "state" / f"{did}.json"

    def state_save(self, e: Entry) -> None:
        d = e.doc or {}
        try:
            write_json(self.state_path(e.id), {"id": e.id, "path": e.rel, "hash": e.hash, "name": d.get("name"), "shared": e.shared, "code": d.get("code"),
                                               "created": d.get("created"), "owner": d.get("owner"), "rev": d.get("rev"), "subLinks": d.get("subLinks"), "run": e.run,
                                               **({"src": d["src"]} if d.get("mode") != "simple" and d.get("src") else {})}, sync=False)
        except OSError as x:      # can be rebuilt
            sys.stderr.write(f"state of {e.id} not saved: {x}\n")

    def state_load(self, did: str) -> dict:
        s = read_json(self.state_path(did))
        return s if isinstance(s, dict) and s.get("id") == did else {}

    def versions_dir(self, did: str) -> Path:
        return self.history / "versions" / did

    def audit_path(self, did: str) -> Path:
        return self.history / "audit" / f"{did}.jsonl"

    def revs(self, did: str) -> list[int]:
        try:
            return sorted(int(p.stem) for p in self.versions_dir(did).glob("*.json") if p.stem.isdigit())
        except OSError:
            return []

    def version_read(self, did: str, rev: int) -> dict | None:
        v = read_json(self.versions_dir(did) / f"{int(rev)}.json")
        return v if isinstance(v, dict) else None

    def version_save(self, doc: dict, shared: bool) -> None:
        d = self.versions_dir(doc["id"])
        write_json(d / f"{int(doc['rev'])}.json", {**doc, "shared": bool(shared)})
        for old in self.revs(doc["id"])[:-MAX_VERSIONS]:
            try:
                (d / f"{old}.json").unlink()
            except OSError:
                pass

    def version_drop(self, did: str, rev: int) -> None:
        try:
            (self.versions_dir(did) / f"{int(rev)}.json").unlink()
        except OSError:
            pass

    def used_id(self, did: str) -> bool:
        """This id belongs, or belonged, to a chart here."""
        return did in self.entries or self.state_path(did).exists() or self.versions_dir(did).is_dir() or self.audit_path(did).is_file()

    def new_id(self) -> str:
        while True:
            did = "d-" + format(int(time.time() * 1000), "x")[-8:] + "-" + secrets.token_hex(3)
            if not self.used_id(did):
                return did

    def next_rev(self, did: str) -> int:
        r = self.revs(did); s = self.state_load(did).get("rev")
        return max(r[-1] if r else 0, s if isinstance(s, int) else 0) + 1

    # -- folders and names
    def folder_parts(self, folder: object) -> list[str]:
        """A folder path from a client → safe parts. Never leaves the charts folder."""
        if folder in (None, "", "/"):
            return []
        if not isinstance(folder, str) or len(folder) > 1000:
            raise PathError("the folder must be a text")
        if folder.startswith(("/", "\\")) or "\\" in folder or re.match(r"^\s*[A-Za-z]:(/|$)", folder) or "\x00" in folder:
            raise PathError("this folder path is not allowed")
        parts = folder.rstrip("/").split("/")
        if any(not p.strip() or not p.strip(" .") for p in parts):
            raise PathError("this folder path is not allowed")
        if len(parts) > MAX_DEPTH:
            raise PathError(f"folders can be at most {MAX_DEPTH} levels deep", "folder_deep")
        return parts

    def resolve_folder(self, folder: object, create: bool = False) -> str:
        """→ the folder as it is on disk (existing folders are found ignoring case); made when create is set."""
        rel: list[str] = []
        here = self.root
        for p in self.folder_parts(folder):
            names = self._names(here)
            hits = [q if q in names.values() else names.get(fold(q)) for q in (p, safe_name(p))]
            hit = next((h for h in hits if h and not h.startswith(("_", "."))), None)
            if hit:
                st = os.lstat(here / hit)
                if is_link(st) or not stat.S_ISDIR(st.st_mode):
                    raise PathError("this folder path is not allowed")
                p = hit
            else:
                p = safe_name(p)
                if not create:
                    raise PathError("folder not found", "folder_not_found")
                os.mkdir(here / p)
            here = here / p; rel.append(p)
        out = "/".join(rel)
        if create and out and out not in self.folders:
            self.folders = sorted(set(self.folders) | {"/".join(rel[:i + 1]) for i in range(len(rel))}, key=fold)
        return out

    @staticmethod
    def _names(d: Path) -> dict[str, str]:
        try:
            return {fold(n): n for n in os.listdir(d)}
        except FileNotFoundError:
            return {}

    def _free_stem(self, d: Path, name: str, ext: str = EXT, own: str = "") -> str:
        limit = MAX_STEM if os.name != "nt" else max(12, min(MAX_STEM, 235 - len(str(d)) - len(ext)))
        base = safe_name(name, limit)
        try:
            names = {fold(n) for n in os.listdir(d) if n != own}      # (on Linux two names can differ in case only)
        except FileNotFoundError:
            names = set()
        stem, i = base, 1
        while fold(stem + ext) in names:
            i += 1; tail = f" ({i})"
            stem = safe_name(base, limit - len(tail)) + tail
        return stem

    # -- writing
    def _temp(self, d: Path, data: bytes) -> str:
        fd, tmp = tempfile.mkstemp(dir=d, prefix=".tmp-", suffix=EXT)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data); f.flush(); os.fsync(f.fileno())
            with open(tmp, "rb") as f:
                if f.read() != data:
                    raise OSError("verification after write failed")
            if os.name != "nt":
                os.chmod(tmp, 0o644)
        except BaseException:
            os.unlink(tmp); raise
        return tmp

    @staticmethod
    def _sync_dir(d: Path) -> None:
        if os.name != "nt":
            try:
                fd = os.open(d, os.O_RDONLY)
                try:
                    os.fsync(fd)
                finally:
                    os.close(fd)
            except OSError:
                pass

    def _write_new(self, folder: str, name: str, data: bytes) -> str:
        d = self.path(folder); d.mkdir(parents=True, exist_ok=True)
        tmp = self._temp(d, data)
        try:
            for _ in range(20):
                stem = self._free_stem(d, name)
                try:
                    move_new(tmp, str(d / (stem + EXT))); break
                except FileExistsError:
                    continue
            else:
                raise OSError("no free file name found")
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
        self._sync_dir(d)
        return (folder + "/" if folder else "") + stem + EXT

    def _replace(self, e: Entry, data: bytes) -> None:
        """Put data in the chart's file, only if the file still holds what was last read from it."""
        p = self.path(e.rel)
        tmp = self._temp(p.parent, data)
        try:
            if is_link(os.lstat(p)):
                raise ChangedOnDisk("the chart file was replaced by a link")
            with open(p, "rb") as f:
                if digest(f.read()) != e.hash:
                    raise ChangedOnDisk("the chart file was changed by another program")
            retry(lambda: os.replace(tmp, p))
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
        self._sync_dir(p.parent)

    def _stamp(self, e: Entry, data: bytes, mtime_ns: int | None = None) -> None:
        p = self.path(e.rel)
        if mtime_ns:
            try:
                os.utime(p, ns=(mtime_ns, mtime_ns))
            except OSError:
                pass
        st = os.stat(p)
        e.hash, e.sig, e.missing = digest(data), (st.st_mtime_ns, st.st_size), 0.0
        e.doc["updated"] = st.st_mtime

    def save(self, doc: dict, shared: bool | None = None, folder: str | None = None, keep_time: bool = False, mtime: float | None = None) -> Entry:
        """Write a chart. A new one gets its own file; an existing one keeps its file (renamed when its name changed)."""
        with self.lock:
            e = self.entries.get(doc["id"])
            doc = {k: v for k, v in doc.items() if k not in ("shared", "folder", "live")}
            doc.update(clean_doc(doc))
            if e is not None and e.doc is not None and not os.path.lexists(self.path(e.rel)):   # the file vanished a moment ago: write it again
                extra, rel = e.extra, e.rel
                data = to_file(doc, e.shared if shared is None else shared, extra)
                new_rel = self._write_new(e.folder, e.stem, data)
                self.problems.pop(rel, None)
                e.rel, e.doc, e.shared = new_rel, doc, e.shared if shared is None else bool(shared)
                self._stamp(e, data)
            elif e is not None and e.doc is not None:
                old = e.doc; flag = e.shared if shared is None else bool(shared)
                data = to_file(doc, flag, e.extra)
                stamp = e.sig[0] if keep_time and e.sig else None
                self._replace(e, data)
                e.doc, e.shared = doc, flag
                self._stamp(e, data, stamp)
                if doc.get("name") != old.get("name"):
                    self._relocate(e, e.folder, doc.get("name") or "Untitled")
            else:
                rel_folder = self.resolve_folder(folder, create=True)
                data = to_file(doc, bool(shared), [])
                e = Entry(doc["id"], self._write_new(rel_folder, doc.get("name") or "Untitled", data))
                e.doc, e.shared = doc, bool(shared)
                self._stamp(e, data, int(mtime * 1e9) if mtime else None)
                self.entries[e.id] = e
                self.removed = deque((x for x in self.removed if x[1] != e.id), maxlen=self.removed.maxlen)
            self.state_save(e); self.bump(e)
            return e

    def _relocate(self, e: Entry, folder: str, name: str, strict: bool = False) -> None:
        d = self.path(folder); old = self.path(e.rel)
        same = folder == e.folder
        stem = self._free_stem(d, name, own=old.name if same else "")
        rel = (folder + "/" if folder else "") + stem + EXT
        if rel == e.rel:
            return
        try:
            try:
                move_new(str(old), str(self.path(rel)))
            except FileExistsError:
                if not (same and fold(stem + EXT) == fold(old.name) and os.path.samefile(old, self.path(rel))):
                    raise
                os.rename(old, self.path(rel))        # only upper/lower case differs, on a disk that ignores it: the same file
        except OSError:
            if strict:
                raise
            return        # the name inside the file is the real one; the file keeps its old name
        e.rel = rel

    def move(self, e: Entry, folder: object) -> None:
        with self.lock:
            target = self.resolve_folder(folder, create=True)
            if target != e.folder:
                before = e.folder
                self._relocate(e, target, e.stem, strict=True)
                e.moved = (before, time.time())
                self.state_save(e); self.bump(e)

    def set_shared(self, e: Entry, on: bool) -> None:
        self.save({**e.doc}, shared=on, keep_time=True)

    def trash(self, e: Entry) -> None:
        """Move the chart's file to _deleted, in the same folder as it was."""
        with self.lock:
            src = self.path(e.rel)
            if os.path.lexists(src):
                d = self.trash_dir.joinpath(*e.folder.split("/")) if e.folder else self.trash_dir
                d.mkdir(parents=True, exist_ok=True)
                for _ in range(20):
                    try:
                        move_new(str(src), str(d / (self._free_stem(d, e.stem) + EXT))); break
                    except FileExistsError:
                        continue
                else:
                    raise OSError("could not move the file to _deleted")
            self._drop(e); self._state_drop(e.id)

    def _state_drop(self, did: str) -> None:
        try:
            self.state_path(did).unlink()
        except OSError:
            pass

    # -- folders
    def folder_rename(self, src: object, dst: object) -> str:
        with self.lock:
            a = self.resolve_folder(src)
            parts = self.folder_parts(dst)
            if not a or not parts:
                raise PathError("choose a folder", "folder_name")
            deep = max([f.count("/") + 1 for f in self.folders if f == a or f.startswith(a + "/")] + [a.count("/") + 1]) - a.count("/") - 1
            if len(parts) + deep > MAX_DEPTH:
                raise PathError(f"folders can be at most {MAX_DEPTH} levels deep", "folder_deep")
            if [fold(p) for p in parts[:a.count("/") + 1]] == [fold(p) for p in a.split("/")] and len(parts) > a.count("/") + 1:
                raise PathError("a folder cannot be moved into itself", "folder_into_itself")
            parent = self.resolve_folder("/".join(parts[:-1]), create=True)
            name = safe_name(parts[-1])
            b = (parent + "/" if parent else "") + name
            if b == a:
                return a
            if any(fold(n) == fold(name) and (parent + "/" if parent else "") + n != a for n in os.listdir(self.path(parent))):
                raise PathError("there is already a folder or file with this name", "folder_exists")
            retry(lambda: os.rename(self.path(a), self.path(b)))
            for e in self.entries.values():
                if e.rel.startswith(a + "/"):
                    e.rel = b + e.rel[len(a):]; self.state_save(e); self.bump(e)
            self.folders = sorted({b + f[len(a):] if f == a or f.startswith(a + "/") else f for f in self.folders}, key=fold)
            return b

    def folder_delete(self, folder: str) -> list[Entry]:
        """Move a whole folder, with everything in it, to _deleted."""
        with self.lock:
            inside = [e for e in self.entries.values() if e.rel.startswith(folder + "/")]
            parent, _, name = folder.rpartition("/")
            d = self.trash_dir.joinpath(*parent.split("/")) if parent else self.trash_dir
            d.mkdir(parents=True, exist_ok=True)
            retry(lambda: os.rename(self.path(folder), d / self._free_stem(d, name, "")))
            for e in inside:
                self._drop(e); self._state_drop(e.id)
            self.folders = [f for f in self.folders if f != folder and not f.startswith(folder + "/")]
            return inside

    # -- reading, and changes made outside the app
    def load(self) -> None:
        """First look at the folder: what was known at the last stop, then what is there now."""
        with self.lock:
            for d in (self.app / "state", self.history):
                d.mkdir(parents=True, exist_ok=True)
            for p in (self.app / "state").glob("*.json"):
                s = read_json(p)
                if isinstance(s, dict) and s.get("id") == p.stem and ID_RE.match(p.stem) and isinstance(s.get("path"), str):
                    e = Entry(p.stem, s["path"]); e.hash = str(s.get("hash") or ""); e.shared = s.get("shared") is True
                    e.run = s.get("run") if isinstance(s.get("run"), dict) else None
                    e.name = s.get("name") if isinstance(s.get("name"), str) else ""
                    self.entries[e.id] = e
            self.scan(first=True)

    def _walk(self) -> tuple[dict, list, list, list]:
        files: dict = {}; folders: list = []; links: list = []; bad: list = []

        def go(d: Path, rel: str, depth: int) -> None:
            try:
                with os.scandir(d) as it:
                    items = list(it)
            except OSError:
                if not rel:
                    raise
                bad.append(rel); return
            for x in items:
                if x.name.startswith(("_", ".")):
                    continue
                r = (rel + "/" if rel else "") + x.name
                try:
                    st = x.stat(follow_symlinks=False)
                except OSError:
                    continue
                if is_link(st):
                    if x.name.lower().endswith(EXT) or x.is_dir():
                        links.append(r)
                elif stat.S_ISDIR(st.st_mode):
                    if depth < 30:
                        folders.append(r); go(x.path, r, depth + 1)
                elif stat.S_ISREG(st.st_mode) and x.name.lower().endswith(EXT):
                    files[r] = (st.st_mtime_ns, st.st_size)
        go(self.root, "", 0)
        return files, folders, links, bad

    def _read(self, rel: str) -> tuple[bytes, list[dict]]:
        p = self.path(rel)
        try:
            if os.path.getsize(p) > MAX_FILE:
                raise FormatError("The file is too large to be a chart", "big")
            data = p.read_bytes()
        except OSError as x:
            raise FormatError(f"The file cannot be read ({x.strerror or x})", "unreadable")
        return data, parse_file(data, rel.rpartition("/")[2][:-len(EXT)])

    def _problem(self, rel: str, sig: tuple, x: FormatError) -> bool:
        """Remember a file that cannot be read. True once it stayed like this for 2 seconds (until then it may be half-written)."""
        old = self.problems.get(rel)
        if not old or old["sig"] != sig:
            old = {"path": rel, "error": str(x), "code": x.code, "sig": sig, "since": time.time(), "sure": False}
            self.problems[rel] = old
        return old["sure"]

    def scan(self, first: bool = False, now_for: str | None = None) -> None:
        """Compare the folder with what is known. now_for: a chart that is about to be used – do not wait for a moved file to settle."""
        with self.lock:
            try:
                files, folders, links, bad = self._walk()
            except OSError as x:      # the disk is away for a moment: nothing is deleted because of that
                self.problems[""] = {"path": "", "error": f"The charts folder cannot be read ({x.strerror or x})", "code": "unreadable", "sig": None, "since": 0, "sure": True}
                return
            self.problems = {r: p for r, p in self.problems.items() if r in files or r in links}
            for r in links:
                self.problems[r] = {"path": r, "error": "This is a link to another place – links are not followed", "code": "link", "sig": None, "since": 0, "sure": True}
            self.folders = sorted(folders, key=fold)
            t = time.time()
            by_rel = {e.rel: e for e in self.entries.values()}
            sigs = {e.sig for e in self.entries.values()}      # renaming and copying keep size and time: such a file is complete
            cand: list = []
            for rel in sorted(files, key=lambda r: (len(r), r)):
                sig, e = files[rel], by_rel.get(rel)
                if e and e.doc is not None and e.sig == sig:
                    e.missing = 0.0; self.problems.pop(rel, None); continue
                pr = self.problems.get(rel)
                if pr and pr["sig"] == sig and pr["sure"] and pr["code"] != "unreadable":
                    continue
                settled = first or self.seen.get(rel) == sig or (not e and sig in sigs) or (now_for and ((e and e.id == now_for) or not 0 <= t - sig[0] / 1e9 < 0.5))
                self.seen[rel] = sig
                if not settled:
                    continue
                try:
                    data = None
                    if e and e.doc is not None:
                        data = self.path(rel).read_bytes()
                        if digest(data) == e.hash:
                            e.sig = sig; e.missing = 0.0; self.problems.pop(rel, None); continue
                    data, parts = self._read(rel)
                except OSError:
                    continue
                except FormatError as x:
                    self._problem(rel, sig, x)
                    pr = self.problems[rel]
                    if first or t - pr["since"] >= 2:
                        pr["sure"] = True
                        if e and x.code != "unreadable":   # its file is kept as it is; a later save gets a new file
                            self._drop(e)
                    continue
                self.problems.pop(rel, None)
                cand.append((rel, sig, data, parts))
            self.seen = {r: s for r, s in self.seen.items() if r in files}
            self._assign(cand, files, by_rel, first)
            for e in list(self.entries.values()):
                if e.rel in files:
                    continue
                if any(e.rel.startswith(b + "/") for b in bad):
                    continue
                if not e.missing:
                    e.missing = t
                if first or t - e.missing >= 1.0:
                    had = e.doc or {"id": e.id, "name": e.name}
                    self._drop(e); self._state_drop(e.id)
                    self._event("deleted", e, had, "")

    def _event(self, kind: str, e: Entry, prev: dict | None, detail: str) -> None:
        if self.on_event:
            try:
                self.on_event(kind, e, prev, detail)
            except Exception as x:  # noqa: BLE001 – the history must never stop the charts from loading
                sys.stderr.write(f"event {kind} for {e.id}: {x}\n")

    def _assign(self, cand: list, files: dict, by_rel: dict, first: bool) -> None:
        """Which chart is in which changed or new file? (edited, moved, swapped, copied, new)"""
        ids = {rel: parts[0]["doc"]["id"] for rel, _s, _d, parts in cand}
        plan: dict = {}; taken: set = set()
        for rel, _sig, data, _parts in cand:              # 1. the same file as before
            e = by_rel.get(rel)
            if e and e.id in self.entries and (digest(data) == e.hash or ids[rel] == e.id):
                plan[rel] = e; taken.add(e.id)
        for rel, *_ in cand:                              # 2. moved: the old place is empty, or holds another chart now
            e = self.entries.get(ids[rel] or "")
            if rel not in plan and e and e.id not in taken and (e.rel not in files or (e.rel in ids and ids[e.rel] not in (None, e.id))):
                plan[rel] = e; taken.add(e.id)
        for rel, *_ in cand:                              # 3. a known file that lost its id, or got another text
            e = by_rel.get(rel)
            if rel not in plan and e and e.id in self.entries and e.id not in taken:
                plan[rel] = e; taken.add(e.id)
        done: list = []
        for rel, sig, data, parts in cand:
            try:
                done.append(self._take(rel, sig, data, parts, plan.get(rel)))
            except OSError as x:
                self._problem(rel, sig, FormatError(f"The file could not be taken in ({x.strerror or x})", "unreadable"))
                self.seen.pop(rel, None)
        for e, prev, kind, detail, rewrite, code_ok in done:    # all charts are known now: sub-flow names can be looked up
            if not code_ok and self.compile:
                try:
                    e.doc.update(self.compile(e.doc))
                except Exception as x:  # noqa: BLE001 – a text with mistakes is still a chart
                    sys.stderr.write(f"compile {e.id}: {x}\n")
            if rewrite and self.writable:
                try:
                    out = to_file(e.doc, e.shared, e.extra, e.sig[0] / 1e9)
                    self._replace(e, out); self._stamp(e, out, e.sig[0])
                except OSError as x:
                    sys.stderr.write(f"{e.rel}: id not written ({x.strerror or x})\n")
            self.state_save(e); self.bump(e)
            if kind:
                self._event(kind, e, prev, detail)

    def _take(self, rel: str, sig: tuple, data: bytes, parts: list, e: Entry | None) -> tuple:
        p = parts[0]; doc = p["doc"]; h = digest(data)
        stem = rel.rpartition("/")[2][:-len(EXT)]
        links: dict = {}
        if len(parts) > 1:      # a file made by "Save as": its sub-flows become charts of their own, then they leave this file
            links = self._unpack(parts[1:], rel.rpartition("/")[0])
        rewrite = len(parts) > 1
        st = self.state_load(e.id if e else doc["id"] or "-")
        kind = detail = ""; prev = None; renamed = False
        if e is None:
            did = doc["id"]
            fresh = not did or did in self.entries
            if fresh:
                copy = bool(did); did = self.new_id(); st = {}; rewrite = True
                if copy and safe_name(doc["name"]) != stem:
                    doc["name"] = stem[:80]
            e = Entry(did, rel); self.entries[did] = e
            self.removed = deque((x for x in self.removed if x[1] != did), maxlen=self.removed.maxlen)
            revs = self.revs(did)
            prev = self.version_read(did, revs[-1]) if revs else None
            rev = self.next_rev(did)
            if prev and same_content(prev, doc):
                rev = prev.get("rev") if isinstance(prev.get("rev"), int) else rev
            kind = "found"
        else:
            prev = e.doc or self.version_read(e.id, st.get("rev") or 0)
            rev = (e.doc or {}).get("rev") or st.get("rev") or self.next_rev(e.id)
            old_name = (prev or {}).get("name") or e.name
            if rel != e.rel:
                kind = "moved"; detail = e.folder
                old_stem = e.stem
                if stem != old_stem and doc["name"] == old_name and safe_name(doc["name"]) != stem:
                    doc["name"] = stem[:80]; rewrite = renamed = True
            if doc["id"] != e.id:
                rewrite = True
            if not p["named"] and old_name and e.rel == rel:
                doc["name"] = old_name
            if (e.doc is None and h == e.hash and not renamed) or (prev and same_content(prev, doc)):
                pass                                   # same chart (only the place, the time or the line ends differ)
            else:
                kind = "renamed" if renamed and prev and same_content({**prev, "name": doc["name"]}, doc) else "edited"; rev += 1
        old = prev or {}
        doc["id"] = e.id; doc["rev"] = rev
        doc["created"] = _num(st.get("created") or old.get("created") or doc.get("created"), sig[0] / 1e9)
        doc["owner"] = st.get("owner") or old.get("owner") or "human:" + (doc["author"] or "owner")
        doc["subLinks"] = {**(clean_sub_links(st.get("subLinks")) or clean_sub_links(old.get("subLinks"))), **doc["subLinks"], **links}
        code_ok = doc["mode"] != "simple"
        if code_ok and not doc["src"]:                 # the readable file does not hold the simple text that a Mermaid chart came from
            doc["src"] = next((x["src"] for x in (st, old) if isinstance(x.get("src"), str) and x["src"].strip()), None)
        if not code_ok and text_of(old) == text_of(doc) and old.get("dir") == doc["dir"] and old.get("code"):
            doc["code"] = old["code"]; code_ok = True
        if not code_ok and h == st.get("hash") and st.get("code"):
            doc["code"] = st["code"]; code_ok = True
        if not code_ok and doc["code"].strip() and kind == "found":
            code_ok = True                             # the old format carries the code
        was_shared = e.shared
        e.rel, e.hash, e.sig, e.doc, e.shared, e.extra, e.missing = rel, h, sig, doc, p["shared"], p["extra"], 0.0
        doc["updated"] = sig[0] / 1e9
        if kind != "found" and was_shared != e.shared:
            e.run = None
            if not kind:
                kind = "shared" if e.shared else "local"
        return e, prev, kind, detail, rewrite, code_ok

    def _unpack(self, subs: list, folder: str) -> dict:
        norm = lambda s: re.sub(r"\s+", " ", s).strip().lower()
        links: dict = {}; todo: list = []
        for p in subs:
            d = p["doc"]; have = self.entries.get(d["id"] or "")
            if have and have.doc and text_of(have.doc) == text_of(d):
                links[norm(d["name"])] = {"id": have.id, "rev": have.doc.get("rev")}; continue
            if not d["id"] or self.used_id(d["id"]):
                twin = next((x for x in self.entries.values() if x.doc and x.doc["name"] == d["name"] and text_of(x.doc) == text_of(d)), None)
                if twin:
                    links[norm(d["name"])] = {"id": twin.id, "rev": twin.doc.get("rev")}; continue
                d["id"] = self.new_id()
            todo.append(p); links[norm(d["name"])] = {"id": d["id"], "rev": 1}
        now = time.time()
        for p in todo:
            d = p["doc"]
            d.update(rev=1, created=_num(d.get("created"), now), updated=now, owner="human:" + (d["author"] or "owner"), subLinks={**d["subLinks"], **links})
            if d["mode"] == "simple" and not d["code"].strip() and self.compile:
                try:
                    d.update(self.compile(d))
                except Exception:  # noqa: BLE001
                    pass
            e = self.save(d, shared=p["shared"], folder=folder)
            self._event("found", e, None, "")
        return links

    def fresh(self, did: str) -> Entry | None:
        """The chart as it is on disk at this moment."""
        with self.lock:
            e = self.entries.get(did)
            if not e or e.doc is None:
                return None
            for i in range(6):
                try:
                    st = os.stat(self.path(e.rel))
                except OSError:
                    self.scan(now_for=did)        # moved?
                    return self.entries.get(did)
                sig = (st.st_mtime_ns, st.st_size)
                if sig == e.sig:
                    return e
                self.scan(now_for=did)
                e = self.entries.get(did)
                if not e or e.rel not in self.problems:
                    return e
                time.sleep(0.1)                   # half-written: give the other program a moment
            if self.problems[e.rel]["code"] == "unreadable":
                return e                          # locked by another program: writing will fail with a clear message
            self.problems[e.rel]["sure"] = True   # it stays unreadable: leave that file alone, the chart goes to a new file
            self._drop(e)
            return None

    # -- for the app
    def changes(self, since: int) -> dict:
        with self.lock:
            full = since < self.first_seq or since > self.seq or (len(self.removed) == self.removed.maxlen and self.removed[0][0] > since)
            return {"seq": self.seq, "full": full, "changed": [e for e in self.entries.values() if e.doc and (full or e.seq > since)],
                    "removed": [] if full else [i for s, i in self.removed if s > since and i not in self.entries]}

    def problem_list(self) -> list[dict]:
        with self.lock:
            return [{k: p[k] for k in ("path", "error", "code")} for p in self.problems.values() if p["sure"]] + self.fixed_problems

    # -- the folder of earlier versions of the app
    def migrate(self, source: Path) -> int:
        """shared_diagrams/ → shared charts, once. The old files are only read."""
        with self.lock:
            if not source.is_dir():
                return 0
            for kind in ("_versions", "_audit"):
                for f in (source / kind).rglob("*.json*") if (source / kind).is_dir() else []:
                    dst = self.history / kind[1:] / f.relative_to(source / kind)
                    if f.is_file() and not f.name.startswith(".") and not dst.exists():
                        dst.parent.mkdir(parents=True, exist_ok=True)
                        tmp = dst.with_name(".tmp-" + dst.name); shutil.copy2(f, tmp); os.replace(tmp, dst)
            log_path = self.history / "migrated.json"
            log = read_json(log_path)
            log = log if isinstance(log, dict) else {}
            n = 0
            for p in sorted(source.glob("*.json")):
                if not ID_RE.match(p.stem) or p.stem in log or p.is_symlink() or not p.is_file():
                    continue
                d = read_json(p); text = isinstance(d, dict) and (isinstance(d.get("src"), str) or isinstance(d.get("code"), str))
                if not text:
                    d = read_json(p.with_name(p.name + ".bak"))      # the copy that the old server kept of the version before
                    text = isinstance(d, dict) and (isinstance(d.get("src"), str) or isinstance(d.get("code"), str))
                    self.fixed_problems.append({"path": f"{source.name}/{p.name}", "code": "old_damaged_restored" if text else "old_damaged",
                                                "error": "This older shared chart is damaged" + (" – the version before it was brought in" if text else " and could not be brought in")})
                    if not text:
                        continue
                if p.stem not in self.entries:
                    doc = clean_doc(d); mt = _num(d.get("updated"), p.stat().st_mtime)
                    doc["name"] = doc["name"] or p.stem
                    doc.update(id=p.stem, rev=d["rev"] if isinstance(d.get("rev"), int) and d["rev"] > 0 else 1, created=_num(d.get("created"), mt), updated=mt,
                               owner=d["owner"] if isinstance(d.get("owner"), str) and d["owner"] else "human:" + (doc["author"] or "owner"))
                    self.save(doc, shared=True, folder="", mtime=mt); n += 1
                log[p.stem] = time.strftime("%Y-%m-%d %H:%M:%S")
                write_json(log_path, log)
            return n

    def clean_temp(self) -> None:
        """Temporary files that a crash left behind, older than a day."""
        for d in [self.root] + [self.path(f) for f in self.folders]:
            for p in d.glob(".tmp-*"):
                try:
                    if time.time() - p.stat().st_mtime > 86400:
                        p.unlink()
                except OSError:
                    pass
