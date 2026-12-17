#!/usr/bin/env python3
"""
FlowChartCreation – the server on the owner's computer.

Serves FlowChartCreation.html and keeps every chart as one readable file in ./charts (see chart_store.py).
It starts closed: only this computer can reach it. The owner opens it to the network from the app; other people
then see the charts marked Shared, and nothing else. Python 3.8+ standard library only.

    python server.py                 # http://localhost:8765, this computer only
    python server.py --network       # open to the network from the start (for a computer that nobody sits at)
    python server.py --port 9000 --open
    python server.py --read-only     # reviewers can view, nobody can publish/delete

Agents (local AI assistants) use /api/agent/... with a personal key – see AGENT_GUIDE.md:
    python server.py agent add "Planner"          # create an agent and print its key (once)
    python server.py agent grant "Planner" <id>   # extended permission: may change that existing diagram
    python server.py agent list | log "Planner" | revoke | remove | newkey

Reviewers open:  http://<your-ip>:8765/?view=<diagram-id>
Co-editors open: http://<your-ip>:8765/?live=<diagram-id>   (everyone types at the same time)

Live editing uses operational transformation (the same idea as Google Docs): every change is sent
as a small operation, the server puts concurrent operations in one order and adjusts them so all
editors end up with exactly the same text. Edits are saved to the chart's file a moment later.
"""
from __future__ import annotations

import argparse
import difflib
import errno
import hashlib
import hmac
import http.client
import secrets
from collections import Counter, deque
import ipaddress
import json
import os
import re
import signal
import socket
import sys
import tempfile
import threading
import time
import webbrowser
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chart_store import (CONTENT_KEYS, ID_RE, SECTION_TEXT, ChangedOnDisk, ChartStore, Entry, FormatError, PathError, clean_colors, disk_code,  # noqa: E402
                         clean_doc, clean_sub_links, parse_file, read_json, safe_name, same_content, text_of, to_file, write_json)
from workflow_text import DEPTH_CEILING, compile_doc, compile_workflow, hebrew_ratio, messages as wf_messages, norm as wf_norm, summary as wf_summary  # noqa: E402
try:
    import fcc_names          # the name flowchartonlineviewer.local on the network
except Exception:  # noqa: BLE001 – the server runs without it
    fcc_names = None          # type: ignore[assignment]
try:
    import fcc_tray           # the icon next to the clock (Windows)
except Exception:  # noqa: BLE001
    fcc_tray = None           # type: ignore[assignment]

APP = "FlowChartCreation"
# Error codes: every error answer is {"error": English text, "code": one of these}. The app translates by code; never rename one.
#   request    bad_request (the app sent something wrong)  bad_value (a field of a shared chart)  bad_id  bad_host  bad_origin  not_found
#              owner_only  read_only  app_missing  busy
#   charts     chart_not_found  version_not_found  conflict (changed since base_rev; "current")  live_editing (others edit it now; "live")
#              too_long  in_use / in_use_shared / folder_in_use (a sub-flow; "used_by")  shared_limit  subflow_errors  local_chart  id_used  no_text
#   folders    folder_bad  folder_deep  folder_not_found  folder_name (none given)  folder_exists  folder_into_itself
#   disk       disk_full  file_locked (or no permission)  changed_on_disk  disk_error     (also save_error of live sessions, with too_long)
#   live       live_ended (join again)  live_rejoin (out of step, join again)  live_full  live_limit
#   agents     agent_key  agent_reason  agent_rate  agent_forbidden  agent_mermaid  text_errors ("problems")
#   network    port_busy  network_failed     (network_error_code in /api/status)
#   problems   (files in the library) empty  encoding  format  backup  big  unreadable  link  old_damaged  old_damaged_restored
VERSION = "3.2.0"
HERE = Path(__file__).resolve().parent
HTML_FILE = HERE / "FlowChartCreation.html"
MAX_BODY = 1_000_000          # bytes per request
MAX_OWNER_BODY = 100_000_000  # the owner's own charts, and backups of all of them
MAX_CODE = 200_000            # characters of diagram code
MAX_NAME = 80
THEMES = {"dark", "default", "forest", "neutral"}
BGS = {"dark", "light", "transparent"}
MODES = {"simple", "mermaid"}
DIRS = {"TD", "LR", "RL", "BT"}


@dataclass
class Config:
    data_dir: Path
    read_only: bool
    allowed_hosts: set[str]


CFG: Config
STORE: ChartStore
LOCK = threading.RLock()      # the charts. Order: LiveDoc.cond → LIVE_LOCK → LOCK (never ask for the first two while holding LOCK)
OWNER_HOSTS = {"localhost", "127.0.0.1", "flowchartonlineviewer.localhost"}
APP_HOST = "flowchartonlineviewer"
FROM_PEOPLE, FROM_AGENTS = "From colleagues", "From agents"   # folders for charts that others publish
SAME_WORK = 600               # seconds: saves of the same person in this time are kept as one version

LIVE_MAX_HISTORY = 2000       # operations kept for late acknowledgements; older clients re-join
LIVE_CLIENT_TIMEOUT = 45      # seconds without polling → editor removed from the list
LIVE_POLL_WAIT = 25           # long-poll duration (seconds)
LIVE_SAVE_DELAY = 1.5         # seconds of quiet before a live document is written to disk …
LIVE_SAVE_MAX = 2.7           # … and at the latest so long after the first change, also while typing goes on
LIVE_RETRY = 4                # seconds between attempts while saving fails
LIVE_MAX_CLIENTS = 50
LIVE_MAX_DOCS = 200           # live sessions kept in memory at once
LIVE_MAX_POLLS = 300          # simultaneous waiting connections (protects the server from being flooded)
MAX_SHARED = 1000             # shared diagram files in the data folder
POLLS = 0
POLLS_LOCK = threading.Lock()
PALETTE = ["#f97316", "#22c55e", "#3b82f6", "#e879f9", "#eab308", "#14b8a6", "#f43f5e", "#a78bfa", "#84cc16", "#06b6d4"]


# ----------------------------------------------------------------- text operations (OT)
# An operation is a list: positive int = keep n characters, negative int = delete n characters,
# string = insert it. Lengths count UTF-16 code units, exactly like JavaScript strings in the browser.
def u16(s: str) -> int:
    return len(s.encode("utf-16-le", "surrogatepass")) // 2


def to_units(s: str) -> list[int]:
    b = s.encode("utf-16-le", "surrogatepass")
    return [b[i] | (b[i + 1] << 8) for i in range(0, len(b), 2)]


def from_units(units: list[int]) -> str:
    b = bytearray()
    for u in units:
        b.append(u & 0xFF); b.append(u >> 8)
    return bytes(b).decode("utf-16-le", "surrogatepass")


class OpError(ValueError):
    pass


class Builder:
    def __init__(self) -> None:
        self.ops: list = []

    def retain(self, n: int) -> "Builder":
        if n <= 0:
            return self
        if self.ops and isinstance(self.ops[-1], int) and self.ops[-1] > 0:
            self.ops[-1] += n
        else:
            self.ops.append(n)
        return self

    def insert(self, s: str) -> "Builder":
        if not s:
            return self
        ops = self.ops
        if ops and isinstance(ops[-1], str):
            ops[-1] += s
        elif ops and isinstance(ops[-1], int) and ops[-1] < 0:
            # keep the canonical order "insert before delete"
            if len(ops) > 1 and isinstance(ops[-2], str):
                ops[-2] += s
            else:
                ops.insert(len(ops) - 1, s)
        else:
            ops.append(s)
        return self

    def delete(self, n: int) -> "Builder":
        if n <= 0:
            return self
        if self.ops and isinstance(self.ops[-1], int) and self.ops[-1] < 0:
            self.ops[-1] -= n
        else:
            self.ops.append(-n)
        return self


def check_op(op: object) -> list:
    if not isinstance(op, list) or len(op) > 100_000:
        raise OpError("operation must be a list")
    b = Builder()
    for c in op:
        if isinstance(c, bool):
            raise OpError("invalid component")
        if isinstance(c, int):
            if c > 0:
                b.retain(c)
            elif c < 0:
                b.delete(-c)
        elif isinstance(c, str):
            b.insert(c)
        else:
            raise OpError("invalid component")
    return b.ops


def base_len(op: list) -> int:
    return sum(abs(c) for c in op if isinstance(c, int))


def apply_op(units: list[int], op: list) -> list[int]:
    if base_len(op) != len(units):
        raise OpError("operation does not match the document length")
    out: list[int] = []
    i = 0
    for c in op:
        if isinstance(c, str):
            out.extend(to_units(c))
        elif c > 0:
            out.extend(units[i:i + c]); i += c
        else:
            i -= c
    return out


def transform(a: list, b: list) -> tuple[list, list]:
    """a and b were made on the same text. Returns (a', b') with apply(apply(t, a), b') == apply(apply(t, b), a')."""
    if base_len(a) != base_len(b):
        raise OpError("concurrent operations have different base lengths")
    ap, bp = Builder(), Builder()
    i = j = 0
    o1 = a[0] if a else None
    o2 = b[0] if b else None

    def n1():
        nonlocal i, o1
        i += 1; o1 = a[i] if i < len(a) else None

    def n2():
        nonlocal j, o2
        j += 1; o2 = b[j] if j < len(b) else None

    while o1 is not None or o2 is not None:
        if isinstance(o1, str):
            ap.insert(o1); bp.retain(u16(o1)); n1(); continue
        if isinstance(o2, str):
            ap.retain(u16(o2)); bp.insert(o2); n2(); continue
        if o1 is None or o2 is None:
            raise OpError("operations do not line up")
        if o1 > 0 and o2 > 0:
            if o1 > o2:
                m = o2; o1 -= o2; n2()
            elif o1 == o2:
                m = o2; n1(); n2()
            else:
                m = o1; o2 -= o1; n1()
            ap.retain(m); bp.retain(m)
        elif o1 < 0 and o2 < 0:
            if -o1 > -o2:
                o1 -= o2; n2()
            elif o1 == o2:
                n1(); n2()
            else:
                o2 -= o1; n1()
        elif o1 < 0 < o2:
            if -o1 > o2:
                m = o2; o1 += o2; n2()
            elif -o1 == o2:
                m = o2; n1(); n2()
            else:
                m = -o1; o2 += o1; n1()
            ap.delete(m)
        else:  # o1 > 0 > o2
            if o1 > -o2:
                m = -o2; o1 += o2; n2()
            elif o1 == -o2:
                m = o1; n1(); n2()
            else:
                m = o1; o2 += o1; n1()
            bp.delete(m)
    return ap.ops, bp.ops


# ----------------------------------------------------------------- live documents
META_KEYS = ("name", "mode", "dir", "textDir", "theme", "bg", "colors", "showNotes", "sectionText")


class LiveDoc:
    def __init__(self, doc_id: str, text: str, meta: dict, code: str) -> None:
        self.id = doc_id
        self.units = to_units(text)
        self.rev = 0                      # number of operations applied
        self.base = 0                     # revision of history[0]
        self.history: list[dict] = []     # {"op": [...], "cid": "..."}
        self.meta = meta
        self.meta_rev = 0
        self.code = code                  # last Mermaid code reported by an editor (for the shared copy)
        self.code_rev = 0
        self.clients: dict[str, dict] = {}
        self.presence_rev = 0
        self.cond = threading.Condition()
        self.dirty = False
        self.editors_since_save: set[str] = set()
        self.save_timer: threading.Timer | None = None
        self.next_color = 0
        self.work = secrets.token_hex(4)    # saves of one session within 10 minutes are one version
        self.disk_doc: dict | None = None   # the stored chart that the text was last in line with
        self.dirty_since: float | None = None
        self.save_error: str | None = None  # why the last save failed (see the error codes)
        self.by_owner = False               # a new chart of the owner (goes to the top folder)

    @property
    def text(self) -> str:
        return from_units(self.units)

    def touch(self) -> None:
        self.cond.notify_all()

    def prune(self) -> None:
        now = time.time()
        gone = [c for c, v in self.clients.items() if now - v["seen"] > LIVE_CLIENT_TIMEOUT]
        for c in gone:
            del self.clients[c]
        if gone:
            self.presence_rev += 1

    def people(self) -> list[dict]:
        return [{"cid": c, "name": v["name"], "color": v["color"], "sel": v.get("sel")} for c, v in self.clients.items()]


LIVE: dict[str, LiveDoc] = {}
LIVE_LOCK = threading.Lock()


def live_get(doc_id: str, init: dict | None = None, owner: bool = False) -> LiveDoc | None:
    """Live document from memory, else from the shared file, else from the first editor's text."""
    with LIVE_LOCK:
        ld = LIVE.get(doc_id)
        if ld:
            return ld
        d = read_doc(doc_id)
        if d:
            mode = d.get("mode") if d.get("mode") in MODES else "mermaid"
            text = (d.get("src") or "") if mode == "simple" else (d.get("code") or "")
            meta = {"name": d.get("name") or doc_id, "mode": mode, "dir": d.get("dir") if d.get("dir") in DIRS else "TD",
                    "textDir": d.get("textDir") if d.get("textDir") in ("auto", "rtl", "ltr") else "auto",
                    "theme": d.get("theme") if d.get("theme") in THEMES else "dark", "bg": d.get("bg") if d.get("bg") in BGS else "dark",
                    "colors": clean_colors(d.get("colors")), "showNotes": d.get("showNotes") is not False,
                    "sectionText": d.get("sectionText") if d.get("sectionText") in SECTION_TEXT else "inside"}
            ld = LiveDoc(doc_id, text, meta, d.get("code") or "")
            ld.disk_doc = d
        elif init:
            if not may_create(doc_id, owner):
                return None
            if shared_count() >= MAX_SHARED:
                raise LimitError(f"the server already holds {MAX_SHARED} shared diagrams – delete some first", "shared_limit")
            ld = LiveDoc(doc_id, init["text"], init["meta"], init["code"])
            ld.dirty = True; ld.by_owner = owner
        else:
            return None
        if len(LIVE) >= LIVE_MAX_DOCS:   # drop idle, saved sessions from memory (they reload from disk when needed)
            for k, v in list(LIVE.items()):
                if not v.clients and not v.dirty:
                    del LIVE[k]
            if len(LIVE) >= LIVE_MAX_DOCS:
                raise LimitError("too many live sessions at once – try again later", "live_limit")
        LIVE[doc_id] = ld
        return ld


class LimitError(Exception):
    def __init__(self, msg: str, code: str) -> None:
        super().__init__(msg); self.code = code


def shared_count() -> int:
    with LOCK:
        return sum(1 for e in STORE.entries.values() if e.shared)


def may_create(doc_id: str, owner: bool) -> bool:
    """May a chart with this id be published? An id that was used before is refused to guests, whether its chart is Local
    now or deleted: so the answer does not tell which, and an old history never becomes visible."""
    with LOCK:
        return doc_id not in STORE.entries and (owner or not STORE.used_id(doc_id))


def clean_meta(m: object, base: dict | None = None) -> dict:
    out = dict(base or {"name": "Shared diagram", "mode": "simple", "dir": "TD", "textDir": "auto", "theme": "dark", "bg": "dark"})
    if isinstance(m, dict):
        name = m.get("name")
        if isinstance(name, str) and name.strip() and len(name.strip()) <= MAX_NAME and not re.search(r'[<>:"/\\|?*\x00-\x1f]', name):
            out["name"] = name.strip()
        if m.get("mode") in MODES: out["mode"] = m["mode"]
        if m.get("dir") in DIRS: out["dir"] = m["dir"]
        if m.get("textDir") in ("auto", "rtl", "ltr"): out["textDir"] = m["textDir"]
        if m.get("theme") in THEMES: out["theme"] = m["theme"]
        if m.get("bg") in BGS: out["bg"] = m["bg"]
        if "colors" in m: out["colors"] = clean_colors(m.get("colors"))
        if isinstance(m.get("showNotes"), bool): out["showNotes"] = m["showNotes"]
        if m.get("sectionText") in SECTION_TEXT: out["sectionText"] = m["sectionText"]
    return out


def live_schedule_save(ld: LiveDoc) -> None:
    """Called with ld.cond held. Write the shared copy after a short quiet period, but never later than LIVE_SAVE_MAX."""
    now = time.time()
    ld.dirty = True
    if ld.dirty_since is None:
        ld.dirty_since = now
    if ld.save_timer:
        ld.save_timer.cancel()
    wait = ld.dirty_since + (LIVE_RETRY if ld.save_error else LIVE_SAVE_MAX) - now
    ld.save_timer = threading.Timer(max(0.01, wait if ld.save_error else min(LIVE_SAVE_DELAY, wait)), live_save, args=(ld,))
    ld.save_timer.daemon = True
    ld.save_timer.start()


def live_state(ld: LiveDoc, error: str | None) -> None:
    """Caller holds ld.cond. Tell the editors whether their text is stored."""
    if error != ld.save_error:
        ld.save_error = error; ld.presence_rev += 1; ld.touch()


def live_failed(ld: LiveDoc, error: str) -> None:
    """Caller holds ld.cond. The text stays in the session and is tried again."""
    live_state(ld, error)
    ld.dirty_since = time.time()
    live_schedule_save(ld)


def live_flush(doc_id: str) -> str | None:
    """Store the typing of a live session now; the session goes on. → None, or the code of the error."""
    ld = LIVE.get(doc_id)
    if not ld:
        return None
    live_save(ld)
    return ld.save_error if ld.dirty else None


def keep_text(ld: LiveDoc) -> None:
    """Last resort, caller holds ld.cond: the session ends and its text cannot go into the chart any more. Write it to a file of its own."""
    if not ld.dirty or (ld.disk_doc is not None and ld.text == text_of(ld.disk_doc)) or not ld.text.strip():
        return
    doc = {**clean_doc({**ld.meta, "src" if ld.meta.get("mode") == "simple" else "code": ld.text}), "id": ld.id}
    name = f"{time.strftime('%Y-%m-%d %H-%M-%S')} {safe_name(doc['name'])[:50].rstrip(' .')}-{secrets.token_hex(2)}.flowchart"
    for place in (STORE.history / "recovered", Path(tempfile.gettempdir()) / "FlowChartCreation_recovered"):
        try:
            place.mkdir(parents=True, exist_ok=True)
            with open(place / name, "xb") as f:
                f.write(to_file(doc, False)); f.flush(); os.fsync(f.fileno())
            sys.stderr.write(f"LIVE TEXT KEPT: the last typing in “{doc['name']}” could not be saved in the chart. It is in {place / name}\n")
            return
        except OSError as e:
            sys.stderr.write(f"{place}: {e}\n")
    sys.stderr.write(f"LIVE TEXT of “{doc['name']}” could not be written to any file:\n{ld.text}\n")


def live_absorb(ld: LiveDoc) -> bool:
    """Caller holds ld.cond and LOCK. When the stored chart changed behind the session (edited in Notepad, …), bring the change
    into the session like one more editor's typing. False: the chart is gone or not shared any more."""
    current = read_doc(ld.id)
    if current is None:
        if ld.disk_doc is None:
            return may_create(ld.id, ld.by_owner)
        return ld.id not in STORE.entries and STORE.state_path(ld.id).exists()   # only its file is damaged: keep the session
    old = ld.disk_doc
    if old is None or current.get("rev") == old.get("rev"):
        ld.disk_doc = current
        return True
    a, b = to_units(text_of(old)), to_units(text_of(current))
    theirs, mine = units_diff(a, b), units_diff(a, ld.units)
    if a != b:
        op = theirs if a == ld.units else transform(theirs, mine)[0]
        if op and base_len(op) == len(ld.units):
            ld.units = apply_op(ld.units, op)
            ld.history.append({"op": op, "cid": "outside"}); ld.rev += 1
            if len(ld.history) > LIVE_MAX_HISTORY:
                drop = len(ld.history) - LIVE_MAX_HISTORY
                del ld.history[:drop]; ld.base += drop
            ld.code = current.get("code") or ld.code
    change = {k: current.get(k) for k in META_KEYS if current.get(k) != old.get(k)}
    if change:
        ld.meta = {**ld.meta, **change}; ld.meta_rev += 1
    ld.disk_doc = current
    ld.touch()
    return True


def live_follow() -> None:
    """After a look at the folder: pass outside changes on to the live sessions; end those whose chart is gone or Local."""
    for ld in list(LIVE.values()):
        if ld.disk_doc is None:
            continue
        with LOCK:
            e = STORE.entries.get(ld.id)
            same = bool(e and e.shared and e.doc and e.doc.get("rev") == ld.disk_doc.get("rev"))
        if same:
            continue
        with ld.cond:
            with LOCK:
                alive = live_absorb(ld)
        if not alive:
            end_live(ld.id)


def end_live(doc_id: str) -> None:
    """End the session (save it before this with live_flush). Text that still is not stored goes to a file of its own."""
    with LIVE_LOCK:
        ld = LIVE.pop(doc_id, None)
    if not ld:
        return
    with ld.cond:
        if ld.save_timer:
            ld.save_timer.cancel()
        keep_text(ld)
        ld.dirty = False; ld.clients.clear(); ld.touch()


def live_count(doc_id: str) -> int:
    ld = LIVE.get(doc_id)
    if not ld:
        return 0
    now = time.time()
    return sum(1 for v in list(ld.clients.values()) if now - v["seen"] <= LIVE_CLIENT_TIMEOUT)


def live_save(ld: LiveDoc) -> None:
    with ld.cond:      # held all the time: text and stored chart stay in step
        _live_save(ld)


def _live_save(ld: LiveDoc) -> None:
    with ld.cond, LOCK:
        if ld.save_timer:
            ld.save_timer.cancel()
        if ld.dirty and not live_absorb(ld):
            keep_text(ld)
            ld.dirty = False
            return
        if not ld.dirty:
            return
        text, meta, code = ld.text, dict(ld.meta), ld.code
        editors = sorted(set(ld.editors_since_save) or {v["name"] for v in ld.clients.values()})
        author = ", ".join(editors)[:40]
        if len(text) > MAX_CODE:
            return live_failed(ld, "too_long")
        ld.dirty = False; ld.dirty_since = None
    simple = meta["mode"] == "simple"
    if not simple:
        code = text
    if not code.strip():
        code = "flowchart TD"   # placeholder until an editor reports the generated code
    with LOCK:
        current = read_doc(ld.id) or (ld.disk_doc if ld.disk_doc and ld.id not in STORE.entries else None)
        now = time.time()
        if current and ld.id in STORE.entries and text_of(current) == (text if simple else code) and current.get("name") == meta["name"] and current.get("dir") == meta["dir"] \
                and current.get("textDir") == meta["textDir"] and current.get("theme") == meta["theme"] and current.get("bg") == meta["bg"] \
                and current.get("colors") == meta.get("colors") and (current.get("showNotes") is not False) == (meta.get("showNotes") is not False) \
                and (current.get("sectionText") or "inside") == (meta.get("sectionText") or "inside"):
            if code.strip() and code != current.get("code"):   # only the generated code is newer: refresh it, no new version
                try:
                    ld.disk_doc = dict(STORE.save({**current, "code": code}, keep_time=True).doc)
                except OSError:
                    pass
            ld.editors_since_save = set(); live_state(ld, None)
            return
        doc = {"id": ld.id, "name": meta["name"], "code": code, "src": text if simple else (current or {}).get("src"), "mode": meta["mode"],
               "dir": meta["dir"], "textDir": meta["textDir"], "theme": meta["theme"], "bg": meta["bg"], "colors": meta.get("colors"), "showNotes": meta.get("showNotes") is not False, "sectionText": meta.get("sectionText") or "inside",
               "author": author or (current or {}).get("author") or "live", "rev": (current.get("rev", 0) + 1) if current else 1,
               "owner": (current or {}).get("owner") or ("human:" + (author or "live")),
               "created": current.get("created", now) if current else now, "updated": now,
               "subLinks": (current or {}).get("subLinks") or {}, "depthLimit": (current or {}).get("depthLimit")}
        try:
            chk = check_subflows(doc, ld.id)
            doc["subLinks"], doc["depthLimit"] = chk["subLinks"], chk["depthLimit"]
        except Exception as e:  # noqa: BLE001 – a check must never lose typing
            sys.stderr.write(f"sub-flow check skipped for {ld.id}: {e}\n")
        try:
            commit_doc(ld.id, doc, current, {"type": "human", "name": author or "live"}, "live-edit", "", folder="" if ld.by_owner else FROM_PEOPLE, same_work="live:" + ld.work)
            ld.disk_doc = read_doc(ld.id)
            ld.editors_since_save = set(); live_state(ld, None)
        except OSError as e:
            sys.stderr.write(f"live save failed for {ld.id}: {e}\n")
            live_failed(ld, disk_code(e))


def live_save_all() -> None:
    """The server stops: store everything; what cannot be stored goes to a file of its own."""
    for ld in list(LIVE.values()):
        live_save(ld)
        with ld.cond:
            if ld.save_timer:
                ld.save_timer.cancel()
            keep_text(ld)


# ----------------------------------------------------------------- storage
def read_doc(doc_id: str, scope: str = "shared") -> dict | None:
    """The chart as it is on disk now. Shared charts only, unless the owner asks (scope "all")."""
    with LOCK:
        e = STORE.fresh(doc_id)
        return dict(e.doc) if e and (e.shared or scope == "all") else None


def public(doc: dict) -> dict:
    """A shared chart as other people get it: without links to charts they cannot see."""
    with LOCK:
        ok = {i for i, e in STORE.entries.items() if e.shared}
    return {**{k: v for k, v in doc.items() if k not in ("shared", "folder")}, "src": doc.get("src") if doc.get("mode") == "simple" else None,
            "subLinks": {k: v for k, v in (doc.get("subLinks") or {}).items() if v.get("id") in ok}}


def hidden_links(doc: dict | None) -> dict:
    """The links that public() leaves out: they are put back when somebody else saves the chart."""
    if not doc:
        return {}
    seen = public(doc)["subLinks"]
    return {k: v for k, v in (doc.get("subLinks") or {}).items() if k not in seen}


# ----------------------------------------------------------------- versions + audit trail
AUDIT_LOCK = threading.Lock()


def steps_of(doc: dict | None) -> list[str]:
    if not doc or doc.get("mode") != "simple":
        return []
    try:
        return [n["text"] for n in compile_workflow(doc.get("src") or "", doc.get("dir") or "TD")["nodes"]]
    except Exception:  # noqa: BLE001 – a summary must never block a save
        return []


def change_summary(prev: dict | None, new: dict | None) -> tuple[dict, list[str]]:
    a, b = text_of(prev).splitlines(), text_of(new).splitlines()
    diff = list(difflib.unified_diff(a, b, "before", "after", lineterm="", n=1))
    added = sum(1 for x in diff if x.startswith("+") and not x.startswith("+++"))
    removed = sum(1 for x in diff if x.startswith("-") and not x.startswith("---"))
    sa, sb = Counter(steps_of(prev)), Counter(steps_of(new))
    out = {"lines_added": added, "lines_removed": removed,
           "steps_added": list((sb - sa).elements())[:50], "steps_removed": list((sa - sb).elements())[:50],
           "steps_total": sum(sb.values())}
    if prev and new and prev.get("name") != new.get("name"):
        out["renamed"] = {"from": prev.get("name"), "to": new.get("name")}
    if prev and new and prev.get("dir") != new.get("dir"):
        out["direction"] = {"from": prev.get("dir"), "to": new.get("dir")}
    return out, diff[:400]


def version_read(doc_id: str, rev: int) -> dict | None:
    """A version that others may see: of a Shared chart, saved while it was shared."""
    with LOCK:
        e = STORE.entries.get(doc_id)
        v = STORE.version_read(doc_id, rev) if e and e.shared else None
    return public(v) if v and v.get("shared") is not False else None


def audit_append(doc_id: str, entry: dict, instead_of: int | None = None) -> None:
    """Add a line to the chart's audit trail. instead_of: the line of that revision is replaced, if it is the last one."""
    p = STORE.audit_path(doc_id); p.parent.mkdir(parents=True, exist_ok=True)
    line = (json.dumps(entry, ensure_ascii=False) + "\n").encode("utf-8")
    with AUDIT_LOCK:
        at = None
        if instead_of is not None and p.is_file():
            data = p.read_bytes(); start = data.rstrip(b"\n").rfind(b"\n") + 1
            try:
                if json.loads(data[start:]).get("rev") == instead_of:
                    at = start
            except ValueError:
                pass
        with open(p, "ab" if at is None else "r+b") as f:
            if at is not None:
                f.seek(at)
            elif f.tell() and p.read_bytes()[-1:] != b"\n":      # a full disk cut the last line
                line = b"\n" + line
            f.write(line)
            if at is not None:
                f.truncate()
            f.flush(); os.fsync(f.fileno())


def audit_read(doc_id: str, limit: int = 1000) -> list[dict]:
    p = STORE.audit_path(doc_id)
    if not p.is_file():
        return []
    out = []
    with AUDIT_LOCK:
        for line in p.read_text(encoding="utf-8", errors="replace").split("\n")[-limit - 1:]:
            try:
                e = json.loads(line)
                if isinstance(e, dict):
                    out.append(e)
            except json.JSONDecodeError:
                continue
    return out


def audit_public(doc_id: str, owner: bool = False) -> list[dict]:
    """The audit entries that others may see: only of charts that are shared now, and nothing from the time a chart was Local.
    The owner also gets those of deleted charts."""
    with LOCK:
        e = STORE.entries.get(doc_id)
        if not e and not owner or e and not e.shared:
            return []
    entries = audit_read(doc_id)
    if not e and entries and entries[-1].get("local"):
        return []
    return [x for x in entries if not x.get("local")]


def audit_note(e: Entry, name: str, action: str, reason: str, local: bool = False) -> None:
    entry = {"time": time.time(), "when": time.strftime("%Y-%m-%d %H:%M:%S"), "diagram": e.id, "name": (e.doc or {}).get("name") or e.name,
             "rev": (e.doc or {}).get("rev"), "actor": {"type": "human", "name": name}, "action": action, "reason": reason, "summary": {}, "diff": []}
    if local or not e.shared:
        entry["local"] = True
    try:
        audit_append(e.id, entry)
    except OSError as x:
        sys.stderr.write(f"AUDIT WRITE FAILED for {e.id}: {x}\n")


def record(e: Entry, prev: dict | None, actor: dict, action: str, reason: str = "", same_work: str = "") -> dict:
    """Keep a full version copy and an audit entry: who, what, why (caller holds LOCK). same_work: the owner's app saves all
    the time – saves of the same person within 10 minutes are kept as one version and one entry."""
    doc, run, base, now = e.doc, e.run, prev, time.time()
    go_on = bool(same_work and run and run.get("by") == same_work and 0 <= now - run.get("start", 0) < SAME_WORK and not e.viewed
                 and run.get("last") == (prev or {}).get("rev") and run.get("shared") == e.shared
                 and (prev or {}).get("mode") == doc.get("mode"))      # from simple text to Mermaid or back: always a version of its own
    people = [x for x in actor["name"].split(", ") if x]
    if go_on:
        if same_work.startswith("live:"):
            people = list(dict.fromkeys((run.get("names") or []) + people)); actor = {**actor, "name": ", ".join(people)[:120]}
        base = STORE.version_read(e.id, run["base"]) if run.get("base") is not None else None
        action = run.get("action") or action
    elif prev and e.shared:
        v = STORE.version_read(e.id, prev.get("rev") or 0)
        if v and v.get("shared") is False:
            base = None           # it was Local until now: the differences would show the private text
    try:
        STORE.version_save(doc, e.shared)
        if go_on and run["last"] != doc["rev"]:
            STORE.version_drop(e.id, run["last"])
    except OSError as x:
        sys.stderr.write(f"version copy failed for {e.id}: {x}\n")
    summ, diff = change_summary(base, doc)
    entry = {"time": now, "when": time.strftime("%Y-%m-%d %H:%M:%S"), "diagram": e.id, "name": doc.get("name"),
             "rev": doc.get("rev"), "actor": actor, "action": action, "reason": reason, "summary": summ, "diff": diff}
    if not e.shared:
        entry["local"] = True
    try:
        audit_append(e.id, entry, run["last"] if go_on else None)
    except OSError as x:
        sys.stderr.write(f"AUDIT WRITE FAILED for {e.id}: {x}\n")
    if go_on:
        run["last"] = doc["rev"]; run["names"] = people
    else:
        e.run = {"by": same_work, "start": now, "base": (prev or {}).get("rev"), "last": doc["rev"], "shared": e.shared, "action": action, "names": people} if same_work else None
    e.viewed = False
    STORE.state_save(e)
    return entry


def commit_doc(doc_id: str, doc: dict, prev: dict | None, actor: dict, action: str, reason: str = "", *, owner: bool = False,
               folder: str | None = None, shared: bool = True, same_work: str = "") -> dict:
    """Write a diagram (caller holds LOCK), keep a full version copy and append an audit entry: who, what, why."""
    e = STORE.entries.get(doc_id)
    if e and not e.shared and not owner:
        raise OSError("not available")
    if e and prev and isinstance(prev.get("rev"), int) and not STORE.version_read(doc_id, prev["rev"]):
        try:
            STORE.version_save(prev, e.shared)   # first change since 2.4: keep the starting point too
        except OSError:
            pass
    e = STORE.save(doc, shared=None if e else shared, folder=folder)
    return record(e, prev, actor, action, reason, same_work)


def outside_event(kind: str, e: Entry, prev: dict | None, detail: str) -> None:
    """A change that somebody made in the charts folder itself (Notepad, Explorer, …)."""
    who = {"type": "human", "name": "outside the app"}
    if kind in ("edited", "renamed"):
        record(e, prev, who, "outside-edit", "edited outside the app" if kind == "edited" else "file renamed outside the app")
    elif kind == "found":
        record(e, prev, who, "found", "found in the charts folder")
    elif kind == "moved":
        audit_note(e, who["name"], "move", "moved outside the app", local=True)
    elif kind in ("shared", "local"):
        if e.shared:
            STORE.version_save(e.doc, True)
        audit_note(e, who["name"], "share" if e.shared else "make-local", "changed outside the app")
    elif kind == "deleted":
        audit_note(e, who["name"], "delete", "deleted outside the app")


def compile_hook(doc: dict) -> dict:
    """What the readable file does not hold: the Mermaid code and the links to the sub-flows."""
    chk = check_subflows(doc, doc.get("id"), "all")
    return {"code": chk["result"]["main"].get("code") or "", "subLinks": chk["subLinks"]} if chk.get("result") else {}


# ----------------------------------------------------------------- agents (local AI assistants)
AGENT_NAME_RE = re.compile(r"^[A-Za-z0-9\u0590-\u05FF][A-Za-z0-9\u0590-\u05FF _.-]{0,39}$")
AGENTS_LOCK = threading.Lock()
_AGENTS = {"mtime": None, "data": {"agents": {}}}
AGENT_RATE = 30               # changes per minute per agent
_AGENT_HITS: dict[str, deque] = {}


def agents_path() -> Path:
    return CFG.data_dir / "_agents.json"


def agents_load() -> dict:
    """Agent registry (re-read when the file changes, so `server.py agent ...` works while the server runs)."""
    p = agents_path()
    with AGENTS_LOCK:
        try:
            mt = p.stat().st_mtime_ns
        except OSError:
            _AGENTS.update(mtime=None, data={"agents": {}}); return _AGENTS["data"]
        if mt != _AGENTS["mtime"]:
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                if not isinstance(data, dict) or not isinstance(data.get("agents"), dict):
                    raise ValueError("bad format")
            except (OSError, ValueError, json.JSONDecodeError) as e:
                sys.stderr.write(f"cannot read {p.name}: {e} – agents disabled until it is fixed\n")
                data = {"agents": {}}
            _AGENTS.update(mtime=mt, data=data)
        return _AGENTS["data"]


def agents_save(data: dict) -> None:
    p = agents_path(); p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, p)


def key_hash(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def agent_by_key(key: str) -> tuple[str, dict] | None:
    if not key or len(key) > 200:
        return None
    h = key_hash(key)
    for name, a in agents_load()["agents"].items():
        if not a.get("disabled") and hmac.compare_digest(str(a.get("key_sha256", "")), h):
            return name, a
    return None


def agent_can_edit(name: str, a: dict, doc: dict) -> bool:
    if doc.get("owner") == "agent:" + name:
        return True
    ext = a.get("extended")
    return ext == "all" or (isinstance(ext, list) and doc.get("id") in ext)


def agent_rate_ok(name: str) -> bool:
    now = time.time(); q = _AGENT_HITS.setdefault(name, deque())
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= AGENT_RATE:
        return False
    q.append(now); return True


def units_diff(a: list[int], b: list[int]) -> list:
    """Smallest single-region operation that turns text a into text b (same format as the live-editing ops)."""
    p, n = 0, min(len(a), len(b))
    while p < n and a[p] == b[p]:
        p += 1
    q = 0
    while q < n - p and a[len(a) - 1 - q] == b[len(b) - 1 - q]:
        q += 1
    bld = Builder().retain(p).delete(len(a) - p - q).insert(from_units(b[p:len(b) - q])).retain(q)
    return bld.ops


# ----------------------------------------------------------------- sub-flows (the server is the authority)
STRUCTURAL = {"subCycle", "subTooDeep", "subDuplicate"}   # never saved, whoever sends them


def all_docs(scope: str = "shared") -> list[dict]:
    with LOCK:
        return [e.doc for e in STORE.entries.values() if e.doc and (e.shared or scope == "all")]


_REFS_MEMO: dict = {}


class SubResolver:
    """Resolves `sub: @Name` references against the shared diagrams (scope "all": every chart, for the owner) and works out each one's facts
    (exits, steps, depth, and whether it leads back to the chart being checked)."""

    def __init__(self, scope: str = "shared") -> None:
        self.docs = {d["id"]: d for d in all_docs(scope)}
        self.by_name: dict[str, str] = {}
        for d in sorted(self.docs.values(), key=lambda d: d.get("created") or 0):
            self.by_name.setdefault(wf_norm(d.get("name") or ""), d["id"])
        self.facts_memo: dict[str, dict] = {}

    def refs(self, doc: dict) -> list[str]:
        if doc.get("mode") != "simple":
            return []
        # the shared sub-flows a chart names depend only on its text: remember them across checks (bounded)
        key = (doc.get("src") or "", doc.get("dir") or "TD")
        hit = _REFS_MEMO.get(key)
        if hit is None:
            hit = compile_doc(key[0], key[1])["uses"]["shared"]
            if len(_REFS_MEMO) > 4000:
                _REFS_MEMO.clear()
            _REFS_MEMO[key] = hit
        return list(hit)

    def resolve(self, name: str, links: dict) -> str | None:
        link = (links or {}).get(wf_norm(name))
        if link and link.get("id") in self.docs:
            return link["id"]
        return self.by_name.get(wf_norm(name))

    def children(self, doc: dict) -> list[str]:
        out = []
        for nm in self.refs(doc):
            i = self.resolve(nm, doc.get("subLinks") or {})
            if i and i not in out:
                out.append(i)
        return out

    def reaches(self, start: str, target: str | None) -> bool:
        if not target:
            return False
        seen, st = {start}, [start]
        while st:
            x = st.pop()
            if x == target:
                return True
            d = self.docs.get(x)
            for k in (self.children(d) if d else []):
                if k not in seen:
                    seen.add(k); st.append(k)
        return False

    def facts(self, doc_id: str, guard: frozenset = frozenset()) -> dict:
        if doc_id in self.facts_memo:
            return self.facts_memo[doc_id]
        d = self.docs[doc_id]
        if d.get("mode") != "simple" or doc_id in guard or len(guard) > DEPTH_CEILING + 2:
            return {"exits": [], "steps": 0, "depth": 1}
        shared = self.shared_map(d, doc_id, guard | {doc_id})[0]
        r = compile_doc(d.get("src") or "", d.get("dir") or "TD", shared=shared)
        f = {"exits": r["main"].get("ends") or [], "entries": [e["name"] for e in r["main"].get("entries") or []],
             "steps": len(r["main"].get("nodes") or []), "depth": r["depth"]}
        self.facts_memo[doc_id] = f
        return f

    def shared_map(self, doc: dict, self_id: str | None, guard: frozenset = frozenset()) -> tuple[dict, dict]:
        """For compile_doc: {text name: facts} and the resolved links {norm name: {id, rev, name}}."""
        shared, links = {}, {}
        for nm in self.refs(doc):
            i = self.resolve(nm, doc.get("subLinks") or {})
            if not i:
                continue
            t = self.docs[i]
            cyc = bool(self_id) and (i == self_id or self.reaches(i, self_id))
            f = {"exits": [], "steps": 0, "depth": 1} if cyc else self.facts(i, guard)
            shared[nm] = {"name": nm, "id": i, "rev": t.get("rev"), "current_name": t.get("name"), **f, "cycle": cyc}
            links[wf_norm(nm)] = {"id": i, "rev": ((doc.get("subLinks") or {}).get(wf_norm(nm)) or {}).get("rev") or t.get("rev")}
        return shared, links

    def used_by(self, doc_id: str) -> list[dict]:
        return [{"id": d["id"], "name": d.get("name")} for d in self.docs.values() if d["id"] != doc_id and doc_id in self.children(d)]


def check_subflows(doc: dict, self_id: str | None, scope: str = "shared") -> dict:
    """Run the whole-document check for a (new) diagram version. Returns the result + filled-in subLinks / depthLimit."""
    if doc.get("mode") != "simple":
        return {"ok": True, "issues": [], "structural": [], "subLinks": doc.get("subLinks") or {}, "depthLimit": doc.get("depthLimit")}
    res = SubResolver(scope)
    if self_id:
        res.docs[self_id] = {**doc, "id": self_id}
    shared, links = res.shared_map(doc, self_id)
    rtl = doc.get("textDir") == "rtl" or (doc.get("textDir") != "ltr" and hebrew_ratio(doc.get("src") or "") > 0.5)
    r = compile_doc(doc.get("src") or "", doc.get("dir") or "TD", rtl, shared=shared, depth_limit=doc.get("depthLimit"), self_name=doc.get("name"))
    structural = [i for i in r["issues"] if i["code"] in STRUCTURAL]
    return {"ok": r["ok"], "result": r, "issues": r["issues"], "structural": structural, "shared": shared,
            "subLinks": {**(doc.get("subLinks") or {}), **links}, "depthLimit": r["depthNeeded"] or doc.get("depthLimit"),
            "depthRaised": r["depthNeeded"]}


def meta(doc: dict) -> dict:
    m = {k: doc.get(k) for k in ("id", "name", "author", "rev", "updated", "theme", "bg", "mode", "owner")}
    m["rev"] = m["rev"] if isinstance(m["rev"], int) else 0            # files may have been edited by hand
    m["updated"] = m["updated"] if isinstance(m["updated"], (int, float)) else 0
    for k in ("name", "author", "owner"):
        m[k] = m[k] if isinstance(m[k], str) else ""
    ld = LIVE.get(doc.get("id") or "")
    m["editors"] = len(ld.clients) if ld else 0
    return m


def validate_body(body: object) -> tuple[dict | None, str | None]:
    if not isinstance(body, dict):
        return None, "body must be a JSON object"
    code, name = body.get("code"), body.get("name")
    if not isinstance(code, str) or not code.strip():
        return None, "code must be a non-empty string"
    if len(code) > MAX_CODE:
        return None, f"code too long (max {MAX_CODE} characters)"
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > MAX_NAME:
        return None, f"name must be 1-{MAX_NAME} characters"
    if re.search(r'[<>:"/\\|?*\x00-\x1f]', name):
        return None, "name contains invalid characters"
    author = body.get("author") if isinstance(body.get("author"), str) else "anonymous"
    src = body.get("src")
    if src is not None and (not isinstance(src, str) or len(src) > MAX_CODE):
        return None, f"src must be a string of at most {MAX_CODE} characters"
    mode = body.get("mode") if body.get("mode") in MODES else "mermaid"
    if mode == "simple" and src is None:
        mode = "mermaid"
    base_rev = body.get("base_rev")
    if base_rev is not None and not isinstance(base_rev, int):
        return None, "base_rev must be an integer or null"
    return {
        "name": name.strip(),
        "code": code,
        "theme": body.get("theme") if body.get("theme") in THEMES else "dark",
        "bg": body.get("bg") if body.get("bg") in BGS else "dark",
        "src": src if mode == "simple" else None,
        "mode": mode,
        "dir": body.get("dir") if body.get("dir") in DIRS else "TD",
        "textDir": body.get("textDir") if body.get("textDir") in ("auto", "rtl", "ltr") else "auto",
        "colors": clean_colors(body.get("colors")),
        "showNotes": body.get("showNotes") is not False,
        "sectionText": body.get("sectionText") if body.get("sectionText") in SECTION_TEXT else "inside",
        "author": (author.strip() or "anonymous")[:40],
        "base_rev": base_rev,
        "force": bool(body.get("force")),
        "subLinks": clean_sub_links(body.get("subLinks")),
        "depthLimit": body.get("depthLimit") if isinstance(body.get("depthLimit"), int) and 1 <= body.get("depthLimit") <= DEPTH_CEILING else None,
    }, None


def chart_view(e: Entry) -> dict:
    """A chart as the owner's app gets it (times in milliseconds)."""
    d = e.doc or {}
    return {"id": e.id, "folder": e.folder, "shared": e.shared, "src": d.get("src"), "code": d.get("code") or "", **{k: d.get(k) for k in CONTENT_KEYS},
            "subLinks": d.get("subLinks") or {}, "rev": d.get("rev"), "created": int((d.get("created") or 0) * 1000),
            "updated": int((d.get("updated") or 0) * 1000), "live": live_count(e.id)}


def seconds(ms: object) -> float | None:
    return ms / 1000 if isinstance(ms, (int, float)) and not isinstance(ms, bool) and 1e11 < ms < 1e14 else None


# ----------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = f"{APP}/{VERSION}"
    timeout = 60   # drop connections that stall (slow or half-open clients)

    # -- helpers
    def _send(self, status: int, payload: object | bytes, ctype: str = "application/json; charset=utf-8") -> None:
        data = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")   # no hidden frames (clickjacking)
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; connect-src 'self'")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _err(self, status: int, code: str, msg: str, **extra) -> None:
        self._send(status, {"error": msg, "code": code, **extra})

    def _disk_err(self, e: OSError) -> None:
        sys.stderr.write(f"could not save: {e}\n")
        self._err(500, disk_code(e), f"could not save: {e.strerror or e}" if self.owner else "could not save on the server")   # no paths for others

    def _unsaved(self, doc_id: str) -> bool:
        """Store what was typed in the live session before its chart is changed another way. True: that failed, and the answer was sent."""
        code = live_flush(doc_id)
        if code:
            self._err(500, code, "the text typed in the live session could not be saved yet – nothing was changed")
        return bool(code)

    @property
    def owner(self) -> bool:
        """The person at this computer: over the loopback address, with a local name, and not passed on by a proxy or tunnel."""
        if not getattr(self.server, "main", False) or not ipaddress.ip_address(self.client_address[0]).is_loopback:
            return False
        if any(k.lower() in ("forwarded", "x-real-ip", "via") or k.lower().startswith("x-forwarded") for k in self.headers.keys()):
            return False
        host = (self.headers.get("Host") or "").strip().lower()
        return len(self.headers.get_all("Host") or []) == 1 and re.sub(r":\d{1,5}$", "", host) in OWNER_HOSTS

    def _read_json(self, limit: int = MAX_BODY) -> object:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > limit:
            raise ValueError("empty or too large body")
        return json.loads(self.rfile.read(length).decode("utf-8"))

    # -- protection against other websites (CSRF) and DNS rebinding
    def _host_ok(self) -> bool:
        """The Host header must be an IP address or a known name of this computer. A web page that tricks the
        browser with a look-alike domain (DNS rebinding) sends its own domain name here and is refused."""
        host = (self.headers.get("Host") or "").strip().lower()
        if not host:
            return False
        name = host[1:host.index("]")] if host.startswith("[") and "]" in host else host.rsplit(":", 1)[0] if host.count(":") == 1 else host
        try:
            ipaddress.ip_address(name)
            return True
        except ValueError:
            return name in CFG.allowed_hosts

    def _guard(self, write: bool) -> bool:
        if not self._host_ok():
            self._err(421, "bad_host", "unknown host name – open the app with the address that the server window shows "
                           "(or start the server with --allow-host <name>)")
            return False
        if write:
            host = (self.headers.get("Host") or "").strip().lower()
            origin = self.headers.get("Origin")
            if origin is not None:
                o = urlparse(origin.strip().lower())
                if origin.strip().lower() == "null" or o.netloc != host:
                    self._err(403, "bad_origin", "request from another website refused")
                    return False
            elif not urlparse(self.path).path.startswith("/api/agent/"):
                # People change diagrams through the app in a browser (which always sends Origin). Programs – including
                # agents – must use /api/agent/ with their key, so their permissions and audit trail apply.
                self._err(403, "bad_origin", "changes must come from the app in a browser; agents must use /api/agent/ with their key")
                return False
            if self.command in ("POST", "PUT"):
                ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
                if ctype != "application/json":
                    self._err(415, "bad_request", "Content-Type must be application/json")
                    return False
        return True

    def _doc_id(self, path: str) -> str | None:
        doc_id = unquote(path[len("/api/diagrams/"):])
        return doc_id if ID_RE.match(doc_id) else None

    def log_message(self, fmt: str, *args) -> None:  # concise log
        sys.stderr.write(f"[{time.strftime('%H:%M:%S')}] {self.client_address[0]} {fmt % args}\n")

    # -- routes
    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        if not self._guard(False):
            return
        path = urlparse(self.path).path
        if path in ("/", "/index.html", "/FlowChartCreation.html"):
            try:
                return self._send(200, HTML_FILE.read_bytes(), "text/html; charset=utf-8")
            except OSError:
                return self._err(500, "app_missing", f"{HTML_FILE.name} not found next to server.py")
        if path == "/favicon.ico":
            self.send_response(204); self.end_headers(); return
        m = re.match(r"^/docs/([a-z0-9_]{1,40})\.png$", path)   # pictures for the guides shown inside the app
        if m:
            f = HERE / "docs" / f"{m.group(1)}.png"
            try:
                return self._send(200, f.read_bytes(), "image/png") if f.is_file() else self._err(404, "not_found", "not found")
            except OSError:
                return self._err(404, "not_found", "not found")
        if path == "/api/health":
            own = {"owner": True, "instance": instance_id()} if self.owner else {"owner": False}
            return self._send(200, {"app": APP, "version": VERSION, "read_only": CFG.read_only, "live": True,
                                    "lan_urls": NET.lan_urls(), "time": time.time(), **own})
        if path in OWNER_PATHS or path.startswith("/api/library"):
            return self._library("GET", path)
        if path == "/api/diagrams":
            items = [meta(d) for d in all_docs()]
            items.sort(key=lambda d: d.get("updated") or 0, reverse=True)
            return self._send(200, {"items": items})
        m = re.match(r"^/api/diagrams/([a-z0-9-]{1,64})/usedby$", path)
        if m:
            return self._send(200, {"used_by": SubResolver().used_by(m.group(1))})
        m = re.match(r"^/api/diagrams/([a-z0-9-]{1,64})/audit$", path)
        if m:
            return self._send(200, {"entries": audit_public(m.group(1), self.owner)})
        m = re.match(r"^/api/diagrams/([a-z0-9-]{1,64})/versions/(\d{1,9})$", path)
        if m:
            v = version_read(m.group(1), int(m.group(2)))
            return self._send(200, v) if v else self._err(404, "version_not_found", "version not kept")
        if path == "/api/audit":
            q = parse_qs(urlparse(self.path).query); who = (q.get("agent", [""])[0] or "").strip()
            entries = []
            for f in (STORE.history / "audit").glob("*.jsonl"):
                if ID_RE.match(f.stem):
                    entries += [e for e in audit_public(f.stem, self.owner) if not who or (e.get("actor", {}).get("type") == "agent" and e["actor"].get("name") == who)]
            entries.sort(key=lambda e: e.get("time") or 0, reverse=True)
            return self._send(200, {"entries": entries[:500]})
        if path.startswith("/api/agent/"):
            return self._agent_get(path)
        if path.startswith("/api/diagrams/"):
            doc_id = self._doc_id(path)
            if not doc_id:
                return self._err(400, "bad_id", "invalid id")
            d = read_doc(doc_id)
            return self._send(200, public(d)) if d else self._err(404, "not_found", "not found")
        m = re.match(r"^/api/live/([a-z0-9-]{1,64})/poll$", path)
        if m:
            return self._live_poll(m.group(1))
        self._err(404, "not_found", "not found")

    # -- live editing
    def _live_poll(self, doc_id: str) -> None:
        global POLLS
        with POLLS_LOCK:
            if POLLS >= LIVE_MAX_POLLS:
                return self._err(503, "busy", "server busy – retrying")
            POLLS += 1
        try:
            self._live_poll_inner(doc_id)
        finally:
            with POLLS_LOCK:
                POLLS -= 1

    def _live_poll_inner(self, doc_id: str) -> None:
        q = parse_qs(urlparse(self.path).query)
        def qint(k: str) -> int:
            try:
                return int(q.get(k, ["-1"])[0])
            except ValueError:
                return -1
        cid, rev, mrev, prev = q.get("cid", [""])[0], qint("rev"), qint("mrev"), qint("prev")
        ld = LIVE.get(doc_id)
        if not ld:
            return self._err(410, "live_ended", "live session ended – join again")
        deadline = time.time() + LIVE_POLL_WAIT
        with ld.cond:
            if cid not in ld.clients:
                return self._err(410, "live_ended", "not joined – join again")
            if rev < ld.base or rev > ld.rev:
                return self._err(409, "live_rejoin", "out of date – join again")
            while True:
                ld.clients[cid]["seen"] = time.time()
                ld.prune()
                if cid not in ld.clients:
                    return self._err(410, "live_ended", "not joined – join again")
                if ld.rev > rev or ld.meta_rev != mrev or ld.presence_rev != prev:
                    break
                left = deadline - time.time()
                if left <= 0:
                    break
                ld.cond.wait(min(left, 5))
            ops = ld.history[rev - ld.base:]
            res = {"rev": ld.rev, "ops": ops, "mrev": ld.meta_rev, "prev": ld.presence_rev, "people": ld.people(), "save_error": ld.save_error}
            if ld.meta_rev != mrev:
                res["meta"] = ld.meta
        self._send(200, res)

    def do_POST(self) -> None:
        if not self._guard(True):
            return
        path = urlparse(self.path).path
        if path.startswith("/api/agent/"):
            return self._agent_write(path)
        if path in OWNER_PATHS or path.startswith("/api/library"):
            return self._library("POST", path)
        mr = re.match(r"^/api/diagrams/([a-z0-9-]{1,64})/restore$", path)
        if mr:
            return self._restore(mr.group(1))
        if path == "/api/check":
            return self._check()
        m = re.match(r"^/api/live/([a-z0-9-]{1,64})/(join|op|sel|meta|code|leave)$", path)
        if not m:
            return self._err(404, "not_found", "not found")
        doc_id, action = m.group(1), m.group(2)
        if CFG.read_only:
            return self._err(403, "read_only", "server is read-only")
        try:
            body = self._read_json()
        except (ValueError, UnicodeDecodeError) as e:
            return self._err(400, "bad_request", f"invalid JSON: {e}")
        if not isinstance(body, dict):
            return self._err(400, "bad_request", "body must be a JSON object")
        if action == "join":
            return self._live_join(doc_id, body)
        ld = LIVE.get(doc_id)
        cid = body.get("cid")
        if not ld:
            return self._err(410, "live_ended", "live session ended – join again")
        with ld.cond:
            if cid not in ld.clients:
                return self._err(410, "live_ended", "not joined – join again")
            ld.clients[cid]["seen"] = time.time()
            if action == "leave":
                del ld.clients[cid]; ld.presence_rev += 1; ld.touch()
                return self._send(200, {"ok": True, "save_error": ld.save_error})
            if action == "sel":
                sel = body.get("sel")
                if isinstance(sel, list) and len(sel) == 2 and all(isinstance(x, int) and 0 <= x <= len(ld.units) for x in sel):
                    ld.clients[cid]["sel"] = sel; ld.presence_rev += 1; ld.touch()
                return self._send(200, {"ok": True, "save_error": ld.save_error})
            if action == "meta":
                ld.meta = clean_meta(body.get("meta"), ld.meta); ld.meta_rev += 1
                live_schedule_save(ld); ld.touch()
                return self._send(200, {"ok": True, "mrev": ld.meta_rev, "save_error": ld.save_error})
            if action == "code":
                code, at = body.get("code"), body.get("rev")
                if isinstance(code, str) and code.strip() and len(code) <= MAX_CODE and at == ld.rev:
                    ld.code = code; ld.code_rev = at; live_schedule_save(ld)
                return self._send(200, {"ok": True, "save_error": ld.save_error})
            # action == "op"
            seq = body.get("seq")
            if isinstance(seq, int) and seq <= ld.clients[cid].get("seq", 0):
                return self._send(200, {"ok": True, "rev": ld.rev, "dup": True, "save_error": ld.save_error})   # a retry of an op we already have
            rev = body.get("rev")
            if not isinstance(rev, int) or rev < ld.base or rev > ld.rev:
                return self._err(409, "live_rejoin", "out of date – join again")
            try:
                op = check_op(body.get("op"))
                for h in ld.history[rev - ld.base:]:
                    op, _ = transform(op, h["op"])
                units = apply_op(ld.units, op)
            except OpError as e:
                return self._err(409, "live_rejoin", f"operation rejected ({e}) – join again")
            if len(units) > MAX_CODE:
                return self._err(413, "too_long", f"text too long (max {MAX_CODE} characters)")
            ld.units = units
            ld.history.append({"op": op, "cid": cid}); ld.rev += 1
            ld.editors_since_save.add(ld.clients[cid]["name"])
            if isinstance(seq, int):
                ld.clients[cid]["seq"] = seq
            if len(ld.history) > LIVE_MAX_HISTORY:
                drop = len(ld.history) - LIVE_MAX_HISTORY
                del ld.history[:drop]; ld.base += drop
            sel = body.get("sel")
            if isinstance(sel, list) and len(sel) == 2 and all(isinstance(x, int) and 0 <= x <= len(ld.units) for x in sel):
                ld.clients[cid]["sel"] = sel; ld.presence_rev += 1
            live_schedule_save(ld); ld.touch()
            return self._send(200, {"ok": True, "rev": ld.rev, "save_error": ld.save_error})

    def _live_join(self, doc_id: str, body: dict) -> None:
        name = body.get("name") if isinstance(body.get("name"), str) else ""
        name = re.sub(r"[\x00-\x1f<>]", "", name).strip()[:40] or "Guest"
        init = None
        if isinstance(body.get("init"), dict):
            it = body["init"]
            text, code = it.get("text"), it.get("code")
            if isinstance(text, str) and len(text) <= MAX_CODE:
                init = {"text": text, "meta": clean_meta(it.get("meta")), "code": code if isinstance(code, str) and len(code) <= MAX_CODE else ""}
        try:
            ld = live_get(doc_id, init, self.owner)
        except LimitError as e:
            return self._err(507, e.code, str(e))
        if not ld:
            return self._err(404, "chart_not_found", "diagram not found – share it first")
        with ld.cond:
            ld.prune()
            if len(ld.clients) >= LIVE_MAX_CLIENTS:
                return self._err(429, "live_full", "too many editors in this diagram")
            cid = os.urandom(8).hex()
            used = {v["color"] for v in ld.clients.values()}
            color = next((c for c in PALETTE if c not in used), PALETTE[ld.next_color % len(PALETTE)])
            ld.next_color += 1
            ld.clients[cid] = {"name": name, "color": color, "seen": time.time(), "sel": None, "guest": not self.owner}
            ld.presence_rev += 1
            if init and ld.dirty:
                live_schedule_save(ld)
            ld.touch()
            res = {"cid": cid, "color": color, "text": ld.text, "rev": ld.rev, "meta": ld.meta, "mrev": ld.meta_rev,
                   "prev": ld.presence_rev, "people": ld.people(), "save_error": ld.save_error}
        self._send(200, res)

    # -- sub-flow check for the app (the server's verdict + facts about shared sub-flows)
    def _check(self) -> None:
        try:
            body = self._read_json()
        except (ValueError, UnicodeDecodeError) as e:
            return self._err(400, "bad_request", f"invalid JSON: {e}")
        if not isinstance(body, dict) or not isinstance(body.get("src"), str) or len(body["src"]) > MAX_CODE:
            return self._err(422, "bad_request", "src must be workflow text")
        self_id = body.get("selfId") if isinstance(body.get("selfId"), str) and ID_RE.match(body["selfId"]) else None
        doc = {"mode": "simple", "src": body["src"], "dir": body.get("dir") if body.get("dir") in DIRS else "TD",
               "textDir": body.get("textDir") if body.get("textDir") in ("auto", "rtl", "ltr") else "auto",
               "name": body.get("name") if isinstance(body.get("name"), str) else "", "subLinks": clean_sub_links(body.get("subLinks")),
               "depthLimit": body.get("depthLimit") if isinstance(body.get("depthLimit"), int) else None}
        scope = "all" if self.owner else "shared"
        chk = check_subflows(doc, self_id, scope)
        r = chk["result"]
        self._send(200, {"ok": chk["ok"], "issues": [{k: i.get(k, "") for k in ("level", "code", "line", "x", "s")} for i in chk["issues"]],
                         "shared": chk["shared"], "subLinks": chk["subLinks"], "depth": r["depth"], "depthNeeded": r["depthNeeded"],
                         "usedBy": SubResolver(scope).used_by(self_id) if self_id else []})

    # -- versions
    def _restore(self, doc_id: str) -> None:
        if CFG.read_only:
            return self._err(403, "read_only", "server is read-only")
        try:
            body = self._read_json()
        except (ValueError, UnicodeDecodeError) as e:
            return self._err(400, "bad_request", f"invalid JSON: {e}")
        rev = body.get("rev") if isinstance(body, dict) else None
        who = (body.get("author") if isinstance(body, dict) and isinstance(body.get("author"), str) else "") .strip()[:40] or "anonymous"
        if not isinstance(rev, int):
            return self._err(422, "bad_request", "rev must be a number")
        if self._unsaved(doc_id):
            return
        with LOCK:
            current, old = read_doc(doc_id), version_read(doc_id, rev)
            old = STORE.version_read(doc_id, rev) if old else None
            if not current or not old:
                return self._err(404, "version_not_found", "diagram or version not found")
            now = time.time()
            doc = {**{k: v for k, v in old.items() if k != "shared"}, "subLinks": {**hidden_links(current), **(old.get("subLinks") or {})}, "id": doc_id, "rev": current.get("rev", 0) + 1, "updated": now, "author": who,
                   "owner": current.get("owner") or old.get("owner"), "created": current.get("created", now)}
            try:
                commit_doc(doc_id, doc, current, {"type": "human", "name": who}, "restore", f"restored version {rev}")
            except OSError as e:
                return self._disk_err(e)
        end_live(doc_id)
        self._send(200, meta(doc))

    # -- agents
    def _agent(self) -> tuple[str, dict] | None:
        auth = self.headers.get("Authorization") or ""
        key = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
        hit = agent_by_key(key)
        if not hit:
            self._err(401, "agent_key", "unknown or missing agent key (header: Authorization: Bearer <key>)")
            return None
        return hit

    def _agent_doc_view(self, name: str, a: dict, d: dict, full: bool) -> dict:
        d = public(d)
        v = {"id": d["id"], "name": d.get("name"), "rev": d.get("rev"), "owner": d.get("owner") or "", "mode": d.get("mode"),
             "direction": d.get("dir") or "TD", "text_direction": d.get("textDir") or "auto", "updated": d.get("updated"),
             "can_edit": agent_can_edit(name, a, d) and d.get("mode") == "simple"}
        if full:
            v["text"] = text_of(d)
            v["sub_flows_used"] = [{"name": k, "id": x.get("id")} for k, x in (d.get("subLinks") or {}).items()]
            if d.get("mode") == "simple":
                v["understood"] = wf_summary(compile_workflow(d.get("src") or "", d.get("dir") or "TD"))
        return v

    def _agent_get(self, path: str) -> None:
        hit = self._agent()
        if not hit:
            return
        name, a = hit
        if path == "/api/agent/whoami":
            ext = a.get("extended")
            return self._send(200, {"name": name, "server": VERSION, "read_only": CFG.read_only,
                                    "may_create": not CFG.read_only,
                                    "may_change": "diagrams you created" + (" and every other diagram" if ext == "all" else
                                                  f" and these diagrams: {', '.join(ext)}" if isinstance(ext, list) and ext else " only")})
        if path == "/api/agent/diagrams":
            items = [self._agent_doc_view(name, a, d, False) for d in all_docs()]
            items.sort(key=lambda d: d.get("updated") or 0, reverse=True)
            return self._send(200, {"items": items})
        m = re.match(r"^/api/agent/diagrams/([a-z0-9-]{1,64})$", path)
        if m:
            d = read_doc(m.group(1))
            return self._send(200, self._agent_doc_view(name, a, d, True)) if d else self._err(404, "chart_not_found", "diagram not found")
        m = re.match(r"^/api/agent/diagrams/([a-z0-9-]{1,64})/history$", path)
        if m:
            return self._send(200, {"entries": [{k: e.get(k) for k in ("when", "rev", "actor", "action", "reason", "summary")} for e in audit_public(m.group(1))][-100:]})
        self._err(404, "not_found", "not found")

    def _agent_write(self, path: str) -> None:
        hit = self._agent()
        if not hit:
            return
        name, a = hit
        try:
            body = self._read_json()
        except (ValueError, UnicodeDecodeError) as e:
            return self._err(400, "bad_request", f"invalid JSON: {e}")
        if not isinstance(body, dict):
            return self._err(400, "bad_request", "body must be a JSON object")
        if path == "/api/agent/check" and self.command == "POST":
            text = body.get("text")
            if not isinstance(text, str) or len(text) > MAX_CODE:
                return self._err(422, "bad_request", f"text must be a string of at most {MAX_CODE} characters")
            direction = body.get("direction") if body.get("direction") in DIRS else "TD"
            f = {"text": text, "dir": direction, "textDir": body.get("text_direction") if body.get("text_direction") in ("auto", "rtl", "ltr") else "auto", "name": ""}
            r, probs = self._agent_compile(f)
            return self._send(200, {"ok": r["ok"] and not r.get("empty"), "problems": probs, "understood": wf_summary(r)})
        if CFG.read_only:
            return self._err(403, "read_only", "server is read-only")
        reason = body.get("reason")
        if not isinstance(reason, str) or not reason.strip():
            return self._err(422, "agent_reason", "reason is required: say in a sentence why you are making this change")
        reason = re.sub(r"[\x00-\x08\x0b-\x1f]", " ", reason).strip()[:500]
        if not agent_rate_ok(name):
            return self._err(429, "agent_rate", f"too many changes – at most {AGENT_RATE} per minute")
        if path == "/api/agent/diagrams" and self.command == "POST":
            return self._agent_create(name, body, reason)
        m = re.match(r"^/api/agent/diagrams/([a-z0-9-]{1,64})$", path)
        if m and self.command == "PUT":
            return self._agent_update(name, a, m.group(1), body, reason)
        self._err(404, "not_found", "not found")

    def _agent_fields(self, body: dict, base: dict | None) -> tuple[dict | None, str | None]:
        """Validate the fields an agent may set; returns the new diagram values or an error message."""
        base = base or {}
        out = {"name": base.get("name"), "text": text_of(base) if base else None, "dir": base.get("dir") or "TD", "textDir": base.get("textDir") or "auto"}
        if "name" in body or not base:
            nm = body.get("name")
            if not isinstance(nm, str) or not nm.strip() or len(nm.strip()) > MAX_NAME or re.search(r'[<>:"/\\|?*\x00-\x1f]', nm):
                return None, f"name must be 1-{MAX_NAME} characters without < > : \" / \\ | ? *"
            out["name"] = nm.strip()
        if "text" in body or not base:
            tx = body.get("text")
            if not isinstance(tx, str) or not tx.strip() or len(tx) > MAX_CODE:
                return None, f"text must be non-empty workflow text of at most {MAX_CODE} characters"
            out["text"] = tx.replace("\r\n", "\n").replace("\r", "\n")
        if "direction" in body:
            if body["direction"] not in DIRS:
                return None, "direction must be TD, LR, RL or BT"
            out["dir"] = body["direction"]
        if "text_direction" in body:
            if body["text_direction"] not in ("auto", "rtl", "ltr"):
                return None, "text_direction must be auto, rtl or ltr"
            out["textDir"] = body["text_direction"]
        return out, None

    def _agent_compile(self, f: dict, doc_id: str | None = None, base: dict | None = None) -> tuple[dict, list[dict]]:
        doc = {"mode": "simple", "src": f["text"], "dir": f["dir"], "textDir": f["textDir"], "name": f["name"],
               "subLinks": (base or {}).get("subLinks") or {}, "depthLimit": (base or {}).get("depthLimit")}
        chk = check_subflows(doc, doc_id)
        r = chk["result"]
        out = {**r["main"], "ok": r["ok"], "issues": r["issues"], "subLinks": chk["subLinks"], "depthLimit": chk["depthLimit"], "depthRaised": chk.get("depthRaised")}
        return out, wf_messages({"issues": r["issues"]})

    def _agent_create(self, name: str, body: dict, reason: str) -> None:
        f, err = self._agent_fields(body, None)
        if err:
            return self._err(422, "too_long" if "too long" in err else "bad_value", err)
        doc_id = "a-" + format(int(time.time() * 1000), "x")[-8:] + "-" + secrets.token_hex(3)
        r, probs = self._agent_compile(f, doc_id)
        if not r["ok"] or r.get("empty"):
            return self._err(422, "text_errors", "the workflow text has errors – fix them and try again", problems=probs)
        now = time.time()
        doc = {"id": doc_id, "name": f["name"], "code": r["code"], "src": f["text"], "mode": "simple", "dir": f["dir"], "textDir": f["textDir"],
               "theme": "dark", "bg": "dark", "author": f"{name} (agent)", "owner": "agent:" + name, "rev": 1, "created": now, "updated": now,
               "subLinks": r["subLinks"], "depthLimit": r["depthLimit"]}
        with LOCK:
            if shared_count() >= MAX_SHARED:
                return self._err(507, "shared_limit", f"the server already holds {MAX_SHARED} shared diagrams")
            try:
                commit_doc(doc_id, doc, None, {"type": "agent", "name": name}, "create", reason, folder=FROM_AGENTS)
            except OSError as e:
                return self._disk_err(e)
        self._send(200, {"id": doc_id, "rev": 1, "name": doc["name"], "warnings": probs,
                         "review_link": f"/?view={doc_id}", "edit_together_link": f"/?live={doc_id}",
                         "understood": wf_summary(r)})

    def _agent_update(self, name: str, a: dict, doc_id: str, body: dict, reason: str) -> None:
        base_rev = body.get("base_rev")
        if not isinstance(base_rev, int):
            return self._err(422, "bad_request", "base_rev is required: the rev you read with get_workflow (protects other people's newer changes)")
        current = read_doc(doc_id)
        if not current:
            return self._err(404, "chart_not_found", "diagram not found")
        if current.get("mode") != "simple":
            return self._err(409, "agent_mermaid", "this diagram is in Mermaid-code mode – agents can only change workflow-text diagrams")
        if not agent_can_edit(name, a, current):
            return self._err(403, "agent_forbidden", f"no permission to change “{current.get('name')}”: it was not created by you. "
                                  f"The server owner can allow it with:  server.py agent grant \"{name}\" {doc_id}")
        f, err = self._agent_fields(body, current)
        if err:
            return self._err(422, "too_long" if "too long" in err else "bad_value", err)
        r, probs = self._agent_compile(f, doc_id, current)
        if not r["ok"] or r.get("empty"):
            return self._err(422, "text_errors", "the workflow text has errors – fix them and try again", problems=probs)
        with LIVE_LOCK:
            ld = LIVE.get(doc_id)
        if ld:   # people are (or were) editing together: save their typing first, so nothing of theirs is overwritten
            if ld.save_timer:
                ld.save_timer.cancel()
            live_save(ld)
        lock_cm = ld.cond if ld else threading.Lock()
        with lock_cm:
            with LOCK:
                current = read_doc(doc_id)
                if not current or current.get("rev") != base_rev:
                    return self._err(409, "conflict", "the diagram changed since you read it – read it again (get_workflow) and redo your change",
                                     current_rev=(current or {}).get("rev"))
                if ld and from_units(ld.units) != text_of(current):
                    return self._err(409, "live_editing", "people are typing in this diagram right now – read it again and retry in a moment")
                now = time.time()
                doc = {**current, "name": f["name"], "src": f["text"], "code": r["code"], "dir": f["dir"], "textDir": f["textDir"],
                       "rev": current.get("rev", 0) + 1, "updated": now, "author": f"{name} (agent)", "subLinks": r["subLinks"], "depthLimit": r["depthLimit"]}
                summ_entry = None
                try:
                    summ_entry = commit_doc(doc_id, doc, current, {"type": "agent", "name": name}, "update", reason)
                except OSError as e:
                    return self._disk_err(e)
                if ld:
                    ld.disk_doc = read_doc(doc_id)
            if ld and ld.clients:   # show the change to everyone in the session, like another editor typing
                new_units = to_units(f["text"])
                op = units_diff(ld.units, new_units)
                if base_len(op) == len(ld.units) and op != [len(ld.units)] and op:
                    ld.units = apply_op(ld.units, op)
                    ld.history.append({"op": op, "cid": "agent:" + name, "agent": name, "reason": reason}); ld.rev += 1
                    if len(ld.history) > LIVE_MAX_HISTORY:
                        drop = len(ld.history) - LIVE_MAX_HISTORY
                        del ld.history[:drop]; ld.base += drop
                new_meta = {**ld.meta, "name": doc["name"], "dir": doc["dir"], "textDir": doc["textDir"]}
                if new_meta != ld.meta:
                    ld.meta = new_meta; ld.meta_rev += 1
                ld.code = r["code"]; ld.dirty = False
                ld.touch()
            elif ld:
                with LIVE_LOCK:
                    LIVE.pop(doc_id, None)
        self._send(200, {"id": doc_id, "rev": doc["rev"], "warnings": probs, "summary": (summ_entry or {}).get("summary"), "understood": wf_summary(r)})

    def do_PUT(self) -> None:
        if not self._guard(True):
            return
        path = urlparse(self.path).path
        if path.startswith("/api/agent/"):
            return self._agent_write(path)
        if path in OWNER_PATHS or path.startswith("/api/library"):
            return self._library("PUT", path)
        if not path.startswith("/api/diagrams/"):
            return self._err(404, "not_found", "not found")
        if CFG.read_only:
            return self._err(403, "read_only", "server is read-only")
        doc_id = self._doc_id(path)
        if not doc_id:
            return self._err(400, "bad_id", "invalid id")
        try:
            body = self._read_json()
        except (ValueError, UnicodeDecodeError) as e:
            return self._err(400, "bad_request", f"invalid JSON: {e}")
        clean, err = validate_body(body)
        if err:
            return self._err(422, "too_long" if "too long" in err else "bad_value", err)
        if self._unsaved(doc_id):      # typing that the publisher has not seen makes this a conflict
            return
        with LOCK:
            current = read_doc(doc_id)
            if not current and not may_create(doc_id, self.owner):
                return self._err(409, "local_chart" if self.owner else "id_used", "this chart is Local – change it in the library, or share it there" if self.owner else
                                 "this address cannot be used for a new shared chart – make a copy of the chart and share the copy")
            if not current and shared_count() >= MAX_SHARED:
                return self._err(507, "shared_limit", f"the server already holds {MAX_SHARED} shared diagrams – delete some first")
            if current and not clean["force"] and clean["base_rev"] != current.get("rev"):
                return self._err(409, "conflict", "conflict: diagram changed since your last publish", current=meta(current))
            now = time.time()
            doc = {
                "id": doc_id, "name": clean["name"], "code": clean["code"], "src": clean["src"] if clean["mode"] == "simple" else (current or {}).get("src"), "mode": clean["mode"], "dir": clean["dir"], "textDir": clean["textDir"],
                "theme": clean["theme"], "bg": clean["bg"], "colors": clean["colors"], "showNotes": clean["showNotes"], "sectionText": clean["sectionText"],
                "author": clean["author"], "rev": (current.get("rev", 0) + 1) if current else 1,
                "owner": (current or {}).get("owner") or ("human:" + clean["author"]),
                "created": current.get("created", now) if current else now, "updated": now,
                "subLinks": {**hidden_links(current), **clean["subLinks"]}, "depthLimit": clean["depthLimit"] or (current or {}).get("depthLimit"),
            }
            chk = check_subflows(doc, doc_id)
            if chk["structural"]:
                return self._err(422, "subflow_errors", "the sub-flows can't be saved like this", problems=wf_messages({"issues": chk["structural"]}))
            doc["subLinks"], doc["depthLimit"] = chk["subLinks"], chk["depthLimit"]
            reason = "overwrote a newer version" if current and clean["force"] and clean["base_rev"] != current.get("rev") else ""
            if chk.get("depthRaised"):
                reason = (reason + "; " if reason else "") + f"depth limit raised to {chk['depthRaised']}"
            try:
                commit_doc(doc_id, doc, current, {"type": "human", "name": clean["author"]}, "publish" if current else "create", reason,
                           folder="" if self.owner else FROM_PEOPLE)
                doc = read_doc(doc_id) or doc
            except OSError as e:
                return self._disk_err(e)
        # A normal publish replaces the shared copy: a running live session restarts from it
        end_live(doc_id)
        self._send(200, meta(doc))

    def do_DELETE(self) -> None:
        if not self._guard(True):
            return
        path = urlparse(self.path).path
        if path in OWNER_PATHS or path.startswith("/api/library"):
            return self._library("DELETE", path)
        if not path.startswith("/api/diagrams/"):
            return self._err(404, "not_found", "not found")
        if CFG.read_only:
            return self._err(403, "read_only", "server is read-only")
        doc_id = self._doc_id(path)
        if not doc_id:
            return self._err(400, "bad_id", "invalid id")
        live_flush(doc_id)
        with LOCK:
            if not read_doc(doc_id):
                return self._err(404, "not_found", "not found")
            e = STORE.entries[doc_id]; who = "owner" if self.owner else "?"
            users = SubResolver().used_by(doc_id)
            if users:
                return self._err(409, "in_use", "this diagram is used as a sub-flow by: " + ", ".join(u["name"] or u["id"] for u in users[:10]) +
                                 " – remove it from those charts first", used_by=users)
            own = SubResolver("all").used_by(doc_id)
            if own and self.owner:
                return self._err(409, "in_use", "this diagram is used as a sub-flow by: " + ", ".join(u["name"] or u["id"] for u in own[:10]) +
                                 " – remove it from those charts first", used_by=own)
            try:
                if own:      # a Local chart of the owner needs it: it is gone for everybody else, and the owner keeps it as Local
                    STORE.set_shared(e, False); e.run = None; STORE.state_save(e)
                    audit_note(e, who, "make-local", "deleted by somebody else – kept here because a Local chart uses it")
                else:
                    audit_note(e, who, "delete", "moved to _deleted")
                    STORE.trash(e)
            except OSError as x:
                return self._disk_err(x)
        end_live(doc_id)
        self._send(200, {"ok": True})

    # -- the owner's library (this computer only)
    def _library(self, method: str, path: str) -> None:
        if not self.owner:
            return self._err(403, "owner_only", "only on the computer that runs the server")
        body: object = {}
        if method in ("POST", "PUT") and path != "/api/quit":
            try:
                body = self._read_json(MAX_OWNER_BODY)
            except (ValueError, UnicodeDecodeError, RecursionError) as e:
                return self._err(400, "bad_request", f"invalid JSON: {e}")
            if not isinstance(body, dict):
                return self._err(400, "bad_request", "body must be a JSON object")
        if method != "GET" and path.startswith("/api/library") and path != "/api/library/settings" and CFG.read_only:
            return self._err(403, "read_only", "server is read-only")
        try:
            m = re.match(r"^/api/library/charts/([^/]{1,200})(?:/(shared|move|versions)(?:/(\d{1,9}))?)?$", path)
            if m:
                doc_id, what, rev = unquote(m.group(1)), m.group(2), m.group(3)
                if not ID_RE.match(doc_id):
                    return self._err(400, "bad_id", "invalid id")
                if method == "PUT" and not what:
                    return self._lib_put(doc_id, body)
                with LOCK:
                    known = STORE.fresh(doc_id)
                if method == "GET" and what == "versions" and (known or STORE.revs(doc_id)):      # also when the file is damaged or gone
                    return self._lib_versions(doc_id, int(rev) if rev else None)
                if not known:
                    return self._err(404, "chart_not_found", "chart not found")
                if method == "DELETE" and not what:
                    return self._lib_delete(doc_id)
                if method == "POST" and what == "shared" and not rev:
                    return self._lib_shared(doc_id, body)
                if method == "POST" and what == "move" and not rev:
                    return self._lib_move(doc_id, body)
                return self._err(404, "not_found", "not found")
            fn = {("GET", "/api/library"): self._lib_all, ("GET", "/api/library/changes"): self._lib_changes,
                  ("POST", "/api/library/folders"): self._lib_folder_new, ("POST", "/api/library/folders/rename"): self._lib_folder_rename,
                  ("POST", "/api/library/folders/delete"): self._lib_folder_delete, ("PUT", "/api/library/settings"): self._lib_settings,
                  ("POST", "/api/library/import"): self._lib_import, ("GET", "/api/status"): lambda b: self._send(200, NET.status()),
                  ("POST", "/api/network"): self._lib_network, ("POST", "/api/quit"): self._lib_quit}.get((method, path))
            return fn(body) if fn else self._err(404, "not_found", "not found")
        except PathError as e:
            return self._err(400, e.code, str(e))
        except ChangedOnDisk:
            return self._err(409, "changed_on_disk", "the file was changed by another program at the same moment – try again")
        except OSError as e:
            if isinstance(e, ConnectionError):
                raise
            return self._disk_err(e)

    def _lib_all(self, _b: dict) -> None:
        with LOCK:
            charts = [chart_view(e) for e in STORE.entries.values() if e.doc]
            settings = read_json(STORE.app / "settings.json")
            out = {"seq": STORE.seq, "charts": charts, "folders": list(STORE.folders), "settings": settings if isinstance(settings, dict) else {},
                   "problems": STORE.problem_list(), "root": str(CFG.data_dir)}
        self._send(200, out)

    def _lib_changes(self, _b: dict) -> None:
        try:
            since = int(parse_qs(urlparse(self.path).query).get("since", ["0"])[0])
        except ValueError:
            since = 0
        with LOCK:
            for e in STORE.entries.values():      # somebody joined or left a live session
                n = live_count(e.id)
                if n != e.live:
                    e.live = n; STORE.bump(e)
            bad = {i: ld.save_error for i, ld in list(LIVE.items()) if ld.save_error}
            ch = STORE.changes(since)
            out = {"seq": ch["seq"], "changed": [chart_view(e) for e in ch["changed"]], "removed": ch["removed"],
                   "folders": list(STORE.folders), "problems": STORE.problem_list(),
                   "save_error": next(iter(bad.values()), None), "save_errors": bad}      # live sessions that cannot be stored now: {id: code}
            if ch["full"]:
                out["full"] = True      # the server was restarted: "changed" holds every chart there is
        self._send(200, out)

    def _lib_put(self, doc_id: str, body: dict) -> None:
        base_rev = body.get("base_rev")
        if base_rev is not None and (not isinstance(base_rev, int) or isinstance(base_rev, bool)):
            return self._err(422, "bad_request", "base_rev must be a number or null")
        if any(isinstance(body.get(k), str) and len(body[k]) > MAX_CODE for k in ("src",)) or \
                (body.get("mode") == "mermaid" and isinstance(body.get("code"), str) and len(body["code"]) > MAX_CODE):
            return self._err(413, "too_long", f"the chart text is too long (at most {MAX_CODE} characters)", too_long=True)
        if isinstance(body.get("code"), str) and len(body["code"]) > 4 * MAX_CODE:
            body = {**body, "code": ""}
        if live_count(doc_id):
            with LOCK:
                e = STORE.fresh(doc_id)
                cur = chart_view(e) if e else None
            return self._err(409, "live_editing", "other people are editing this chart live – join them", live=True, **({"current": cur} if cur else {}))
        if self._unsaved(doc_id):
            return
        end_live(doc_id)
        with LOCK:
            e = STORE.fresh(doc_id)
            cur = dict(e.doc) if e else None
            if e and base_rev != cur.get("rev"):
                return self._err(409, "conflict", "the chart was changed somewhere else", current=chart_view(e))
            now = time.time()
            st = {} if e else STORE.state_load(doc_id)      # its file was damaged: the chart goes on in a new file
            doc = clean_doc(body, cur)
            doc["name"] = doc["name"] or "Untitled"
            folder = None
            if isinstance(body.get("folder"), str):
                folder = body["folder"]
                STORE.folder_parts(folder)                   # refuse a bad path before anything is written
            doc.update(id=doc_id, owner=(cur or st).get("owner") or "human:" + (doc["author"] or "owner"), updated=now,
                       created=(cur or st).get("created") or seconds(body.get("created")) or now)
            try:
                chk = check_subflows(doc, doc_id, "all")
                doc["subLinks"], doc["depthLimit"] = chk["subLinks"], chk["depthLimit"]
                if doc["mode"] == "simple" and not doc["code"].strip():
                    doc["code"] = chk["result"]["main"].get("code") or ""
            except Exception as x:  # noqa: BLE001 – unfinished work is stored whatever it holds
                sys.stderr.write(f"check skipped for {doc_id}: {x}\n")
            if e and same_content(cur, doc):                 # nothing new for the file
                if doc["code"] != cur.get("code") or doc["subLinks"] != cur.get("subLinks") or doc["src"] != cur.get("src"):
                    e.doc.update(code=doc["code"], src=doc["src"], subLinks=doc["subLinks"]); STORE.state_save(e)
                    STORE.version_save(e.doc, e.shared)
            else:
                doc["rev"] = cur["rev"] + 1 if e else max(STORE.next_rev(doc_id), (base_rev or 0) + 1)
                who = doc["author"] or "owner"
                try:
                    commit_doc(doc_id, doc, cur, {"type": "human", "name": who}, "edit" if e else "create", "", owner=True,
                               folder=folder if not st else st.get("path", "").rpartition("/")[0], shared=st.get("shared") is True, same_work="owner:" + who)
                except ChangedOnDisk:
                    e = STORE.fresh(doc_id)
                    return self._err(409, "conflict", "the chart was changed somewhere else", **({"current": chart_view(e)} if e else {}))
                e = STORE.entries[doc_id]
            if folder is not None and cur:
                was, when = e.moved
                if not (folder == was and time.time() - when < 15):   # a save that was on its way while the chart was moved
                    STORE.move(e, folder)
            return self._send(200, chart_view(e))

    def _lib_delete(self, doc_id: str) -> None:
        live_flush(doc_id)
        with LOCK:
            e = STORE.fresh(doc_id)
            if not e:
                return self._err(404, "chart_not_found", "chart not found")
            users = SubResolver("all").used_by(doc_id)
            if users:
                return self._err(409, "in_use", "this chart is used as a sub-flow by: " + ", ".join(u["name"] or u["id"] for u in users[:10]) +
                                 " – remove it from those charts first", used_by=users)
            STORE.trash(e)
            audit_note(e, "owner", "delete", "moved to _deleted")
        end_live(doc_id)
        self._send(200, {"ok": True})

    def _lib_shared(self, doc_id: str, body: dict) -> None:
        on = body.get("shared")
        if not isinstance(on, bool):
            return self._err(422, "bad_request", "shared must be true or false")
        if on:
            with LOCK:
                e = STORE.fresh(doc_id)
                if not e:
                    return self._err(404, "chart_not_found", "chart not found")
                res = SubResolver("all"); todo, st = [], [doc_id]
                while st:
                    i = st.pop()
                    if i not in todo:
                        todo.append(i); st += res.children(res.docs[i])
                todo = [i for i in reversed(todo) if not STORE.entries[i].shared]      # sub-flows first
                if shared_count() + len(todo) > MAX_SHARED:
                    return self._err(507, "shared_limit", f"at most {MAX_SHARED} charts can be shared")
                for i in todo:
                    x = STORE.entries[i]
                    links = res.shared_map(x.doc, i)[1]
                    STORE.save({**x.doc, "subLinks": {**(x.doc.get("subLinks") or {}), **links}}, shared=True, keep_time=True)
                    x.run = None; STORE.state_save(x); STORE.version_save(x.doc, True)
                    audit_note(x, "owner", "share", "")
                return self._send(200, {"changed": [chart_view(STORE.entries[i]) for i in todo]})
        with LOCK:
            users = SubResolver().used_by(doc_id)
        if users:
            return self._err(409, "in_use_shared", "this chart is used as a sub-flow by shared charts: " + ", ".join(u["name"] or u["id"] for u in users[:10]) +
                             " – make those Local first", used_by=users)
        if self._unsaved(doc_id):
            return
        with LOCK:
            e = STORE.fresh(doc_id)
            if not e:
                return self._err(404, "chart_not_found", "chart not found")
            was = e.shared
            if was:
                STORE.set_shared(e, False); e.run = None; STORE.state_save(e)
                audit_note(e, "owner", "make-local", "")
            out = {"changed": [chart_view(e)] if was else []}
        end_live(doc_id)      # somebody who joined in between
        self._send(200, out)

    def _lib_move(self, doc_id: str, body: dict) -> None:
        with LOCK:
            e = STORE.fresh(doc_id)
            if not e:
                return self._err(404, "chart_not_found", "chart not found")
            before = e.folder
            STORE.move(e, body.get("folder"))
            if e.folder != before:
                audit_note(e, "owner", "move", f"moved from “{before}” to “{e.folder}”", local=True)
            self._send(200, chart_view(e))

    def _lib_folder_new(self, body: dict) -> None:
        with LOCK:
            if not STORE.folder_parts(body.get("path")):
                return self._err(400, "folder_name", "give the folder a name")
            made = STORE.resolve_folder(body["path"], create=True)
            self._send(200, {"path": made, "folders": list(STORE.folders)})

    def _lib_folder_rename(self, body: dict) -> None:
        with LOCK:
            a = STORE.resolve_folder(body.get("from"))
            made = STORE.folder_rename(a, body.get("to"))
            self._send(200, {"path": made, "folders": list(STORE.folders),
                             "changed": [chart_view(e) for e in STORE.entries.values() if e.doc and e.rel.startswith(made + "/")]})

    def _lib_folder_delete(self, body: dict) -> None:
        def inside() -> list:
            return [e.id for e in STORE.entries.values() if e.rel.startswith(folder + "/")]
        with LOCK:
            STORE.scan()
            folder = STORE.resolve_folder(body.get("path"))
            if not folder:
                return self._err(400, "folder_name", "choose a folder")
            ids = inside()
        for i in ids:
            live_flush(i)
        with LOCK:
            ids = set(inside()); res = SubResolver("all")
            users = [{"id": d["id"], "name": d.get("name")} for d in res.docs.values() if d["id"] not in ids and ids & set(res.children(d))]
            if users:
                return self._err(409, "folder_in_use", "charts in this folder are used as sub-flows by: " + ", ".join(u["name"] or u["id"] for u in users[:10]) +
                                 " – remove them from those charts first", used_by=users)
            gone = STORE.folder_delete(folder)
            for e in gone:
                audit_note(e, "owner", "delete", "moved to _deleted")
            out = {"removed": [e.id for e in gone], "folders": list(STORE.folders)}
        for i in ids:
            end_live(i)
        self._send(200, out)

    def _lib_versions(self, doc_id: str, rev: int | None) -> None:
        with LOCK:
            e = STORE.entries.get(doc_id)
            if rev is None:
                items = []
                for r in reversed(STORE.revs(doc_id)):
                    v = STORE.version_read(doc_id, r)
                    if v:
                        items.append({"rev": r, "time": int((v.get("updated") or 0) * 1000), "name": v.get("name") or "", "by": v.get("author") or ""})
                return self._send(200, {"items": items})
            v = STORE.version_read(doc_id, rev)
            if not v:
                return self._err(404, "version_not_found", "version not kept")
            if e:
                e.viewed = True      # perhaps it will be restored: keep the present text as a version of its own
        doc = clean_doc(v)
        self._send(200, {**doc, "id": doc_id, "rev": rev, "updated": int((v.get("updated") or 0) * 1000), "created": int((v.get("created") or 0) * 1000)})

    def _lib_settings(self, body: dict) -> None:
        if not isinstance(body.get("settings"), dict):
            return self._err(422, "bad_request", "settings must be an object")
        with LOCK:
            write_json(STORE.app / "settings.json", body["settings"])
        self._send(200, {"ok": True, "settings": body["settings"]})

    def _lib_import(self, body: dict) -> None:
        """Charts from a backup or from the browser. Nothing that is here already is changed."""
        docs = body.get("docs")
        if not isinstance(docs, list) or len(docs) > 20000:
            return self._err(422, "bad_request", "docs must be a list of charts")
        added = skipped = 0; failed: list = []; ids: dict = {}; new: list = []
        with LOCK:
            STORE.scan()
            texts: dict = {}
            for e in STORE.entries.values():
                if e.doc:
                    texts.setdefault(text_of(e.doc), []).append(e)
            for d in docs:
                if not isinstance(d, dict) or not (isinstance(d.get("src"), str) or isinstance(d.get("code"), str)):
                    failed.append({"name": d.get("name") if isinstance(d, dict) else None, "code": "no_text", "error": "no chart text"}); continue
                doc = clean_doc(d); doc["name"] = doc["name"] or "Untitled"; text = text_of(doc)
                if len(text) > MAX_CODE:
                    failed.append({"name": doc["name"], "code": "too_long", "error": f"the chart text is too long (at most {MAX_CODE} characters)"}); continue
                did = d["id"] if isinstance(d.get("id"), str) and ID_RE.match(d["id"]) else None
                have = STORE.entries.get(did or "")
                if have and have.doc and text_of(have.doc) == text:
                    skipped += 1; continue
                if have or not did or STORE.used_id(did):     # this id is (or was) another text: bring it in as a copy
                    copy = f"{doc['name'][:73]} (copy)" if have else doc["name"]
                    twin = next((x for x in texts.get(text, []) if x.doc["name"] in (doc["name"], copy) and x.doc["dir"] == doc["dir"]), None)
                    if twin:
                        skipped += 1; ids[did] = twin.id; continue
                    doc["name"] = copy; fresh = STORE.new_id()
                    if did:
                        ids[did] = fresh
                    did = fresh
                doc["id"] = did
                try:
                    folder = STORE.resolve_folder(d.get("folder") if isinstance(d.get("folder"), str) else "", create=True)
                except (PathError, OSError):
                    folder = ""
                now = time.time()
                doc.update(rev=1, created=seconds(d.get("created")) or now, updated=seconds(d.get("updated")) or now, owner="human:" + (doc["author"] or "owner"))
                if doc["mode"] == "simple" and not doc["code"].strip():
                    try:
                        doc["code"] = compile_workflow(doc["src"], doc["dir"]).get("code") or ""
                    except Exception:  # noqa: BLE001
                        pass
                try:
                    e = STORE.save(doc, shared=d.get("shared") is True, folder=folder, mtime=doc["updated"])
                    record(e, None, {"type": "human", "name": "owner"}, "import", "")
                    added += 1; new.append(e); texts.setdefault(text, []).append(e)
                except OSError as x:
                    failed.append({"name": doc["name"], "code": disk_code(x), "error": x.strerror or str(x)})
            for e in new:      # links between the imported charts follow the copies
                links = {k: ({**v, "id": ids[v["id"]]} if v["id"] in ids else v) for k, v in (e.doc.get("subLinks") or {}).items()}
                if links != e.doc.get("subLinks"):
                    e.doc["subLinks"] = links; STORE.version_save(e.doc, e.shared); STORE.state_save(e); STORE.bump(e)
        self._send(200, {"added": added, "skipped": skipped, "failed": failed})

    def _lib_network(self, body: dict) -> None:
        if not isinstance(body.get("on"), bool):
            return self._err(422, "bad_request", "on must be true or false")
        NET.switch(body["on"])
        self._send(200, NET.status())

    def _lib_quit(self, _b: dict) -> None:
        self._send(200, {"ok": True})
        threading.Timer(0.3, NET.quit).start()


# ----------------------------------------------------------------- startup
OWNER_PATHS = {"/api/status", "/api/network", "/api/quit"}


def lan_addresses() -> list[str]:
    ips: list[str] = []
    try:  # primary outbound interface (no packets are actually sent)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            ips.append(s.getsockname()[0])
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in ips and not ip.startswith("127."):
                ips.append(ip)
    except OSError:
        pass
    return [ip for ip in ips if not ip.startswith("127.")]


class Server(ThreadingHTTPServer):
    """One listening address. main: the loopback address of this computer (the owner); the others serve the network."""
    daemon_threads = True
    main = False

    def __init__(self, host: str, port: int, main: bool = False) -> None:
        self.main = main; self.open_socks: set = set(); self.socks_lock = threading.Lock()
        super().__init__((host, port), Handler)

    def server_bind(self) -> None:
        if os.name == "nt":      # (SO_REUSEADDR would let two programs use the same port on Windows)
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.socket.bind(self.server_address)          # (without the slow name lookup of HTTPServer)
        self.server_address = self.socket.getsockname()
        self.server_name, self.server_port = str(self.server_address[0]), self.server_address[1]

    def process_request(self, request, client_address) -> None:
        with self.socks_lock:
            self.open_socks.add(request)
        super().process_request(request, client_address)

    def shutdown_request(self, request) -> None:
        with self.socks_lock:
            self.open_socks.discard(request)
        super().shutdown_request(request)

    def handle_error(self, request, client_address) -> None:
        if not isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError, ValueError)):
            super().handle_error(request, client_address)

    def stop(self) -> None:
        self.shutdown(); self.server_close()
        with self.socks_lock:
            socks = list(self.open_socks)
        for s in socks:                                 # waiting live connections too
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


class Network:
    """Open or closed. Closed: only the loopback listener. Open: one more listener on each network address, same port."""

    def __init__(self, main: Server, only: list[str] | None = None) -> None:
        self.main, self.only = main, only
        self.port = main.server_port
        self.on = False
        self.error: str | None = None
        self.error_code: str | None = None
        self.lan: dict[str, Server] = {}
        self.names = None                  # fcc_names.Responder
        self.local_name: str | None = None
        self.tray = None
        self.lock = threading.RLock()
        self.ended = threading.Event()

    def lan_urls(self) -> list[str]:
        return [f"http://{ip}:{self.port}" for ip in list(self.lan)] if self.on else []

    def status(self) -> dict:
        return {"network": self.on, "port": self.port, "own_url": f"http://{APP_HOST}.localhost:{self.port}",
                "name_url": f"http://{self.local_name}:{self.port}" if self.on and self.local_name and self.lan else None,
                "lan_urls": self.lan_urls(), "tray": self.tray is not None, "can_quit": True, "network_error": self.error if self.on else None,
                "network_error_code": self.error_code if self.on and self.error else None}

    def refresh(self) -> None:
        """Open a listener on every network address of this computer (they change: Wi-Fi, cable, sleep)."""
        with self.lock:
            if not self.on:
                return
            want = self.only if self.only is not None else lan_addresses()
            for ip in [x for x in self.lan if x not in want]:
                self.lan.pop(ip).stop()
            self.error = None
            for ip in want:
                if ip in self.lan:
                    continue
                try:
                    srv = Server(ip, self.port)
                except OSError as e:
                    self.error = f"{ip}:{self.port} – {e.strerror or e}"
                    self.error_code = "port_busy" if e.errno in (errno.EADDRINUSE, errno.EACCES, 10048, 10013) else "network_failed"
                    continue
                threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.2}, daemon=True).start()
                self.lan[ip] = srv

    def switch(self, on: bool) -> None:
        with self.lock:
            if on == self.on:
                return
            self.on = on
            if on:
                self.refresh()
                if fcc_names:
                    try:
                        self.names = fcc_names.Responder(name=APP_HOST, addresses=lambda: list(self.lan))
                        self.local_name = self.names.start()
                        if self.local_name:
                            CFG.allowed_hosts.add(self.local_name.lower().rstrip("."))
                    except Exception as e:  # noqa: BLE001 – the address with numbers always works
                        sys.stderr.write(f"network name not available: {e}\n"); self.local_name = None
            else:
                names, self.names, self.local_name = self.names, None, None
                if names:
                    try:
                        names.stop()
                    except Exception as e:  # noqa: BLE001
                        sys.stderr.write(f"network name: {e}\n")
                servers = list(self.lan.values()); self.lan.clear(); self.error = None
                for s in servers:
                    s.stop()
                for ld in list(LIVE.values()):          # the guests leave; what they typed is kept
                    with ld.cond:
                        gone = [c for c, v in ld.clients.items() if v.get("guest")]
                        for c in gone:
                            del ld.clients[c]
                        if gone:
                            ld.presence_rev += 1; ld.touch()
                    live_save(ld)
        self.tray_update()

    def tray_update(self) -> None:
        if self.tray:
            try:
                self.tray.update()
            except Exception as e:  # noqa: BLE001
                sys.stderr.write(f"tray: {e}\n")

    def quit(self) -> None:
        if not self.ended.is_set():
            self.ended.set()
            threading.Thread(target=self.main.shutdown, daemon=True).start()


NET: Network


def instance_id() -> str:
    """Tells two servers apart that use different charts folders."""
    return hashlib.sha256(os.path.normcase(str(CFG.data_dir)).encode("utf-8", "replace")).hexdigest()[:16]


def running_port(data_dir: Path, wait: float = 8) -> int | None:
    """The port of the server that is already running on this charts folder."""
    end = time.time() + wait
    while time.time() < end:
        r = read_json(data_dir / "_app" / "running.json")
        if isinstance(r, dict) and isinstance(r.get("port"), int):
            try:
                c = http.client.HTTPConnection("127.0.0.1", r["port"], timeout=2)
                c.request("GET", "/api/health", headers={"Host": f"localhost:{r['port']}"})
                h = json.loads(c.getresponse().read()); c.close()
                if h.get("app") == APP and h.get("instance") == instance_id():
                    return r["port"]
            except (OSError, ValueError, http.client.HTTPException):
                pass
        time.sleep(0.3)
    return None


_FOLDER_LOCK = None


def lock_folder(data_dir: Path) -> bool:
    """Only one server may work on a charts folder. The lock ends by itself when the program ends."""
    global _FOLDER_LOCK
    p = data_dir / "_app" / "lock"; p.parent.mkdir(parents=True, exist_ok=True)
    f = open(p, "a+b")
    try:
        if os.name == "nt":
            import msvcrt
            f.seek(0); msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as e:
        if e.errno in (errno.EACCES, errno.EAGAIN, errno.EDEADLK, getattr(errno, "EDEADLOCK", errno.EDEADLK)):
            f.close(); return False
        sys.stderr.write(f"the charts folder cannot be locked here ({e.strerror}) – do not start a second server on it\n")
    _FOLDER_LOCK = f
    return True


class LogFile:
    """server.log for a start without a window: at most 1 MB, plus the one before."""
    encoding = "utf-8"

    def __init__(self, path: Path, limit: int = 1_000_000) -> None:
        self.path, self.limit, self.lock = path, limit, threading.Lock()
        self.f = open(path, "a", encoding="utf-8", errors="replace")

    def write(self, s: str) -> int:
        with self.lock:
            try:
                self.f.write(s); self.f.flush()
                if self.f.tell() > self.limit:
                    self.f.close(); os.replace(self.path, self.path.with_name(self.path.name + ".1"))
                    self.f = open(self.path, "a", encoding="utf-8", errors="replace")
            except (OSError, ValueError):
                try:
                    self.f = open(self.path, "a", encoding="utf-8", errors="replace")
                except OSError:
                    pass
        return len(s)

    def flush(self) -> None:
        pass

    def isatty(self) -> bool:
        return False


def legacy_folders(data_dir: Path) -> list[Path]:
    """Where version 3.0 and older kept the shared charts: next to the charts folder, or this very folder (--data)."""
    old = data_dir.parent / "shared_diagrams"
    return [data_dir] if old == data_dir else [old, data_dir]


def migrate_agents(data_dir: Path) -> None:
    """Bring the agents of an older version along, once. Agents that exist here already are kept as they are."""
    src = data_dir.parent / "shared_diagrams" / "_agents.json"; mark = data_dir / "_history" / "migrated_agents.json"
    if src.parent == data_dir or not src.is_file() or mark.exists():
        return
    old = read_json(src)
    if not isinstance(old, dict) or not isinstance(old.get("agents"), dict):
        return
    reg = json.loads(json.dumps(agents_load()))
    if agents_path().exists() and not read_json(agents_path()):
        return                              # damaged: leave it for a person to look at
    here = reg.setdefault("agents", {})
    for name, a in old["agents"].items():
        if not any(k.lower() == name.lower() for k in here):
            here[name] = a
    agents_save(reg); write_json(mark, {"from": str(src), "when": time.strftime("%Y-%m-%d %H:%M:%S")})


def shared_file_exists(data_dir: Path, doc_id: str) -> bool:
    """For `server.py agent grant`: is there a shared chart with this id? (looks at the files; the server may be running)"""
    if any((d / f"{doc_id}.json").is_file() for d in legacy_folders(data_dir)):
        return True
    for p in data_dir.rglob("*.flowchart"):
        if any(x.startswith(("_", ".")) for x in p.relative_to(data_dir).parts):
            continue
        try:
            c = parse_file(p.read_bytes(), p.stem)[0]
        except (OSError, FormatError):
            continue
        if c["shared"] and c["doc"]["id"] == doc_id:
            return True
    return False


def agent_cli(argv: list[str]) -> int:
    """server.py agent <command> … – manage agents (works while the server is running)."""
    global CFG
    ap = argparse.ArgumentParser(prog="server.py agent", description="Manage agents (local AI assistants) that may create and change diagrams.")
    ap.add_argument("--data", default=str(HERE / "charts"), help="the charts folder (same as the server's)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p_add = sub.add_parser("add", help="create an agent and print its key"); p_add.add_argument("name")
    p_add.add_argument("--extended", metavar="all|ID[,ID]", help="also allow changing existing diagrams (all, or a list of ids)")
    sub.add_parser("list", help="list agents and their permissions")
    p_gr = sub.add_parser("grant", help="extended permission: allow changing an existing diagram (or all)"); p_gr.add_argument("name"); p_gr.add_argument("what", help="diagram id, or all")
    p_rv = sub.add_parser("revoke", help="take back extended permission"); p_rv.add_argument("name"); p_rv.add_argument("what", nargs="?", default="all", help="diagram id, or all (default)")
    p_rm = sub.add_parser("remove", help="delete an agent (its changes stay in the audit trail)"); p_rm.add_argument("name")
    p_nk = sub.add_parser("newkey", help="replace an agent's key (the old one stops working)"); p_nk.add_argument("name")
    p_dis = sub.add_parser("disable", help="temporarily block an agent"); p_dis.add_argument("name")
    p_en = sub.add_parser("enable", help="unblock an agent"); p_en.add_argument("name")
    p_log = sub.add_parser("log", help="show what an agent changed and why"); p_log.add_argument("name"); p_log.add_argument("--last", type=int, default=30)
    a = ap.parse_args(argv)
    data_dir = Path(a.data).resolve(); data_dir.mkdir(parents=True, exist_ok=True)
    CFG = Config(data_dir=data_dir, read_only=False, allowed_hosts=set())
    migrate_agents(data_dir)
    reg = json.loads(json.dumps(agents_load()))
    agents = reg.setdefault("agents", {})
    def find(nm: str) -> str | None:
        return next((k for k in agents if k.lower() == nm.strip().lower()), None)
    def new_key() -> str:
        return "fcc_" + secrets.token_urlsafe(24)
    if a.cmd == "add":
        nm = a.name.strip()
        if not AGENT_NAME_RE.match(nm):
            print("Name: 1-40 letters, digits, spaces, . _ - (start with a letter or digit)."); return 1
        if find(nm):
            print(f"An agent called '{find(nm)}' already exists (use newkey to get a new key)."); return 1
        ext = None
        if a.extended:
            ext = "all" if a.extended.strip().lower() == "all" else [x.strip() for x in a.extended.split(",") if ID_RE.match(x.strip())]
        key = new_key()
        agents[nm] = {"key_sha256": key_hash(key), "extended": ext, "created": time.strftime("%Y-%m-%d %H:%M:%S"), "disabled": False}
        agents_save(reg)
        print(f"\nAgent '{nm}' created. Its key (shown only now – copy it into the agent's settings):\n\n    {key}\n")
        print("It may create new diagrams and change the ones it creates." + (" Extended: " + (ext if ext == "all" else ", ".join(ext)) if ext else ""))
        return 0
    if a.cmd == "list":
        if not agents:
            print("No agents yet. Create one with:  server.py agent add \"Name\""); return 0
        for k, v in agents.items():
            ext = v.get("extended"); ext_s = "all diagrams" if ext == "all" else (", ".join(ext) if ext else "own diagrams only")
            print(f"  {k:<24} {'DISABLED ' if v.get('disabled') else ''}may change: {ext_s}   (created {v.get('created', '?')})")
        return 0
    nm = find(a.name)
    if not nm:
        print(f"No agent called '{a.name}'. See:  server.py agent list"); return 1
    v = agents[nm]
    if a.cmd == "grant":
        if a.what.lower() == "all":
            v["extended"] = "all"
        else:
            if not ID_RE.match(a.what) or not shared_file_exists(data_dir, a.what):
                print(f"No shared diagram with id '{a.what}'."); return 1
            if v.get("extended") != "all":
                v["extended"] = sorted(set((v.get("extended") or []) + [a.what]))
        agents_save(reg); print(f"'{nm}' may now change: {'all diagrams' if v['extended'] == 'all' else ', '.join(v['extended'])}"); return 0
    if a.cmd == "revoke":
        if a.what.lower() == "all":
            v["extended"] = None
        elif v.get("extended") == "all":
            print("This agent may change all diagrams. Use 'revoke NAME all' first, then grant single diagrams."); return 1
        else:
            v["extended"] = [x for x in (v.get("extended") or []) if x != a.what] or None
        agents_save(reg)
        ext = v.get("extended")
        print(f"'{nm}' now may change: {'all diagrams' if ext == 'all' else ', '.join(ext) if ext else 'own diagrams only'}"); return 0
    if a.cmd == "remove":
        del agents[nm]; agents_save(reg); print(f"Agent '{nm}' removed. Its past changes stay in the audit trail."); return 0
    if a.cmd == "newkey":
        key = new_key(); v["key_sha256"] = key_hash(key); agents_save(reg)
        print(f"\nNew key for '{nm}' (the old key no longer works):\n\n    {key}\n"); return 0
    if a.cmd in ("disable", "enable"):
        v["disabled"] = a.cmd == "disable"; agents_save(reg); print(f"Agent '{nm}' {a.cmd}d."); return 0
    if a.cmd == "log":
        entries = []
        adir = data_dir / "_history" / "audit"
        for f in adir.glob("*.jsonl") if adir.is_dir() else []:
            for line in f.read_text(encoding="utf-8").splitlines():
                try:
                    e = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if e.get("actor", {}).get("type") == "agent" and e["actor"].get("name") == nm:
                    entries.append(e)
        entries.sort(key=lambda e: e.get("time") or 0)
        if not entries:
            print(f"'{nm}' has not changed anything yet."); return 0
        for e in entries[-a.last:]:
            s_ = e.get("summary") or {}
            bits = [f"+{s_.get('lines_added', 0)}/-{s_.get('lines_removed', 0)} lines"]
            if s_.get("steps_added"): bits.append("new steps: " + ", ".join(s_["steps_added"][:5]))
            if s_.get("steps_removed"): bits.append("removed: " + ", ".join(s_["steps_removed"][:5]))
            print(f"{e.get('when')}  {e.get('action'):<7} {e.get('name')!s:<28} rev {e.get('rev')}  – {e.get('reason')}\n{'':21}{'; '.join(bits)}")
        return 0
    return 1


def background() -> None:
    """Every moment: look for changes in the charts folder. Every 15 seconds: the network addresses."""
    last = time.time()
    while not NET.ended.wait(0.7):
        try:
            STORE.scan(); live_follow()
            if time.time() - last >= 15:
                last = time.time(); NET.refresh()
        except Exception as e:  # noqa: BLE001 – must go on
            sys.stderr.write(f"background: {type(e).__name__}: {e}\n")


def main() -> int:
    global CFG, STORE, NET
    if len(sys.argv) > 1 and sys.argv[1] == "agent":
        return agent_cli(sys.argv[2:])
    ap = argparse.ArgumentParser(description="FlowChartCreation server")
    ap.add_argument("--network", action="store_true", help="open to the network from the start (normally the owner opens it in the app)")
    ap.add_argument("--host", default="127.0.0.1", help="open to the network on this address only (0.0.0.0 = the same as --network)")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--data", default=str(HERE / "charts"), help="the charts folder")
    ap.add_argument("--read-only", action="store_true", help="charts can be viewed, nobody can change them")
    ap.add_argument("--open", action="store_true", help="open the app in the default browser")
    ap.add_argument("--tray", action="store_true", help="run without a window, with an icon next to the clock (Windows); messages go to server.log")
    ap.add_argument("--allow-host", action="append", default=[], metavar="NAME",
                    help="extra host name people may use in the address, e.g. a DNS name for this PC (IP addresses always work)")
    if sys.stdout is None or sys.stderr is None or "--tray" in sys.argv[1:]:
        for place in (HERE / "server.log", Path(os.path.expanduser("~")) / "FlowChartCreation_server.log"):
            try:
                sys.stdout = sys.stderr = LogFile(place); break      # type: ignore[assignment]
            except OSError:
                continue
        else:
            sys.stdout = sys.stderr = open(os.devnull, "w", encoding="utf-8")
    a = ap.parse_args()

    # startup verification checks
    if sys.version_info < (3, 8):
        print("ERROR: Python 3.8 or newer is required."); return 1
    if not HTML_FILE.is_file():
        print(f"ERROR: {HTML_FILE.name} must be in the same folder as server.py ({HERE})"); return 1
    data_dir = Path(a.data).resolve()
    names = {"localhost", f"{APP_HOST}.localhost", f"{APP_HOST}.local"}
    try:
        hn = socket.gethostname().lower()
        names |= {hn, hn + ".local", socket.getfqdn().lower()}
    except OSError:
        pass
    names |= {h.strip().lower() for h in a.allow_host if h.strip()}
    CFG = Config(data_dir=data_dir, read_only=a.read_only, allowed_hosts=names)
    try:
        data_dir.mkdir(parents=True, exist_ok=True)
        probe = data_dir / ".write-test"; probe.write_text("ok", encoding="utf-8"); probe.unlink()
        first = lock_folder(data_dir)
    except OSError as e:
        print(f"ERROR: cannot write to the charts folder {data_dir}: {e}"); return 1
    if not first:      # started twice: show the one that is running
        port = running_port(data_dir)
        if not port:
            print("ERROR: another server uses this charts folder but does not answer. Close it and try again."); return 1
        print(f"Already running: http://{APP_HOST}.localhost:{port}")
        if a.open or a.tray:
            webbrowser.open(f"http://{APP_HOST}.localhost:{port}")
        return 0

    srv = None
    for port in range(a.port, a.port + 21):
        try:
            srv = Server("127.0.0.1", port, main=True); break
        except OSError:
            continue
    if not srv:
        print(f"ERROR: no free port between {a.port} and {a.port + 20}"); return 1
    port = srv.server_port
    if a.port and port != a.port:
        print(f"Port {a.port} is busy – using {port} instead.")

    STORE = ChartStore(data_dir, LOCK, compile=compile_hook, on_event=outside_event, writable=not a.read_only)
    STORE.load()
    STORE.clean_temp()
    try:
        migrate_agents(data_dir)
        for old in legacy_folders(data_dir):
            n = STORE.migrate(old)
            if n:
                print(f"{n} shared charts were brought in from {old} (the old files were not changed).")
    except OSError as e:
        print(f"WARNING: the older shared charts were not brought in completely: {e} – the next start tries again.")
    only = None if a.host in ("127.0.0.1", "localhost", "0.0.0.0", "") else [a.host]
    NET = Network(srv, only)
    try:
        write_json(data_dir / "_app" / "running.json", {"port": port, "pid": os.getpid()})
    except OSError:
        pass
    if a.network or a.host not in ("127.0.0.1", "localhost"):
        NET.switch(True)

    line = "=" * 64
    print(f"\n{line}\n  {APP} {VERSION}{'  [READ-ONLY]' if a.read_only else ''}\n{line}")
    print(f"  On this computer : http://localhost:{port}   or   http://{APP_HOST}.localhost:{port}")
    if NET.on:
        for u in NET.lan_urls():
            print(f"  On your network  : {u}")
        if not NET.lan:
            print(f"  (no network address{': ' + NET.error if NET.error else ' – check that you are connected to a network'})")
    else:
        print("  Network          : closed – only this computer. Open it in the app to share.")
    print(f"  Charts           : {data_dir}  ({len(STORE.entries)})")
    for p in STORE.problem_list():
        print(f"  Cannot be read   : {p['path']} – {p['error']}")
    print(f"  Agents           : {len(agents_load()['agents'])} registered (manage with: agents.bat / server.py agent ...)")
    print(f"  Press Ctrl+C to stop.\n{line}\n", flush=True)
    threading.Thread(target=background, daemon=True).start()
    own = f"http://{APP_HOST}.localhost:{port}"
    if a.tray and fcc_tray:
        try:
            if fcc_tray.available():
                NET.tray = fcc_tray.Tray(NET.status, lambda *_: webbrowser.open(own), lambda *_: NET.switch(False), lambda *_: NET.quit())
                NET.tray.start()
        except Exception as e:  # noqa: BLE001 – the server works without the icon
            sys.stderr.write(f"no icon next to the clock: {e}\n"); NET.tray = None
    if a.open:
        threading.Timer(0.6, lambda: webbrowser.open(own)).start()

    def stop_signal(*_: object) -> None:
        NET.quit()
    for sig in ("SIGTERM", "SIGBREAK", "SIGHUP"):
        if hasattr(signal, sig):
            signal.signal(getattr(signal, sig), stop_signal)
    try:
        srv.serve_forever(poll_interval=0.2)
    except KeyboardInterrupt:
        pass
    finally:
        print("\nStopping – saving live diagrams…")
        NET.ended.set()
        try:
            NET.switch(False)
        except Exception as e:  # noqa: BLE001
            sys.stderr.write(f"network: {e}\n")
        live_save_all()
        if NET.tray:
            try:
                NET.tray.stop()
            except Exception:  # noqa: BLE001
                pass
        srv.server_close()
        LOCK.acquire()         # a save that is under way is finished; no new one starts
        try:
            (data_dir / "_app" / "running.json").unlink()
        except OSError:
            pass
        print("Stopped.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
