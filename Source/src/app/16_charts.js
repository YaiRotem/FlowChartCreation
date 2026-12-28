/* ------------------------- readable chart file ------------------------- */
// One chart = a few "key: value" lines, a line of dashes, then the chart text exactly as typed. The server reads and writes the same format.
const ChartFile = {
  LINE: '-'.repeat(40),
  SUB: '='.repeat(20) + ' sub-flow ' + '='.repeat(20),
  subRe: /^={10,}[ \t]*sub-flow[ \t]*={10,}[ \t]*$/im,
  DIRS: { TD: 'top to bottom', BT: 'bottom to top', LR: 'left to right', RL: 'right to left' },
  KNOWN: [
    'name',
    'shared',
    'direction',
    'updated',
    'id',
    'type',
    'text direction',
    'theme',
    'background',
    'show notes',
    'section text',
    'depth limit',
    'author',
    'colors'
  ],
  one(d) {
    const p = x => String(x).padStart(2, '0'),
      u = new Date(d.updated || Date.now()),
      out = [];
    const kv = (k, v) => out.push((k + ': ').padEnd(11) + String(v).replace(/\s*[\r\n]+\s*/g, ' '));
    kv('name', d.name);
    kv('shared', d.sharedId && S.owner ? 'yes' : 'no');
    kv('direction', this.DIRS[d.dir] || this.DIRS.TD);
    kv(
      'updated',
      `${u.getFullYear()}-${p(u.getMonth() + 1)}-${p(u.getDate())} ${p(u.getHours())}:${p(u.getMinutes())}`
    );
    if (d.id) kv('id', d.id);
    if (!Model.isSimple(d)) kv('type', 'mermaid');
    if (d.textDir === 'rtl' || d.textDir === 'ltr') kv('text direction', d.textDir);
    if (d.theme && d.theme !== 'dark') kv('theme', d.theme);
    if (d.bg && d.bg !== 'dark') kv('background', d.bg);
    if (d.showNotes === false) kv('show notes', 'no');
    if (d.sectionText && d.sectionText !== 'inside') kv('section text', d.sectionText);
    if (d.depthLimit != null) kv('depth limit', d.depthLimit);
    if (d.author) kv('author', d.author);
    if (d.colors && Object.keys(d.colors).length) kv('colors', this.colorText(d.colors));
    out.push(...(d.extra || []));
    return out.join('\n') + '\n' + this.LINE + '\n' + this.text(d) + '\n';
  },
  text(d) {
    return Model.editorText(d).replace(/\r\n?/g, '\n');
  },
  /** One line, spaced like the server writes it. */
  colorText(c) {
    const pair = (k, v) => JSON.stringify(k) + ': ' + v;
    const obj = list => '{' + list.join(', ') + '}';
    return obj(
      Colors.TYPES.filter(k => c[k]).map(k =>
        pair(k, obj(['fill', 'stroke'].filter(x => c[k][x]).map(x => pair(x, JSON.stringify(c[k][x].toLowerCase())))))
      )
    );
  },
  /** The text of a file with a chart and the sub-flow charts it uses; read back and compared before it is handed out. */
  build(d, subs = []) {
    const all = [d, ...subs];
    if (!all.some(x => this.subRe.test(this.text(x)))) {
      const text = all.map(x => this.one(x)).join(this.SUB + '\n');
      const r = this.parse(text, 'x'),
        back = r ? [r.doc, ...r.subflows] : [];
      const same = (a, b) =>
        a.name === b.name &&
        a.mode === (b.mode === 'simple' ? 'simple' : 'mermaid') &&
        Model.editorText(a) === this.text(b) &&
        a.dir === (b.dir || 'TD');
      if (back.length === all.length && back.every((x, i) => same(x, all[i]))) return text;
    }
    // a text that contains the separator line itself: the older JSON format holds anything
    const json = JSON.stringify(
      {
        app: 'FlowChartCreation',
        format: 2,
        appVersion: APP_VERSION,
        savedAt: new Date().toISOString(),
        doc: Files.docPayload(d),
        subflows: subs.length ? subs.map(x => Files.docPayload(x)) : undefined
      },
      null,
      2
    );
    const chk = Valid.projectText(json, 'x');
    if (!chk.ok) throw new Error(chk.msg);
    if (Model.editorText(chk.docs[0]) !== Model.editorText(d)) throw new Error('self-check failed');
    return json;
  },
  /** → {doc, subflows} in the shape of the JSON format, or null when the text is not a readable chart file. */
  parse(text, baseName) {
    const s = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    if (s.trimStart().startsWith('{')) return null;
    const parts = [];
    let rest = s;
    for (;;) {
      const m = this.subRe.exec(rest);
      if (!m) break;
      parts.push(rest.slice(0, m.index));
      rest = rest.slice(m.index + m[0].length).replace(/^\n/, '');
    }
    parts.push(rest);
    const first = this.parseOne(parts[0], baseName);
    if (!first) return null;
    const subs = parts.slice(1).map(p => this.parseOne(p, t('untitled')));
    if (subs.some(x => !x)) return null;
    return { doc: first, subflows: subs };
  },
  parseOne(s, baseName) {
    const h = {},
      extra = [],
      shared = [];
    let pos = 0,
      known = 0;
    for (let n = 0; ; n++) {
      if (pos >= s.length || n > 100) return null;
      let e = s.indexOf('\n', pos);
      if (e < 0) e = s.length;
      const line = s.slice(pos, e);
      pos = e + 1;
      if (/^-{10,}[ \t]*$/.test(line)) break;
      if (!line.trim()) continue;
      const m = line.match(/^\s*([^:]+?)\s*:\s*(.*?)\s*$/),
        k = m ? m[1].replace(/\s+/g, ' ').toLowerCase() : '';
      if (this.KNOWN.includes(k)) {
        if (k === 'shared') shared.push(/^(yes|true|on|1|כן)$/i.test(m[2]));
        if (!(k in h)) h[k] = m[2];
        known++;
      } else extra.push(line.trimEnd()); // lines we do not know are kept
    }
    if (!known) return null;
    const body = s.slice(pos).replace(/\n$/, '');
    const no = v => /^(no|false|off|0|לא)$/i.test(v || '');
    const dir = (h.direction || '').toLowerCase().replace(/\s+/g, ' ');
    let colors = null;
    try {
      colors = h.colors ? JSON.parse(h.colors) : null;
    } catch {}
    const simple = (h.type || '').toLowerCase() !== 'mermaid';
    return {
      id: (h.id || '').toLowerCase() || null,
      name: h.name || baseName,
      mode: simple ? 'simple' : 'mermaid',
      src: simple ? body : undefined,
      code: simple ? '' : body,
      dir: Object.keys(this.DIRS).find(k => this.DIRS[k] === dir || k.toLowerCase() === dir) || 'TD',
      textDir: (h['text direction'] || 'auto').toLowerCase(),
      theme: (h.theme || 'dark').toLowerCase(),
      bg: (h.background || 'dark').toLowerCase(),
      showNotes: !no(h['show notes']),
      sectionText: (h['section text'] || 'inside').toLowerCase(),
      depthLimit: /^\d+$/.test(h['depth limit'] || '') ? +h['depth limit'] : null,
      author: h.author || undefined,
      colors,
      shared: shared.length > 0 && shared.every(Boolean),
      extra
    };
  }
};

/* ---------------------------- owner mode ---------------------------- */
// On the computer that runs the server, the charts are files on disk and the server is the truth. Docs / Store keep their
// synchronous API: they work on a copy in memory, and Owner sends every change to the server and takes in what changed there.
// Changes not yet confirmed also sit in localStorage (the outbox), so a reload or a stopped server never loses them.
S.owner = false;
const Owner = {
  POLL: 2000,
  seq: 0,
  srv: new Map(), // id → the server version this window last took in: {rev, meta, th}
  list: new Map(), // id → library entry {id, name, updated, type, shared, folder, live, author, mode}
  out: new Map(), // id → change not yet confirmed {id, base, doc, err?, retryAt?}
  later: new Map(), // id → server change that waits because this window has newer text
  folders: [],
  problems: [],
  root: '',
  net: null,
  online: true,
  paused: false,
  draft: null,
  chain: Promise.resolve(),
  holds(k) {
    return S.owner && /^(doc\.|hist\.|index$|settings$)/.test(k);
  },
  /* ---------- talking to the server ---------- */
  async api(method, path, body, ms = 15000) {
    const r = await Util.fetchT(
      '/api/' + path,
      {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined
      },
      ms
    );
    const j = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(serverText(j, r.status)), { status: r.status, data: j || {} });
    return j || {};
  },
  path(id) {
    return 'library/charts/' + encodeURIComponent(id);
  },
  isOffline(e) {
    return !e.status || e.status === 502 || e.status === 503 || e.status === 504;
  },
  /** One thing at a time: sending, polling and library actions never overlap. */
  run(fn) {
    const p = this.chain.then(fn);
    this.chain = p.catch(() => {});
    return p;
  },
  setOnline(on) {
    if (this.online === on) return;
    this.online = on;
    if (on) this.needFull = true; // the server may have been restarted: compare everything once
    App.updateSaveStatus();
    this.showNet();
  },
  /* ---------- start ---------- */
  async init() {
    if (!/^https?:$/.test(location.protocol)) return;
    window.__fccStarting = true; // all parts are loaded: waiting for the server is not a damaged file
    let h = await Net.detect();
    for (let i = 0; !h && Net.noAnswer && i < 4; i++) {
      await Util.sleep(700);
      h = await Net.detect();
    }
    if (!h || !h.owner) return;
    let lib = null;
    while (!lib) {
      try {
        lib = await this.api('GET', 'library', null, 60000);
      } catch (e) {
        App.fatal(t('ownLoadFail', { e: e.message }));
        await Util.sleep(2000);
      }
    }
    $('bannerFatal').classList.add('hidden');
    let own = {};
    try {
      own = JSON.parse(localStorage.getItem(LS_PREFIX + 'settings')) || {};
    } catch {}
    S.owner = true;
    document.body.classList.add('owner');
    const fromServer = lib.settings && typeof lib.settings === 'object' ? lib.settings : {};
    const st = { ...(Object.keys(fromServer).length ? {} : own), ...fromServer };
    try {
      st.lastId = sessionStorage.getItem('fcc.lastId') || st.lastId; // each window comes back to its own chart
    } catch {}
    this.sentSettings = JSON.stringify(fromServer);
    mem.set('settings', JSON.stringify(st));
    this.takeLibrary(lib);
    await this.adopt(true);
    this.reindex();
    this.listen();
    this.loop();
  },
  listen() {
    addEventListener('pagehide', () => this.lastCall());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.tick();
    });
  },
  async loop() {
    for (let n = 0; S.owner && !this.closed; n++) {
      if (n % 5 === 0) this.run(() => this.status()).catch(() => {});
      if (n % 10 === 9) await this.adopt(false);
      await this.tick();
      await Util.sleep(this.POLL);
    }
  },
  tick() {
    if (this.paused || this.closed) return Promise.resolve();
    return this.run(async () => {
      await this.flush();
      await this.poll();
    }).catch(e => console.warn('FlowChartCreation: library update failed', e));
  },
  /* ---------- chart ↔ document ---------- */
  links(v) {
    const out = {};
    for (const [k, x] of Object.entries(v || {}))
      if (x && x.id) out[k] = { id: x.id, sid: x.id, ...(x.rev != null ? { rev: x.rev, srev: x.rev } : {}) };
    return out;
  },
  linksOut(v) {
    const out = {};
    for (const [k, x] of Object.entries(v || {})) {
      const id = x && (x.sid || x.id);
      if (id) out[k] = { id, rev: x.srev ?? x.rev ?? null };
    }
    return out;
  },
  toDoc(c) {
    const simple = c.mode === 'simple';
    const d = {
      id: c.id,
      name: c.name,
      mode: simple ? 'simple' : 'mermaid',
      src: simple ? c.src || '' : typeof c.src === 'string' ? c.src : undefined, // Mermaid: the simple text it was made from
      code: c.code || '',
      dir: Simple.DIRS.includes(c.dir) ? c.dir : 'TD',
      textDir: ['rtl', 'ltr'].includes(c.textDir) ? c.textDir : 'auto',
      theme: Valid.theme(c.theme),
      bg: Valid.bg(c.bg),
      colors: Colors.clean(c.colors),
      showNotes: c.showNotes !== false,
      sectionText: c.sectionText || 'inside',
      depthLimit: c.depthLimit ?? null,
      subLinks: this.links(c.subLinks),
      created: c.created,
      updated: c.updated,
      author: c.author || undefined
    };
    if (simple && !d.code && d.src.trim()) Model.normalize(d);
    return this.mark(d, c);
  },
  /** The facts only the server decides. */
  mark(d, c) {
    d.rev = c.rev;
    d.folder = c.folder || '';
    d.sharedId = c.shared ? c.id || d.id : undefined;
    d.sharedRev = d.pubRev = c.shared ? c.rev : undefined;
    return d;
  },
  META: ['name', 'mode', 'dir', 'textDir', 'theme', 'bg', 'colors', 'showNotes', 'sectionText', 'depthLimit'],
  meta(d) {
    const col = d.colors && Object.keys(d.colors).length ? d.colors : null;
    return {
      name: d.name,
      mode: d.mode === 'simple' ? 'simple' : 'mermaid',
      dir: d.dir || 'TD',
      textDir: d.textDir || 'auto',
      theme: d.theme || 'dark',
      bg: d.bg || 'dark',
      colors:
        col &&
        JSON.stringify(
          Object.keys(col)
            .sort()
            .map(k => [k, col[k]])
        ),
      showNotes: d.showNotes !== false,
      sectionText: d.sectionText || 'inside',
      depthLimit: d.depthLimit ?? null
    };
  },
  text(d) {
    return Model.editorText(d).replace(/\r\n?/g, '\n');
  },
  same(a, b) {
    return this.text(a) === this.text(b) && JSON.stringify(this.meta(a)) === JSON.stringify(this.meta(b));
  },
  /** A sub-flow update was accepted, or a link points elsewhere (a link only now resolved is no change). */
  linksChanged(a, b) {
    const x = this.linksOut(a.subLinks),
      y = this.linksOut(b.subLinks);
    return Object.keys(y).some(k => x[k] && x[k].rev != null && (x[k].id !== y[k].id || x[k].rev !== y[k].rev));
  },
  hash(s) {
    let a = 0xdeadbeef,
      b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    return s.length + ':' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
  },
  baseOf(d) {
    return { rev: d.rev, meta: this.meta(d), th: this.hash(this.text(d)) };
  },
  body(d) {
    return {
      name: d.name,
      mode: d.mode === 'simple' ? 'simple' : 'mermaid',
      src: d.mode === 'simple' ? this.text(d) : typeof d.src === 'string' ? d.src : null,
      code: d.code || '',
      dir: d.dir || 'TD',
      textDir: d.textDir || 'auto',
      theme: d.theme || 'dark',
      bg: d.bg || 'dark',
      colors: d.colors || null,
      showNotes: d.showNotes !== false,
      sectionText: d.sectionText || 'inside',
      depthLimit: d.depthLimit ?? null,
      subLinks: this.linksOut(d.subLinks),
      author: S.settings.author || ''
    };
  },
  /* ---------- the copy in memory ---------- */
  entry(d, more) {
    const old = this.list.get(d.id) || {};
    this.list.set(d.id, {
      live: 0,
      ...old,
      id: d.id,
      name: d.name,
      updated: d.updated,
      type: Model.typeLabel(d),
      mode: d.mode,
      folder: d.folder || '',
      shared: !!d.sharedId,
      ...more
    });
  },
  reindex() {
    Store.set(
      'index',
      [...this.list.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0))
    );
  },
  isOpen(id) {
    return !!S.doc && !S.review && S.doc.id === id;
  },
  typing(id) {
    return this.isOpen(id) && S.saveState === 'dirty';
  },
  /** A chart as the server has it now. */
  take(c) {
    if (!c || !ID_RE.test(c.id || '')) return;
    const more = { live: +c.live || 0, shared: !!c.shared, folder: c.folder || '', author: c.author || '' };
    if (this.out.has(c.id) || this.typing(c.id)) {
      this.later.set(c.id, c); // newer text in this window: settled when it is sent
      if (this.list.has(c.id)) Object.assign(this.list.get(c.id), more);
      if (this.isOpen(c.id)) S.doc.sharedId = c.shared ? c.id : undefined;
      return;
    }
    const d = this.toDoc(c);
    if (this.orphan === c.id) this.orphan = null; // its file is back
    this.later.delete(c.id);
    this.srv.set(c.id, this.baseOf(d));
    mem.set('doc.' + c.id, JSON.stringify(d));
    this.entry(d, more);
    if (this.isOpen(c.id)) this.refreshOpen(d);
  },
  takeLibrary(j) {
    this.seq = j.seq || 0;
    this.takeFolders(j);
    if (j.root) this.root = j.root;
    const ids = new Set();
    for (const c of j.charts || []) {
      ids.add(c.id);
      this.take(c);
    }
    for (const id of [...this.srv.keys()]) if (!ids.has(id)) this.gone(id);
  },
  takeFolders(j) {
    if (Array.isArray(j.folders)) this.folders = j.folders.filter(x => typeof x === 'string' && x);
    if (Array.isArray(j.problems)) this.problems = j.problems;
  },
  forget(id) {
    this.srv.delete(id);
    this.list.delete(id);
    this.later.delete(id);
    mem.delete('doc.' + id);
    mem.delete('hist.' + id);
  },
  /** A chart is no longer on the server. Unsent text is never dropped: it is sent again as a new file. */
  gone(id) {
    if (this.out.has(id) || this.typing(id)) {
      this.srv.delete(id);
      if (this.out.has(id)) this.out.get(id).base = null;
      return;
    }
    const open = this.isOpen(id) && !Live.on;
    this.forget(id);
    if (!open) return;
    this.reindex();
    if (this.deleting === id || this.deleting === true) return this.openNext();
    // deleted, moved away or damaged outside this window: stay on the text, and let the person decide
    this.orphan = id;
    mem.set('doc.' + id, JSON.stringify(S.doc));
    App.updateSaveStatus();
  },
  /** The chart open last time has no readable file now: its last version, if a file is reported as unreadable. */
  async lostChart(id) {
    if (!this.problems.length || !ID_RE.test(id)) return null;
    try {
      const v = ((await this.api('GET', this.path(id) + '/versions')).items || []).sort((a, b) => b.rev - a.rev)[0];
      if (!v) return null;
      const d = this.toDoc({ ...(await this.api('GET', this.path(id) + '/versions/' + v.rev)), id });
      mem.set('doc.' + id, JSON.stringify(d));
      this.orphan = id;
      return d;
    } catch {
      return null;
    }
  },
  saveErrors: {}, // live sessions the server cannot write to their file now: {chart id: code}
  takeErrors(v) {
    const next = v && typeof v === 'object' ? v : {};
    if (JSON.stringify(next) === JSON.stringify(this.saveErrors)) return;
    this.saveErrors = next;
    this.libChanged();
  },
  orphan: null,
  deleting: null,
  saveOrphan() {
    if (!this.orphan || !this.isOpen(this.orphan)) return;
    mem.delete('doc.' + this.orphan);
    this.orphan = null;
    App.saveNow();
  },
  /** Everything typed so far is on the server (or it does not answer). */
  async sent() {
    if (S.doc && !S.review && !Live.on) App.saveNow(true);
    await this.run(() => this.flush()).catch(() => {});
  },
  /** Local charts that the open Shared chart uses (directly or deeper): colleagues would see a gap there. */
  localSubs(d, seen = new Set()) {
    const out = [];
    for (const nm of Subs.refs(d)) {
      const id = Subs.resolveLocal(nm, d),
        c = id && this.list.get(id);
      if (!c || seen.has(id)) continue;
      seen.add(id);
      if (!c.shared) out.push(c);
      const x = Docs.load(id);
      if (x) out.push(...this.localSubs(x, seen));
    }
    return out;
  },
  /** Text typed while editing the open chart together that is not in its file yet. */
  unsavedLive() {
    return !!S.doc && (!!this.saveErrors[S.doc.id] || LiveKeep.waiting.has(S.doc.sharedId || S.doc.id));
  },
  /** The yellow line above the drawing: something about this chart needs a decision. */
  drawWarn() {
    const el = $('ownWarn');
    if (!el || !S.doc) return;
    let html = '';
    if (S.owner && !S.review && this.isOpen(this.orphan))
      html = `<svg class="i"><use href="#i-warn"/></svg><span>${Util.esc(t('ownOrphan', { n: S.doc.name }))}</span><span class="spacer"></span><button class="btn sm primary" onclick="Owner.saveOrphan()">${Util.esc(t('ownOrphanSave'))}</button>`;
    else if (!Live.on && !S.review && this.unsavedLive())
      html = `<svg class="i"><use href="#i-warn"/></svg><span>${Util.esc(t('liveWaiting', { e: codeText(this.saveErrors[S.doc.id]) }))}</span>`;
    else if (S.owner && !S.review && (this.list.get(S.doc.id) || {}).shared) {
      const subs = this.localSubs(S.doc, new Set([S.doc.id]));
      if (subs.length)
        html = `<svg class="i"><use href="#i-warn"/></svg><span>${Util.esc(t('subIsLocal', { x: subs.map(c => c.name).join(', ') }))}</span><span class="spacer"></span><button class="btn sm primary" onclick="Owner.setShared('${S.doc.id}',true)">${Util.esc(t('subShareToo'))}</button>`;
    }
    if (el._html !== html) el.innerHTML = el._html = html;
    el.classList.toggle('hidden', !html);
  },
  openNext() {
    const next = Docs.index()[0],
      d = next && Docs.load(next.id);
    if (d) App.openDoc(d);
    else this.openDraft();
  },
  /** With an empty library: something to look at that becomes a file only when it is edited. */
  openDraft() {
    const w = WF_TEMPLATES[S.lang === 'he' ? 0 : 1];
    const d = Model.normalize({
      id: Util.newId(),
      name: t('firstChart'),
      mode: 'simple',
      src: w.src,
      dir: w.dir,
      theme: 'dark',
      bg: 'dark',
      folder: ''
    });
    this.draft = d.id;
    mem.set('doc.' + d.id, JSON.stringify(d));
    App.openDoc(d);
  },
  keepDraft() {
    if (!this.draft || !this.isOpen(this.draft)) return;
    const id = this.draft;
    this.draft = null;
    mem.delete('doc.' + id);
    App.saveNow(true);
  },
  /** The open chart changed outside this window: show it, with the caret, scroll and zoom where they were. */
  refreshOpen(d) {
    const cur = S.doc;
    if (Live.on || this.same(d, cur)) {
      this.mark(cur, { id: cur.id, rev: d.rev, folder: d.folder, shared: !!d.sharedId });
      if (!Live.on) cur.updated = d.updated;
      for (const [k, v] of Object.entries(d.subLinks || {}))
        if (!(cur.subLinks || {})[k]) cur.subLinks = { ...(cur.subLinks || {}), [k]: v };
      App.updateSaveStatus();
      return;
    }
    this.show(d);
    UI.toast(t('ownRefreshed'), 'ok', 3000);
  },
  /** Put another state of the open chart on the screen, with the caret, scroll and zoom where they were. */
  show(d) {
    const e = ed(),
      a = e.value,
      b = Model.editorText(d),
      at = [e.selectionStart, e.selectionEnd, e.scrollTop, e.scrollLeft];
    const move = Editor.mover(a, b);
    S.doc = Model.normalize({ ...d });
    S.saveState = 'saved';
    Render.configured = null;
    App.applyDocToUi(false);
    e.setSelectionRange(move(at[0]), move(at[1]));
    e.scrollTop = at[2];
    e.scrollLeft = at[3];
    Editor.updateMeta();
    App.updateSaveStatus();
  },
  /* ---------- saving ---------- */
  /** Docs.save in owner mode: into memory at once, to the server right after. */
  save(doc) {
    const id = doc.id,
      prev = Docs.load(id),
      s = this.list.get(id);
    if (this.orphan === id) {
      if (prev && this.same(prev, doc)) return doc; // its file is gone: only a change or the button makes a new one
      this.orphan = null;
    }
    if (!s && this.draft !== id) this.mark(doc, { id, rev: undefined, folder: doc.folder, shared: false });
    if (this.draft === id) {
      if (prev && this.same(prev, doc)) return doc;
      this.draft = null;
    } else if (prev && this.list.has(id) && this.same(prev, doc) && !this.linksChanged(prev, doc)) {
      mem.set('doc.' + id, JSON.stringify(doc));
      const w = this.later.get(id);
      if (w && !this.out.has(id)) setTimeout(() => this.take(w)); // the typed change was undone: now show the server's version
      return doc;
    }
    doc.updated = Date.now();
    doc.created = doc.created || doc.updated;
    mem.set('doc.' + id, JSON.stringify(doc));
    this.entry(doc);
    this.reindex();
    try {
      Docs.snapshot(doc, false);
    } catch {}
    if (Live.on && this.isOpen(id)) return doc; // the live session saves on the server
    if (this.paused) return doc;
    const o = this.out.get(id);
    this.out.set(id, { id, base: o ? o.base : this.srv.get(id) || null, doc: JSON.parse(JSON.stringify(doc)) });
    this.persist();
    this.kick();
    return doc;
  },
  kick() {
    this.run(() => this.flush()).catch(e => console.warn('FlowChartCreation: saving failed', e));
  },
  async flush() {
    if (this.paused) return;
    for (const id of [...this.out.keys()]) if (!(await this.send(id))) break;
    if (this.online) await this.sendSettings();
  },
  /** Send one change; false = the server does not answer. */
  async send(id, depth = 0) {
    const e = this.out.get(id);
    if (!e || (e.err && Date.now() < e.retryAt)) return true;
    try {
      const body = { base_rev: e.base ? e.base.rev : null, ...this.body(e.doc) };
      if (!e.base) body.folder = e.doc.folder || '';
      const c = await this.api('PUT', this.path(id), body);
      this.setOnline(true);
      this.confirm(e, c);
    } catch (x) {
      if (this.isOffline(x)) {
        this.setOnline(false);
        return false;
      }
      this.setOnline(true);
      if (x.status === 409 && x.data.live) await this.liveConflict(id, x.data.current);
      else if (x.status === 409 && x.data.current && depth < 4) {
        await this.conflict(id, x.data.current);
        return this.send(id, depth + 1);
      } else if ((x.status === 404 || x.status === 410 || x.status === 409) && e.base && depth < 4) {
        e.base = null; // the file is gone: keep the text as a new file
        return this.send(id, depth + 1);
      } else {
        e.err = x.message;
        e.retryAt = Date.now() + 20000;
      }
    }
    this.persist();
    App.updateSaveStatus();
    return true;
  },
  confirm(e, c) {
    const d = this.toDoc({ ...c, id: e.id }),
      newer = this.out.get(e.id) !== e;
    this.later.delete(e.id);
    this.srv.set(e.id, this.baseOf(d));
    if (newer) this.out.get(e.id).base = this.srv.get(e.id);
    else this.out.delete(e.id);
    const now = newer ? Docs.load(e.id) || d : { ...(Docs.load(e.id) || {}), ...d };
    this.mark(now, { ...c, id: e.id });
    mem.set('doc.' + e.id, JSON.stringify(now));
    this.entry(now, { live: +c.live || 0, author: c.author || '' });
    this.reindex();
    if (this.isOpen(e.id)) {
      if (newer || this.typing(e.id)) this.mark(S.doc, { ...c, id: e.id });
      else this.refreshOpen(d);
    }
    this.persist();
    this.libChanged();
  },
  /** The chart changed elsewhere since this window read it. Changes to different parts are joined; two different texts are both kept. */
  async conflict(id, cur) {
    if (this.typing(id)) App.saveNow(true); // take the last keystrokes along
    let e = this.out.get(id);
    const theirs = this.toDoc({ ...cur, id });
    const tt = this.text(theirs);
    const clash = x => {
      const mt = this.text(x.doc);
      return mt !== tt && (!x.base || (x.base.th !== this.hash(mt) && x.base.th !== this.hash(tt)));
    };
    const got = clash(e) && (await this.alreadyThere(e, cur)); // it did arrive, only the answer was lost
    if (this.typing(id)) App.saveNow(true);
    e = this.out.get(id);
    this.later.delete(id);
    if (got && got === this.text(e.doc)) {
      this.out.delete(id);
      S.saveState = 'saved';
      this.take({ ...cur, id });
    } else if (clash(e) && !got) this.keepBoth(id, cur);
    else {
      const mine = this.meta(e.doc),
        base = e.base ? e.base.meta : null,
        next = { ...theirs, subLinks: e.doc.subLinks || theirs.subLinks };
      if (base) for (const k of this.META) if (mine[k] !== base[k]) next[k] = e.doc[k];
      if (!e.base || e.base.th !== this.hash(this.text(e.doc))) {
        next.src = e.doc.src;
        next.code = e.doc.code;
        next.mode = e.doc.mode;
      }
      this.srv.set(id, this.baseOf(theirs));
      this.out.delete(id);
      if (this.same(next, theirs)) this.take({ ...cur, id });
      else {
        Model.normalize(next);
        this.out.set(id, { id, base: this.srv.get(id), doc: next });
        mem.set('doc.' + id, JSON.stringify(next));
        this.entry(next);
        if (this.isOpen(id)) this.refreshOpen(next);
      }
    }
    this.reindex();
    this.persist();
    this.libChanged();
  },
  /** Was this text already received (as a version since the base)? → the text, else null. */
  async alreadyThere(e, cur) {
    const from = e.base ? e.base.rev : 0,
      mine = this.text(e.doc);
    try {
      const items = (await this.api('GET', this.path(e.id) + '/versions')).items || [];
      for (const v of items.filter(x => x.rev > from && x.rev <= cur.rev).slice(0, 10)) {
        const d = await this.api('GET', this.path(e.id) + '/versions/' + v.rev);
        if (this.text({ mode: d.mode, src: d.src, code: d.code }) === mine) return mine;
      }
    } catch {}
    return null;
  },
  copyName(name) {
    const tail = ` (${t('otherCopy')} ${Util.stamp().replace('_', ' ')})`;
    return name.slice(0, LIMITS.nameChars - tail.length) + tail;
  },
  /** Mine becomes a chart of its own; the other one stays as it is. */
  keepBoth(id, cur, quiet) {
    const e = this.out.get(id);
    this.out.delete(id);
    const d = { ...e.doc, id: Util.newId(), name: this.copyName(e.doc.name), created: Date.now(), updated: Date.now() };
    d.folder = (cur && cur.folder) || d.folder || '';
    this.mark(d, { id: d.id, rev: undefined, folder: d.folder, shared: false });
    mem.set('doc.' + d.id, JSON.stringify(d));
    this.entry(d, { live: 0 });
    this.out.set(d.id, { id: d.id, base: null, doc: d });
    const open = this.isOpen(id);
    if (open) {
      // this window goes on with its own text
      S.doc.id = d.id;
      S.doc.name = d.name;
      this.mark(S.doc, { id: d.id, rev: undefined, folder: d.folder, shared: false });
      $('docName').value = d.name;
      document.title = d.name + ' – FlowChartCreation';
      App.setSetting('lastId', d.id);
    }
    if (cur) this.take({ ...cur, id });
    if (!quiet) UI.toast(t('ownKeptBoth', { n: e.doc.name, c: d.name }), 'warn', 12000);
    return d;
  },
  /** Others are editing this chart together right now: keep my text if it differs, and join them. */
  async liveConflict(id, cur) {
    if (this.typing(id)) App.saveNow(true);
    const e = this.out.get(id),
      open = this.isOpen(id);
    const theirs = cur && this.text({ mode: cur.mode, src: cur.src, code: cur.code });
    const differs = this.text(e.doc) !== theirs && !(e.base && e.base.th === this.hash(this.text(e.doc)));
    const name = e.doc.name;
    if (differs) {
      const d = this.keepBoth(id, null, true);
      UI.toast(t('ownLiveKept', { n: name, c: d.name }), 'warn', 12000);
    } else this.out.delete(id);
    this.needFull = true;
    this.later.delete(id);
    this.reindex();
    this.persist();
    if (open) setTimeout(() => this.joinLive(id));
  },
  async joinLive(id) {
    if (Live.on || this.joining) return;
    this.joining = true;
    try {
      if (!(S.settings.author || '').trim()) App.setSetting('author', t('ownerName'));
      S.saveState = 'saved';
      await Live.start(id);
    } finally {
      this.joining = false;
    }
  },
  /** The open chart is being edited by others: work in the same session instead of against it. */
  watchLive() {
    const c = S.doc && !S.review && this.list.get(S.doc.id);
    if (!c || Live.on) return;
    const left = sessionStorage.getItem('fcc.leftLive');
    if (!c.live) {
      if (left === c.id) sessionStorage.removeItem('fcc.leftLive');
    } else if (c.shared && left !== c.id && !this.out.has(c.id) && !this.typing(c.id)) this.joinLive(c.id);
  },
  /* ---------- changes made elsewhere ---------- */
  async poll() {
    if (this.paused) return;
    try {
      let j = null;
      if (!this.needFull) {
        j = await this.api('GET', 'library/changes?since=' + this.seq);
        if (j.full || !(j.seq >= this.seq)) this.needFull = true; // the server was restarted
      }
      this.setOnline(true);
      if (j) this.takeErrors(j.save_errors);
      if (this.paused) return;
      if (this.needFull) {
        j = await this.api('GET', 'library', null, 60000);
        this.needFull = false;
        this.takeLibrary(j);
        this.reindex();
        this.libChanged();
      } else {
        const had = JSON.stringify([this.folders, this.problems]),
          n = (j.changed || []).length + (j.removed || []).length;
        this.seq = j.seq;
        for (const c of j.changed || []) this.take(c);
        for (const id of j.removed || []) this.gone(id);
        this.takeFolders(j);
        if (n) this.reindex();
        if (n || had !== JSON.stringify([this.folders, this.problems])) this.libChanged();
      }
      this.watchLive();
    } catch (e) {
      if (this.isOffline(e)) this.setOnline(false);
      else throw e;
    }
  },
  libChanged() {
    App.updateSaveStatus();
    if (UI.libOpen) OwnerLib.draw();
  },
  /* ---------- outbox ---------- */
  tab: Util.newId(),
  key(tab) {
    return LS_PREFIX + 'outbox.' + tab;
  },
  persist() {
    if (this.paused) return;
    this.unsafe = false;
    try {
      if (this.out.size) localStorage.setItem(this.key(this.tab), JSON.stringify([...this.out.values()]));
      else localStorage.removeItem(this.key(this.tab));
    } catch {
      this.unsafe = this.out.size > 0;
    }
  },
  /** Is another window still taking care of this outbox? (each window holds a lock as long as it lives) */
  alive(tab) {
    if (!navigator.locks) return Promise.resolve(false);
    return navigator.locks.request('fcc-window-' + tab, { ifAvailable: true }, l => !l).catch(() => false);
  },
  /** Unsent changes of windows that are gone (this one before a reload, or one that was closed) become ours. */
  async adopt(first) {
    if (this.paused) return;
    if (first && navigator.locks) navigator.locks.request('fcc-window-' + this.tab, () => new Promise(() => {}));
    let keys = [];
    try {
      keys = Object.keys(localStorage).filter(k => k.startsWith(this.key('')) && k !== this.key(this.tab));
    } catch {}
    for (const k of keys) {
      const tab = k.slice(this.key('').length);
      let busy = await this.alive(tab);
      for (let i = 0; first && busy && i < 4 && sessionStorage.getItem('fcc.tab') === tab; i++) {
        await Util.sleep(150); // this window's own page before the reload is just closing
        busy = await this.alive(tab);
      }
      if (busy) continue;
      let items = [];
      try {
        items = JSON.parse(localStorage.getItem(k)) || [];
      } catch {}
      for (const e of items) {
        if (!e || !ID_RE.test(e.id || '') || !e.doc) continue;
        if (this.out.has(e.id) || this.typing(e.id)) {
          const d = { ...e.doc, id: Util.newId(), name: this.copyName(e.doc.name) };
          this.adoptOne({ id: d.id, base: null, doc: d });
        } else this.adoptOne({ id: e.id, base: e.base || null, doc: e.doc });
      }
      this.persist();
      if (!this.unsafe) localStorage.removeItem(k);
    }
    if (keys.length) this.reindex();
    if (first)
      try {
        sessionStorage.setItem('fcc.tab', this.tab);
      } catch {}
  },
  adoptOne(e) {
    const known = this.list.get(e.id);
    this.mark(e.doc, {
      id: e.id,
      rev: e.base ? e.base.rev : undefined,
      folder: known ? known.folder : e.doc.folder,
      shared: !!(known && known.shared)
    });
    this.out.set(e.id, e);
    mem.set('doc.' + e.id, JSON.stringify(e.doc));
    this.entry(e.doc);
  },
  /** The page is closing: hand over what is unsent. If that fails it is still in the outbox. */
  lastCall() {
    if (this.paused || this.closed) return;
    const go = (method, path, body) => {
      const s = JSON.stringify(body);
      if (s.length < 20000)
        fetch('/api/' + path, {
          method,
          body: s,
          keepalive: true,
          headers: { 'Content-Type': 'application/json' }
        }).catch(() => {});
    };
    for (const e of [...this.out.values()].slice(0, 3))
      go('PUT', this.path(e.id), {
        base_rev: e.base ? e.base.rev : null,
        ...this.body(e.doc),
        ...(e.base ? {} : { folder: e.doc.folder || '' })
      });
    const st = mem.get('settings');
    if (st && st !== this.sentSettings) go('PUT', 'library/settings', { settings: JSON.parse(st) });
  },
  settingsChanged() {
    try {
      sessionStorage.setItem('fcc.lastId', S.settings.lastId || '');
    } catch {}
    clearTimeout(this.setTimer);
    this.setTimer = setTimeout(() => this.run(() => this.sendSettings()).catch(() => {}), 500);
  },
  async sendSettings() {
    const st = mem.get('settings');
    if (this.paused || !st || st === this.sentSettings) return;
    try {
      await this.api('PUT', 'library/settings', { settings: JSON.parse(st) });
      this.sentSettings = st;
    } catch (e) {
      if (!this.isOffline(e)) this.sentSettings = st; // refused: settings are not worth an endless retry
    }
  },
  /** Save status of the open chart: {cls, text, title}, or null for the normal "saved at". */
  state() {
    if (!S.doc || S.review) return null;
    const e = this.out.get(S.doc.id);
    if (e && e.err) return { cls: 'err', text: t('notSaved'), title: e.err };
    if (this.unsavedLive())
      return { cls: 'err', text: t('notSaved'), title: t('liveWaiting', { e: codeText(this.saveErrors[S.doc.id]) }) };
    if (this.orphan === S.doc.id) return { cls: 'err', text: t('notSaved'), title: t('ownOrphan', { n: S.doc.name }) };
    if (!this.online)
      return { cls: 'err', text: t(this.out.size ? 'ownOfflineKept' : 'ownOffline'), title: t('ownOfflineHint') };
    if (this.draft === S.doc.id) return { cls: '', text: t('ownDraft'), title: '' };
    if (e) return { cls: 'warn', text: t('ownSaving'), title: '' };
    return null;
  },
  /** The self-tests work on the copy in memory only: nothing they make reaches the files. */
  async pauseFor(fn) {
    if (!S.owner) return fn();
    App.saveNow(true);
    await this.run(() => this.flush()).catch(() => {});
    this.paused = true;
    const keep = { mem: new Map(mem), list: new Map(this.list), draft: this.draft };
    try {
      return await fn();
    } finally {
      mem.clear();
      keep.mem.forEach((v, k) => mem.set(k, v));
      this.list = keep.list;
      this.draft = keep.draft;
      this.paused = false;
      this.needFull = true;
    }
  },
  /* ---------- library actions ---------- */
  /** An action on the library: unsent text goes first, then the action, then the result is read back. → answer, or null (reported). */
  async op(method, path, body, onErr) {
    if (S.doc && !S.review) App.saveNow(true);
    try {
      return await this.run(async () => {
        await this.flush();
        const r = await this.api(method, path, body, 30000);
        this.setOnline(true);
        for (const c of r.changed || []) this.take(c);
        if (r.id && r.name) this.take(r);
        await this.poll();
        return r;
      });
    } catch (e) {
      if (onErr && !this.isOffline(e) && onErr(e)) return null;
      UI.toast(this.isOffline(e) ? t('ownOfflineAct') : e.message, 'err', 7000);
      return null;
    } finally {
      this.reindex();
      this.libChanged();
    }
  },
  usedNames(e) {
    const u = e.data.used_by || e.data.usedBy || e.data.names || [];
    return (Array.isArray(u) ? u : [u]).map(x => (x && x.name) || x).join(', ');
  },
  async setShared(id, on) {
    if (id === this.draft) this.keepDraft();
    if (!on && Live.on && Live.id === id) {
      await Live.settle(3000);
      Live.leave(true);
      Live.stop();
      history.replaceState(null, '', location.pathname);
    }
    const r = await this.op('POST', this.path(id) + '/shared', { shared: on }, e => {
      if (e.status !== 409) return false;
      UI.dialog({
        title: t('makeLocalNo'),
        html: `<p style="margin:0">${Util.esc(t('makeLocalUsed', { n: this.usedNames(e) || e.message }))}</p>`,
        buttons: [{ label: t('close'), value: null, primary: true }]
      });
      return true;
    });
    if (!r) return false;
    const more = (r.changed || []).filter(c => c.id !== id).map(c => c.name);
    const c = this.list.get(id) || {};
    UI.toast(
      on
        ? t(this.net && this.net.network ? 'nowShared' : 'nowSharedClosed', { n: c.name || '' }) +
            (more.length ? ' ' + t('nowSharedMore', { n: more.join(', ') }) : '')
        : t('nowLocal', { n: c.name || '' }),
      'ok',
      on ? 6000 : 3500
    );
    return true;
  },
  /** Docs.remove in owner mode. */
  remove(id) {
    const known = this.srv.has(id);
    this.out.delete(id);
    if (this.draft === id) this.draft = null;
    this.forget(id);
    this.reindex();
    this.persist();
    if (known && !this.paused) this.op('DELETE', this.path(id));
  },
  async del(id) {
    const c = this.list.get(id);
    if (!c) return;
    if (!(await UI.confirm(t('del'), t('ownDelQ', { n: c.name }), t('del'), true))) return;
    let used = null;
    this.deleting = id;
    const r = await this.op('DELETE', this.path(id), null, e => {
      if (e.status !== 409) return false;
      used = this.usedNames(e) || e.message;
      return true;
    });
    this.deleting = null;
    if (used)
      return UI.dialog({
        title: t('del'),
        html: `<p style="margin:0">${Util.esc(t('ownDelUsed', { n: c.name, u: used }))}</p>`,
        buttons: [{ label: t('close'), value: null, primary: true }]
      });
    if (!r) return;
    UI.toast(t('ownDeleted', { n: c.name }));
  },
  payload(d) {
    return {
      ...Files.docPayload(d),
      subLinks: this.linksOut(d.subLinks),
      folder: d.folder || '',
      shared: !!d.shared || !!d.sharedId
    };
  },
  /** Charts from a backup or from this browser's old library. Nothing is overwritten. */
  async importDocs(docs) {
    const all = docs.map(d => ({ ...this.payload(d), id: d.id || Util.newId() })); // created / updated go along
    let added = 0,
      skipped = 0,
      failed = [];
    const n = x => (Array.isArray(x) ? x.length : +x || 0);
    const before = new Set(this.list.keys());
    for (let i = 0; i < all.length;) {
      const part = [];
      let size = 0;
      while (i < all.length && part.length < 200 && (!part.length || size < 2e6)) {
        size += JSON.stringify(all[i]).length;
        part.push(all[i++]);
      }
      const r = await this.op('POST', 'library/import', { docs: part });
      if (!r) return null;
      added += n(r.added);
      skipped += n(r.skipped);
      failed.push(...(r.failed || []));
    }
    UI.toast(
      t('impDone', { a: added, s: skipped }) +
        (failed.length
          ? ' ' + t('impFailed', { n: failed.map(x => (x.name || '?') + ' – ' + codeText(x.code, x.error)).join(', ') })
          : ''),
      failed.length ? 'warn' : 'ok',
      failed.length ? 12000 : 6000
    );
    if (this.draft && this.isOpen(this.draft) && this.list.size) {
      mem.delete('doc.' + this.draft);
      this.draft = null;
      this.openNext();
    }
    return [...this.list.keys()].filter(x => !before.has(x));
  },
  /** Charts an older version kept in this browser, at this address. */
  oldCharts() {
    const out = [];
    try {
      for (const k of Object.keys(localStorage)) {
        if (!k.startsWith(LS_PREFIX + 'doc.')) continue;
        const d = JSON.parse(localStorage.getItem(k));
        if (d && typeof d.code === 'string' && ID_RE.test(d.id || '')) out.push({ ...d, sharedId: undefined });
      }
    } catch {}
    return out;
  },
  /** First start, nothing saved yet: begin with the example, an empty chart, or the charts of an earlier version. */
  async welcome() {
    if (this.oldCharts().length) return this.importDialog(true); // charts of an earlier version are waiting in this browser
    const v = await UI.dialog({
      title: t('welcomeT'),
      html: `<p style="margin-top:0">${Util.esc(t('welcomeHi'))}</p><div class="bigs"><button class="btn primary" data-w="ex">${Util.esc(t('startExample'))}</button><button class="btn" data-w="new">${Util.esc(t('blankChart'))}</button><button class="crumb" data-w="old">${Util.esc(t('bringOld'))}</button></div>`,
      onOpen: w =>
        w.querySelectorAll('[data-w]').forEach(
          b =>
            (b.onclick = () => {
              w.querySelector('[data-x]').click();
              if (b.dataset.w === 'new') App.create();
              if (b.dataset.w === 'old') this.importDialog(false);
            })
        )
    });
    return v;
  },
  /** "Import my charts": offered on an empty library, and from the Library window. */
  async importDialog(welcome) {
    const old = this.oldCharts();
    const pick = await UI.dialog({
      title: t(welcome ? 'impWelcome' : 'impTitle'),
      size: 'md',
      html: `${welcome ? `<p style="margin-top:0">${Util.esc(t('impIntro'))}</p>` : ''}
        ${
          old.length
            ? `<div class="note" style="margin-bottom:10px"><b>${Util.esc(t('impOldT', { n: old.length }))}</b><br>${Util.esc(t('impOld'))}<br><button class="btn sm" id="impOld" style="margin-top:8px"><svg class="i"><use href="#i-down"/></svg>${Util.esc(t('impOldBtn'))}</button></div>`
            : ''
        }
        <div class="note"><b>${Util.esc(t('impFileT'))}</b><ol style="margin:6px 0;padding-inline-start:20px"><li>${Util.esc(t('impStep1'))}</li><li>${Util.esc(t('impStep2'))}</li><li>${Util.esc(t('impStep3'))}</li></ol>
        <label class="btn sm primary"><svg class="i"><use href="#i-up"/></svg>${Util.esc(t('impFileBtn'))}<input type="file" class="hidden" id="impFile" accept=".json,.flowchart"></label></div>
        <p style="margin:10px 0 0;color:var(--muted);font-size:12px">${Util.esc(t('impSafe'))}</p>`,
      buttons: [{ label: t(welcome ? 'impFresh' : 'close'), value: null }],
      onOpen: w => {
        const done = v => {
          w._got = v;
          w.querySelector('[data-x]').click();
        };
        const o = w.querySelector('#impOld');
        if (o) o.onclick = () => (done(1), this.importDocs(old));
        w.querySelector('#impFile').onchange = ev => {
          const f = ev.target.files[0];
          if (f) {
            done(1);
            Files.openFile(f);
          }
        };
      }
    });
    return pick;
  },
  /* ---------- history ---------- */
  async history(id) {
    const c = this.list.get(id);
    if (!c) return;
    let items = [];
    try {
      items = (await this.api('GET', this.path(id) + '/versions')).items || [];
    } catch (e) {
      if (!this.isOffline(e) && e.status !== 404) return UI.toast(e.message, 'err');
      if (this.isOffline(e)) return UI.toast(t('ownOfflineAct'), 'err');
    }
    const ms = x => (typeof x === 'number' ? (x < 1e12 ? x * 1000 : x) : Date.parse(x) || 0);
    // plus the states this window remembers (for example just before a template replaced the text)
    const rows = [
      ...items.map(v => ({ t: ms(v.time), rev: v.rev, name: v.name, by: v.by })),
      ...Docs.history(id).map((v, i) => ({ t: v.t, i, name: v.name, mem: v }))
    ].sort((a, b) => b.t - a.t);
    let chosen = null;
    await UI.dialog({
      title: t('histTitle', { n: c.name }),
      size: 'md',
      html:
        (c.shared
          ? `<div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button class="btn sm" id="hvWho"><svg class="i"><use href="#i-users"/></svg>${Util.esc(t('histWho'))}</button></div>`
          : '') +
        (rows.length
          ? `<div class="list">${rows
              .map(
                (v, i) =>
                  `<div class="row"><div class="nm"><b>${Util.esc(Util.fmtTime(v.t))}</b><span>${Util.esc(
                    [
                      v.rev != null ? t('rev', { r: v.rev }) : t('histWindow'),
                      v.by && t('by', { a: v.by }),
                      v.name !== c.name && v.name
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  )}</span><pre class="code hidden" data-pre="${i}"></pre></div><div class="acts"><button class="btn sm icon" data-see="${i}" title="${Util.esc(t('showCode'))}"><svg class="i"><use href="#i-eye"/></svg></button><button class="btn sm" data-back="${i}">${Util.esc(t('restoreVer'))}</button></div></div>`
              )
              .join('')}</div>`
          : `<p class="note">${Util.esc(t('histEmpty'))}</p>`),
      buttons: [{ label: t('close'), value: null }],
      onOpen: w => {
        const get = async v => v.mem || (v.mem = await this.api('GET', this.path(id) + '/versions/' + v.rev));
        const who = w.querySelector('#hvWho');
        if (who) who.onclick = () => Audit.open(id, c.name);
        w.querySelectorAll('[data-see]').forEach(
          b =>
            (b.onclick = async () => {
              const pre = w.querySelector(`[data-pre="${b.dataset.see}"]`);
              try {
                pre.textContent = Model.editorText(await get(rows[+b.dataset.see]));
                pre.classList.toggle('hidden');
              } catch (e) {
                UI.toast(e.message, 'err');
              }
            })
        );
        w.querySelectorAll('[data-back]').forEach(
          b =>
            (b.onclick = async () => {
              try {
                chosen = await get(rows[+b.dataset.back]);
                w.querySelector('[data-x]').click();
              } catch (e) {
                UI.toast(e.message, 'err');
              }
            })
        );
      }
    });
    if (!chosen) return;
    const doc = this.isOpen(id) ? S.doc : Docs.load(id);
    if (!doc) return;
    if (doc === S.doc) App.saveNow(true);
    Docs.snapshot(doc, true);
    const v = chosen;
    Object.assign(
      doc,
      Model.normalize({
        ...doc,
        code: v.code || '',
        src: v.src ?? undefined,
        mode: v.mode || 'mermaid',
        dir: v.dir || doc.dir
      })
    );
    try {
      Docs.save(doc);
    } catch (e) {
      return UI.toast(e.message, 'err');
    }
    App.openDoc(doc);
    UI.toast(t('histRestored'));
  },
  /* ---------- network, sharing, quit ---------- */
  async status() {
    if (this.paused) return;
    try {
      this.net = await this.api('GET', 'status');
      this.showNet();
    } catch {}
  },
  showNet() {
    const b = $('netBtn');
    if (!b || !S.owner) return;
    const on = !!(this.net && this.net.network);
    b.className = 'btn owner-only net-' + (!this.online ? 'off' : on ? 'open' : 'own');
    b.querySelector('.lbl').textContent = t(!this.online ? 'ownOffline' : on ? 'srvOpen' : 'srvOnly');
    b.title = t('srvHere') + ' ' + t(on ? 'netOpenHint' : 'netClosedHint');
    if (!$('shareMenu').classList.contains('hidden')) this.drawShare();
    if (!$('netMenu').classList.contains('hidden')) this.drawMenu();
  },
  bases() {
    const s = this.net || {};
    const b = s.network ? [s.name_url, ...(s.lan_urls || [])].filter(Boolean) : [];
    return [...new Set(b)].map(x => x.replace(/\/$/, ''));
  },
  linkRow(url, label) {
    const id = 'ln' + (label ? 'x' : 'a') + [...url].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
    return `${label ? `<div class="lnl">${Util.esc(label)}</div>` : ''}<div class="linkrow"><input class="inp" readonly value="${Util.esc(url)}" id="${id}"><button class="btn sm" onclick="UI.copyFrom('${id}')">${Util.esc(t('copy'))}</button></div>`;
  },
  menu(ev) {
    this.drawMenu();
    UI.toggleMenu('netMenu', ev);
    this.status();
  },
  drawMenu() {
    const s = this.net || {},
      on = !!s.network;
    const m = $('netMenu'),
      html = `<div class="netst net-${on ? 'open' : 'own'}"><span class="dot"></span><div><b>${Util.esc(t(on ? 'netOpen' : 'netClosed'))}</b><p>${Util.esc(t('srvHere') + ' ' + t(on ? 'netOpenHint' : 'netClosedHint'))}</p></div></div>
      ${
        on
          ? `<div class="netlinks"><div class="lnl">${Util.esc(t('netAddr'))}</div>${this.bases()
              .map(b => this.linkRow(b + '/'))
              .join(
                ''
              )}${s.network_error ? `<p class="note" dir="auto">${Util.esc(codeText(s.network_error_code, s.network_error))}</p>` : this.bases().length ? '' : `<p class="note">${Util.esc(t('netNoAddr'))}</p>`}</div>`
          : ''
      }
      <div style="padding:4px 10px 8px"><button class="btn" id="netToggle" style="width:100%;justify-content:center">${Util.esc(t(on ? 'netClose' : 'netDoOpen'))}</button></div>
      ${s.can_quit === false ? '' : `<hr><button class="mi" id="netQuit"><svg class="i"><use href="#i-power"/></svg><span>${Util.esc(t('quit'))}</span></button>`}`;
    if (m._html === html) return; // redrawn only when something changed, so the focus stays
    const had = m.contains(document.activeElement);
    m.innerHTML = m._html = html;
    $('netToggle').onclick = () => this.setNetwork(!on);
    if ($('netQuit')) $('netQuit').onclick = () => this.quit();
    if (had) $('netToggle').focus();
  },
  async setNetwork(on) {
    const r = await this.op('POST', 'network', { on });
    if (!r) return false;
    this.net = typeof r.network === 'boolean' ? r : await this.api('GET', 'status');
    this.showNet();
    UI.toast(t(this.net.network ? 'netNowOpen' : 'netNowClosed'), 'ok', 5000);
    return true;
  },
  async quit() {
    UI.closeMenus();
    if (!(await UI.confirm(t('quit'), t('quitQ'), t('quit'), true))) return;
    App.saveNow(true);
    await this.run(() => this.flush()).catch(() => {});
    if (this.out.size && !(await UI.confirm(t('quit'), t('quitUnsent'), t('quit'), true))) return;
    try {
      await this.api('POST', 'quit', {});
    } catch (e) {
      if (!this.isOffline(e)) return UI.toast(e.message, 'err', 6000);
    }
    this.closed = true;
    document.querySelectorAll('.overlay').forEach(o => o.remove());
    const w = document.createElement('div');
    w.className = 'overlay';
    w.id = 'quitDone';
    w.innerHTML = `<div class="modal sm"><div class="mh"><h3>${Util.esc(t('quitDoneT'))}</h3></div><div class="mb">${Util.esc(t('quitDone'))}</div></div>`;
    document.body.appendChild(w);
  },
  /** The Share menu: who can see the open chart. Nothing changes until Local or Shared is chosen. */
  shareMenu(ev) {
    this.drawShare();
    UI.toggleMenu('shareMenu', ev);
    this.status().then(() => this.drawShare());
  },
  drawShare() {
    const m = $('shareMenu');
    if (!m || !S.owner || !S.doc) return;
    const id = S.doc.id,
      on = !!(this.list.get(id) || {}).shared,
      net = !!(this.net && this.net.network),
      live = Live.on && Live.id === id, // already editing together
      item = (k, icon, label) =>
        `<button class="mi" data-sh="${k}"><svg class="i"><use href="#i-${icon}"/></svg><span>${Util.esc(t(label))}</span></button>`;
    const html =
      `<div class="mh2">${Util.esc(t('whoSees'))}</div>${this.seg(id, on)}<p class="mnote">${Util.esc(t(!on ? 'seeLocal' : net ? 'seeShared' : 'seeClosed'))}</p>` +
      (!on
        ? ''
        : net
          ? '<hr>' +
            item('view', 'eye', 'copyViewLink') +
            item('edit', 'users', 'copyEditLink') +
            item('links', 'help', 'allLinks') +
            (live ? '' : '<hr>' + item('live', 'users', 'liveStartNow'))
          : `<div class="mwide"><button class="btn" data-sh="net">${Util.esc(t('netDoOpen'))}</button></div>` +
            (live ? '' : '<hr>' + item('live', 'users', 'liveStartNow')));
    if (m._html === html) return;
    const at = m.contains(document.activeElement) && document.activeElement.dataset,
      again = at && (at.share != null ? `[data-share="${at.share}"]` : at.sh ? '[data-share="1"]' : '');
    m.innerHTML = m._html = html;
    if (again && m.querySelector(again)) m.querySelector(again).focus();
    m.onclick = e => {
      e.stopPropagation();
      if (this.segClick(e)) return;
      const b = e.target.closest('[data-sh]');
      if (b) this.shareDo(b.dataset.sh, id);
    };
  },
  async shareDo(what, id) {
    if (what === 'net') {
      await this.setNetwork(true);
      return this.drawShare();
    }
    if (what === 'live') return Live.start(id);
    const b = this.bases();
    if (what === 'links' || !b.length) return this.allLinks(id);
    const ok = await Util.copyText(b[0] + (what === 'view' ? '/?view=' : '/?live=') + encodeURIComponent(id));
    UI.toast(ok ? t(what === 'view' ? 'viewCopied' : 'editCopied') : t('copyFail'), ok ? 'ok' : 'err', 4000);
  },
  /** All links to a Shared chart: by the computer's name, and by number for a colleague whose computer does not find the name. */
  async allLinks(id) {
    const ip = x => /^https?:\/\/[\d.[]/.test(x),
      b = this.bases(),
      q = encodeURIComponent(id);
    const links = p => b.map(x => this.linkRow(x + p + q, t(ip(x) ? 'linkIp' : 'linkName'))).join('');
    await UI.dialog({
      title: t('shareTitle'),
      size: 'md',
      html: `<div id="ownShare">${
        b.length
          ? `<h4 style="margin:0 0 4px">${Util.esc(t('liveViewLink'))}</h4>${links('/?view=')}<h4 style="margin:16px 0 4px">${Util.esc(t('liveEditLink'))}</h4>${links('/?live=')}${b.some(x => !ip(x)) ? `<p class="note" style="margin-bottom:0">${Util.esc(t('linkIpNote'))}</p>` : ''}`
          : `<p class="note">${Util.esc(t('netNoAddr'))}</p>`
      }</div>`,
      buttons: [{ label: t('close'), value: null, primary: true }]
    });
  },
  /** Local or Shared, on the Share button. */
  drawFlag() {
    const b = $('shareBtn');
    if (!b || !S.owner || !S.doc) return;
    const on = !!(this.list.get(S.doc.id) || {}).shared;
    b.classList.toggle('net-on', on);
    b.querySelector('.lbl').innerHTML =
      `<span class="hide-nar">${Util.esc(t('share'))}: </span>${Util.esc(t(on ? 'shared' : 'local'))}`;
    b.title = t(on ? 'sharedHint' : 'localHint');
    if (!$('shareMenu').classList.contains('hidden')) this.drawShare();
    this.drawWarn();
  },
  seg(id, on) {
    return `<span class="seg" role="group"><button class="${on ? '' : 'on'}" data-share="0" data-id="${id}" aria-pressed="${!on}" title="${Util.esc(t('localHint'))}">${Util.esc(t('local'))}</button><button class="${on ? 'on net' : ''}" data-share="1" data-id="${id}" aria-pressed="${on}" title="${Util.esc(t('sharedHint'))}">${Util.esc(t('shared'))}</button></span>`;
  },
  segClick(ev) {
    const b = ev.target.closest('[data-share]');
    if (!b) return false;
    const on = b.dataset.share === '1';
    const id = b.dataset.id,
      was = !!(this.list.get(id) || {}).shared;
    // "Shared" again on a Shared chart shares sub-flows of it that are still Local
    if (on !== was || (on && this.isOpen(id) && this.localSubs(S.doc, new Set([id])).length)) {
      if (this.isOpen(id) && !this.draft) App.saveNow(true);
      this.setShared(id, on);
    }
    return true;
  }
};
window.Owner = Owner;

/* ------------------------- the owner's library window ------------------------- */
const OwnerLib = {
  view: 'all', // 'all' | 'shared' | 'f:' + folder path ('f:' = top folder)
  filter: '',
  open() {
    const f = this.view.slice(0, 2) === 'f:' ? this.view.slice(2) : '';
    if (f && !Owner.folders.includes(f)) this.view = 'all';
    this.filter = '';
    UI.dialog({
      title: t('libTitle'),
      size: 'xl',
      html: `<div class="olib" id="libBody"><div class="olbar"><input class="inp" id="libSearch" placeholder="${Util.esc(t('libSearchAll'))}"></div>
        <div class="oltree" id="libTree"></div><div class="olmain" id="libMain"></div>
        <div class="olfoot"><span class="olroot" id="libRoot" title="${Util.esc(t('libRootHint'))}"></span></div></div>`,
      onOpen: w => {
        UI.libOpen = true;
        const body = w.querySelector('#libBody'),
          s = w.querySelector('#libSearch');
        s.oninput = () => {
          this.filter = s.value;
          this.draw();
        };
        body.addEventListener('click', e => this.click(e));
        this.drag(body);
        this.draw();
      }
    }).then(() => (UI.libOpen = false));
  },
  label(path) {
    return path ? path.split('/').join(' / ') : t('topFolder');
  },
  charts() {
    const all = Docs.index(),
      q = this.filter.trim().toLowerCase();
    if (q) return all.filter(d => (d.name + ' ' + (d.folder || '')).toLowerCase().includes(q) || this.inText(d, q));
    if (this.view === 'all') return all;
    if (this.view === 'shared') return all.filter(d => d.shared);
    return all.filter(d => (d.folder || '') === this.view.slice(2));
  },
  inText(d, q) {
    const x = q.length > 2 && Docs.load(d.id);
    return !!x && Model.editorText(x).toLowerCase().includes(q);
  },
  draw() {
    const tree = $('libTree');
    if (!tree) return;
    if (Date.now() - this.dragging < 20000) {
      this.late = true; // the list must not change under a chart that is being dragged
      return;
    }
    const all = Docs.index(),
      n = f => all.filter(f).length;
    const item = (v, icon, text, count, depth = 0) =>
      `<button class="olf ${!this.filter.trim() && this.view === v ? 'on' : ''}" data-view="${Util.esc(v)}" style="padding-inline-start:${8 + depth * 14}px"><svg class="i"><use href="#${icon}"/></svg><span><bdi>${Util.esc(text)}</bdi></span><small>${count}</small></button>`;
    const html =
      item('all', 'i-lib', t('libAll'), all.length) +
      item(
        'shared',
        'i-users',
        t('libShared'),
        n(d => d.shared)
      ) +
      `<div class="olh">${Util.esc(t('libFolders'))}</div>` +
      item(
        'f:',
        'i-folder',
        t('topFolder'),
        n(d => !d.folder)
      ) +
      [...Owner.folders]
        .sort((a, b) => {
          const x = a.split('/'),
            y = b.split('/');
          for (let i = 0; i < Math.min(x.length, y.length); i++)
            if (x[i] !== y[i]) return x[i].localeCompare(y[i], undefined, { numeric: true });
          return x.length - y.length;
        })
        .map(f =>
          item(
            'f:' + f,
            'i-folder',
            f.split('/').pop(),
            n(d => d.folder === f),
            f.split('/').length
          )
        )
        .join('');
    if (tree._html !== html) tree.innerHTML = tree._html = html;
    const items = this.charts(),
      folder = this.view.startsWith('f:') && !this.filter.trim() ? this.view.slice(2) : null;
    const title = this.filter.trim()
      ? t('libFound', { n: items.length })
      : folder != null
        ? this.label(folder)
        : t(this.view === 'shared' ? 'libShared' : 'libAll');
    const ic = (act, icon, tip, cls = '') =>
      `<button class="btn sm icon ${cls}" data-act="${act}" title="${Util.esc(tip)}"><svg class="i"><use href="#${icon}"/></svg></button>`;
    const main =
      (Owner.online ? '' : `<p class="note olwarn">${Util.esc(t('ownOfflineHint'))}</p>`) +
      (Owner.problems.length
        ? `<div class="note olwarn"><b>${Util.esc(t('libProblems'))}</b>${Owner.problems
            .slice(0, 8)
            .map(
              p =>
                `<div dir="auto"><code>${Util.esc(p.path)}</code> ${Util.esc(codeText(p.code, p.error, 'prob_'))}</div>`
            )
            .join('')}</div>`
        : '') +
      (Object.keys(Owner.saveErrors).length
        ? `<div class="note olwarn">${Object.entries(Owner.saveErrors)
            .map(
              ([id, c]) =>
                `<div><b><bdi>${Util.esc((Owner.list.get(id) || {}).name || id)}</bdi></b>: ${Util.esc(t('liveNotSaved', { e: codeText(c) }))}</div>`
            )
            .join('')}</div>`
        : '') +
      `<div class="olhead"><b><bdi>${Util.esc(title)}</bdi></b>${folder ? ic('rndir', 'i-edit', t('folderRename')) + ic('rmdir', 'i-trash', t('folderDelete'), 'danger') : ''}</div>` +
      (items.length
        ? `<div class="list">${items
            .map(
              d => `<div class="row ${Owner.isOpen(d.id) ? 'cur' : ''}" data-id="${d.id}" draggable="true">
          <div class="nm"><b title="${Util.esc(d.name)}"><bdi>${Util.esc(d.name)}</bdi></b><span>${[
            folder == null
              ? `<svg class="i olmini"><use href="#i-folder"/></svg><bdi>${Util.esc(this.label(d.folder))}</bdi>`
              : '',
            Util.esc(Util.fmtTime(d.updated)),
            d.mode === 'simple' ? '' : 'Mermaid'
          ]
            .filter(Boolean)
            .join(
              ' · '
            )}${Owner.isOpen(d.id) ? `<span class="tag">${Util.esc(t('current'))}</span>` : ''}${d.live ? `<span class="tag net">${Util.esc(t('libLive', { n: d.live }))}</span>` : ''}${Owner.out.has(d.id) ? `<span class="tag warn">${Util.esc(t('libUnsent'))}</span>` : ''}</span></div>
          ${Owner.seg(d.id, d.shared)}
          <div class="acts"><button class="btn sm" data-act="open">${Util.esc(t('open'))}</button></div></div>`
            )
            .join('')}</div>`
        : `<p class="note">${Util.esc(t(this.filter.trim() ? 'libNoMatch' : all.length ? 'libEmptyFolder' : 'noDocs'))}</p>`);
    const m = $('libMain');
    if (m._html !== main) {
      const y = m.scrollTop;
      m.innerHTML = m._html = main;
      m.scrollTop = y;
    }
    $('libRoot').textContent = Owner.root;
  },
  async click(ev) {
    if (Owner.segClick(ev)) return;
    const v = ev.target.closest('[data-view]');
    if (v) {
      this.view = v.dataset.view;
      this.filter = $('libSearch').value = '';
      return this.draw();
    }
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const row = b.closest('[data-id]'),
      id = row && row.dataset.id,
      folder = this.view.startsWith('f:') ? this.view.slice(2) : '';
    const act = {
      open: () => App.openById(id),
      rndir: () => this.renameDir(folder),
      rmdir: () => this.removeDir(folder)
    }[b.dataset.act];
    if (act) act();
  },
  dragging: 0, // when the drag of a chart began
  late: false,
  drag(body) {
    let id = null;
    body.addEventListener('dragstart', e => {
      const r = e.target.closest && e.target.closest('[data-id]');
      id = r ? r.dataset.id : null;
      if (!id) return;
      e.dataTransfer.setData('text/plain', r.querySelector('b').textContent);
      this.dragging = Date.now();
    });
    const end = () => {
      this.dragging = 0;
      if (this.late) this.draw();
      this.late = false;
    };
    const spot = e => {
      const f = id && e.target.closest('[data-view^="f:"]');
      body.querySelectorAll('.olf.drop').forEach(x => x !== f && x.classList.remove('drop'));
      if (f) f.classList.add('drop');
      return f;
    };
    body.addEventListener('dragover', spot);
    body.addEventListener('drop', e => {
      const f = spot(e);
      end();
      if (!f) return;
      f.classList.remove('drop');
      this.moveTo(id, f.dataset.view.slice(2));
    });
    body.addEventListener('dragend', () => {
      id = null;
      end();
      body.querySelectorAll('.olf.drop').forEach(x => x.classList.remove('drop'));
    });
  },
  folderOptions(sel) {
    return ['', ...[...Owner.folders].sort()]
      .map(f => `<option value="${Util.esc(f)}" ${f === sel ? 'selected' : ''}>${Util.esc(this.label(f))}</option>`)
      .join('');
  },
  /** Name and folder of a new chart → {name, folder}, or null when cancelled. */
  async askNew(name, folder) {
    for (;;) {
      const read = w => ({ name: w.querySelector('#dlgInput').value, folder: w.querySelector('#newIn').value });
      const r = await UI.dialog({
        title: t('newHint'),
        html: `<div class="field"><label for="dlgInput">${Util.esc(t('newName'))}</label><input class="inp" id="dlgInput" maxlength="${LIMITS.nameChars}" value="${Util.esc(name)}" style="unicode-bidi:plaintext"></div>
          <div class="field"><label for="newIn">${Util.esc(t('newIn'))}</label><select id="newIn" style="width:100%">${this.folderOptions(folder)}</select></div>`,
        buttons: [
          { label: t('folderNew') + '…', value: w => ({ ...read(w), mk: true }) },
          { label: t('cancel'), value: null },
          { label: t('create'), primary: true, value: read }
        ]
      });
      if (!r) return null;
      ({ name, folder } = r);
      if (r.mk) {
        folder = (await this.mkdir(folder)) ?? folder;
        continue;
      }
      const nv = Valid.name(name);
      if (nv.ok) return { name: nv.value, folder };
      UI.toast(nv.msg, 'err', 5000);
    }
  },
  async move(id, pre) {
    const c = Owner.list.get(id);
    if (!c) return;
    const to = await UI.dialog({
      title: t('moveTitle', { n: c.name }),
      html: `<div class="field"><label>${Util.esc(t('moveTo'))}</label><select id="mvTo" style="width:100%">${this.folderOptions(pre ?? (c.folder || ''))}</select></div><p class="note" style="margin-bottom:0">${Util.esc(t('moveHint'))}</p>`,
      buttons: [
        { label: t('folderNew') + '…', value: w => ({ under: w.querySelector('#mvTo').value }) },
        { label: t('cancel'), value: null },
        { label: t('move'), primary: true, value: w => w.querySelector('#mvTo').value }
      ]
    });
    if (to && typeof to === 'object') return this.move(id, (await this.mkdir(to.under)) ?? to.under);
    if (to != null) this.moveTo(id, to);
  },
  async moveTo(id, folder) {
    const c = Owner.list.get(id);
    if (!c || (c.folder || '') === folder) return;
    if (await Owner.op('POST', Owner.path(id) + '/move', { folder }))
      UI.toast(t('moved', { n: c.name, f: this.label(folder) }));
  },
  async askFolder(title, label, def) {
    const v = await UI.prompt(title, label, def);
    if (v == null) return null;
    const nv = Valid.name(v);
    if (!nv.ok || /^[._]/.test(nv.value)) {
      UI.toast(nv.ok ? t('folderBad') : nv.msg, 'err', 5000);
      return null;
    }
    return nv.value;
  },
  async mkdir(parent) {
    const n = await this.askFolder(
      t('folderNew'),
      parent ? t('folderIn', { f: this.label(parent) }) : t('folderName'),
      ''
    );
    if (!n) return;
    const path = parent ? parent + '/' + n : n;
    const r = await Owner.op('POST', 'library/folders', { path });
    if (!r) return;
    this.view = 'f:' + (typeof r.path === 'string' ? r.path : path);
    this.draw();
    return this.view.slice(2);
  },
  async renameDir(path) {
    const parts = path.split('/'),
      n = await this.askFolder(t('folderRename'), t('folderName'), parts.pop());
    if (!n) return;
    const to = [...parts, n].join('/');
    if (to === path) return;
    const r = await Owner.op('POST', 'library/folders/rename', { from: path, to });
    if (!r) return;
    this.view = 'f:' + (typeof r.path === 'string' ? r.path : to);
    this.draw();
  },
  async removeDir(path) {
    const n = Docs.index().filter(d => d.folder === path || (d.folder || '').startsWith(path + '/')).length;
    if (!(await UI.confirm(t('folderDelete'), t('folderDelQ', { f: this.label(path), n }), t('del'), true))) return;
    Owner.deleting = true;
    const r = await Owner.op('POST', 'library/folders/delete', { path }, e => {
      if (e.status !== 409) return false;
      UI.toast(t('folderUsed', { u: Owner.usedNames(e) || e.message }), 'err', 9000);
      return true;
    });
    Owner.deleting = null;
    if (!r) return;
    this.view = 'all';
    this.draw();
  }
};
window.OwnerLib = OwnerLib;
