/* ---------------------------- sub-flows ---------------------------- */
// Local sub-flows are "== Name ==" sections of the same text; shared sub-flows ("sub: @Name") are other diagrams.
// The server is the authority for the checks (it refuses loops / too deep); this copy gives instant feedback and works offline.
const Subs = {
  timer: null,
  lastWarn: '',
  stepsWord() {
    return t('subSteps');
  },
  /** The id the server knows this chart by (null = it does not). */
  selfId(d) {
    return d.sharedId || (S.owner && !S.review ? d.id : null);
  },
  key(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/[‪-‮⁦-⁩]/g, '')
      .replace(/["'״׳`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  },
  /**
   * Facts about the shared sub-flows a document uses. The server only knows charts that were shared, so its answer is
   * joined with this browser's library: for a shared chart (or a review) the server's version of a sub-flow counts, for a
   * chart that was never shared the library's own version does.
   */
  sharedFor(d) {
    const local = this.localShared(d, new Set([d.id]));
    if (S.server && S.subCheck && S.subCheck.src === (d.src || '') && S.subCheck.selfId === this.selfId(d)) {
      const server = S.subCheck.shared || {};
      if (S.owner && !S.review) return { ...server, ...local }; // the library in memory is the server's own
      return d.sharedId || S.review ? { ...local, ...server } : { ...server, ...local };
    }
    return local;
  },
  /**
   * Checker results are pure functions of (text, options), and the same chart is checked several times per keystroke
   * (its sub-flow references, its library sub-flows, the result itself) – keep the last results instead of redoing them.
   * Results are shared: callers only read them.
   */
  memo: new Map(),
  compile(src, opts) {
    const key = src + '\u0000' + JSON.stringify(opts);
    let r = this.memo.get(key);
    if (r) {
      this.memo.delete(key);
      this.memo.set(key, r);
      return r;
    } // most recently used last
    r = Simple.compileDoc(src, opts);
    if (window.__fccFreeze) Util.deepFreeze(r); // test aid: any accidental change to a shared result throws
    this.memo.set(key, r);
    if (this.memo.size > 40) this.memo.delete(this.memo.keys().next().value);
    return r;
  },
  /** Options without shared sub-flow facts – the same key docResult uses when a chart links no shared sub-flows, so one check serves both. */
  baseOpts(d) {
    return {
      dir: d.dir,
      rtl: Model.isRtl(d),
      shared: {},
      depthLimit: d.depthLimit,
      selfName: d.name,
      stepsWord: this.stepsWord()
    };
  },
  libDocs() {
    try {
      return Docs.index().map(x => x.id);
    } catch {
      return [];
    }
  },
  resolveLocal(name, d) {
    const link = (d.subLinks || {})[this.key(name)];
    if (link && link.id && Docs.load(link.id)) return link.id;
    const k = this.key(name); // names from the library index – no need to open every chart
    for (const it of Docs.index())
      if (it && it.id !== d.id && this.key(it.name || '') === k && Docs.load(it.id)) return it.id;
    return null;
  },
  refs(d) {
    return d && Model.isSimple(d) ? this.compile(d.src || '', this.baseOpts(d)).uses.shared : [];
  },
  localReaches(fromId, targetId, seen = new Set()) {
    if (fromId === targetId) return true;
    if (seen.has(fromId) || seen.size > 60) return false;
    seen.add(fromId);
    const d = Docs.load(fromId);
    if (!d) return false;
    return this.refs(d).some(nm => {
      const i = this.resolveLocal(nm, d);
      return i && this.localReaches(i, targetId, seen);
    });
  },
  localShared(d, guard) {
    const out = {};
    for (const nm of this.refs(d)) {
      const id = this.resolveLocal(nm, d);
      if (!id) continue;
      const t2 = Docs.load(id);
      if (!t2) continue;
      const cycle = guard.has(id) || this.localReaches(id, d.id);
      let facts = { exits: [], steps: 0, depth: 1 };
      if (!cycle && Model.isSimple(t2) && guard.size < Simple.DEPTH_CEILING + 2) {
        const r = this.compile(t2.src || '', { dir: t2.dir, shared: this.localShared(t2, new Set([...guard, id])) });
        facts = {
          exits: r.main.ends || [],
          entries: (r.main.entries || []).map(e => e.name),
          steps: (r.main.nodes || []).length,
          depth: r.depth
        };
      }
      out[nm] = { name: nm, id, rev: t2.rev || null, current_name: t2.name, ...facts, cycle };
    }
    return out;
  },
  docResult(d) {
    return this.compile(d.src || '', { ...this.baseOpts(d), shared: this.sharedFor(d) });
  },
  validPath(res) {
    const names = res.sectionList.map(x => x.name),
      out = [];
    for (const p of S.viewPath || []) {
      if (!names.includes(p)) break;
      out.push(p);
    }
    if (out.length !== (S.viewPath || []).length) S.viewPath = out;
    return out;
  },
  /** Ask the server for its verdict + shared facts; warn if the browser copy disagrees (the two checkers must stay identical). */
  scheduleServerCheck() {
    if (!S.server || S.review || !Model.isSimple(S.doc)) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      const d = S.doc;
      if (!d) return;
      const src = d.src || '',
        links = {};
      for (const [k, v] of Object.entries(d.subLinks || {}))
        if (v && (v.sid || (S.owner && v.id))) links[k] = { id: v.sid || v.id, rev: v.srev != null ? v.srev : null };
      try {
        const r = await Net.api('POST', 'check', {
          src,
          dir: d.dir,
          textDir: d.textDir,
          name: d.name,
          subLinks: links,
          depthLimit: d.depthLimit,
          selfId: this.selfId(d)
        });
        if (S.doc !== d || (d.src || '') !== src) return;
        const before = JSON.stringify(S.subCheck && S.subCheck.src === src ? S.subCheck.shared : null);
        S.subCheck = { ...r, src, selfId: this.selfId(d) };
        for (const [k, v] of Object.entries(r.subLinks || {})) {
          const cur = (d.subLinks || {})[k] || {};
          d.subLinks = { ...(d.subLinks || {}), [k]: { ...cur, sid: v.id, srev: cur.srev != null ? cur.srev : v.rev } };
        }
        // compare the two checkers on the same facts (the library may know sub-flows that were never shared)
        const mine = this.compile(src, { ...this.baseOpts(d), shared: r.shared || {} })
          .issues.map(i => [i.level, i.code, i.line].join(':'))
          .sort()
          .join('|');
        const theirs = (r.issues || [])
          .map(i => [i.level, i.code, i.line].join(':'))
          .sort()
          .join('|');
        S.checkMismatch = mine !== theirs;
        if (S.checkMismatch && this.lastWarn !== src) {
          this.lastWarn = src;
          console.warn('FlowChartCreation: browser and server checkers disagree', { mine, theirs });
        }
        if (JSON.stringify(r.shared) !== before) {
          Model.sync();
          Render.run();
        } else this.bar();
        Updates.check();
      } catch {
        /* offline / older server: the browser copy keeps working */
      }
    }, 500);
  },
  /** After every compile: raise the depth limit automatically when a deeper sub-flow is linked. */
  afterCompile(d, res) {
    if (!res || S.review || d !== S.doc) return;
    if (res.depthNeeded && res.depthNeeded !== d.depthLimit) {
      d.depthLimit = res.depthNeeded;
      App.saveNow(true);
      UI.toast(t('subDepthRaisedToast', { n: res.depthNeeded }), 'ok', 5000);
    }
  },
  /* ---------- navigation ---------- */
  open(blockId) {
    const comp = S.compiledShown || S.compiled,
      b = comp && comp.blockMap && comp.blockMap[blockId];
    if (!b) return;
    if (b.shared) return this.openShared(b.name);
    if (!b.linked) {
      UI.toast(t('subNotDefined', { x: b.name }), 'warn');
      return;
    }
    S.viewPath = [...(S.viewPath || []), ...b.chain];
    S.expanded = [];
    S.fitOnNextRender = true;
    this.hidePop();
    Model.sync();
    Render.run();
    const sec = ((S.compiled && S.compiled.doc) || this.docResult(S.doc)).sectionList.find(
      x => x.name === b.chain[b.chain.length - 1]
    );
    if (sec) Editor.jumpToLine(sec.line);
  },
  toggleExpand(blockId) {
    S.expanded = S.expanded.includes(blockId)
      ? S.expanded.filter(x => x !== blockId && !x.startsWith(blockId + '_'))
      : [...S.expanded, blockId];
    S.fitOnNextRender = true;
    this.hidePop();
    Model.sync();
    Render.run();
  },
  goLevel(n) {
    S.viewPath = (S.viewPath || []).slice(0, n);
    S.expanded = [];
    S.fitOnNextRender = true;
    Model.sync();
    Render.run();
  },
  async openShared(name) {
    this.hidePop();
    const d = S.doc,
      info = this.sharedFor(d)[name];
    if (!info) {
      UI.toast(t('iss_subMissingShared', { n: '', x: name }).replace(/^[^:]*:\s*/, ''), 'warn');
      return;
    }
    let localId = null;
    if (S.server && S.subCheck && S.subCheck.shared && S.subCheck.shared[name]) {
      const sid = S.subCheck.shared[name].id;
      for (const id of this.libDocs()) {
        const x = Docs.load(id);
        if (x && (x.sharedId === sid || (S.owner && id === sid))) {
          localId = id;
          break;
        }
      }
      if (!localId) {
        try {
          const sd = await Net.get(sid);
          const nd = Model.normalize({
            id: Util.newId(),
            name: sd.name,
            code: sd.code,
            src: sd.src,
            mode: sd.mode,
            dir: sd.dir,
            textDir: sd.textDir,
            colors: sd.colors,
            showNotes: sd.showNotes,
            sectionText: sd.sectionText,
            theme: Valid.theme(sd.theme),
            bg: Valid.bg(sd.bg),
            sharedId: sid,
            sharedRev: sd.rev,
            subLinks: this.fromServerLinks(sd.subLinks)
          });
          Docs.save(nd);
          localId = nd.id;
        } catch (e) {
          UI.toast(e.message, 'err');
          return;
        }
      }
    } else localId = info.id;
    if (!localId) return;
    const stack = [
      ...(S.navStack || []),
      { id: d.id, name: d.name, path: (S.viewPath || []).slice(), expanded: S.expanded.slice() }
    ];
    App.saveNow(true);
    App.openById(localId);
    S.navStack = stack;
    S.viewPath = [];
    S.expanded = [];
    this.bar();
  },
  fromServerLinks(links) {
    const out = {};
    for (const [k, v] of Object.entries(links || {})) if (v && v.id) out[k] = { sid: v.id, srev: v.rev };
    return out;
  },
  back() {
    if ((S.viewPath || []).length) return this.goLevel(S.viewPath.length - 1); // first go up inside this chart
    const stack = (S.navStack || []).slice(),
      prev = stack.pop();
    if (!prev) return;
    App.saveNow(true);
    App.openById(prev.id);
    S.navStack = stack;
    S.viewPath = prev.path;
    S.expanded = prev.expanded;
    S.fitOnNextRender = true;
    Model.sync();
    Render.run();
  },
  /* ---------- breadcrumb bar ---------- */
  bar() {
    const el = $('subBar');
    if (!el || !S.doc) return;
    const res = S.compiled && S.compiled.doc;
    const hasSubs = !!res && (res.sectionList.length || res.uses.shared.length || (S.compiled.blocks || []).length);
    const stack = S.navStack || [];
    if (!Model.isSimple(S.doc) || (!hasSubs && !stack.length && !(S.usedBy && S.usedBy.length))) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    const crumbs = [];
    stack.forEach((p, i) => crumbs.push(`<button class="crumb" data-stack="${i}">${Util.esc(p.name || '…')}</button>`));
    crumbs.push(
      `<button class="crumb${(S.viewPath || []).length ? '' : ' cur'}" data-lvl="0">${Util.esc((stack.length ? '@' : '') + (S.doc.name || ''))}</button>`
    );
    (S.viewPath || []).forEach((p, i) =>
      crumbs.push(
        `<button class="crumb${i === S.viewPath.length - 1 ? ' cur' : ''}" data-lvl="${i + 1}">${Util.esc(p)}</button>`
      )
    );
    const usedBy = S.subCheck && S.subCheck.src === (S.doc.src || '') ? S.subCheck.usedBy || [] : S.usedBy || [];
    el.innerHTML = `${(S.viewPath || []).length || stack.length ? `<button class="btn sm" id="subBack"><svg class="i"><use href="#i-back"/></svg>${Util.esc(t('subBack'))}</button>` : ''}
      <div class="crumbs">${crumbs.join('<span class="sep">›</span>')}</div><span class="spacer"></span>
      ${usedBy.length ? `<span class="tag" title="${Util.esc(usedBy.map(u => u.name).join(', '))}">${Util.esc(t('subUsedBy', { n: usedBy.length }))}</span>` : ''}
      ${S.checkMismatch ? `<span class="tag warn" title="${Util.esc(t('subMismatchHint'))}">⚠ ${Util.esc(t('subMismatch'))}</span>` : ''}
      ${res ? `<button class="btn sm ghost" id="subDepth" title="${Util.esc(t('subDepthHint'))}">${Util.esc(t('subDepth', { d: res.depth, l: res.depthLimit }))}</button>` : ''}`;
    el.querySelectorAll('[data-lvl]').forEach(b => (b.onclick = () => this.goLevel(+b.dataset.lvl)));
    el.querySelectorAll('[data-stack]').forEach(
      b =>
        (b.onclick = () => {
          const n = +b.dataset.stack;
          S.navStack = (S.navStack || []).slice(0, n + 1);
          S.viewPath = [];
          this.back();
        })
    );
    const bk = $('subBack');
    if (bk) bk.onclick = () => ((S.viewPath || []).length ? this.goLevel(S.viewPath.length - 1) : this.back());
    const dp = $('subDepth');
    if (dp)
      dp.onclick = async () => {
        const v = await UI.prompt(
          t('subDepthTitle'),
          t('subDepthPrompt', { max: Simple.DEPTH_CEILING }),
          String(res.depthLimit)
        );
        const n = parseInt(v, 10);
        if (!(n >= 1 && n <= Simple.DEPTH_CEILING)) return;
        S.doc.depthLimit = Math.max(n, res.depth);
        App.saveNow(true);
        Model.sync();
        Render.run();
      };
  },
  /* ---------- block popover (Open / Expand here) ---------- */
  pop(blockId, x, y) {
    const comp = S.compiledShown || S.compiled,
      b = comp && comp.blockMap && comp.blockMap[blockId];
    if (!b) return false;
    const el = $('subPop'),
      vp = $('canvasViewport').getBoundingClientRect();
    el.innerHTML = `<div class="ttl" dir="auto">${b.own ? Util.esc(b.own) + ' = ' : ''}${b.shared ? '@' : ''}${Util.esc(b.name)}</div>
      ${b.linked ? `<button class="btn sm" data-a="open"><svg class="i"><use href="#i-down"/></svg>${Util.esc(t('subOpen'))}</button>` : `<div class="note" style="margin:4px 0">${Util.esc(t('subNotDefined', { x: b.name }))}</div>`}
      ${b.linked && !b.shared ? `<button class="btn sm" data-a="exp">${b.expanded ? '⊖ ' + Util.esc(t('subCollapse')) : '⊕ ' + Util.esc(t('subExpand'))}</button>` : ''}
      ${S.review || ed().readOnly ? '' : `<button class="btn sm" data-a="ren">✎ ${Util.esc(t('subRename'))}</button>`}`;
    el.style.left = Math.min(vp.width - 190, Math.max(6, x - vp.left)) + 'px';
    el.style.top = Math.min(vp.height - 125, Math.max(6, y - vp.top + 8)) + 'px';
    el.classList.remove('hidden');
    el.querySelectorAll('[data-a]').forEach(
      btn =>
        (btn.onclick = e => {
          e.stopPropagation();
          if (btn.dataset.a === 'ren') this.rename(blockId);
          else btn.dataset.a === 'open' ? this.open(blockId) : this.toggleExpand(blockId);
        })
    );
    return true;
  },
  hidePop() {
    const el = $('subPop');
    if (el) el.classList.add('hidden');
  },
  /** Text after giving a sub-flow block its own name ('' = none): its line, and every go-to line that leads to it. */
  renamed(src, b, own) {
    const lines = src.split('\n'),
      ref = (b.shared ? '@' : '') + b.name,
      shown = own || b.name;
    const tail = (n, from, to) => {
      const l = (lines[n - 1] || '').replace(/\t/g, '    ').trimEnd();
      if (!l.endsWith(from)) return false;
      lines[n - 1] = l.slice(0, l.length - from.length) + to;
      return true;
    };
    if (!tail(b.line, b.raw, own ? own + ' = ' + ref : ref)) return null;
    let gotos = 0;
    for (const g of b.gotos)
      if (
        g.target !== (g.entry ? shown + ': ' + g.entry : shown) &&
        tail(g.line, g.target, g.entry ? shown + ': ' + g.entry : shown)
      )
        gotos++;
    return { src: lines.join('\n'), gotos };
  },
  async rename(blockId) {
    this.hidePop();
    const comp = S.compiledShown || S.compiled,
      b = comp && comp.blockMap && comp.blockMap[blockId],
      before = S.doc.src || '';
    if (!b || S.review || ed().readOnly) return;
    const v = await UI.prompt(t('subRenameTitle'), t('subRenameLabel', { x: b.name }), b.own || '');
    if (v == null) return;
    let own = v.replace(/\s+/g, ' ').trim();
    if (own && !b.own && this.key(own) === this.key(b.name)) own = ''; // that is what it is called already
    if (own === (b.own || '')) return;
    if (own && (own.length > 60 || /[=<>:]|^@/.test(own) || !this.key(own))) return UI.toast(t('subRenameBad'), 'warn');
    const plain = s => this.key(s).replace(/[?.!]$/, '');
    if (own && b.others.some(x => plain(x) === plain(own))) return UI.toast(t('subRenameTaken', { x: own }), 'warn');
    // someone else may have typed while the question was open: never edit a line that moved
    const r = (S.doc.src || '') === before && this.renamed(before, b, own);
    if (!r) return UI.toast(t('subRenameMoved'), 'warn');
    this.applyText(r.src);
    UI.toast(t(r.gotos ? 'subRenamedGoto' : 'subRenamed', { x: own || b.name, n: r.gotos }), 'ok');
  },
  /* ---------- tools: new / extract / link ---------- */
  async ask(title, defName, allowShared = true) {
    const html = `<div class="field"><label>${Util.esc(t('subName'))}</label><input class="inp" id="subNm" maxlength="60" value="${Util.esc(defName || '')}"></div>
      <div class="field"><label>${Util.esc(t('subWhere'))}</label>
      <label class="chk"><input type="radio" name="subWhere" value="local" checked> ${Util.esc(t('subLocal'))}</label>
      ${allowShared ? `<label class="chk"><input type="radio" name="subWhere" value="shared"> ${Util.esc(t('subShared'))}</label>` : ''}</div>`;
    return UI.dialog({
      title,
      html,
      buttons: [
        { label: t('cancel'), value: null },
        {
          label: t('ok'),
          primary: true,
          value: w => ({
            name: w.querySelector('#subNm').value.trim(),
            where: (w.querySelector('input[name=subWhere]:checked') || {}).value || 'local'
          })
        }
      ]
    });
  },
  validName(name, d) {
    if (!name || name.length > 60 || /[=<>]/.test(name)) {
      UI.toast(t('subBadName'), 'warn');
      return false;
    }
    const res = this.docResult(d);
    if (res.sectionList.some(x => this.key(x.name) === this.key(name))) {
      UI.toast(t('iss_subDuplicate', { n: '', x: name }).replace(/^[^:]*:\s*/, ''), 'warn');
      return false;
    }
    return true;
  },
  /** Create a shared sub-flow diagram (library + server when connected); returns the name to write after "sub: @". */
  async createShared(name, body) {
    const nd = Model.normalize({
      id: Util.newId(),
      name,
      mode: 'simple',
      src: body,
      folder: S.doc.folder,
      dir: S.doc.dir,
      textDir: S.doc.textDir,
      theme: S.doc.theme,
      bg: S.doc.bg
    });
    Docs.save(nd);
    const link = { id: nd.id };
    if (S.owner) {
      link.sid = nd.id;
      if (S.doc.sharedId) Owner.setShared(nd.id, true); // colleagues see this chart, so they need its sub-flow
    } else if (S.server && !S.server.read_only) {
      try {
        const sid = nd.id;
        const r = await Net.put(sid, {
          name,
          code: nd.code,
          src: body,
          mode: 'simple',
          dir: nd.dir,
          textDir: nd.textDir,
          theme: nd.theme,
          bg: nd.bg,
          author: S.settings.author || 'anonymous',
          base_rev: null
        });
        nd.sharedId = sid;
        nd.sharedRev = r.rev;
        nd.pubRev = nd.rev;
        Docs.save(nd);
        link.sid = sid;
        link.srev = r.rev;
      } catch (e) {
        UI.toast(e.message, 'warn', 6000);
      }
    }
    S.doc.subLinks = { ...(S.doc.subLinks || {}), [this.key(name)]: link };
    return name;
  },
  lineInfo() {
    const e = ed(),
      v = e.value,
      a = v.lastIndexOf('\n', e.selectionStart - 1) + 1;
    let b = v.indexOf(
      '\n',
      Math.max(e.selectionEnd - (e.selectionEnd > e.selectionStart && v[e.selectionEnd - 1] === '\n' ? 1 : 0), a)
    );
    if (b < 0) b = v.length;
    return { v, a, b, text: v.slice(a, b) };
  },
  /** The sub-flow word in the language of the text (Hebrew text gets the Hebrew keyword). */
  kw() {
    return Model.isRtl(S.doc) || (S.lang === 'he' && !(S.doc.src || '').trim()) ? 'תת-תהליך: ' : 'sub: ';
  },
  async newSub() {
    if (S.review || !Model.isSimple(S.doc)) return;
    const r = await this.ask(t('subNewTitle'), '');
    if (!r || !this.validName(r.name, S.doc)) return;
    const { v, a, text } = this.lineInfo(),
      ind = (text.match(/^\s*/) || [''])[0];
    const isEmpty = !text.trim(),
      at = isEmpty ? a : v.indexOf('\n', a) < 0 ? v.length : v.indexOf('\n', a);
    let ref = r.name;
    if (r.where === 'shared') ref = '@' + (await this.createShared(r.name, t('subFirstStep')));
    let nv = isEmpty
      ? v.slice(0, a) + ind + this.kw() + ref + v.slice(a + text.length)
      : v.slice(0, at) + '\n' + ind + this.kw() + ref + v.slice(at);
    if (r.where === 'local') nv = nv.replace(/\s*$/, '') + `\n\n== ${r.name} ==\n${t('subFirstStep')}\n`;
    this.applyText(nv);
  },
  async extract() {
    if (S.review || !Model.isSimple(S.doc)) return;
    const { v, a, b, text } = this.lineInfo();
    if (!text.trim()) {
      UI.toast(t('subSelectFirst'), 'warn');
      return;
    }
    const lines = text.split('\n'),
      ind = Math.min(...lines.filter(l => l.trim()).map(l => l.replace(/\t/g, '    ').match(/^ */)[0].length));
    const body = lines
      .map(l => l.replace(/\t/g, '    ').slice(ind))
      .join('\n')
      .replace(/\s+$/, '');
    if (/^==/m.test(body)) {
      UI.toast(t('subSelectFirst'), 'warn');
      return;
    }
    const r = await this.ask(t('subExtractTitle'), '');
    if (!r || !this.validName(r.name, S.doc)) return;
    let ref = r.name;
    if (r.where === 'shared') ref = '@' + (await this.createShared(r.name, body));
    let nv = v.slice(0, a) + ' '.repeat(ind) + this.kw() + ref + v.slice(b);
    if (r.where === 'local') nv = nv.replace(/\s*$/, '') + `\n\n== ${r.name} ==\n${body}\n`;
    this.applyText(nv);
    UI.toast(t('subExtracted', { x: r.name }));
  },
  async link() {
    if (S.review || !Model.isSimple(S.doc)) return;
    let items = [];
    if (S.server && !S.owner) {
      try {
        items = ((await Net.list()).items || [])
          .filter(x => x.mode === 'simple' && x.id !== S.doc.sharedId && ID_RE.test(x.id))
          .map(x => ({ id: x.id, name: x.name, server: true }));
      } catch {}
    } else
      items = this.libDocs()
        .map(id => Docs.load(id))
        .filter(x => x && x.id !== S.doc.id && Model.isSimple(x))
        .map(x => ({ id: x.id, name: x.name }));
    if (!items.length) {
      UI.toast(t('subNoShared'), 'warn');
      return;
    }
    const pick = await UI.dialog({
      title: t('subLinkTitle'),
      html: `<p class="note" style="margin-top:0">${Util.esc(t('subLinkIntro'))}</p><div class="pick">${items.map((x, i) => `<button class="btn" data-p="${i}" style="justify-content:flex-start;width:100%;margin-bottom:4px" dir="auto">@${Util.esc(x.name)}</button>`).join('')}</div>`,
      buttons: [{ label: t('cancel'), value: null }],
      onOpen: w =>
        w.querySelectorAll('[data-p]').forEach(
          b =>
            (b.onclick = () => {
              w._pick = +b.dataset.p;
              w.querySelector('[data-x]').click();
            })
        )
    });
    const idx = UI._lastPick;
    UI._lastPick = null;
    void pick;
    if (idx == null || !items[idx]) return;
    const it = items[idx];
    // refuse a loop before linking (the server checks again when saving)
    const test = {
      ...S.doc,
      src: (S.doc.src || '') + `\nsub: @${it.name}`,
      subLinks: { ...(S.doc.subLinks || {}), [this.key(it.name)]: it.server ? { sid: it.id } : { id: it.id } }
    };
    if (!it.server && this.localReaches(it.id, S.doc.id)) {
      UI.toast(
        t('iss_subCycle', { n: '', x: it.name })
          .replace(/^[^:]*:\s*/, '')
          .replace('{s}', ''),
        'err',
        6000
      );
      return;
    }
    if (S.owner && S.doc.sharedId && !(Owner.list.get(it.id) || {}).shared) {
      if (!(await UI.confirm(t('subLinkTitle'), t('subLinkShare', { x: it.name }), t('subLinkShareOk')))) return;
      if (!(await Owner.setShared(it.id, true))) return;
    }
    S.doc.subLinks = test.subLinks;
    const { v, a, text } = this.lineInfo(),
      ind = (text.match(/^\s*/) || [''])[0],
      at = v.indexOf('\n', a) < 0 ? v.length : v.indexOf('\n', a);
    this.applyText(
      text.trim()
        ? v.slice(0, at) + '\n' + ind + this.kw() + '@' + it.name + v.slice(at)
        : v.slice(0, a) + ind + this.kw() + '@' + it.name + v.slice(a + text.length)
    );
  },
  applyText(nv) {
    const e = ed(),
      st = e.scrollTop;
    Editor.set(nv);
    e.scrollTop = st;
    App.onCodeChanged();
  },
  menu(btn) {
    const r = btn.getBoundingClientRect(),
      m = $('subMenu');
    m.classList.toggle('hidden');
    if (m.classList.contains('hidden')) return;
    const rtl = document.documentElement.dir === 'rtl',
      w = m.offsetWidth;
    m.style.left = Math.max(8, Math.min(innerWidth - w - 8, rtl ? r.right - w : r.left)) + 'px';
    m.style.top = r.bottom + 4 + 'px';
    const close = e => {
      if (!m.contains(e.target) && !btn.contains(e.target)) {
        m.classList.add('hidden');
        document.removeEventListener('pointerdown', close, true);
      }
    };
    document.addEventListener('pointerdown', close, true);
  }
};
window.Subs = Subs;

/* ---------------- shared sub-flow updates (Accept / Keep previous) ---------------- */
const Updates = {
  pending: [],
  /** Shared sub-flows that changed since this chart last accepted them. */
  check() {
    const d = S.doc;
    if (!d || S.review || !Model.isSimple(d)) {
      this.pending = [];
      this.bar();
      return;
    }
    const shared = Subs.sharedFor(d),
      out = [];
    for (const [nm, info] of Object.entries(shared)) {
      const link = (d.subLinks || {})[Subs.key(nm)] || {};
      const seen = S.server ? link.srev : link.rev;
      if (info && info.rev != null && seen != null && info.rev > seen) out.push({ name: nm, info, seen });
      else if (info && info.rev != null && seen == null) {
        d.subLinks = {
          ...(d.subLinks || {}),
          [Subs.key(nm)]: {
            ...link,
            ...(S.server ? { srev: info.rev, sid: info.id } : { rev: info.rev, id: info.id, snap: this.srcOf(info.id) })
          }
        };
      }
    }
    this.pending = out;
    this.bar();
  },
  srcOf(id) {
    const x = id && Docs.load(id);
    return x && typeof x.src === 'string' ? x.src : undefined;
  },
  bar() {
    const el = $('subUpdate');
    if (!el) return;
    if (!this.pending.length) {
      el.classList.add('hidden');
      return;
    }
    const u = this.pending[0];
    el.innerHTML = `<svg class="i"><use href="#i-hist"/></svg><span>${Util.esc(t('subUpdated', { x: u.name, a: u.seen, b: u.info.rev }))}</span><span class="spacer"></span>
      <button class="btn sm" data-u="why">${Util.esc(t('auditBtn'))}</button><button class="btn sm primary" data-u="ok">${Util.esc(t('subAccept'))}</button><button class="btn sm" data-u="keep">${Util.esc(t('subKeep'))}</button>`;
    el.classList.remove('hidden');
    el.querySelector('[data-u=ok]').onclick = () => this.accept(u);
    el.querySelector('[data-u=keep]').onclick = () => this.keep(u);
    el.querySelector('[data-u=why]').onclick = () =>
      S.owner
        ? Owner.history(u.info.id)
        : S.server
          ? Audit.open(u.info.id, u.name)
          : UI.toast(t('subHistLocal'), 'warn');
  },
  record(action, u, extra) {
    S.doc.subLog = [
      ...(S.doc.subLog || []),
      {
        when: new Date().toISOString().slice(0, 19).replace('T', ' '),
        action,
        name: u.name,
        from: u.seen,
        to: u.info.rev,
        by: S.settings.author || '',
        ...extra
      }
    ].slice(-100);
  },
  accept(u) {
    const k = Subs.key(u.name),
      link = (S.doc.subLinks || {})[k] || {};
    S.doc.subLinks = {
      ...(S.doc.subLinks || {}),
      [k]: { ...link, ...(S.server ? { srev: u.info.rev } : { rev: u.info.rev, snap: this.srcOf(u.info.id) }) }
    };
    this.record('accept', u);
    App.saveNow(true);
    this.check();
    UI.toast(t('subAccepted', { x: u.name }));
  },
  /** Keep the version this chart used: copy it (local section or new shared sub-flow) and point this chart at the copy. */
  async keep(u) {
    let old = null;
    try {
      if (S.owner) {
        const p = Owner.path(u.info.id) + '/versions',
          v = ((await Net.api('GET', p)).items || []).filter(x => x.rev <= u.seen).sort((a, b) => b.rev - a.rev)[0];
        if (v) old = await Net.api('GET', p + '/' + v.rev);
      } else if (S.server) old = await Net.api('GET', `diagrams/${encodeURIComponent(u.info.id)}/versions/${u.seen}`);
      else {
        const h = Store.get('hist.' + u.info.id, []) || [];
        old =
          h
            .slice()
            .reverse()
            .find(x => x.rev === u.seen) || null;
      }
    } catch {}
    if ((!old || typeof old.src !== 'string') && !S.server) {
      const snap = ((S.doc.subLinks || {})[Subs.key(u.name)] || {}).snap;
      if (typeof snap === 'string') old = { src: snap };
    }
    if (!old || typeof old.src !== 'string') {
      UI.toast(t('subKeepMissing'), 'err', 6000);
      return;
    }
    const r = await Subs.ask(t('subKeepTitle', { x: u.name }), u.name + t('subKeptSuffix'));
    if (!r || !Subs.validName(r.name, S.doc)) return;
    const src = S.doc.src || '';
    const re = new RegExp(
      '^(\\s*(?:sub|תת תהליך|תת-תהליך|subprocess)\\s*:\\s*(?:[^@=\\n][^=\\n]*=\\s*)?)@\\s*' +
        u.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
        '\\s*$',
      'gmi'
    );
    let nv;
    if (r.where === 'local')
      nv = src.replace(re, `$1${r.name}`).replace(/\s*$/, '') + `\n\n== ${r.name} ==\n${old.src.replace(/\s+$/, '')}\n`;
    else {
      const nm = await Subs.createShared(r.name, old.src);
      nv = src.replace(re, `$1@${nm}`);
    }
    this.record('keep', u, { as: r.name, where: r.where });
    Subs.applyText(nv);
    App.saveNow(true);
    this.check();
    UI.toast(t('subKept', { x: r.name }));
  }
};
window.Updates = Updates;

/* ------------------------------ block notes ------------------------------ */
const Notes = {
  /** Note rows (marked with U+2063 by the checker) are drawn smaller and softer; every block with notes gets them as hover text. */
  style(svgEl, o) {
    svgEl.querySelectorAll('g.node text').forEach(tx => {
      const rows = [...tx.querySelectorAll(':scope > tspan')];
      let seen = false;
      rows.forEach(r => {
        if (r.textContent.includes('\u2063')) {
          seen = true;
          r.classList.add('fcNoteRow');
          r.style.fontSize = '0.8em';
          r.style.fontStyle = 'italic';
          r.style.opacity = '0.78';
        }
      });
      if (seen) tx.classList.add('fcHasNote');
    });
    const map = (o && o.notesOf) || {};
    svgEl.querySelectorAll('g.node').forEach(g => {
      const m = (g.id || '').match(/^flowchart-(.+)-\d+$/),
        notes = m && map[m[1]];
      if (!notes) return;
      const tt = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      tt.textContent = notes.join('\n');
      g.insertBefore(tt, g.firstChild);
    });
  }
};
