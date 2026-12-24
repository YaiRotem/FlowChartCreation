/* =====================================================================
   Simple workflow text  →  Mermaid flowchart
   One step per line, top to bottom. Hebrew and English keywords both work.

     Receive order                 plain line          = step (connected from the line above)
     In stock?                     ends with "?"       = decision (also "if …" / "אם …")
       Yes: Ship to WMS            indented "answer:"  = branch (answer becomes the arrow label)
       No:
         Create purchase order     deeper lines        = steps inside that branch
         → Check stock             "→ / -> / go to"    = jump/loop back to an existing step
         Retry: → Check stock      "label: → step"     = the same, with "Retry" written on the arrow
         Ethernet: <-> Sensor      "<-> / ↔ step"      = two-way arrow (the path goes on); Hebrew "הלוך ושוב ל…"
     data: SQL Server              shape words         = data / input / sub / start / end
     # Warehouse                   "#"                 = group (swim lane) until next "#"
     parallel:                     "parallel:"         = indented paths below start side by side (במקביל:)
     ...                           "..." / "... 2"     = leave one (or N) level(s) empty here
     section: Ethernet from here   "section:"          = comment band over the levels below (קטע:), "section: end" closes it;
                                                       inside a branch it covers that branch only; "section all:" (קטע לרוחב:)
                                                       = across the whole chart; "section: no Name" (קטע: ללא Name) leaves the
                                                       sub-branch it is written in out of Name; sections with one name are one
     // note                       "//"                = comment
     sub: First check = Check stock                    = a sub-flow block with its own name (the go-to uses that name)
   Branches re-join at the next line with smaller indentation.
   ===================================================================== */
const Simple = (() => {
  const KW = {
    start: ['start', 'begin', 'התחלה'],
    end: ['end', 'stop', 'finish', 'סוף', 'סיום'],
    data: ['data', 'db', 'database', 'storage', 'נתונים', 'מסד', 'מסד נתונים', 'מאגר'],
    io: ['input', 'output', 'io', 'קלט', 'פלט'],
    sub: ['sub', 'subprocess', 'תת תהליך', 'תת-תהליך']
  };
  const KW_LOOKUP = new Map();
  for (const [shape, words] of Object.entries(KW)) for (const w of words) KW_LOOKUP.set(w, shape);
  const JUMP_RE =
    /^(?:→|->|=>|⟶|go\s*to\s+|goto\s+|back\s+to\s+|return\s+to\s+|jump\s+to\s+|חזור\s+ל-?|חזרה\s+ל-?|עבור\s+ל-?|מעבר\s+ל-?|לך\s+ל-?|חזרה\s+אל\s+|עבור\s+אל\s+)\s*(.+)$/i;
  const IF_RE = /^(?:if|אם)\s+(.+)$/i;
  const DIRS = ['TD', 'LR', 'RL', 'BT'];
  const BIDI_RE = /^(?:<->|<=>|↔|⟷|both\s*ways\s+(?:to\s+)?|הלוך\s+ושוב\s+ל-?|הלוך\s+ושוב\s+אל\s+)\s*(.+)$/i; // "<-> step" = a two-way arrow
  const SKIP_RE = /^(?:\.\.\.|…)(?:\s*(\d{1,2}))?$/; // "..." = one empty level, "... 3" = three
  const PAR_RE = /^(?:parallel|במקביל)\s*:\s*$/i; // "parallel:" = the indented paths below run side by side
  const BAND_RE = /^(?:section|קטע)(\s+(?:all|לרוחב))?\s*:\s*(.*)$/i; // "section: text" = comment over the levels below
  const BAND_END = ['', 'end', 'סוף', 'סיום'];
  const BAND_NO = /^(?:no|ללא)(?:\s+(.+))?$/i; // "section: no Name" = this sub-branch is not in Name

  const norm = s =>
    String(s)
      .toLowerCase()
      .replace(/[‪-‮⁦-⁩]/g, '')
      .replace(/["'״׳`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  /** Classify one line of text. */
  function classify(raw) {
    const text = raw.trim();
    const sk = text.match(SKIP_RE);
    if (sk) return { type: 'skip', n: Math.min(20, Math.max(1, sk[1] ? +sk[1] : 1)) };
    if (PAR_RE.test(text)) return { type: 'parallel' };
    const bi = text.match(BIDI_RE);
    if (bi) return { type: 'bidi', target: bi[1].trim() };
    const j = text.match(JUMP_RE);
    if (j) return { type: 'jump', target: j[1].trim() };
    // "Back: → Do B" / "חזור: -> תעשה B" in a sequence = a go-to from the step before, with "Back" as the arrow's text
    const lj = text.match(/^([^:]{1,40}):\s*(.+)$/);
    if (lj && !KW_LOOKUP.has(norm(lj[1])) && !NOTE_RE.test(text) && !ENTRY_RE.test(text)) {
      const bb = lj[2].trim().match(BIDI_RE);
      if (bb) return { type: 'bidi', target: bb[1].trim(), label: lj[1].trim() };
      const jj = lj[2].trim().match(JUMP_RE);
      if (jj) return { type: 'jump', target: jj[1].trim(), label: lj[1].trim() };
    }
    const kwAlone = KW_LOOKUP.get(norm(text).replace(/[.!:]$/, ''));
    if (kwAlone === 'end') return { type: 'node', shape: 'end', text: text.replace(/^[a-z]/, c => c.toUpperCase()) };
    const m = text.match(/^([^:]{1,24}):\s*(.*)$/);
    if (m) {
      const shape = KW_LOOKUP.get(norm(m[1]));
      if (shape) {
        const body = m[2].trim();
        if (shape === 'end' && !body) return { type: 'node', shape: 'end', text: m[1].trim() };
        if (body) return { type: 'node', shape, text: body, explicit: true };
      }
    }
    const iff = text.match(IF_RE);
    if (iff) return { type: 'decision', text: iff[1].trim().replace(/\?*$/, '?') };
    if (/[?？]\s*$/.test(text)) return { type: 'decision', text };
    return { type: 'node', shape: 'step', text };
  }

  /** Branch line under a decision: "Yes: …", "כן:", "Approved – …"? → only "label:" form. */
  function branchLabel(text) {
    const m = text.match(/^([^:]{1,40}):\s*(.*)$/);
    if (!m) return null;
    if (KW_LOOKUP.has(norm(m[1]))) return null; // "data: X" is a node, not an answer
    if (JUMP_RE.test(text) || BIDI_RE.test(text)) return null;
    return { label: m[1].trim(), rest: m[2].trim() };
  }

  const SECTION_RE = /^==\s*(.+?)\s*==$/;
  const NOTE_RE = /^(?:note|notes|הערה|הערות)\s*:\s*(.*)$/i; // "note: …" under a block = a description line inside it
  const ENTRY_RE = /^(?:in|entry|כניסה)\s*:\s*(.+)$/i; // "in: Name" before a step = a named way into this (sub-)flow
  // "sub: First check = Check stock": this use of the sub-flow has its own name. "=" as part of >=, <=, ==, => is ordinary
  // text, and a text that starts with @ is always the name of a shared chart.
  const OWN_RE = /^([^@=][^=]*?)\s*=\s*([^=>\s].*)$/;
  /** The text after "sub:" → { name, shared, own, raw }; own = this block's own name ('' = it is called like its sub-flow). */
  function subRef(raw, secKeys) {
    const at = s => ({ name: s.replace(/^@\s*/, '').trim(), shared: /^@/.test(s) });
    const m = !secKeys.has(norm(raw)) && raw.match(OWN_RE);
    if (!m || /[<>!:]$/.test(m[1]) || !norm(m[1]) || !norm(m[2].replace(/^@\s*/, '')))
      return { ...at(raw), own: '', raw };
    return { ...at(m[2].trim()), own: m[1].trim(), raw };
  }
  const NOTE_MARK = '\u2063'; // invisible mark at the start of each note row (the app styles those rows)
  function bestName(x, names) {
    let best = '',
      bs = 0.35;
    for (const n of names || []) {
      const s = similarity(n, x);
      if (s > bs) {
        bs = s;
        best = n;
      }
    }
    return best;
  }
  function similarity(a, b) {
    // Dice coefficient on bigrams
    a = norm(a);
    b = norm(b);
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return 0;
    const bg = s => {
      const m = new Map();
      for (let i = 0; i < s.length - 1; i++) {
        const k = s.slice(i, i + 2);
        m.set(k, (m.get(k) || 0) + 1);
      }
      return m;
    };
    const A = bg(a),
      B = bg(b);
    let inter = 0;
    for (const [k, v] of A) inter += Math.min(v, B.get(k) || 0);
    return (2 * inter) / (a.length + b.length - 2);
  }

  /** Wrap long labels into lines of ~maxLen characters (word boundaries). */
  function wrap(text, maxLen = 26) {
    const words = text.split(/\s+/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      if (cur && (cur + ' ' + w).length > maxLen) {
        lines.push(cur);
        cur = w;
      } else cur = cur ? cur + ' ' + w : w;
    }
    if (cur) lines.push(cur);
    return lines;
  }
  const esc = s => String(s).replace(/#/g, '#35;').replace(/"/g, '#quot;').replace(/</g, '#lt;').replace(/>/g, '#gt;');
  const label = (s, maxLen) => wrap(s, maxLen).map(esc).join('<br/>');

  function compile(src, opts = {}) {
    let dir = DIRS.includes(opts.dir) ? opts.dir : 'TD';
    // Right-to-left documents (Hebrew): a left-to-right flow runs right-to-left, and answers are laid out right-to-left
    if (opts.rtl && dir === 'LR') dir = 'RL';
    const wrapAt = opts.wrapAt || 26;
    const issues = [];
    const nodes = [],
      edges = [],
      jumps = [],
      groups = [],
      bands = [];
    let groupOfLine = null;
    const events = [], // section lines and block lines in writing order (sections are read after the blocks are built)
      spans = []; // the branches of every question / tree / parallel: { d: its key, a: first line, z: line after it }
    // two lines in different branches of one question (or tree, parallel): a section opened in one branch never takes
    // blocks of the other
    const sibling = (x, y) =>
      spans.some(
        s => s.a <= x && x < s.z && !(s.a <= y && y < s.z) && spans.some(t => t.d === s.d && t.a <= y && y < t.z)
      );
    /** Read the section lines: bands (opened / ended), "section: no …" exclusions, warnings (put first, where they were
     *  found before 3.0.1). */
    function readBands() {
      const issues = [],
        openBands = [], // comment bands still open (several may overlap)
        excls = []; // "section: no …": { band, a: its line, ind: its indentation, z: the line that ends the sub-branch }
      let lastNo = null; // the "section: no …" line just above (a section opened right after it replaces that one there)
      for (const ev of events) {
        const { no, ind } = ev,
          at = ev.at == null ? Infinity : ev.at;
        if (ev.line) {
          // a line with less indentation ends the sub-branch of a "section: no", and a section that took another
          // one's place
          lastNo = null;
          for (const ex of excls) if (ex.z == null && ind < ex.ind) ex.z = no;
          for (let k = openBands.length - 1; k >= 0; k--)
            if (openBands[k].auto != null && ind < openBands[k].auto) {
              openBands[k].end = no;
              openBands.splice(k, 1);
            }
          continue;
        }
        const body = ev.body,
          all = ev.all,
          no1 = lastNo;
        lastNo = null;
        const byName = /^(?:end|סוף|סיום)\s+(.+)$/i.exec(body);
        const byNo = !all && BAND_NO.exec(body);
        if (byNo) {
          // "section: no Name" (or "section: no" = the one opened last): from here to the end of this sub-branch, not in
          // Name. Only a section that is still open (and not one of another branch) counts, and only by its exact name;
          // otherwise the line opens a section with that whole text, as before 3.0.1 ("No signal", "ללא רשת")
          const live = openBands.filter(b => b.all || !sibling(b.at, at)),
            name = (byNo[1] || '').trim(),
            k = name ? live.map(b => norm(b.text)).lastIndexOf(norm(name)) : live.length - 1;
          if (k >= 0) {
            const ex = { band: live[k], a: no, ind, z: null };
            live[k].ex.push(ex);
            excls.push(ex);
            lastNo = ex;
            continue;
          }
          // nothing open here – or the section named is open but was opened in another branch of this question, so this
          // branch is not in it anyway
          if (!name || openBands.some(b => norm(b.text) === norm(name))) {
            issues.push({ level: 'warn', code: 'sectionNoOpen', line: no });
            continue;
          }
          const sug = bestName(
            name,
            live.map(b => b.text)
          );
          // a near miss of an open section's name: a section of its own, with a "did you mean section: no …"
          if (sug) issues.push({ level: 'warn', code: 'sectionNoNotFound', line: no, x: name, s: sug });
        }
        if (BAND_END.includes(norm(body))) {
          // "section: end" closes the comment opened last
          if (openBands.length) openBands.pop().end = no;
          else issues.push({ level: 'warn', code: 'sectionNoStart', line: no });
          continue;
        }
        if (byName) {
          // "section: end Name" closes that comment; a near miss gets a "did you mean"
          const name = byName[1].trim(),
            k = openBands.map(b => norm(b.text)).lastIndexOf(norm(name));
          if (k >= 0) {
            openBands[k].end = no;
            openBands.splice(k, 1);
            continue;
          }
          const sug = bestName(
            name,
            openBands.map(b => b.text)
          );
          if (sug || bands.some(b => norm(b.text) === norm(name))) {
            issues.push({ level: 'warn', code: 'sectionEndNotFound', line: no, x: name, s: sug });
            continue;
          }
        }
        // a new comment; those already open stay open, so comments can overlap or sit one inside another. Right after
        // "section: no X" it takes X's place in that sub-branch and ends by itself where the sub-branch ends.
        const band = {
          text: body,
          line: no,
          at,
          end: null,
          inside: openBands.slice(),
          ind,
          all,
          ex: [],
          auto: no1 ? no1.ind : null
        };
        openBands.push(band);
        bands.push(band);
      }
      return issues;
    }

    // ---- 1. tokenize ----
    const lines = [];
    const only = opts.only || null,
      prefix = opts.idPrefix || ''; // only = sub-flow section to compile (null = main flow)
    let section = null;
    String(src || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .forEach((raw, i) => {
        const no = i + 1;
        const expanded = raw.replace(/\t/g, '    ');
        const text = expanded.trim();
        const sh = SECTION_RE.exec(text);
        if (sh) {
          section = sh[1].trim();
          groupOfLine = null;
          return;
        }
        if (section !== only) return;
        if (!text || text.startsWith('//')) return;
        const ind = expanded.length - expanded.trimStart().length;
        const bm = text.match(BAND_RE);
        if (bm) {
          // section lines are read after the blocks are built (see readBands): which branch a line is in decides
          events.push({ no, ind, body: bm[2].trim(), all: !!bm[1] });
          return;
        }
        if (/^#/.test(text)) {
          const name = text.replace(/^#+\s*/, '').trim();
          if (name) {
            groupOfLine = { id: 'g' + (groups.length + 1), name, line: no };
            groups.push(groupOfLine);
          } else groupOfLine = null;
          return;
        }
        // a section line counts as part of the branch of the block line that follows it
        for (let k = events.length - 1; k >= 0 && !events[k].line && events[k].at == null; k--) events[k].at = no;
        events.push({ no, ind, line: true });
        lines.push({ no, indent: ind, text, group: groupOfLine });
      });
    // notes belong to the nearest line above with less indentation; entries to the next line at the same indentation
    {
      const kept = [];
      let pend = [];
      for (const L of lines) {
        const nm = L.text.match(NOTE_RE);
        if (nm) {
          let owner = null;
          for (let q = kept.length - 1; q >= 0; q--)
            if (kept[q].indent < L.indent) {
              owner = kept[q];
              break;
            }
          const t = nm[1].trim();
          if (owner && t) (owner.notes = owner.notes || []).push({ text: t, line: L.no });
          else issues.push({ level: 'warn', code: 'noteNoBlock', line: L.no, x: t });
          continue;
        }
        const em = L.text.match(ENTRY_RE),
          prev = kept[kept.length - 1];
        if (em && (!prev || L.indent <= prev.indent)) {
          pend.push({ name: em[1].trim(), line: L.no, indent: L.indent });
          continue;
        }
        for (const pe of pend) {
          if (pe.indent === L.indent) (L.entries = L.entries || []).push(pe);
          else issues.push({ level: 'warn', code: 'entryNoStep', line: pe.line, x: pe.name });
        }
        pend = [];
        kept.push(L);
      }
      for (const pe of pend) issues.push({ level: 'warn', code: 'entryNoStep', line: pe.line, x: pe.name });
      lines.length = 0;
      lines.push(...kept);
    }
    if (!lines.length) issues.unshift(...readBands());
    if (!lines.length)
      return {
        ok: false,
        empty: true,
        entries: [],
        notesOf: {},
        code: '',
        layoutCode: '',
        loops: [],
        levels: { nodes: [], edges: [], groups: [], bands: [], frames: {} },
        issues: [...issues, { level: 'info', code: 'empty', line: 0 }],
        nodes,
        edges,
        blocks: [],
        ends: [],
        lineOf: {},
        stepNames: []
      };

    // ---- 2. parse (indentation tree) ----
    const childEnd = (i, to) => {
      let j = i + 1;
      while (j < to && lines[j].indent > lines[i].indent) j++;
      return j;
    };
    function makeItems(text, L, cFrom, cTo, own = true) {
      const c = classify(text);
      if (c.type === 'skip') return [{ ...c, line: L.no }, ...(cFrom < cTo ? parseSeq(cFrom, cTo) : [])];
      if (c.type === 'parallel') {
        if (cFrom >= cTo) {
          issues.push({ level: 'warn', code: 'parallelEmpty', line: L.no });
          return [];
        }
        return [{ ...c, line: L.no, group: L.group, L, branches: parseTree(cFrom, cTo) }];
      }
      if (c.type === 'decision')
        return [{ ...c, line: L.no, group: L.group, L, branches: parseBranches(cFrom, cTo, L) }];
      // a sub-flow block with indented "answer:" lines = one branch per exit of the sub-flow
      if (
        c.type === 'node' &&
        c.shape === 'sub' &&
        cFrom < cTo &&
        lines.slice(cFrom, cTo).some(x => x.indent === lines[cFrom].indent && branchLabel(x.text))
      )
        return [{ ...c, line: L.no, group: L.group, L, branches: parseBranches(cFrom, cTo, L) }];
      const item = { ...c, line: L.no, group: L.group, L };
      // a step written on its own line with several indented lines under it = branches (a tree); they rejoin like answers
      if (own && c.type === 'node' && c.shape !== 'end' && cFrom < cTo) {
        const kids = lines.slice(cFrom, cTo).filter(x => x.indent === lines[cFrom].indent);
        if (kids.length > 1 || branchLabel(lines[cFrom].text))
          return [{ ...item, tree: true, branches: parseTree(cFrom, cTo) }];
      }
      return cFrom < cTo ? [item, ...parseSeq(cFrom, cTo)] : [item];
    }
    // the lines a branch takes: from its first line to the next branch (or the line after the question's branches)
    const lineAt = k => (k < lines.length ? lines[k].no : Infinity);
    function parseTree(from, to) {
      const out = [];
      let i = from;
      while (i < to) {
        const L = lines[i],
          j = childEnd(i, to),
          b = branchLabel(L.text);
        if (b)
          out.push({
            label: b.label,
            line: L.no,
            a: L.no,
            z: lineAt(j),
            items: b.rest ? makeItems(b.rest, L, i + 1, j, false) : parseSeq(i + 1, j)
          });
        else out.push({ label: '', line: L.no, a: L.no, z: lineAt(j), items: makeItems(L.text, L, i + 1, j) });
        i = j;
      }
      return out;
    }
    function parseSeq(from, to) {
      const out = [];
      let i = from;
      while (i < to) {
        const j = childEnd(i, to);
        out.push(...makeItems(lines[i].text, lines[i], i + 1, j));
        i = j;
      }
      return out;
    }
    function parseBranches(from, to, decLine) {
      const out = [];
      let i = from;
      while (i < to) {
        const L = lines[i],
          j = childEnd(i, to),
          b = branchLabel(L.text);
        if (b)
          out.push({
            label: b.label,
            line: L.no,
            a: L.no,
            z: lineAt(j),
            items: b.rest ? makeItems(b.rest, L, i + 1, j, false) : parseSeq(i + 1, j)
          });
        else {
          const items = makeItems(L.text, L, i + 1, j),
            last = out[out.length - 1];
          if (last && last.unlabeled) {
            last.items.push(...items);
            last.z = lineAt(j);
          } else out.push({ label: '', unlabeled: true, line: L.no, a: L.no, z: lineAt(j), items });
        }
        i = j;
      }
      if (!out.length) issues.push({ level: 'warn', code: 'noBranches', line: decLine.no, x: decLine.text });
      return out;
    }
    const tree = parseSeq(0, lines.length);

    // ---- 3. build graph ----
    let nid = 0;
    const entryList = [];
    const secKeys = new Set((opts.sectionNames || sectionsOf(src).list.map(x => x.name)).map(norm));
    const addNode = (it, shape) => {
      const n = {
        id: prefix + 'n' + ++nid,
        text: it.text,
        shape,
        line: it.line,
        group: it.group,
        notes: [],
        entries: [],
        minLevel: it._gap || 0,
        parStart: !!it._par
      };
      if (it.L) {
        it.L._used = true;
        n.notes = (it.L.notes || []).map(x => x.text);
        n.entries = (it.L.entries || []).map(x => x.name);
        for (const pe of it.L.entries || []) {
          if (entryList.some(e => norm(e.name) === norm(pe.name)))
            issues.push({ level: 'error', code: 'entryDuplicate', line: pe.line, x: pe.name });
          else entryList.push({ name: pe.name, id: n.id, line: pe.line });
        }
      }
      if (shape === 'sub') {
        n.sub = subRef(it.text.trim(), secKeys);
        // a name for a sub-flow that does not exist (yet): show the line as written
        n.sub.drawOwn = !!n.sub.own && (n.sub.shared || secKeys.has(norm(n.sub.name)));
        n.text = n.sub.drawOwn ? n.sub.own : n.sub.own ? n.sub.raw : n.sub.name;
      }
      nodes.push(n);
      return n;
    };
    const connect = (entries, to) =>
      entries.forEach(e => edges.push({ from: e.from, to, label: e.label || '', gap: e.gap || 0 }));
    function build(items, entries, par) {
      let gap0 = 0; // empty levels asked for before the first block of a path that has no arrow coming in
      for (const it of items) {
        if (it.type === 'skip') {
          if (entries.length) entries = entries.map(e => ({ ...e, gap: (e.gap || 0) + it.n }));
          else gap0 += it.n;
          continue;
        }
        if (!entries.length && (gap0 || par)) {
          it._gap = gap0;
          it._par = !!par;
          it._first = it._first || !!par;
          gap0 = 0;
          par = false;
        }
        if (it.type === 'bidi') {
          jumps.push({
            bidi: true,
            entries: entries.map(e => ({ ...e, label: it.label || e.label || '' })),
            target: it.target,
            line: it.line
          });
          continue;
        } // two-way: the path goes on
        if (it.type === 'jump') {
          jumps.push({
            entries: it.label
              ? entries.map(e => ({ ...e, label: e.label ? e.label + ' · ' + it.label : it.label }))
              : entries.slice(),
            target: it.target,
            line: it.line
          });
          entries = [];
          continue;
        }
        if (it.type === 'parallel') {
          const exits = [];
          for (const br of it.branches) spans.push({ d: 'p' + it.line, a: br.a, z: br.z });
          for (const br of opts.rtl ? it.branches.slice().reverse() : it.branches) {
            const ins = entries.map(e => ({ ...e, label: br.label || e.label || '' }));
            if (!br.items.length) exits.push(...ins);
            else exits.push(...build(br.items, ins, !entries.length));
          }
          entries = exits;
          continue;
        }
        if (!entries.length && nodes.length && !it._first && !(it.L && it.L.entries && it.L.entries.length)) {
          // A step after a jump / end has no incoming arrow – allowed (separate path), but tell the user.
          issues.push({ level: 'info', code: 'unreachable', line: it.line, x: it.text });
        }
        if (it.type === 'decision' || it.branches) {
          const d = addNode(it, it.type === 'decision' ? 'decision' : it.shape);
          connect(entries, d.id);
          if (d.sub) d.sub.answers = it.tree ? [] : it.branches.map(b => ({ label: b.label, line: b.line }));
          const exits = [];
          if (!it.branches.length) exits.push({ from: d.id });
          let sideOnly = false;
          for (const br of it.branches) spans.push({ d: d.id, a: br.a, z: br.z });
          for (const br of opts.rtl ? it.branches.slice().reverse() : it.branches) {
            if (br.items.length && br.items.every(x => x.type === 'bidi')) {
              build(br.items, [{ from: d.id, label: br.label }]);
              sideOnly = true;
              continue;
            } // two-way lines (under a step, or as an answer) are side links, not paths onwards
            if (!br.items.length) exits.push({ from: d.id, label: br.label });
            else exits.push(...build(br.items, [{ from: d.id, label: br.label }]));
          }
          if (sideOnly && !exits.length) exits.push({ from: d.id });
          entries = exits;
          continue;
        }
        const n = addNode(it, it.shape);
        connect(entries, n.id);
        entries = it.shape === 'end' ? [] : [{ from: n.id }];
      }
      return entries;
    }
    if (tree[0]) tree[0]._first = true;
    build(tree, []);
    issues.unshift(...readBands());
    for (const L of lines)
      if (!L._used) {
        if (L.notes) issues.push({ level: 'warn', code: 'noteNoBlock', line: L.notes[0].line, x: L.notes[0].text });
        if (L.entries)
          L.entries.forEach(pe => issues.push({ level: 'warn', code: 'entryNoStep', line: pe.line, x: pe.name }));
      }

    // ---- 4. resolve jumps ----
    const entryUses = [],
      gotos = []; // which block every go-to line reached (renaming a block updates these lines)
    const keyOf = s => norm(s).replace(/[?.!]$/, '');
    /** Sub-flow blocks a go-to can mean by name: the block's own name first, then the name of its sub-flow. */
    const subHits = k => {
      const own = nodes.filter(n => n.sub && keyOf(n.sub.own || n.sub.name) === k);
      return own.length ? own : nodes.filter(n => n.sub && keyOf(n.sub.name) === k);
    };
    const ambiguous = (hits, line) => {
      if (hits.length > 1)
        issues.push({
          level: 'warn',
          code: 'jumpAmbiguous',
          line,
          x: hits[0].sub.own || hits[0].sub.name,
          s: String(hits[0].line)
        });
    };
    for (const jmp of jumps) {
      const ej = !jmp.bidi && jmp.target.match(/^(.+?)\s*:\s*(.+)$/);
      if (ej) {
        const hits = subHits(keyOf(ej[1].replace(/^@\s*/, ''))),
          blk = hits[0];
        if (blk) {
          const en = ej[2].trim();
          if (!jmp.entries.length) issues.push({ level: 'warn', code: 'jumpNoSource', line: jmp.line, x: jmp.target });
          ambiguous(hits, jmp.line);
          gotos.push({ id: blk.id, line: jmp.line, target: jmp.target, entry: en });
          entryUses.push({ id: blk.id, entry: en, line: jmp.line });
          jmp.entries.forEach(e =>
            edges.push({
              from: e.from,
              to: blk.id,
              label: e.label ? e.label + ' · ' + en : en,
              jump: true,
              entry: en,
              gap: e.gap || 0
            })
          );
          continue;
        }
      }
      const t = keyOf(jmp.target);
      const cands = nodes.map(n => ({ n, k: keyOf(n.text) }));
      const subs = subHits(keyOf(jmp.target.replace(/^@\s*/, '')));
      let hit =
        cands.find(c => c.k === t) ||
        cands.find(c => c.n === subs[0]) ||
        cands.find(c => c.k.startsWith(t) && t.length >= 3) ||
        cands.find(c => c.k.includes(t) && t.length >= 4);
      if (!hit) {
        const best = cands.map(c => ({ c, s: similarity(c.k, t) })).sort((a, b) => b.s - a.s)[0];
        issues.push({
          level: 'error',
          code: jmp.bidi ? 'bidiNotFound' : 'jumpNotFound',
          line: jmp.line,
          x: jmp.target,
          s: best && best.s > 0.35 ? best.c.n.text : ''
        });
        continue;
      }
      if (hit.n === subs[0]) ambiguous(subs, jmp.line);
      gotos.push({ id: hit.n.id, line: jmp.line, target: jmp.target });
      if (!jmp.entries.length)
        issues.push({ level: 'warn', code: jmp.bidi ? 'bidiNoSource' : 'jumpNoSource', line: jmp.line, x: jmp.target });
      if (jmp.bidi)
        jmp.entries.forEach(e => {
          if (e.from !== hit.n.id)
            edges.push({ from: e.from, to: hit.n.id, label: e.label || '', bidi: true, line: jmp.line });
        });
      else
        jmp.entries.forEach(e =>
          edges.push({ from: e.from, to: hit.n.id, label: e.label || '', jump: true, gap: e.gap || 0 })
        );
    }

    // a step reached only by "go to" arrows (e.g. a sub-flow entered through its entries) is not unreachable after all
    {
      const hasIn = new Set(edges.map(e => e.to));
      for (let k = issues.length - 1; k >= 0; k--) {
        const it = issues[k];
        if (it.code === 'unreachable' && nodes.some(n => n.line === it.line && hasIn.has(n.id))) issues.splice(k, 1);
      }
    }
    // ---- 5. automatic start / end ovals ----
    const outgoing = new Set(edges.flatMap(e => (e.bidi ? [e.from, e.to] : [e.from]))),
      incoming = new Set(edges.map(e => e.to)); // a two-way arrow counts at both ends
    nodes.forEach((n, i) => {
      if (n.shape !== 'step') return;
      if (i === 0 || n.parStart) n.shape = 'start';
      else if (!outgoing.has(n.id)) n.shape = 'end';
    });
    // ---- 5a. a two-way arrow links two working blocks – never a question (it routes the flow) or an end (it stops it) ----
    {
      const byId = new Map(nodes.map(n => [n.id, n])),
        bad = [];
      edges.forEach(e => {
        if (!e.bidi) return;
        const w = [byId.get(e.from), byId.get(e.to)].find(n => n && (n.shape === 'decision' || n.shape === 'end'));
        if (w) {
          issues.push({ level: 'error', code: 'bidiNotAllowed', line: e.line, x: w.text });
          bad.push(e);
        }
      });
      for (const e of bad) edges.splice(edges.indexOf(e), 1);
    }

    // ---- 5b. sub-flow blocks: exits must match the sub-flow's ends ----
    const blocks = nodes
      .filter(n => n.sub)
      .map(n => ({
        id: n.id,
        name: n.sub.name,
        shared: n.sub.shared,
        own: n.sub.own,
        raw: n.sub.raw,
        line: n.line,
        answers: n.sub.answers || []
      }));
    // a block's own name must be the only one in this flow (reported at the later of two named blocks)
    nodes.forEach((n, i) => {
      if (!n.sub || !n.sub.own) return;
      const k = keyOf(n.sub.own);
      const other = nodes.find(
        (m, j) => m !== n && keyOf((m.sub && m.sub.own) || m.text) === k && (j < i || !(m.sub && m.sub.own))
      );
      if (other) issues.push({ level: 'warn', code: 'subOwnTaken', line: n.line, x: n.sub.own, s: String(other.line) });
    });
    const info = opts.subInfo || {};
    for (const b of blocks) {
      const key = (b.shared ? '@' : '') + norm(b.name),
        si = info[key];
      if (!si) {
        if (b.shared)
          issues.push({
            level: 'error',
            code: 'subMissingShared',
            line: b.line,
            x: b.name,
            s: bestName(
              b.name,
              Object.values(info)
                .filter(v => v.shared)
                .map(v => v.name)
            )
          });
        else if (opts.sectionNames && opts.sectionNames.length) {
          const s2 = bestName(b.name, opts.sectionNames);
          issues.push({ level: s2 ? 'warn' : 'info', code: 'subPlain', line: b.line, x: b.name, s: s2 });
        }
        continue;
      }
      b.target = si;
      const exits = si.exits || [];
      if (exits.length >= 2) {
        const got = b.answers.map(a => norm(a.label));
        if (!b.answers.length)
          issues.push({ level: 'error', code: 'subNeedsAnswers', line: b.line, x: b.name, s: exits.join(' / ') });
        else {
          exits.forEach(x => {
            if (!got.includes(norm(x)))
              issues.push({ level: 'error', code: 'subExitMissing', line: b.line, x: b.name, s: x });
          });
          b.answers.forEach(a => {
            if (!exits.some(x => norm(x) === norm(a.label)))
              issues.push({
                level: 'error',
                code: 'subExitUnknown',
                line: a.line,
                x: a.label,
                s: bestName(a.label, exits)
              });
          });
        }
      } else if (b.answers.some(a => a.label))
        issues.push({ level: 'error', code: 'subSingleExit', line: b.line, x: b.name, s: exits[0] || '' });
      const ins = si.entries || [];
      for (const u of entryUses.filter(u => u.id === b.id))
        if (!ins.some(x => norm(x) === norm(u.entry)))
          issues.push({ level: 'error', code: 'subEntryUnknown', line: u.line, x: u.entry, s: bestName(u.entry, ins) });
    }
    const ends = [...new Set(nodes.filter(n => n.shape === 'end').map(n => n.text))];

    // ---- 6. emit Mermaid ----
    const SH = {
      step: ['[', ']'],
      start: ['([', '])'],
      end: ['([', '])'],
      decision: ['{', '}'],
      data: ['[(', ')]'],
      io: ['[/', '/]'],
      sub: ['[[', ']]']
    };
    const decl = n => {
      const [a, b] = SH[n.shape] || SH.step;
      return `${n.id}${a}"${label(n.text, n.shape === 'decision' ? Math.max(14, wrapAt - 6) : wrapAt)}"${b}`;
    };
    const showNotes = opts.notes !== false;
    // notes in the drawn layout: extra rows (marked, drawn smaller by the app), or a ✎ mark when notes are hidden
    const noteRows = n =>
      !n.notes.length
        ? ''
        : showNotes
          ? n.notes
              .map(t =>
                wrap(t, wrapAt + 6)
                  .map(x => '<br/>' + NOTE_MARK + esc(x))
                  .join('')
              )
              .join('')
          : ' ✎';
    const ldeclPlain = n => {
      const [a, b] = SH[n.shape] || SH.step;
      return `${n.id}${a}"${label(n.text, n.shape === 'decision' ? Math.max(14, wrapAt - 6) : wrapAt)}${noteRows(n)}"${b}`;
    };
    // layout (what the app draws): sub-flow blocks show ⊕ and their size; expanded blocks become a frame with the sub-flow inside
    const expand = opts.expand || {};
    const ldecl = (n, ind) => {
      if (!n.sub) return [ind + ldeclPlain(n)];
      const b = blocks.find(x => x.id === n.id),
        sub = expand[n.id];
      if (sub && sub.nodes && sub.nodes.length) {
        const inner = sub.layoutCode
          .split('\n')
          .slice(1)
          .filter(l => !/^\s*(class|classDef)\s/.test(l))
          .map(l => ind + '    ' + l.trim());
        return [`${ind}subgraph ${n.id}["${esc('⊖ ' + n.text)}"]`, ...inner, `${ind}end`];
      }
      const steps = b && b.target ? b.target.steps : null;
      const txt = (b && b.target ? '⊕ ' : '') + n.text;
      // a block with its own name: the name of its sub-flow in small text below
      const of = n.sub.drawOwn
        ? wrap(n.sub.name, wrapAt + 6)
            .map(x => '<br/>' + NOTE_MARK + esc(x))
            .join('')
        : '';
      return [
        `${ind}${n.id}[["${label(txt, wrapAt)}${of}${steps != null ? '<br/>' + esc(String(steps) + ' ' + (opts.stepsWord || 'steps')) : ''}${noteRows(n)}"]]`
      ];
    };
    const out = [`flowchart ${dir}`],
      lay = [`flowchart ${dir}`];
    const comment = n => [
      ...(n.sub ? [`    %% sub-flow: ${n.sub.own ? n.sub.raw : (n.sub.shared ? '@' : '') + n.sub.name}`] : []),
      ...n.notes.map(t => `    %% note: ${t.replace(/[\r\n]+/g, ' ')}`)
    ];
    nodes
      .filter(n => !n.group)
      .forEach(n => {
        out.push(...comment(n), '    ' + decl(n));
        lay.push(...ldecl(n, '    '));
      });
    for (const g of groups) {
      const members = nodes.filter(n => n.group === g);
      if (!members.length) continue;
      out.push(`    subgraph ${g.id}["${esc(g.name)}"]`);
      members.forEach(n => {
        out.push(...comment(n).map(c => '    ' + c), '        ' + decl(n));
        lay.push(...ldecl(n, '    '));
      });
      out.push('    end');
    }
    // Loops ("go back" arrows that point upstream) are kept in the Mermaid code for anyone who copies it,
    // but left out of the layout the app renders – Arrows draws them along their own lanes afterwards.
    const fwd = new Map();
    edges
      .filter(e => !e.jump && !e.bidi)
      .forEach(e => {
        if (!fwd.has(e.from)) fwd.set(e.from, []);
        fwd.get(e.from).push(e.to);
      });
    const reaches = (a, b) => {
      const seen = new Set([a]),
        st = [a];
      while (st.length) {
        const x = st.pop();
        if (x === b) return true;
        for (const y of fwd.get(x) || [])
          if (!seen.has(y)) {
            seen.add(y);
            st.push(y);
          }
      }
      return false;
    };
    const loops = [],
      layout = lay;
    // expanded blocks: arrows into the block go to the sub-flow's first step; arrows out of it leave from the matching end
    const into = (id, entry) => {
      const sub = expand[id];
      if (!(sub && sub.nodes && sub.nodes.length)) return id;
      const hit = entry && (sub.entries || []).find(x => norm(x.name) === norm(entry));
      return hit ? hit.id : sub.nodes[0].id;
    };
    const outOf = (id, lab) => {
      const sub = expand[id];
      if (!(sub && sub.nodes && sub.nodes.length)) return [{ from: id, label: lab }];
      const endsN = sub.nodes.filter(n => n.shape === 'end'),
        hit = lab ? endsN.filter(n => norm(n.text) === norm(lab)) : endsN;
      return (hit.length ? hit : endsN).map(n => ({ from: n.id, label: '' }));
    };
    const arrow = e =>
      e.bidi ? '<-->' : e.jump ? '-.' + '.'.repeat(e.gap || 0) + '->' : '--' + '-'.repeat(e.gap || 0) + '>'; // a longer arrow spans the empty levels
    const lvEdges = [];
    for (const e of edges) {
      const line = `    ${e.from} ${arrow(e)}${e.label ? `|"${label(e.label, 18)}"|` : ''} ${e.to}`;
      out.push(line);
      const loop = e.jump && reaches(e.to, e.from);
      for (const src of outOf(e.from, e.label)) {
        const L = {
          from: src.from,
          to: into(e.to, e.entry),
          label:
            src.label === '' && expand[e.from] && expand[e.from].nodes && expand[e.from].nodes.length
              ? ''
              : e.label || ''
        };
        if (loop) loops.push({ ...L, line: e.line });
        else {
          layout.push(`    ${L.from} ${arrow(e)}${L.label ? `|"${label(L.label, 18)}"|` : ''} ${L.to}`);
          lvEdges.push([L.from, L.to, L.label, e.gap || 0, e.bidi ? 2 : e.jump ? 1 : 0]);
        }
      }
    }
    for (const id of Object.keys(expand)) {
      const sub = expand[id];
      if (sub && sub.loops) loops.push(...sub.loops);
    }
    const cls = { start: [], end: [], decision: [] };
    nodes.forEach(n => cls[n.shape] && cls[n.shape].push(n.id));
    const tail = [];
    if (cls.start.length) tail.push('    class ' + cls.start.join(',') + ' fcStart');
    if (cls.end.length) tail.push('    class ' + cls.end.join(',') + ' fcEnd');
    tail.push(
      '    classDef fcStart stroke:#10b981,stroke-width:2px',
      '    classDef fcEnd stroke:#f43f5e,stroke-width:2px'
    );
    out.push(...tail);
    // layout also colours the sub-flow's own start/end inside expanded frames, and marks linked blocks
    const lcls = { start: cls.start.slice(), end: cls.end.slice() };
    for (const id of Object.keys(expand)) {
      const sub = expand[id];
      if (sub && sub.nodes)
        sub.nodes.forEach(n => {
          if (n.shape === 'start') lcls.start.push(n.id);
          if (n.shape === 'end') lcls.end.push(n.id);
        });
    }
    const linked = blocks
      .filter(b => b.target && !(expand[b.id] && expand[b.id].nodes && expand[b.id].nodes.length))
      .map(b => b.id);
    for (const id of Object.keys(expand)) {
      const sub = expand[id];
      if (sub && sub.linked) linked.push(...sub.linked);
    }
    if (lcls.start.length) layout.push('    class ' + lcls.start.join(',') + ' fcStart');
    if (lcls.end.length) layout.push('    class ' + lcls.end.join(',') + ' fcEnd');
    if (linked.length) layout.push('    class ' + linked.join(',') + ' fcSub');
    layout.push(
      '    classDef fcStart stroke:#10b981,stroke-width:2px',
      '    classDef fcEnd stroke:#f43f5e,stroke-width:2px',
      '    classDef fcSub stroke:#a78bfa,stroke-width:3px'
    );

    // what the level layout needs: blocks (group, empty levels before), arrows, groups (lanes), comment bands, expanded frames
    const levels = {
      nodes: nodes.map(n => [n.id, n.group ? prefix + n.group.id : '', n.minLevel || 0]),
      edges: lvEdges,
      groups: groups.filter(g => nodes.some(n => n.group === g)).map(g => [prefix + g.id, g.name]),
      bands: [],
      frames: {}
    };
    // a section written inside a branch (indented more than the chart's first level) never covers the other branches of
    // that question; one written with "section all:" covers everything up to its end, as before. Sections with the same name are one section.
    const minInd = Math.min(...lines.map(L => L.indent)),
      exOut = (b, n) => b.ex.some(e => n.line > e.a && (e.z == null || n.line < e.z)),
      parts = new Map();
    for (const b of bands) {
      // started while an earlier comment that is never closed is still open: they overlap (charts written before 3.0
      // ended a comment with the next "section:" – point that out). Not when this line lies outside that comment: in a
      // sub-branch left out of it, or past the end of the branch it was opened in.
      const outer = b.inside.find(
        o =>
          o.end == null &&
          !(o.ind > minInd && !o.all && sibling(o.at, b.at)) &&
          !o.ex.some(e => b.line > e.a && (e.z == null || b.line < e.z))
      );
      if (outer) issues.push({ level: 'warn', code: 'sectionOverlap', line: b.line, x: outer.text, s: b.text });
      // opened in a branch: up to its end (or the end of the chart), never in the other branches of that question
      b.branch = b.ind > minInd && !b.all;
      const ids = nodes
        .filter(
          n =>
            n.line > b.line && (b.end == null || n.line < b.end) && !exOut(b, n) && !(b.branch && sibling(b.at, n.line))
        )
        .map(n => n.id);
      if (!ids.length) {
        issues.push({ level: 'warn', code: 'sectionEmpty', line: b.line, x: b.text });
        continue;
      }
      const k = norm(b.text);
      if (!parts.has(k)) parts.set(k, []);
      parts.get(k).push({ b, ids });
    }
    for (const ps of parts.values()) {
      const have = new Set(ps.flatMap(p => p.ids)),
        ids = nodes.filter(n => have.has(n.id)).map(n => n.id);
      // across the whole chart (as before 3.0.1): a section outside the branches, or "section all:", with nothing left out
      if (ps.every(p => !p.b.ex.length && (p.b.all || (ps.length === 1 && !p.b.branch))))
        levels.bands.push([ps[0].b.text, ids]);
      else {
        // around its own blocks; the blocks written between them that are not in it are left out (holes, notches)
        const ls = nodes.filter(n => have.has(n.id)).map(n => n.line),
          lo = Math.min(...ls),
          hi = Math.max(...ls);
        levels.bands.push([
          ps[0].b.text,
          ids,
          nodes.filter(n => !have.has(n.id) && n.line > lo && n.line < hi).map(n => n.id)
        ]);
      }
    }
    for (const id of Object.keys(expand)) {
      const sub = expand[id];
      if (sub && sub.nodes && sub.nodes.length && sub.levels) levels.frames[id] = sub.levels;
    }
    const lineOf = {},
      notesOf = {};
    nodes.forEach(n => {
      lineOf[n.id] = n.line;
      if (n.notes.length) notesOf[n.id] = n.notes;
    });
    for (const id of Object.keys(expand)) {
      const sub = expand[id];
      if (sub && sub.lineOf) Object.assign(lineOf, sub.lineOf);
      if (sub && sub.notesOf) Object.assign(notesOf, sub.notesOf);
    }
    return {
      ok: !issues.some(i => i.level === 'error'),
      code: out.join('\n'),
      layoutCode: layout.join('\n'),
      loops,
      levels,
      rtl: !!opts.rtl,
      issues,
      nodes,
      edges,
      blocks,
      ends,
      entries: entryList,
      gotos,
      linked,
      lineOf,
      notesOf,
      stepNames: nodes.map(n => n.text)
    };
  }

  const DEPTH_DEFAULT = 5,
    DEPTH_CEILING = 20;
  /** Sections (local sub-flows) of a document: [{name, line}] + duplicate-name issues. */
  function sectionsOf(src) {
    const out = [],
      issues = [],
      seen = new Set();
    String(src || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .forEach((raw, i) => {
        const m = SECTION_RE.exec(raw.trim());
        if (!m) return;
        const name = m[1].trim(),
          k = norm(name);
        if (seen.has(k)) issues.push({ level: 'error', code: 'subDuplicate', line: i + 1, x: name });
        else {
          seen.add(k);
          out.push({ name, line: i + 1 });
        }
      });
    return { list: out, issues };
  }

  /** Whole document: main flow + local sub-flows, checked together.
      opts.shared = { "<name>": { name, exits:[…], steps, depth, cycle } } – shared sub-flows known to the caller (server / library);
      cycle = true when that shared flow (directly or indirectly) uses this document. */
  function compileDoc(src, opts = {}) {
    const sec = sectionsOf(src),
      sections = sec.list,
      names = sections.map(x => x.name);
    const base = {
      dir: opts.dir,
      rtl: opts.rtl,
      wrapAt: opts.wrapAt,
      stepsWord: opts.stepsWord,
      notes: opts.notes,
      sectionNames: names
    };
    const pfx = i => 's' + (i + 1) + '_';
    const raw = {};
    sections.forEach((x, i) => {
      raw[x.name] = compile(src, { ...base, only: x.name, idPrefix: pfx(i) });
    });
    const mainRaw = compile(src, base);
    const subInfo = {};
    sections.forEach(x => {
      const r = raw[x.name];
      subInfo[norm(x.name)] = {
        name: x.name,
        shared: false,
        exits: r.ends || [],
        entries: (r.entries || []).map(e => e.name),
        steps: (r.nodes || []).length,
        line: x.line
      };
    });
    for (const v of Object.values(opts.shared || {}))
      if (v && v.name) subInfo['@' + norm(v.name)] = { ...v, shared: true };
    const comp = name => (name == null ? mainRaw : raw[name]);
    const localKids = name => [
      ...new Set(
        (comp(name).blocks || []).filter(b => !b.shared && subInfo[norm(b.name)]).map(b => subInfo[norm(b.name)].name)
      )
    ];
    const sharedKids = name => [
      ...new Set(
        (comp(name).blocks || [])
          .filter(b => b.shared && subInfo['@' + norm(b.name)])
          .map(b => subInfo['@' + norm(b.name)].name)
      )
    ];
    const issues = sec.issues.slice();
    // circular use between local sub-flows
    const cyc = new Set();
    for (const x of sections) {
      const path = [x.name],
        walk = n => {
          for (const k of localKids(n)) {
            if (k === x.name) {
              const key = path.slice().sort().join('|');
              if (!cyc.has(key)) {
                cyc.add(key);
                issues.push({ level: 'error', code: 'subCycle', line: x.line, x: x.name, s: [...path, k].join(' → ') });
              }
              continue;
            }
            if (path.includes(k) || path.length > DEPTH_CEILING + 2) continue;
            path.push(k);
            walk(k);
            path.pop();
          }
        };
      walk(x.name);
    }
    // shared sub-flows that use this document
    const allComps = [null, ...names];
    for (const n of allComps)
      for (const b of comp(n).blocks || []) {
        const si = b.shared && subInfo['@' + norm(b.name)];
        if (si && si.cycle)
          issues.push({
            level: 'error',
            code: 'subCycle',
            line: b.line,
            x: b.name,
            s: (opts.selfName || '…') + ' → ' + si.name + ' → … → ' + (opts.selfName || '…')
          });
      }
    // unused local sub-flows
    const used = new Set(),
      st = [null];
    while (st.length) {
      const n = st.pop();
      for (const k of localKids(n))
        if (!used.has(k)) {
          used.add(k);
          st.push(k);
        }
    }
    sections.forEach(x => {
      if (!used.has(x.name)) issues.push({ level: 'warn', code: 'subUnused', line: x.line, x: x.name });
    });
    // depth (levels: a flow without sub-flows = 1)
    const memo = new Map();
    const depthOf = (n, guard) => {
      if (memo.has(n)) return memo.get(n);
      if (guard.has(n) || guard.size > DEPTH_CEILING + 2) return 1;
      guard.add(n);
      let d = 1;
      for (const k of localKids(n)) d = Math.max(d, 1 + depthOf(k, guard));
      for (const k of sharedKids(n)) d = Math.max(d, 1 + ((subInfo['@' + norm(k)] || {}).depth || 1));
      guard.delete(n);
      memo.set(n, d);
      return d;
    };
    const depth = depthOf(null, new Set());
    const limit = Math.min(DEPTH_CEILING, Math.max(1, opts.depthLimit || DEPTH_DEFAULT));
    if (depth > DEPTH_CEILING)
      issues.push({ level: 'error', code: 'subTooDeep', line: 1, x: String(depth), s: String(DEPTH_CEILING) });
    else if (depth > limit)
      issues.push({ level: 'info', code: 'subDepthRaised', line: 1, x: String(limit), s: String(depth) });
    // final pass with the sub-flow facts (checks every block's answers against its sub-flow's exits)
    const full = { ...base, subInfo };
    const main = compile(src, full),
      out = {};
    sections.forEach((x, i) => {
      out[x.name] = compile(src, { ...full, only: x.name, idPrefix: pfx(i) });
    });
    const seen = new Set(),
      all = [];
    for (const it of [...issues, ...main.issues, ...sections.flatMap(x => out[x.name].issues)]) {
      if (it.code === 'empty') continue;
      const k = [it.level, it.code, it.line, it.x || '', it.s || ''].join('\u0001');
      if (!seen.has(k)) {
        seen.add(k);
        all.push(it);
      }
    }
    all.sort((a, b) => a.line - b.line);
    const usesLocal = [...used],
      usesShared = [...new Set(allComps.flatMap(n => (comp(n).blocks || []).filter(b => b.shared).map(b => b.name)))];
    return {
      ok: !all.some(i => i.level === 'error'),
      main,
      sections: out,
      sectionList: sections,
      subInfo,
      issues: all,
      uses: { local: usesLocal, shared: usesShared },
      depth,
      depthLimit: limit,
      depthNeeded: depth > limit && depth <= DEPTH_CEILING ? depth : null
    };
  }

  /** What the app draws for one level: `path` = local sub-flow names from the main flow down; `expanded` = block ids drawn in place. */
  function view(src, doc, path = [], expanded = []) {
    const name = path.length ? path[path.length - 1] : null;
    const base = {
      dir: doc.opts.dir,
      rtl: doc.opts.rtl,
      wrapAt: doc.opts.wrapAt,
      stepsWord: doc.opts.stepsWord,
      notes: doc.opts.notes,
      sectionNames: doc.sectionList.map(x => x.name),
      subInfo: doc.subInfo
    };
    const idx = name == null ? -1 : doc.sectionList.findIndex(x => x.name === name);
    const blockMap = {}; // every sub-flow block on screen: id → {name, shared, linked, expanded, chain (local names from this level)}
    const build = (only, prefix, depth, chain) => {
      const first = compile(src, { ...base, only, idPrefix: prefix });
      const exp = {};
      for (const b of first.blocks || []) {
        const open = expanded.includes(b.id) && !b.shared && !!b.target && depth <= DEPTH_CEILING;
        blockMap[b.id] = {
          name: b.target ? b.target.name : b.name,
          shared: b.shared,
          own: b.own,
          raw: b.raw,
          // for "Rename this block": the go-to lines that lead here, and the other names in the same flow
          gotos: first.gotos.filter(g => g.id === b.id),
          others: first.nodes.filter(n => n.id !== b.id).map(n => (n.sub && n.sub.own) || n.text),
          linked: !!b.target,
          expanded: open,
          line: b.line,
          chain: [...chain, b.target ? b.target.name : b.name]
        };
        if (open) exp[b.id] = build(b.target.name, b.id + '_', depth + 1, [...chain, b.target.name]);
      }
      return Object.keys(exp).length ? compile(src, { ...base, only, idPrefix: prefix, expand: exp }) : first;
    };
    const res = build(name, idx < 0 ? '' : 's' + (idx + 1) + '_', 0, []);
    res.blockMap = blockMap;
    return res;
  }

  /** Share of Hebrew letters among all letters (0..1) – used for automatic right-to-left. */
  function hebrewRatio(text) {
    const he = (String(text).match(/[\u0590-\u05FF]/g) || []).length,
      lat = (String(text).match(/[A-Za-z]/g) || []).length;
    return he + lat ? he / (he + lat) : 0;
  }
  return {
    compile,
    compileDoc,
    view,
    sectionsOf,
    classify,
    DIRS,
    KW,
    similarity,
    hebrewRatio,
    DEPTH_DEFAULT,
    DEPTH_CEILING
  };
})();
if (typeof module !== 'undefined') module.exports = Simple;
