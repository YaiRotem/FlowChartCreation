"""
Workflow text -> Mermaid flowchart (Python twin of simple.js inside FlowChartCreation.html).

The server uses this to check agents' workflow text and to produce the Mermaid code stored with each
diagram. It must give exactly the same result as the browser; tests run both on the same inputs.

    Receive order                 plain line          = step (connected from the line above)
    In stock?                     ends with "?"       = decision (also "if ..." / "אם ...")
      Yes: Ship                   indented "answer:"  = branch (answer becomes the arrow label)
      No:
        Create purchase order     deeper lines        = steps inside that branch
        -> In stock?              "→ / -> / go to"    = jump/loop back to an existing step
    data: SQL Server              shape words         = data / input / sub / start / end
    # Warehouse                   "#"                 = group (swim lane) until next "#"
    // note                       "//"                = comment
    sub: First check = Check stock                    = a sub-flow block with its own name (a go-to uses that name)
"""
from __future__ import annotations

import re

# JavaScript's \s and String.trim() whitespace (Python's differ slightly) – keeps results identical to the browser
_WS = "\t\n\x0b\x0c\r                  　﻿"
S = "[" + re.escape(_WS) + "]"


def jtrim(s: str) -> str:
    return s.strip(_WS)


def jtrim_start(s: str) -> str:
    return s.lstrip(_WS)


KW = {
    "start": ["start", "begin", "התחלה"],
    "end": ["end", "stop", "finish", "סוף", "סיום"],
    "data": ["data", "db", "database", "storage", "נתונים", "מסד", "מסד נתונים", "מאגר"],
    "io": ["input", "output", "io", "קלט", "פלט"],
    "sub": ["sub", "subprocess", "תת תהליך", "תת-תהליך"],
}
KW_LOOKUP = {w: shape for shape, words in KW.items() for w in words}
JUMP_RE = re.compile(
    r"^(?:→|->|=>|⟶|go" + S + r"*to" + S + r"+|goto" + S + r"+|back" + S + r"+to" + S + r"+|return" + S + r"+to" + S + r"+|jump" + S + r"+to" + S + r"+"
    r"|חזור" + S + r"+ל-?|חזרה" + S + r"+ל-?|עבור" + S + r"+ל-?|מעבר" + S + r"+ל-?|לך" + S + r"+ל-?|חזרה" + S + r"+אל" + S + r"+|עבור" + S + r"+אל" + S + r"+)"
    + S + r"*(.+)$", re.I)
BIDI_RE = re.compile(r"^(?:<->|<=>|↔|⟷|both" + S + r"*ways" + S + r"+(?:to" + S + r"+)?|הלוך" + S + r"+ושוב" + S + r"+ל-?|הלוך" + S + r"+ושוב" + S + r"+אל" + S + r"+)" + S + r"*(.+)$", re.I)   # "<-> step" = a two-way arrow
IF_RE = re.compile(r"^(?:if|אם)" + S + r"+(.+)$", re.I)
COLON_24 = re.compile(r"^([^:]{1,24}):" + S + r"*(.*)$")
COLON_40 = re.compile(r"^([^:]{1,40}):" + S + r"*(.*)$")
DIRS = ["TD", "LR", "RL", "BT"]
SECTION_RE = re.compile("^==" + S + "*(.+?)" + S + "*==$")
NOTE_RE = re.compile(r"^(?:note|notes|הערה|הערות)" + S + r"*:" + S + r"*(.*)$", re.I)   # "note: …" under a block = a description line
ENTRY_RE = re.compile(r"^(?:in|entry|כניסה)" + S + r"*:" + S + r"*(.+)$", re.I)        # "in: Name" before a step = a named entry
ENTRY_JUMP_RE = re.compile(r"^(.+?)" + S + r"*:" + S + r"*(.+)$")
SKIP_RE = re.compile(r"^(?:\.\.\.|…)(?:" + S + r"*([0-9]{1,2}))?$")                      # "..." = one empty level, "... 3" = three
PAR_RE = re.compile(r"^(?:parallel|במקביל)" + S + r"*:" + S + r"*$", re.I)                    # "parallel:" = the indented paths below run side by side
BAND_RE = re.compile(r"^(?:section|קטע)(" + S + r"+(?:all|לרוחב))?" + S + r"*:" + S + r"*(.*)$", re.I)   # "section: text" = comment over the levels below
BAND_END = ["", "end", "סוף", "סיום"]
BAND_NO = re.compile(r"^(?:no|ללא)(?:" + S + r"+(.+))?$", re.I)                                      # "section: no Name" = this sub-branch is not in Name
NOTE_MARK = "\u2063"
# "sub: First check = Check stock": this use of the sub-flow has its own name (see subRef() in simple.js – same rules)
OWN_RE = re.compile(r"^([^@=][^=]*?)" + S + r"*=" + S + r"*((?![=>]|" + S + r").*)$")
DEPTH_DEFAULT, DEPTH_CEILING = 5, 20
INF = float("inf")

MESSAGES = {
    "jumpNotFound": "Line {n}: there is no step called “{x}” to go back to.",
    "didYouMean": " Did you mean “{s}”?",
    "noBranches": "Line {n}: the question “{x}” has no answers yet. Add indented lines such as “Yes: …” and “No: …”.",
    "unreachable": "Line {n}: no arrow leads to “{x}” (it comes right after a “go to” or an end).",
    "jumpNoSource": "Line {n}: nothing leads to this “go to”.",
    "subPlain": "Line {n}: there is no sub-flow called “{x}” – it is drawn as a plain sub-process box.",
    "subMissingShared": "Line {n}: there is no shared sub-flow called “{x}”.",
    "subNeedsAnswers": "Line {n}: the sub-flow “{x}” has several exits – write one answer for each under it: {s}.",
    "subExitMissing": "Line {n}: the sub-flow “{x}” has an exit “{s}” that has no answer here.",
    "subExitUnknown": "Line {n}: “{x}” is not an exit of this sub-flow.",
    "subSingleExit": "Line {n}: the sub-flow “{x}” has only one exit, so it needs no answers.",
    "subDuplicate": "Line {n}: there is already a sub-flow called “{x}”.",
    "subCycle": "Line {n}: “{x}” uses itself: {s}.",
    "subUnused": "Line {n}: the sub-flow “{x}” is never used.",
    "subTooDeep": "The sub-flows go {x} levels deep – the maximum is {s}.",
    "subDepthRaised": "The depth limit of this flow was raised from {x} to {s} levels.",
    "noteNoBlock": "Line {n}: this note is not under a block (indent it under the step it describes).",
    "entryNoStep": "Line {n}: the entry “{x}” must be followed by a step at the same indentation.",
    "entryDuplicate": "Line {n}: there is already an entry called “{x}” in this flow.",
"bidiNotFound": "Line {n}: there is no step called “{x}” to connect both ways.",
    "bidiNoSource": "Line {n}: there is no step above this two-way arrow to connect from.",
    "bidiNotAllowed": "Line {n}: a two-way arrow can't connect to “{x}” – questions and ends don't exchange with other blocks. Connect it to a step.",
    "subEntryUnknown": "Line {n}: the sub-flow has no entry called “{x}” (add “in: {x}” before the step where it should start).",
    "parallelEmpty": "Line {n}: “parallel:” needs the paths that run side by side indented under it.",
    "subOwnTaken": "Line {n}: “{x}” is also the name of the block on line {s}, so a “go to” can't tell them apart. Give this block another name.",
    "jumpAmbiguous": "Line {n}: more than one block is called “{x}” – this goes to the first one (line {s}). Give each its own name, for example “sub: New name = {x}”.",
    "sectionEmpty": "Line {n}: the comment “{x}” covers no blocks (put it before the first block it describes).",
    "sectionNoStart": "Line {n}: “section: end” closes nothing – there is no open comment above it.",
    "sectionEndNotFound": "Line {n}: there is no open comment called “{x}” to end here.",
    "sectionOverlap": "Line {n}: the comment “{x}” is still open, so “{s}” overlaps it. If “{x}” should end here, write “section: end” above this line.",
    "sectionNoOpen": "Line {n}: “section: no” leaves this branch out of nothing – there is no open section above it.",
    "sectionNoNotFound": "Line {n}: there is no open section called “{x}”, so this line starts a section of its own.",
}
NO_SUGGEST = {"sectionOverlap", "subOwnTaken", "jumpAmbiguous", "subNeedsAnswers", "subExitMissing", "subSingleExit", "subCycle", "subTooDeep", "subDepthRaised"}


def norm(s: str) -> str:
    s = str(s).lower()
    s = re.sub(r"[‪-‮⁦-⁩]", "", s)
    s = re.sub("[\"'״׳`]", "", s)
    s = re.sub(S + "+", " ", s)
    return jtrim(s)


def classify(raw: str) -> dict:
    text = jtrim(raw)
    sk = SKIP_RE.match(text)
    if sk:
        return {"type": "skip", "n": min(20, max(1, int(sk.group(1)) if sk.group(1) else 1))}
    if PAR_RE.match(text):
        return {"type": "parallel"}
    bi = BIDI_RE.match(text)
    if bi:
        return {"type": "bidi", "target": jtrim(bi.group(1))}
    j = JUMP_RE.match(text)
    if j:
        return {"type": "jump", "target": jtrim(j.group(1))}
    # "Back: → Do B" / "חזור: -> תעשה B" in a sequence = a go-to from the step before, with "Back" as the arrow's text
    lj = COLON_40.match(text)
    if lj and norm(lj.group(1)) not in KW_LOOKUP and not NOTE_RE.match(text) and not ENTRY_RE.match(text):
        bb = BIDI_RE.match(jtrim(lj.group(2)))
        if bb:
            return {"type": "bidi", "target": jtrim(bb.group(1)), "label": jtrim(lj.group(1))}
        jj = JUMP_RE.match(jtrim(lj.group(2)))
        if jj:
            return {"type": "jump", "target": jtrim(jj.group(1)), "label": jtrim(lj.group(1))}
    kw_alone = KW_LOOKUP.get(re.sub(r"[.!:]$", "", norm(text), count=1))
    if kw_alone == "end":
        return {"type": "node", "shape": "end", "text": re.sub(r"^[a-z]", lambda m: m.group(0).upper(), text, count=1)}
    m = COLON_24.match(text)
    if m:
        shape = KW_LOOKUP.get(norm(m.group(1)))
        if shape:
            body = jtrim(m.group(2))
            if shape == "end" and not body:
                return {"type": "node", "shape": "end", "text": jtrim(m.group(1))}
            if body:
                return {"type": "node", "shape": shape, "text": body, "explicit": True}
    iff = IF_RE.match(text)
    if iff:
        return {"type": "decision", "text": re.sub(r"\?*$", "?", jtrim(iff.group(1)), count=1)}
    if re.search(r"[?？]" + S + r"*$", text):
        return {"type": "decision", "text": text}
    return {"type": "node", "shape": "step", "text": text}


def branch_label(text: str) -> dict | None:
    m = COLON_40.match(text)
    if not m:
        return None
    if norm(m.group(1)) in KW_LOOKUP:
        return None
    if JUMP_RE.match(text) or BIDI_RE.match(text):
        return None
    return {"label": jtrim(m.group(1)), "rest": jtrim(m.group(2))}


def _u16len(s: str) -> int:
    return len(s.encode("utf-16-le", "surrogatepass")) // 2


def similarity(a: str, b: str) -> float:
    a, b = norm(a), norm(b)
    if a == b:
        return 1.0
    if _u16len(a) < 2 or _u16len(b) < 2:
        return 0.0
    def bg(s: str) -> dict:
        m: dict = {}
        for i in range(len(s) - 1):
            k = s[i:i + 2]; m[k] = m.get(k, 0) + 1
        return m
    A, B = bg(a), bg(b)
    inter = sum(min(v, B.get(k, 0)) for k, v in A.items())
    return (2 * inter) / (len(a) + len(b) - 2)


def wrap(text: str, max_len: int = 26) -> list[str]:
    words = re.split(S + "+", text)
    lines, cur = [], ""
    for w in words:
        if cur and _u16len(cur + " " + w) > max_len:
            lines.append(cur); cur = w
        else:
            cur = cur + " " + w if cur else w
    if cur:
        lines.append(cur)
    return lines


def esc(s: str) -> str:
    return str(s).replace("#", "#35;").replace('"', "#quot;").replace("<", "#lt;").replace(">", "#gt;")


def label(s: str, max_len: int) -> str:
    return "<br/>".join(esc(x) for x in wrap(s, max_len))


def hebrew_ratio(text: str) -> float:
    he = len(re.findall("[֐-׿]", str(text)))
    lat = len(re.findall("[A-Za-z]", str(text)))
    return he / (he + lat) if he + lat else 0.0


def sub_ref(raw: str, sec_keys: set) -> dict:
    """The text after "sub:" -> name, shared, own ('' = the block is called like its sub-flow), raw."""
    def at(s: str) -> dict:
        return {"name": jtrim(re.sub(r"^@" + S + "*", "", s, count=1)), "shared": s.startswith("@")}
    m = None if norm(raw) in sec_keys else OWN_RE.match(raw)
    if not m or re.search(r"[<>!:]$", m.group(1)) or not norm(m.group(1)) or not norm(re.sub(r"^@" + S + "*", "", m.group(2), count=1)):
        return {**at(raw), "own": "", "raw": raw}
    return {**at(jtrim(m.group(2))), "own": jtrim(m.group(1)), "raw": raw}


def best_name(x: str, names: list) -> str:
    best, bs = "", 0.35
    for n in names or []:
        s_ = similarity(n, x)
        if s_ > bs:
            bs, best = s_, n
    return best


def compile_workflow(src: str, dir: str = "TD", rtl: bool = False, wrap_at: int = 26, only: str | None = None, id_prefix: str = "",
                     sub_info: dict | None = None, section_names: list | None = None, steps_word: str | None = None, notes: bool | None = None) -> dict:
    show_notes = notes is not False
    d = dir if dir in DIRS else "TD"
    if rtl and d == "LR":
        d = "RL"
    issues: list[dict] = []
    nodes: list[dict] = []
    edges: list[dict] = []
    jumps: list[dict] = []
    groups: list[dict] = []
    bands: list[dict] = []
    group_of_line = None
    events: list[dict] = []   # section lines and block lines in writing order (sections are read after the blocks are built)
    spans: list[dict] = []    # the branches of every question / tree / parallel: {d: its key, a: first line, z: line after it}

    def sibling(x, y) -> bool:
        """two lines in different branches of one question (or tree, parallel): a section opened in one branch never
        takes blocks of the other"""
        return any(s["a"] <= x < s["z"] and not (s["a"] <= y < s["z"]) and any(t["d"] == s["d"] and t["a"] <= y < t["z"] for t in spans) for s in spans)

    def read_bands() -> list[dict]:
        """Read the section lines: bands (opened / ended), "section: no ..." exclusions, warnings (put first, where they
        were found before 3.0.1)."""
        issues: list[dict] = []
        open_bands: list[dict] = []   # comment bands still open (several may overlap)
        excls: list[dict] = []        # "section: no ...": {band, a: its line, ind: its indentation, z: the line that ends the sub-branch}
        last_no = None                # the "section: no ..." line just above (a section opened right after it replaces that one there)
        for ev in events:
            no, ind = ev["no"], ev["ind"]
            at = INF if ev.get("at") is None else ev["at"]
            if ev.get("line"):
                # a line with less indentation ends the sub-branch of a "section: no", and a section that took another
                # one's place
                last_no = None
                for ex in excls:
                    if ex["z"] is None and ind < ex["ind"]:
                        ex["z"] = no
                for k in range(len(open_bands) - 1, -1, -1):
                    if open_bands[k]["auto"] is not None and ind < open_bands[k]["auto"]:
                        open_bands[k]["end"] = no
                        del open_bands[k]
                continue
            body = ev["body"]
            all_ = ev["all"]
            no1 = last_no
            last_no = None
            by_name = re.match(r"^(?:end|סוף|סיום)" + S + r"+(.+)$", body, re.I)
            by_no = None if all_ else BAND_NO.match(body)
            if by_no:
                # "section: no Name" (or "section: no" = the one opened last): from here to the end of this sub-branch, not in
                # Name. Only a section that is still open (and not one of another branch) counts, and only by its exact name;
                # otherwise the line opens a section with that whole text, as before 3.0.1 ("No signal", "ללא רשת")
                live = [b for b in open_bands if b["all"] or not sibling(b["at"], at)]
                name = jtrim(by_no.group(1) or "")
                keys = [norm(b["text"]) for b in live]
                k = (len(keys) - 1 - keys[::-1].index(norm(name)) if norm(name) in keys else -1) if name else len(live) - 1
                if k >= 0:
                    ex = {"band": live[k], "a": no, "ind": ind, "z": None}
                    live[k]["ex"].append(ex); excls.append(ex); last_no = ex
                    continue
                # nothing open here - or the section named is open but was opened in another branch of this question, so
                # this branch is not in it anyway
                if not name or any(norm(b["text"]) == norm(name) for b in open_bands):
                    issues.append({"level": "warn", "code": "sectionNoOpen", "line": no})
                    continue
                sug = best_name(name, [b["text"] for b in live])
                # a near miss of an open section's name: a section of its own, with a "did you mean section: no ..."
                if sug:
                    issues.append({"level": "warn", "code": "sectionNoNotFound", "line": no, "x": name, "s": sug})
            if norm(body) in BAND_END:
                # "section: end" closes the comment opened last
                if open_bands:
                    open_bands.pop()["end"] = no
                else:
                    issues.append({"level": "warn", "code": "sectionNoStart", "line": no})
                continue
            if by_name:
                # "section: end Name" closes that comment; a near miss gets a "did you mean"
                name = jtrim(by_name.group(1))
                keys = [norm(b["text"]) for b in open_bands]
                if norm(name) in keys:
                    k = len(keys) - 1 - keys[::-1].index(norm(name))
                    open_bands[k]["end"] = no; del open_bands[k]
                    continue
                sug = best_name(name, [b["text"] for b in open_bands])
                if sug or any(norm(b["text"]) == norm(name) for b in bands):
                    issues.append({"level": "warn", "code": "sectionEndNotFound", "line": no, "x": name, "s": sug})
                    continue
            # a new comment; those already open stay open, so comments can overlap or sit one inside another
            # Right after "section: no X" it takes X's place in that sub-branch and ends by itself where the sub-branch ends.
            band = {"text": body, "line": no, "at": at, "end": None, "inside": list(open_bands), "ind": ind, "all": all_, "ex": [],
                    "auto": no1["ind"] if no1 else None}
            open_bands.append(band); bands.append(band)
        return issues

    # ---- 1. tokenize ----
    lines: list[dict] = []
    section = None
    for i, raw in enumerate(re.sub(r"\r\n?", "\n", str(src or "")).split("\n")):
        no = i + 1
        expanded = raw.replace("\t", "    ")
        text = jtrim(expanded)
        sh = SECTION_RE.match(text)
        if sh:
            section = jtrim(sh.group(1)); group_of_line = None
            continue
        if section != only:
            continue
        if not text or text.startswith("//"):
            continue
        ind = _u16len(expanded) - _u16len(jtrim_start(expanded))
        bm = BAND_RE.match(text)
        if bm:
            # section lines are read after the blocks are built (see read_bands): which branch a line is in decides
            events.append({"no": no, "ind": ind, "body": jtrim(bm.group(2)), "all": bool(bm.group(1))})
            continue
        if text.startswith("#"):
            name = jtrim(re.sub(r"^#+" + S + "*", "", text, count=1))
            if name:
                group_of_line = {"id": "g" + str(len(groups) + 1), "name": name, "line": no}
                groups.append(group_of_line)
            else:
                group_of_line = None
            continue
        # a section line counts as part of the branch of the block line that follows it
        for ev in reversed(events):
            if ev.get("line") or ev.get("at") is not None:
                break
            ev["at"] = no
        events.append({"no": no, "ind": ind, "line": True})
        lines.append({"no": no, "indent": ind, "text": text, "group": group_of_line})
    # notes belong to the nearest line above with less indentation; entries to the next line at the same indentation
    kept: list[dict] = []
    pend: list[dict] = []
    for L in lines:
        nm = NOTE_RE.match(L["text"])
        if nm:
            owner = next((k for k in reversed(kept) if k["indent"] < L["indent"]), None)
            t = jtrim(nm.group(1))
            if owner and t:
                owner.setdefault("notes", []).append({"text": t, "line": L["no"]})
            else:
                issues.append({"level": "warn", "code": "noteNoBlock", "line": L["no"], "x": t})
            continue
        em = ENTRY_RE.match(L["text"])
        prev = kept[-1] if kept else None
        if em and (not prev or L["indent"] <= prev["indent"]):
            pend.append({"name": jtrim(em.group(1)), "line": L["no"], "indent": L["indent"]})
            continue
        for pe in pend:
            if pe["indent"] == L["indent"]:
                L.setdefault("entries", []).append(pe)
            else:
                issues.append({"level": "warn", "code": "entryNoStep", "line": pe["line"], "x": pe["name"]})
        pend = []
        kept.append(L)
    for pe in pend:
        issues.append({"level": "warn", "code": "entryNoStep", "line": pe["line"], "x": pe["name"]})
    lines = kept
    if not lines:
        issues[:0] = read_bands()
        return {"ok": False, "empty": True, "entries": [], "notesOf": {}, "code": "", "layoutCode": "", "loops": [], "levels": {"nodes": [], "edges": [], "groups": [], "bands": [], "frames": {}}, "issues": issues + [{"level": "info", "code": "empty", "line": 0}],
                "nodes": nodes, "edges": edges, "blocks": [], "ends": [], "lineOf": {}, "stepNames": []}

    # ---- 2. parse (indentation tree) ----
    def child_end(i: int, to: int) -> int:
        j = i + 1
        while j < to and lines[j]["indent"] > lines[i]["indent"]:
            j += 1
        return j

    def make_items(text: str, L: dict, c_from: int, c_to: int, own: bool = True) -> list[dict]:
        c = classify(text)
        if c["type"] == "skip":
            return [{**c, "line": L["no"]}, *(parse_seq(c_from, c_to) if c_from < c_to else [])]
        if c["type"] == "parallel":
            if c_from >= c_to:
                issues.append({"level": "warn", "code": "parallelEmpty", "line": L["no"]}); return []
            return [{**c, "line": L["no"], "group": L["group"], "L": L, "branches": parse_tree(c_from, c_to)}]
        if c["type"] == "decision":
            return [{**c, "line": L["no"], "group": L["group"], "L": L, "branches": parse_branches(c_from, c_to, L)}]
        if c["type"] == "node" and c["shape"] == "sub" and c_from < c_to and any(x["indent"] == lines[c_from]["indent"] and branch_label(x["text"]) for x in lines[c_from:c_to]):
            return [{**c, "line": L["no"], "group": L["group"], "L": L, "branches": parse_branches(c_from, c_to, L)}]
        item = {**c, "line": L["no"], "group": L["group"], "L": L}
        # a step written on its own line with several indented lines under it = branches (a tree); they rejoin like answers
        if own and c["type"] == "node" and c["shape"] != "end" and c_from < c_to:
            kids = [x for x in lines[c_from:c_to] if x["indent"] == lines[c_from]["indent"]]
            if len(kids) > 1 or branch_label(lines[c_from]["text"]):
                return [{**item, "tree": True, "branches": parse_tree(c_from, c_to)}]
        return [item, *parse_seq(c_from, c_to)] if c_from < c_to else [item]

    def line_at(k: int):   # the lines a branch takes: from its first line to the next branch (or the line after them)
        return lines[k]["no"] if k < len(lines) else INF

    def parse_tree(frm: int, to: int) -> list[dict]:
        out, i = [], frm
        while i < to:
            L, j = lines[i], child_end(i, to)
            b = branch_label(L["text"])
            if b:
                out.append({"label": b["label"], "line": L["no"], "a": L["no"], "z": line_at(j), "items": make_items(b["rest"], L, i + 1, j, False) if b["rest"] else parse_seq(i + 1, j)})
            else:
                out.append({"label": "", "line": L["no"], "a": L["no"], "z": line_at(j), "items": make_items(L["text"], L, i + 1, j)})
            i = j
        return out

    def parse_seq(frm: int, to: int) -> list[dict]:
        out, i = [], frm
        while i < to:
            j = child_end(i, to)
            out.extend(make_items(lines[i]["text"], lines[i], i + 1, j))
            i = j
        return out

    def parse_branches(frm: int, to: int, dec_line: dict) -> list[dict]:
        out, i = [], frm
        while i < to:
            L, j = lines[i], child_end(i, to)
            b = branch_label(L["text"])
            if b:
                out.append({"label": b["label"], "line": L["no"], "a": L["no"], "z": line_at(j), "items": make_items(b["rest"], L, i + 1, j, False) if b["rest"] else parse_seq(i + 1, j)})
            else:
                items = make_items(L["text"], L, i + 1, j)
                last = out[-1] if out else None
                if last and last.get("unlabeled"):
                    last["items"].extend(items)
                    last["z"] = line_at(j)
                else:
                    out.append({"label": "", "unlabeled": True, "line": L["no"], "a": L["no"], "z": line_at(j), "items": items})
            i = j
        if not out:
            issues.append({"level": "warn", "code": "noBranches", "line": dec_line["no"], "x": dec_line["text"]})
        return out

    tree = parse_seq(0, len(lines))

    # ---- 3. build graph ----
    counter = [0]
    entry_list: list[dict] = []
    sec_keys = {norm(x) for x in (section_names if section_names is not None else [s["name"] for s in sections_of(src)[0]])}

    def add_node(it: dict, shape: str) -> dict:
        counter[0] += 1
        n = {"id": id_prefix + "n" + str(counter[0]), "text": it["text"], "shape": shape, "line": it["line"], "group": it["group"], "notes": [], "entries": [],
             "minLevel": it.get("_gap") or 0, "parStart": bool(it.get("_par"))}
        src_line = it.get("L")
        if src_line is not None:
            src_line["_used"] = True
            n["notes"] = [x["text"] for x in src_line.get("notes", [])]
            n["entries"] = [x["name"] for x in src_line.get("entries", [])]
            for pe in src_line.get("entries", []):
                if any(norm(e["name"]) == norm(pe["name"]) for e in entry_list):
                    issues.append({"level": "error", "code": "entryDuplicate", "line": pe["line"], "x": pe["name"]})
                else:
                    entry_list.append({"name": pe["name"], "id": n["id"], "line": pe["line"]})
        if shape == "sub":
            sb = sub_ref(jtrim(it["text"]), sec_keys)
            # a name for a sub-flow that does not exist (yet): show the line as written
            sb["drawOwn"] = bool(sb["own"]) and (sb["shared"] or norm(sb["name"]) in sec_keys)
            n["sub"] = sb
            n["text"] = sb["own"] if sb["drawOwn"] else sb["raw"] if sb["own"] else sb["name"]
        nodes.append(n)
        return n

    def connect(entries: list[dict], to: str) -> None:
        for e in entries:
            edges.append({"from": e["from"], "to": to, "label": e.get("label") or "", "gap": e.get("gap") or 0})

    def build(items: list[dict], entries: list[dict], par: bool = False) -> list[dict]:
        gap0 = 0   # empty levels asked for before the first block of a path that has no arrow coming in
        for it in items:
            if it["type"] == "skip":
                if entries:
                    entries = [{**e, "gap": (e.get("gap") or 0) + it["n"]} for e in entries]
                else:
                    gap0 += it["n"]
                continue
            if not entries and (gap0 or par):
                it["_gap"] = gap0; it["_par"] = bool(par); it["_first"] = bool(it.get("_first")) or bool(par); gap0 = 0; par = False
            if it["type"] == "parallel":
                exits: list[dict] = []
                spans.extend({"d": "p" + str(it["line"]), "a": br["a"], "z": br["z"]} for br in it["branches"])
                for br in (list(reversed(it["branches"])) if rtl else it["branches"]):
                    ins = [{**e, "label": br["label"] or e.get("label") or ""} for e in entries]
                    if not br["items"]:
                        exits.extend(ins)
                    else:
                        exits.extend(build(br["items"], ins, not entries))
                entries = exits; continue
            if it["type"] == "bidi":   # two-way: the path goes on
                jumps.append({"bidi": True, "entries": [{**e, "label": it.get("label") or e.get("label") or ""} for e in entries], "target": it["target"], "line": it["line"]}); continue
            if it["type"] == "jump":
                ents = [{**e, "label": (e.get("label") + " · " + it["label"]) if e.get("label") else it["label"]} for e in entries] if it.get("label") else list(entries)
                jumps.append({"entries": ents, "target": it["target"], "line": it["line"]}); entries = []; continue
            if not entries and nodes and not it.get("_first") and not (it.get("L") and it["L"].get("entries")):
                issues.append({"level": "info", "code": "unreachable", "line": it["line"], "x": it["text"]})
            if it["type"] == "decision" or it.get("branches") is not None:
                dn = add_node(it, "decision" if it["type"] == "decision" else it["shape"]); connect(entries, dn["id"])
                if dn.get("sub"):
                    dn["sub"]["answers"] = [] if it.get("tree") else [{"label": b["label"], "line": b["line"]} for b in it["branches"]]
                exits: list[dict] = []
                if not it["branches"]:
                    exits.append({"from": dn["id"]})
                side_only = False
                spans.extend({"d": dn["id"], "a": br["a"], "z": br["z"]} for br in it["branches"])
                for br in (list(reversed(it["branches"])) if rtl else it["branches"]):
                    if br["items"] and all(x["type"] == "bidi" for x in br["items"]):   # two-way lines (under a step, or as an answer) are side links, not paths onwards
                        build(br["items"], [{"from": dn["id"], "label": br["label"]}]); side_only = True; continue
                    if not br["items"]:
                        exits.append({"from": dn["id"], "label": br["label"]})
                    else:
                        exits.extend(build(br["items"], [{"from": dn["id"], "label": br["label"]}]))
                if side_only and not exits:
                    exits.append({"from": dn["id"]})
                entries = exits; continue
            n = add_node(it, it["shape"]); connect(entries, n["id"])
            entries = [] if it["shape"] == "end" else [{"from": n["id"]}]
        return entries

    if tree:
        tree[0]["_first"] = True
    build(tree, [])
    issues[:0] = read_bands()
    for L in lines:
        if not L.get("_used"):
            if L.get("notes"):
                issues.append({"level": "warn", "code": "noteNoBlock", "line": L["notes"][0]["line"], "x": L["notes"][0]["text"]})
            for pe in L.get("entries", []):
                issues.append({"level": "warn", "code": "entryNoStep", "line": pe["line"], "x": pe["name"]})

    # ---- 4. resolve jumps ----
    def k_of(s: str) -> str:
        return re.sub(r"[?.!]$", "", norm(s), count=1)

    def sub_hits(k: str) -> list[dict]:   # blocks a go-to can mean by name: the block's own name first, then its sub-flow's name
        own = [n for n in nodes if n.get("sub") and k_of(n["sub"]["own"] or n["sub"]["name"]) == k]
        return own or [n for n in nodes if n.get("sub") and k_of(n["sub"]["name"]) == k]

    def ambiguous(hits: list[dict], line: int) -> None:
        if len(hits) > 1:
            issues.append({"level": "warn", "code": "jumpAmbiguous", "line": line, "x": hits[0]["sub"]["own"] or hits[0]["sub"]["name"], "s": str(hits[0]["line"])})

    entry_uses: list[dict] = []
    for jmp in jumps:
        ej = None if jmp.get("bidi") else ENTRY_JUMP_RE.match(jmp["target"])
        if ej:
            hits = sub_hits(k_of(re.sub(r"^@" + S + "*", "", ej.group(1), count=1)))
            blk = hits[0] if hits else None
            if blk:
                en = jtrim(ej.group(2))
                if not jmp["entries"]:
                    issues.append({"level": "warn", "code": "jumpNoSource", "line": jmp["line"], "x": jmp["target"]})
                ambiguous(hits, jmp["line"])
                entry_uses.append({"id": blk["id"], "entry": en, "line": jmp["line"]})
                for e in jmp["entries"]:
                    lab0 = e.get("label") or ""
                    edges.append({"from": e["from"], "to": blk["id"], "label": (lab0 + " · " + en) if lab0 else en, "jump": True, "entry": en, "gap": e.get("gap") or 0})
                continue
        t = k_of(jmp["target"])
        cands = [{"n": n, "k": k_of(n["text"])} for n in nodes]
        subs = sub_hits(k_of(re.sub(r"^@" + S + "*", "", jmp["target"], count=1)))
        hit = next((c for c in cands if c["k"] == t), None) \
            or next((c for c in cands if subs and c["n"] is subs[0]), None) \
            or next((c for c in cands if c["k"].startswith(t) and _u16len(t) >= 3), None) \
            or next((c for c in cands if t in c["k"] and _u16len(t) >= 4), None)
        if not hit:
            ranked = sorted(({"c": c, "s": similarity(c["k"], t)} for c in cands), key=lambda r: -r["s"])
            best = ranked[0] if ranked else None
            issues.append({"level": "error", "code": "bidiNotFound" if jmp.get("bidi") else "jumpNotFound", "line": jmp["line"], "x": jmp["target"],
                           "s": best["c"]["n"]["text"] if best and best["s"] > 0.35 else ""})
            continue
        if subs and hit["n"] is subs[0]:
            ambiguous(subs, jmp["line"])
        if not jmp["entries"]:
            issues.append({"level": "warn", "code": "bidiNoSource" if jmp.get("bidi") else "jumpNoSource", "line": jmp["line"], "x": jmp["target"]})
        for e in jmp["entries"]:
            if jmp.get("bidi"):
                if e["from"] != hit["n"]["id"]:
                    edges.append({"from": e["from"], "to": hit["n"]["id"], "label": e.get("label") or "", "bidi": True, "line": jmp["line"]})
            else:
                edges.append({"from": e["from"], "to": hit["n"]["id"], "label": e.get("label") or "", "jump": True, "gap": e.get("gap") or 0})

    # a step reached only by "go to" arrows (e.g. a sub-flow entered through its entries) is not unreachable after all
    has_in = {e["to"] for e in edges}
    issues[:] = [it for it in issues if not (it["code"] == "unreachable" and any(n["line"] == it["line"] and n["id"] in has_in for n in nodes))]
    # ---- 5. automatic start / end ovals ----
    outgoing = {x for e in edges for x in ((e["from"], e["to"]) if e.get("bidi") else (e["from"],))}   # a two-way arrow counts at both ends
    for i, n in enumerate(nodes):
        if n["shape"] != "step":
            continue
        if i == 0 or n.get("parStart"):
            n["shape"] = "start"
        elif n["id"] not in outgoing:
            n["shape"] = "end"
    # ---- 5a. a two-way arrow links two working blocks - never a question (it routes the flow) or an end (it stops it) ----
    by_id = {n["id"]: n for n in nodes}
    bad = []
    for e in edges:
        if not e.get("bidi"):
            continue
        w = next((n for n in (by_id.get(e["from"]), by_id.get(e["to"])) if n and n["shape"] in ("decision", "end")), None)
        if w:
            issues.append({"level": "error", "code": "bidiNotAllowed", "line": e["line"], "x": w["text"]})
            bad.append(e)
    edges[:] = [e for e in edges if not any(e is b for b in bad)]

    # ---- 5b. sub-flow blocks: exits must match the sub-flow's ends ----
    blocks = [{"id": n["id"], "name": n["sub"]["name"], "shared": n["sub"]["shared"], "line": n["line"], "answers": n["sub"].get("answers") or []} for n in nodes if n.get("sub")]
    # a block's own name must be the only one in this flow (reported at the later of two named blocks)
    for i, n in enumerate(nodes):
        if not (n.get("sub") and n["sub"]["own"]):
            continue
        k = k_of(n["sub"]["own"])
        for j, m in enumerate(nodes):
            m_own = m["sub"]["own"] if m.get("sub") else ""
            if m is not n and k_of(m_own or m["text"]) == k and (j < i or not m_own):
                issues.append({"level": "warn", "code": "subOwnTaken", "line": n["line"], "x": n["sub"]["own"], "s": str(m["line"])})
                break
    info = sub_info or {}
    for b in blocks:
        si = info.get(("@" if b["shared"] else "") + norm(b["name"]))
        if not si:
            if b["shared"]:
                issues.append({"level": "error", "code": "subMissingShared", "line": b["line"], "x": b["name"], "s": best_name(b["name"], [v["name"] for v in info.values() if v.get("shared")])})
            elif section_names:
                s2 = best_name(b["name"], section_names)
                issues.append({"level": "warn" if s2 else "info", "code": "subPlain", "line": b["line"], "x": b["name"], "s": s2})
            continue
        b["target"] = si
        exits = si.get("exits") or []
        if len(exits) >= 2:
            got = [norm(a["label"]) for a in b["answers"]]
            if not b["answers"]:
                issues.append({"level": "error", "code": "subNeedsAnswers", "line": b["line"], "x": b["name"], "s": " / ".join(exits)})
            else:
                for x in exits:
                    if norm(x) not in got:
                        issues.append({"level": "error", "code": "subExitMissing", "line": b["line"], "x": b["name"], "s": x})
                for a in b["answers"]:
                    if not any(norm(x) == norm(a["label"]) for x in exits):
                        issues.append({"level": "error", "code": "subExitUnknown", "line": a["line"], "x": a["label"], "s": best_name(a["label"], exits)})
        elif any(a["label"] for a in b["answers"]):
            issues.append({"level": "error", "code": "subSingleExit", "line": b["line"], "x": b["name"], "s": exits[0] if exits else ""})
        ins = si.get("entries") or []
        for u in entry_uses:
            if u["id"] == b["id"] and not any(norm(x) == norm(u["entry"]) for x in ins):
                issues.append({"level": "error", "code": "subEntryUnknown", "line": u["line"], "x": u["entry"], "s": best_name(u["entry"], ins)})
    ends = list(dict.fromkeys(n["text"] for n in nodes if n["shape"] == "end"))

    # ---- 6. emit Mermaid ----
    SH = {"step": ("[", "]"), "start": ("([", "])"), "end": ("([", "])"), "decision": ("{", "}"), "data": ("[(", ")]"), "io": ("[/", "/]"), "sub": ("[[", "]]")}

    def decl(n: dict) -> str:
        a, b = SH.get(n["shape"], SH["step"])
        return f'{n["id"]}{a}"{label(n["text"], max(14, wrap_at - 6) if n["shape"] == "decision" else wrap_at)}"{b}'

    def note_rows(n: dict) -> str:
        if not n["notes"]:
            return ""
        if not show_notes:
            return " ✎"
        return "".join("<br/>" + NOTE_MARK + esc(x) for t in n["notes"] for x in wrap(t, wrap_at + 6))

    def ldecl(n: dict, ind: str) -> list[str]:
        if not n.get("sub"):
            a, b2 = SH.get(n["shape"], SH["step"])
            return [f'{ind}{n["id"]}{a}"{label(n["text"], max(14, wrap_at - 6) if n["shape"] == "decision" else wrap_at)}{note_rows(n)}"{b2}']
        b = next((x for x in blocks if x["id"] == n["id"]), None)
        tgt = b.get("target") if b else None
        steps = tgt.get("steps") if tgt else None
        txt = ("⊕ " if tgt else "") + n["text"]
        # a block with its own name: the name of its sub-flow in small text below
        of = "".join("<br/>" + NOTE_MARK + esc(x) for x in wrap(n["sub"]["name"], wrap_at + 6)) if n["sub"]["drawOwn"] else ""
        extra = of + ("<br/>" + esc(str(steps) + " " + (steps_word or "steps"))) if steps is not None else of
        return [f'{ind}{n["id"]}[["{label(txt, wrap_at)}{extra}{note_rows(n)}"]]']

    def comment(n: dict) -> list[str]:
        c = ["    %% sub-flow: " + (n["sub"]["raw"] if n["sub"]["own"] else ("@" if n["sub"]["shared"] else "") + n["sub"]["name"])] if n.get("sub") else []
        return c + ["    %% note: " + re.sub(r"[\r\n]+", " ", t) for t in n["notes"]]

    out, lay = [f"flowchart {d}"], [f"flowchart {d}"]
    for n in nodes:
        if not n["group"]:
            out += comment(n) + ["    " + decl(n)]; lay += ldecl(n, "    ")
    for g in groups:
        members = [n for n in nodes if n["group"] is g]
        if not members:
            continue
        out.append(f'    subgraph {g["id"]}["{esc(g["name"])}"]')
        for n in members:
            out += ["    " + c for c in comment(n)] + ["        " + decl(n)]; lay += ldecl(n, "    ")
        out.append("    end")
    fwd: dict[str, list[str]] = {}
    for e in edges:
        if not e.get("jump") and not e.get("bidi"):
            fwd.setdefault(e["from"], []).append(e["to"])

    def reaches(a: str, b: str) -> bool:
        seen, st = {a}, [a]
        while st:
            x = st.pop()
            if x == b:
                return True
            for y in fwd.get(x, []):
                if y not in seen:
                    seen.add(y); st.append(y)
        return False

    def arrow(e: dict) -> str:   # a longer arrow spans the empty levels
        g = e.get("gap") or 0
        if e.get("bidi"):
            return "<-->"
        return "-." + "." * g + "->" if e.get("jump") else "--" + "-" * g + ">"

    loops, layout, lv_edges = [], lay, []
    for e in edges:
        lab = f'|"{label(e["label"], 18)}"|' if e["label"] else ""
        line = f'    {e["from"]} {arrow(e)}{lab} {e["to"]}'
        out.append(line)
        if e.get("jump") and reaches(e["to"], e["from"]):
            loops.append({"from": e["from"], "to": e["to"], "label": e["label"] or ""})
        else:
            layout.append(line); lv_edges.append([e["from"], e["to"], e["label"] or "", e.get("gap") or 0, 2 if e.get("bidi") else 1 if e.get("jump") else 0])
    cls = {"start": [], "end": [], "decision": []}
    for n in nodes:
        if n["shape"] in cls:
            cls[n["shape"]].append(n["id"])
    tail = []
    if cls["start"]:
        tail.append("    class " + ",".join(cls["start"]) + " fcStart")
    if cls["end"]:
        tail.append("    class " + ",".join(cls["end"]) + " fcEnd")
    tail += ["    classDef fcStart stroke:#10b981,stroke-width:2px", "    classDef fcEnd stroke:#f43f5e,stroke-width:2px"]
    out += tail
    linked = [b["id"] for b in blocks if b.get("target")]
    if cls["start"]:
        layout.append("    class " + ",".join(cls["start"]) + " fcStart")
    if cls["end"]:
        layout.append("    class " + ",".join(cls["end"]) + " fcEnd")
    if linked:
        layout.append("    class " + ",".join(linked) + " fcSub")
    layout += ["    classDef fcStart stroke:#10b981,stroke-width:2px", "    classDef fcEnd stroke:#f43f5e,stroke-width:2px", "    classDef fcSub stroke:#a78bfa,stroke-width:3px"]
    # what the level layout needs: blocks (group, empty levels before), arrows, groups (lanes), comment bands
    levels = {"nodes": [[n["id"], (id_prefix + n["group"]["id"]) if n["group"] else "", n.get("minLevel") or 0] for n in nodes], "edges": lv_edges,
              "groups": [[id_prefix + g["id"], g["name"]] for g in groups if any(n["group"] is g for n in nodes)], "bands": [], "frames": {}}
    # a section written inside a branch (indented more than the chart's first level) never covers the other branches of
    # that question; one written with "section all:" covers everything up to its end, as before. Sections with the same name are one section.
    min_ind = min(L["indent"] for L in lines)

    def ex_out(b, n):
        return any(n["line"] > e["a"] and (e["z"] is None or n["line"] < e["z"]) for e in b["ex"])
    parts: dict = {}
    for b in bands:
        # started while an earlier comment that is never closed is still open: they overlap (charts written before 3.0
        # ended a comment with the next "section:" - point that out). Not when this line lies outside that comment: in a
        # sub-branch left out of it, or past the end of the branch it was opened in.
        outer = next((o for o in b["inside"] if o["end"] is None
                      and not (o["ind"] > min_ind and not o["all"] and sibling(o["at"], b["at"]))
                      and not any(b["line"] > e["a"] and (e["z"] is None or b["line"] < e["z"]) for e in o["ex"])), None)
        if outer:
            issues.append({"level": "warn", "code": "sectionOverlap", "line": b["line"], "x": outer["text"], "s": b["text"]})
        b["branch"] = b["ind"] > min_ind and not b["all"]
        # opened in a branch: up to its end (or the end of the chart), never in the other branches of that question
        ids = [n["id"] for n in nodes if n["line"] > b["line"] and (b["end"] is None or n["line"] < b["end"]) and not ex_out(b, n)
               and not (b["branch"] and sibling(b["at"], n["line"]))]
        if not ids:
            issues.append({"level": "warn", "code": "sectionEmpty", "line": b["line"], "x": b["text"]})
            continue
        parts.setdefault(norm(b["text"]), []).append({"b": b, "ids": ids})
    for ps in parts.values():
        have = {i for p in ps for i in p["ids"]}
        ids = [n["id"] for n in nodes if n["id"] in have]
        # across the whole chart (as before 3.0.1): a section outside the branches, or "section all:", with nothing left out
        if all(not p["b"]["ex"] and (p["b"]["all"] or (len(ps) == 1 and not p["b"]["branch"])) for p in ps):
            levels["bands"].append([ps[0]["b"]["text"], ids])
        else:
            # around its own blocks; the blocks written between them that are not in it are left out (holes, notches)
            ls = [n["line"] for n in nodes if n["id"] in have]
            lo, hi = min(ls), max(ls)
            levels["bands"].append([ps[0]["b"]["text"], ids, [n["id"] for n in nodes if n["id"] not in have and lo < n["line"] < hi]])
    return {"ok": not any(i["level"] == "error" for i in issues), "code": "\n".join(out), "layoutCode": "\n".join(layout), "loops": loops, "levels": levels,
            "rtl": bool(rtl), "issues": issues, "nodes": nodes, "edges": edges, "blocks": blocks, "ends": ends, "entries": entry_list, "linked": linked,
            "lineOf": {n["id"]: n["line"] for n in nodes}, "notesOf": {n["id"]: n["notes"] for n in nodes if n["notes"]},
            "stepNames": [n["text"] for n in nodes]}


def messages(result: dict) -> list[dict]:
    """Issues as plain-language English messages: [{level, line, message}]."""
    out = []
    for i in result.get("issues", []):
        if i["code"] == "empty":
            continue
        msg = MESSAGES[i["code"]].replace("{n}", str(i["line"])).replace("{x}", i.get("x", "")).replace("{s}", i.get("s", ""))
        if i.get("s") and i["code"] not in NO_SUGGEST:
            msg += MESSAGES["didYouMean"].replace("{s}", i["s"])
        out.append({"level": i["level"], "line": i["line"], "message": msg})
    return out


def summary(result: dict) -> dict:
    """What the checker understood – for agents to confirm the structure before saving."""
    names = {n["id"]: n["text"] for n in result.get("nodes", [])}
    return {
        "steps": [{"id": n["id"], "text": n["text"], "shape": n["shape"], "line": n["line"], **({"sub_flow": ("@" if n["sub"]["shared"] else "") + n["sub"]["name"]} if n.get("sub") and n["sub"]["own"] else {}), **({"notes": n["notes"]} if n.get("notes") else {}), **({"entries": n["entries"]} if n.get("entries") else {})} for n in result.get("nodes", [])],
        "arrows": [{"from": names.get(e["from"]), "to": names.get(e["to"]), "label": e["label"], "loop": bool(e.get("jump")), "both_ways": bool(e.get("bidi"))} for e in result.get("edges", [])],
        "counts": {"steps": len(result.get("nodes", [])), "arrows": len(result.get("edges", [])), "loops": len(result.get("loops", []))},
    }


def sections_of(src: str) -> tuple[list[dict], list[dict]]:
    out, issues, seen = [], [], set()
    for i, raw in enumerate(re.sub(r"\r\n?", "\n", str(src or "")).split("\n")):
        m = SECTION_RE.match(jtrim(raw))
        if not m:
            continue
        name = jtrim(m.group(1)); k = norm(name)
        if k in seen:
            issues.append({"level": "error", "code": "subDuplicate", "line": i + 1, "x": name})
        else:
            seen.add(k); out.append({"name": name, "line": i + 1})
    return out, issues


def compile_doc(src: str, dir: str = "TD", rtl: bool = False, shared: dict | None = None, depth_limit: int | None = None,
                self_name: str | None = None, steps_word: str | None = None, notes: bool | None = None) -> dict:
    """Whole document (main flow + local sub-flows) – same rules as compileDoc() in the browser."""
    sections, sec_issues = sections_of(src)
    names = [x["name"] for x in sections]
    base = {"dir": dir, "rtl": rtl, "section_names": names, "steps_word": steps_word, "notes": notes}
    pfx = lambda i: "s" + str(i + 1) + "_"
    raw = {x["name"]: compile_workflow(src, only=x["name"], id_prefix=pfx(i), **base) for i, x in enumerate(sections)}
    main_raw = compile_workflow(src, **base)
    sub_info: dict = {}
    for x in sections:
        r = raw[x["name"]]
        sub_info[norm(x["name"])] = {"name": x["name"], "shared": False, "exits": r.get("ends") or [], "entries": [e["name"] for e in r.get("entries") or []], "steps": len(r.get("nodes") or []), "line": x["line"]}
    for v in (shared or {}).values():
        if v and v.get("name"):
            sub_info["@" + norm(v["name"])] = {**v, "shared": True}
    comp = lambda name: main_raw if name is None else raw[name]
    def local_kids(name):
        return list(dict.fromkeys(sub_info[norm(b["name"])]["name"] for b in comp(name).get("blocks") or [] if not b["shared"] and norm(b["name"]) in sub_info))
    def shared_kids(name):
        return list(dict.fromkeys(sub_info["@" + norm(b["name"])]["name"] for b in comp(name).get("blocks") or [] if b["shared"] and ("@" + norm(b["name"])) in sub_info))
    issues = list(sec_issues)
    cyc: set = set()
    for x in sections:
        path = [x["name"]]
        def walk(n):
            for k in local_kids(n):
                if k == x["name"]:
                    key = "|".join(sorted(path))
                    if key not in cyc:
                        cyc.add(key); issues.append({"level": "error", "code": "subCycle", "line": x["line"], "x": x["name"], "s": " → ".join(path + [k])})
                    continue
                if k in path or len(path) > DEPTH_CEILING + 2:
                    continue
                path.append(k); walk(k); path.pop()
        walk(x["name"])
    all_comps = [None] + names
    for n in all_comps:
        for b in comp(n).get("blocks") or []:
            si = sub_info.get("@" + norm(b["name"])) if b["shared"] else None
            if si and si.get("cycle"):
                issues.append({"level": "error", "code": "subCycle", "line": b["line"], "x": b["name"],
                               "s": (self_name or "…") + " → " + si["name"] + " → … → " + (self_name or "…")})
    used: dict = {}
    st = [None]
    while st:
        n = st.pop()
        for k in local_kids(n):
            if k not in used:
                used[k] = True; st.append(k)
    for x in sections:
        if x["name"] not in used:
            issues.append({"level": "warn", "code": "subUnused", "line": x["line"], "x": x["name"]})
    memo: dict = {}
    def depth_of(n, guard):
        if n in memo:
            return memo[n]
        if n in guard or len(guard) > DEPTH_CEILING + 2:
            return 1
        guard.add(n)
        d = 1
        for k in local_kids(n):
            d = max(d, 1 + depth_of(k, guard))
        for k in shared_kids(n):
            d = max(d, 1 + ((sub_info.get("@" + norm(k)) or {}).get("depth") or 1))
        guard.discard(n); memo[n] = d
        return d
    depth = depth_of(None, set())
    limit = min(DEPTH_CEILING, max(1, depth_limit or DEPTH_DEFAULT))
    if depth > DEPTH_CEILING:
        issues.append({"level": "error", "code": "subTooDeep", "line": 1, "x": str(depth), "s": str(DEPTH_CEILING)})
    elif depth > limit:
        issues.append({"level": "info", "code": "subDepthRaised", "line": 1, "x": str(limit), "s": str(depth)})
    full = {**base, "sub_info": sub_info}
    main = compile_workflow(src, **full)
    out = {x["name"]: compile_workflow(src, only=x["name"], id_prefix=pfx(i), **full) for i, x in enumerate(sections)}
    seen, all_issues = set(), []
    for it in issues + main["issues"] + [i for x in sections for i in out[x["name"]]["issues"]]:
        if it["code"] == "empty":
            continue
        k = "\u0001".join([it["level"], it["code"], str(it["line"]), it.get("x", "") or "", it.get("s", "") or ""])
        if k not in seen:
            seen.add(k); all_issues.append(it)
    all_issues.sort(key=lambda i: i["line"])
    uses_shared = list(dict.fromkeys(b["name"] for n in all_comps for b in comp(n).get("blocks") or [] if b["shared"]))
    return {"ok": not any(i["level"] == "error" for i in all_issues), "main": main, "sections": out, "sectionList": sections, "subInfo": sub_info,
            "issues": all_issues, "uses": {"local": list(used), "shared": uses_shared}, "depth": depth, "depthLimit": limit,
            "depthNeeded": depth if limit < depth <= DEPTH_CEILING else None}
