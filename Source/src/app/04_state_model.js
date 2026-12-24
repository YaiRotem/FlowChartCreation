/* ---------------------------- state ----------------------------- */
const S = {
  lang: 'en',
  doc: null,
  autoRender: true,
  zoom: 1,
  natural: null,
  fitOnNextRender: true,
  viewPath: [],
  expanded: [],
  navStack: [],
  subCheck: null,
  checkMismatch: false,
  renderSeq: 0,
  compiled: null,
  compiledShown: null,
  lineMarks: {},
  lastRenderedCode: null,
  lastRenderOk: false,
  errLine: null,
  saveTimer: null,
  saveState: 'saved',
  storageOk: true,
  server: null,
  review: null,
  settings: {
    lang: null,
    lastId: null,
    autoRender: true,
    showMermaid: false,
    showGuide: null,
    exportScale: 3,
    pdfMode: 'fit',
    subExport: 'shown',
    includeTitle: false,
    editorWidth: 42,
    author: ''
  }
};
const $ = id => document.getElementById(id);
const ed = () => $('codeEditor');

/* ------------------------- document model ------------------------- */
// A document is either 'simple' (src = workflow text; code = generated Mermaid) or 'mermaid' (code edited directly).
const Model = {
  isSimple(d) {
    return !!d && d.mode === 'simple';
  },
  editorText(d) {
    return this.isSimple(d) ? d.src || '' : d.code || '';
  },
  /** Whole document (main flow + sub-flows) checked together; returns what to draw for the level being viewed. */
  compile(d) {
    const res = Subs.docResult(d);
    const path = d === S.doc ? Subs.validPath(res) : [];
    const v = Simple.view(
      d.src || '',
      { ...res, opts: { dir: d.dir, rtl: this.isRtl(d), stepsWord: Subs.stepsWord(), notes: d.showNotes !== false } },
      path,
      d === S.doc ? S.expanded : []
    );
    if (v.layoutCode) v.layoutCode = Colors.paint(v.layoutCode, d);
    return {
      ...v,
      bandAt: d.sectionText || 'inside',
      code: res.main.code,
      ok: res.ok,
      issues: res.issues,
      doc: res,
      empty: v.empty && (!path.length ? !res.sectionList.length || res.main.empty : true) && !!v.empty
    };
  },
  /** Right-to-left document? 'auto' = most letters in the workflow text are Hebrew. */
  isRtl(d) {
    if (!d) return false;
    if (d.textDir === 'rtl') return true;
    if (d.textDir === 'ltr') return false;
    return Simple.hebrewRatio(this.isSimple(d) ? d.src || '' : '') > 0.5;
  },
  /** Pull the editor text into the current doc (and regenerate Mermaid in simple mode). */
  sync() {
    if (!S.doc || S.review) return;
    const v = ed().value;
    if (this.isSimple(S.doc)) {
      S.doc.src = v;
      S.compiled = this.compile(S.doc);
      S.doc.code = S.compiled.code;
      Subs.afterCompile(S.doc, S.compiled.doc);
      Subs.scheduleServerCheck();
    } else {
      S.doc.code = v;
      S.compiled = null;
    }
  },
  normalize(d) {
    d.mode = d.mode === 'simple' && typeof d.src === 'string' ? 'simple' : 'mermaid';
    d.dir = Simple.DIRS.includes(d.dir) ? d.dir : 'TD';
    d.textDir = ['auto', 'rtl', 'ltr'].includes(d.textDir) ? d.textDir : 'auto';
    if (d.subLinks && (typeof d.subLinks !== 'object' || Array.isArray(d.subLinks))) d.subLinks = {};
    d.colors = Colors.clean(d.colors);
    d.showNotes = d.showNotes !== false;
    d.sectionText = ['above', 'left', 'right'].includes(d.sectionText) ? d.sectionText : 'inside'; // where comment-band texts sit: top corner inside, just above, or beside the band
    if (
      d.depthLimit != null &&
      !(Number.isInteger(d.depthLimit) && d.depthLimit >= 1 && d.depthLimit <= Simple.DEPTH_CEILING)
    )
      d.depthLimit = null;
    if (d.mode === 'simple') d.code = Simple.compile(d.src, { dir: d.dir, rtl: this.isRtl(d) }).code;
    return d;
  },
  typeLabel(d) {
    return this.isSimple(d) ? (S.lang === 'he' ? 'תהליך' : 'workflow') : Util.detectType(d.code);
  }
};

/* ---------------------------- utils ----------------------------- */
const Util = {
  deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) {
      Object.freeze(o);
      for (const v of Object.values(o)) Util.deepFreeze(v);
    }
    return o;
  },
  esc(s) {
    return String(s ?? '').replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  },
  newId() {
    return 'd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  },
  fmtTime(ts) {
    if (!ts) return '—';
    const d = new Date(ts),
      now = new Date();
    const loc = S.lang === 'he' ? 'he-IL' : 'en-GB';
    const sameDay = d.toDateString() === now.toDateString();
    return sameDay
      ? d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleString(loc, {
          day: '2-digit',
          month: '2-digit',
          year: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        });
  },
  fmtBytes(n) {
    return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
  },
  safeFileName(n) {
    return (
      String(n || 'diagram')
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
        .trim()
        .slice(0, 80) || 'diagram'
    );
  },
  stamp() {
    const d = new Date(),
      p = x => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  },
  detectType(code) {
    const lines = String(code || '')
      .replace(/%%\{[\s\S]*?\}%%/g, '')
      .split('\n')
      .map(l => l.trim())
      .filter(l => l && !l.startsWith('%%'));
    const m = (lines[0] || '').match(
      /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram-v2|stateDiagram|gantt|erDiagram|journey|pie|mindmap|timeline|gitGraph|quadrantChart|requirementDiagram|C4Context|sankey-beta|xychart-beta|block-beta)/
    );
    return m ? m[1] : '';
  },
  async copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }
  },
  sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  },
  async fetchT(url, opts = {}, ms = 4000) {
    const ac = new AbortController();
    const tm = setTimeout(() => ac.abort(), ms);
    try {
      return await fetch(url, { ...opts, signal: ac.signal, cache: 'no-store' });
    } finally {
      clearTimeout(tm);
    }
  }
};

/* --------------------------- storage ---------------------------- */
const mem = new Map();
const Store = {
  available() {
    try {
      const k = LS_PREFIX + '__probe';
      localStorage.setItem(k, '1');
      const ok = localStorage.getItem(k) === '1';
      localStorage.removeItem(k);
      return ok;
    } catch {
      return false;
    }
  },
  get(k, def) {
    try {
      const v = S.storageOk && !Owner.holds(k) ? localStorage.getItem(LS_PREFIX + k) : mem.get(k);
      return v == null ? def : JSON.parse(v);
    } catch {
      return def;
    }
  },
  set(k, v) {
    const s = JSON.stringify(v);
    if (S.storageOk && !Owner.holds(k)) localStorage.setItem(LS_PREFIX + k, s);
    else mem.set(k, s);
    if (S.owner && k === 'settings') Owner.settingsChanged();
  },
  del(k) {
    try {
      if (S.storageOk && !Owner.holds(k)) localStorage.removeItem(LS_PREFIX + k);
      else mem.delete(k);
    } catch {}
  },
  usage() {
    let n = 0;
    try {
      if (!S.storageOk) {
        mem.forEach((v, k) => (n += (k.length + v.length) * 2));
        return n;
      }
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(LS_PREFIX)) n += (k.length + (localStorage.getItem(k) || '').length) * 2;
      }
    } catch {}
    return n;
  },
  isQuota(e) {
    return e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014 || /quota/i.test(e.message || ''));
  }
};

const Docs = {
  index() {
    const v = Store.get('index', []);
    return Array.isArray(v) ? v : [];
  },
  load(id) {
    const d = Store.get('doc.' + id, null);
    return d && typeof d.code === 'string' ? d : null;
  },
  /** Save with read-back verification. Throws on failure. */
  save(doc, when) {
    const nv = Valid.name(doc.name),
      known = S.owner && Owner.list.get(doc.id); // a name given to the file outside the app may hold other characters: it can stay
    if (!nv.ok && !(known && known.name === doc.name)) throw new Error(nv.msg);
    const cv = Valid.code(S.owner && Model.isSimple(doc) ? doc.src : doc.code);
    if (!cv.ok) throw new Error(cv.msg);
    if (doc.src != null) {
      const sv = Valid.code(doc.src);
      if (!sv.ok) throw new Error(sv.msg);
    }
    if (nv.ok) doc.name = nv.value;
    if (S.owner) return Owner.save(doc);
    doc.updated = when || Date.now();
    doc.created = doc.created || doc.updated;
    const prev = this.load(doc.id); // a local version number, so charts using this one as a sub-flow notice changes
    if (!prev || (prev.src || '') !== (doc.src || '') || prev.code !== doc.code || prev.name !== doc.name)
      doc.rev = ((prev && prev.rev) || 0) + 1;
    Store.set('doc.' + doc.id, doc);
    const back = this.load(doc.id);
    if (
      !back ||
      back.code !== doc.code ||
      back.name !== doc.name ||
      (back.src || '') !== (doc.src || '') ||
      (back.mode || '') !== (doc.mode || '')
    )
      throw new Error('Verification failed: stored data does not match');
    const idx = this.index().filter(d => d.id !== doc.id);
    idx.unshift({
      id: doc.id,
      name: doc.name,
      updated: doc.updated,
      type: Model.typeLabel(doc),
      shared: !!doc.sharedId
    });
    Store.set('index', idx);
    try {
      this.snapshot(doc, false);
    } catch {
      /* history is best-effort */
    }
    return doc;
  },
  remove(id) {
    if (S.owner) return Owner.remove(id);
    Store.del('doc.' + id);
    Store.del('hist.' + id);
    Store.set(
      'index',
      this.index().filter(d => d.id !== id)
    );
  },
  history(id) {
    const h = Store.get('hist.' + id, []);
    return Array.isArray(h) ? h : [];
  },
  snapshot(doc, force) {
    const h = this.history(doc.id),
      last = h[0];
    if (
      last &&
      last.code === doc.code &&
      (last.src || '') === (doc.src || '') &&
      (last.mode || 'mermaid') === (doc.mode || 'mermaid')
    )
      return;
    if (!force && last && Date.now() - last.t < LIMITS.snapshotGapMs) return;
    h.unshift({ t: Date.now(), name: doc.name, code: doc.code, src: doc.src, mode: doc.mode, dir: doc.dir });
    let keep = h.slice(0, LIMITS.history);
    while (keep.length) {
      try {
        Store.set('hist.' + doc.id, keep);
        return;
      } catch (e) {
        if (!Store.isQuota(e)) throw e;
        keep = keep.slice(0, Math.floor(keep.length / 2));
      }
    }
  },
  /** Repairs index from stored docs (verification on startup). */
  repairIndex() {
    if (!S.storageOk || S.owner) return 0;
    const idx = this.index(),
      ids = new Set(idx.map(d => d.id));
    let fixed = 0;
    const clean = idx.filter(d => d && ID_RE.test(d.id) && this.load(d.id));
    fixed += idx.length - clean.length;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(LS_PREFIX + 'doc.')) {
          const id = k.slice((LS_PREFIX + 'doc.').length);
          if (!ids.has(id)) {
            const d = this.load(id);
            if (d) {
              clean.push({ id, name: d.name, updated: d.updated, type: Model.typeLabel(d), shared: !!d.sharedId });
              fixed++;
            }
          }
        }
      }
    } catch {}
    if (fixed) {
      clean.sort((a, b) => (b.updated || 0) - (a.updated || 0));
      Store.set('index', clean);
    }
    return fixed;
  }
};

/* -------------------------- validation -------------------------- */
const Valid = {
  name(n) {
    const v = String(n ?? '').trim();
    if (!v) return { ok: false, msg: t('errNameEmpty') };
    if (v.length > LIMITS.nameChars) return { ok: false, msg: t('errNameLong', { n: LIMITS.nameChars }) };
    if (/[<>:"/\\|?*\x00-\x1f]/.test(v)) return { ok: false, msg: t('errNameChars') };
    return { ok: true, value: v };
  },
  code(c) {
    if (typeof c !== 'string') return { ok: false, msg: t('errNoCode') };
    if (c.length > LIMITS.codeChars) return { ok: false, msg: t('errCodeLong', { n: LIMITS.codeChars }) };
    return { ok: true };
  },
  theme(x) {
    return THEMES.includes(x) ? x : 'dark';
  },
  subLinks(v) {
    const out = {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
    for (const [k, x] of Object.entries(v).slice(0, 200)) {
      if (typeof k !== 'string' || k.length > 120 || !x || typeof x !== 'object') continue;
      const e = {};
      if (typeof x.id === 'string' && ID_RE.test(x.id)) e.id = x.id;
      if (typeof x.sid === 'string' && ID_RE.test(x.sid)) e.sid = x.sid;
      if (Number.isInteger(x.rev)) e.rev = x.rev;
      if (Number.isInteger(x.srev)) e.srev = x.srev;
      if (typeof x.snap === 'string' && x.snap.length <= LIMITS.codeChars) e.snap = x.snap;
      if (e.id || e.sid) out[k] = e;
    }
    return out;
  },
  bg(x) {
    if (BGS.includes(x)) return x;
    if (x === 'bg-white') return 'light';
    if (x === 'bg-transparent') return 'transparent';
    return 'dark';
  },
  /** Accepts: the readable chart file (3.1), v1 project {version,code,...}, v2 project {app,format:2,doc}, v2 library backup {kind:'library',docs:[]}, plain Mermaid text. */
  projectText(text, fileName) {
    if (typeof text !== 'string') return { ok: false, msg: t('errSchema') };
    if (text.length > LIMITS.projectBytes) return { ok: false, msg: t('errFileTooBig') };
    const baseName =
      String(fileName || '')
        .replace(/\.(flowchart|json|mmd|txt|mermaid)$/i, '')
        .replace(/\.flowchart$/i, '') || t('untitled');
    const trimmed = text.replace(/^﻿/, '').trim();
    if (!trimmed) return { ok: false, msg: t('errEmptyFile') };
    const readable = ChartFile.parse(text, baseName);
    if (!readable && !trimmed.startsWith('{')) {
      const cv = this.code(trimmed);
      if (!cv.ok) return cv;
      const nm = this.name(baseName).ok ? baseName.trim() : t('untitled');
      if (Util.detectType(trimmed))
        return { ok: true, docs: [{ name: nm, code: trimmed, theme: 'dark', bg: 'dark', mode: 'mermaid' }] };
      return {
        ok: true,
        docs: [Model.normalize({ name: nm, src: trimmed, mode: 'simple', dir: 'TD', theme: 'dark', bg: 'dark' })]
      }; // plain text = workflow text
    }
    let o;
    try {
      o = readable || JSON.parse(trimmed);
    } catch {
      return { ok: false, msg: t('errNotJson') };
    }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, msg: t('errSchema') };
    let raw;
    if (o.kind === 'library' && Array.isArray(o.docs)) raw = o.docs;
    else if (o.doc && typeof o.doc === 'object')
      raw = [
        o.doc,
        ...(Array.isArray(o.subflows)
          ? o.subflows.slice(0, 200).map(x => (x && typeof x === 'object' ? { ...x, _sub: true } : null))
          : [])
      ];
    else if (typeof o.code === 'string') raw = [{ name: o.name || baseName, code: o.code, theme: o.theme, bg: o.bg }];
    else return { ok: false, msg: t('errSchema') };
    const docs = [];
    for (const d of raw) {
      if (!d) continue;
      const simple = d.mode === 'simple' && typeof d.src === 'string';
      if (!simple && typeof d.code !== 'string') continue;
      const cv = this.code(simple ? d.src : d.code);
      if (!cv.ok) return cv;
      const nv = this.name(d.name);
      docs.push(
        Model.normalize({
          name: nv.ok ? nv.value : Util.safeFileName(d.name || baseName).slice(0, LIMITS.nameChars) || t('untitled'),
          code: simple ? '' : d.code,
          src: simple ? d.src : undefined,
          mode: simple ? 'simple' : 'mermaid',
          dir: d.dir,
          theme: this.theme(d.theme),
          bg: this.bg(d.bg),
          id: typeof d.id === 'string' && ID_RE.test(d.id) ? d.id : null,
          textDir: d.textDir,
          colors: Colors.clean(d.colors),
          showNotes: d.showNotes !== false,
          sectionText: d.sectionText,
          subLinks: this.subLinks(d.subLinks),
          depthLimit: d.depthLimit,
          created: Number.isFinite(d.created) && d.created > 0 ? d.created : undefined,
          updated: Number.isFinite(d.updated) && d.updated > 0 ? d.updated : undefined,
          author: typeof d.author === 'string' ? d.author.slice(0, 40) : undefined,
          folder: typeof d.folder === 'string' ? d.folder : undefined,
          shared: d.shared === true || undefined,
          extra: Array.isArray(d.extra) && d.extra.length ? d.extra : undefined,
          _sub: !!d._sub
        })
      );
    }
    if (!docs.length) return { ok: false, msg: t('errNoCode') };
    return { ok: true, docs, isLibrary: o.kind === 'library' };
  }
};
