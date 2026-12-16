/* ---------------------------- network --------------------------- */
const Net = {
  async detect() {
    if (!/^https?:$/.test(location.protocol)) return null;
    this.noAnswer = false;
    try {
      const r = await Util.fetchT('/api/health', {}, 2000);
      if (!r.ok) return null;
      const j = await r.json();
      if (j && j.app === 'FlowChartCreation') {
        S.server = j;
        this.showStatus();
        return j;
      }
    } catch (e) {
      this.noAnswer = !(e instanceof SyntaxError);
    }
    return null;
  },
  showStatus() {
    const el = $('netStatus');
    if (S.owner) Owner.showNet();
    if (!S.server || S.owner) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    el.querySelector('.lbl').textContent = S.server.read_only
      ? t('netReadOnly')
      : t('netConnected', {
          h: ((S.server.lan_urls && S.server.lan_urls[0]) || location.host).replace(/^https?:\/\//, '')
        });
  },
  async api(method, path, body) {
    const r = await Util.fetchT(
      '/api/' + path,
      {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined
      },
      6000
    );
    let j = null;
    try {
      j = await r.json();
    } catch {}
    if (!r.ok) {
      const e = new Error((j && j.error) || 'HTTP ' + r.status);
      e.status = r.status;
      e.data = j;
      throw e;
    }
    return j;
  },
  list() {
    return this.api('GET', 'diagrams');
  },
  get(id) {
    return this.api('GET', 'diagrams/' + encodeURIComponent(id));
  },
  put(id, body) {
    return this.api('PUT', 'diagrams/' + encodeURIComponent(id), body);
  },
  del(id) {
    return this.api('DELETE', 'diagrams/' + encodeURIComponent(id));
  },
  reviewLinks(id) {
    if (S.owner && Owner.bases().length) return Owner.bases().map(b => b + '/?view=' + encodeURIComponent(id));
    const bases = S.server && S.server.lan_urls && S.server.lan_urls.length ? S.server.lan_urls : [location.origin];
    return bases.map(b => b.replace(/\/$/, '') + '/?view=' + encodeURIComponent(id));
  },
  async shareCurrent() {
    if (S.owner) return Owner.share();
    if (!S.server) {
      await Net.detect();
    }
    if (!S.server) {
      UI.dialog({
        title: t('shareTitle'),
        html: `<p class="note">${t('shareNeedServer')}<br><br>${t('netHow')}</p>`,
        buttons: [{ label: t('close'), value: null, primary: true }]
      });
      return;
    }
    if (S.server.read_only) {
      UI.toast(t('readOnlyServer'), 'warn');
      return;
    }
    if (Render.lastOkGuard()) return;
    const author = await UI.prompt(t('shareTitle'), t('shareAuthor'), S.settings.author || '');
    if (author == null) return;
    App.setSetting('author', author.trim().slice(0, 40));
    App.saveNow();
    await this.publish(false);
  },
  /** Sharing a chart shares its sub-flows too: publish the library sub-flows it uses (deepest first) and return links with server ids. */
  async publishLinked(d, seen = new Set([d.id])) {
    const links = {};
    for (const nm of Subs.refs(d)) {
      const k = Subs.key(nm),
        cur = (d.subLinks || {})[k] || {};
      const id = Subs.resolveLocal(nm, d),
        x = id && !seen.has(id) ? Docs.load(id) : null;
      if (x && Model.isSimple(x)) {
        seen.add(id);
        const childLinks = await this.publishLinked(x, seen);
        if (!x.sharedId || x.pubRev !== x.rev) {
          const sidX = x.sharedId || x.id;
          try {
            const r = await this.put(sidX, {
              name: x.name,
              code: x.code,
              src: x.src,
              mode: 'simple',
              dir: x.dir || 'TD',
              textDir: x.textDir || 'auto',
              theme: x.theme,
              bg: x.bg,
              colors: x.colors,
              showNotes: x.showNotes !== false,
              sectionText: x.sectionText || 'inside',
              author: S.settings.author || 'anonymous',
              base_rev: x.sharedRev ?? null,
              subLinks: childLinks,
              depthLimit: x.depthLimit
            });
            x.sharedId = sidX;
            x.sharedRev = r.rev;
            x.pubRev = x.rev;
            Docs.save(x);
            x.pubRev = x.rev;
            Docs.save(x);
          } catch (e) {
            UI.toast(t('subPublishFail', { x: x.name, e: e.message }), 'warn', 7000);
          }
        }
        if (x.sharedId) links[k] = { id: x.sharedId, rev: cur.srev != null ? cur.srev : x.sharedRev };
      } else if (cur.sid) links[k] = { id: cur.sid, rev: cur.srev != null ? cur.srev : null };
    }
    return links;
  },
  async publish(force) {
    const d = S.doc,
      sid = d.sharedId || d.id;
    try {
      const subLinks = d.mode === 'simple' ? await this.publishLinked(d) : {};
      const res = await this.put(sid, {
        name: d.name,
        code: d.code,
        src: d.mode === 'simple' ? d.src : null,
        mode: d.mode || 'mermaid',
        dir: d.dir || 'TD',
        textDir: d.textDir || 'auto',
        theme: d.theme,
        bg: d.bg,
        colors: d.colors,
        showNotes: d.showNotes !== false,
        sectionText: d.sectionText || 'inside',
        author: S.settings.author || 'anonymous',
        base_rev: force ? null : (d.sharedRev ?? null),
        force: !!force,
        subLinks,
        depthLimit: d.depthLimit
      });
      d.sharedId = sid;
      d.sharedRev = res.rev;
      App.saveNow(true);
      // verify round-trip
      const back = await this.get(sid);
      if (back.code !== d.code) throw new Error('verification failed (server copy differs)');
      const links = this.reviewLinks(sid),
        live = Live.linkFor(sid);
      const go = await UI.dialog({
        title: t('shareTitle'),
        size: 'md',
        html:
          `<p style="margin-top:0">${Util.esc(t('shareDone', { r: res.rev }))}</p>` +
          `<h4 style="margin:12px 0 6px">${Util.esc(t('liveViewLink'))}</h4>` +
          links
            .map(
              (l, i) =>
                `<div class="linkrow"><input class="inp" readonly value="${Util.esc(l)}" id="lnk${i}"><button class="btn sm" onclick="UI.copyFrom('lnk${i}')">${t('copy')}</button></div>`
            )
            .join('') +
          `<h4 style="margin:14px 0 6px">${Util.esc(t('liveEditLink'))}</h4><div class="linkrow"><input class="inp" readonly value="${Util.esc(live)}" id="lnkLive"><button class="btn sm" onclick="UI.copyFrom('lnkLive')">${t('copy')}</button></div>` +
          `<p class="note" style="margin-top:8px">${Util.esc(t('liveShareNote'))}</p>`,
        buttons: [
          { label: t('close'), value: null },
          { label: t('liveStartNow'), value: 'live', primary: true }
        ]
      });
      if (go === 'live') Live.start(sid);
    } catch (e) {
      if (e.status === 409 && e.data && e.data.current) {
        const c = e.data.current;
        const choice = await UI.dialog({
          title: t('conflictTitle'),
          html: `<p>${Util.esc(t('conflictMsg', { a: c.author || '?', r: c.rev }))}</p>`,
          buttons: [
            { label: t('cancel'), value: 'cancel' },
            { label: t('loadTheirs'), value: 'theirs' },
            { label: t('overwrite'), value: 'mine', primary: true }
          ]
        });
        if (choice === 'mine') return this.publish(true);
        if (choice === 'theirs') {
          const s = await this.get(sid);
          Docs.snapshot(S.doc, true);
          Object.assign(
            S.doc,
            Model.normalize({
              code: s.code,
              src: s.src,
              mode: s.mode,
              dir: s.dir,
              name: s.name,
              theme: Valid.theme(s.theme),
              bg: Valid.bg(s.bg),
              sharedRev: s.rev
            })
          );
          App.saveNow(true);
          App.openDoc(S.doc);
        }
        return;
      }
      UI.toast(
        t('exportFail', { e: e.message }) +
          (e.data && e.data.problems ? ' – ' + e.data.problems.map(p => p.message).join(' ') : ''),
        'err',
        8000
      );
    }
  }
};
Render.lastOkGuard = function () {
  Model.sync();
  if (!S.lastRenderOk || S.lastRenderedCode !== S.doc.code) {
    UI.toast(Model.isSimple(S.doc) ? t('exportIssues') : t('exportStale'), 'err', 5000);
    return true;
  }
  return false;
};

/* -------------------------- live editing -------------------------- */
// Several people type in the same diagram at once (through server.py). LiveOT keeps everyone's text identical.
const Live = {
  on: false,
  id: null,
  cid: null,
  color: null,
  client: null,
  seq: 0,
  mrev: -1,
  prev: -1,
  people: [],
  last: '',
  applying: false,
  composing: false,
  queue: [],
  stopped: false,
  sendChain: Promise.resolve(),
  selTimer: null,
  lastSel: '',
  codeTimer: null,
  failCount: 0,
  linkFor(id) {
    const b =
      (S.owner && Owner.bases()[0]) || (S.server && S.server.lan_urls && S.server.lan_urls[0]) || location.origin;
    return b.replace(/\/$/, '') + '/?live=' + encodeURIComponent(id);
  },
  /** Join (or start) a live session. init = {text, meta, code} when the starter's copy should seed a brand-new session. */
  async start(id, init) {
    if (!ID_RE.test(id)) return false;
    await Net.detect();
    if (!S.server) {
      App.fatal(t('shareNeedServer') + ' ' + t('liveNeedServer'));
      return false;
    }
    if (S.server.read_only) {
      App.fatal(t('readOnlyServer'));
      return false;
    }
    let name = (S.settings.author || '').trim();
    if (!name) {
      name = await UI.prompt(t('liveNameTitle'), t('liveNamePrompt'), '');
      if (name == null) {
        if (!S.doc || S.doc.id === 'live') location.href = location.pathname;
        return false;
      }
      name = name.trim().slice(0, 40) || 'Guest';
      App.setSetting('author', name);
    }
    let res;
    try {
      res = await Net.api('POST', `live/${encodeURIComponent(id)}/join`, { name, init: init || undefined });
    } catch (e) {
      App.fatal(t('liveJoinFail', { e: e.message }));
      return false;
    }
    this.id = id;
    this.stopped = false;
    this.attach(res, true);
    document.body.classList.add('live');
    $('bannerLive').classList.remove('hidden');
    history.replaceState(null, '', location.pathname + '?live=' + encodeURIComponent(id));
    if (!this.listening) this.listen();
    this.poll();
    UI.toast(t('liveJoined'));
    return true;
  },
  /** Load the server state into the editor and a local library copy (kept up to date while editing). */
  attach(res, first) {
    this.cid = res.cid;
    this.color = res.color;
    this.mrev = res.mrev;
    this.prev = -1;
    this.seq = 0;
    this.queue = [];
    this.failCount = 0;
    const m = res.meta || {};
    let local = null;
    try {
      for (const x of Docs.index()) {
        const d = Docs.load(x.id);
        if (d && d.sharedId === this.id) {
          local = d;
          break;
        }
      }
    } catch {}
    const base = local || { id: Util.newId(), sharedId: this.id };
    const doc = Model.normalize({
      ...base,
      name: m.name || base.name || this.id,
      mode: m.mode === 'mermaid' ? 'mermaid' : 'simple',
      src: m.mode === 'mermaid' ? base.src : res.text,
      code: m.mode === 'mermaid' ? res.text : base.code || '',
      dir: m.dir,
      textDir: m.textDir,
      theme: Valid.theme(m.theme),
      bg: Valid.bg(m.bg),
      sharedId: this.id
    });
    if (local && !first) Docs.snapshot(local, true);
    this.applying = true;
    this.on = true;
    App.openDoc(doc);
    try {
      Docs.save(S.doc);
    } catch {}
    this.last = ed().value;
    this.applying = false;
    if (this.last !== res.text) console.warn('live: editor text differs from server text after join');
    this.shadow = res.text; // the server's text at client.rev (what we know for sure is stored)
    this.client = new LiveOT.Client(res.rev, {
      send: (rev, op) => this.sendOp(rev, op),
      applyRemote: op => this.applyRemote(op)
    });
    this.setPeople(res.people || [], res.prev);
    this.status('ok');
  },
  listen() {
    this.listening = true;
    const e = ed();
    e.addEventListener('compositionstart', () => {
      this.composing = true;
    });
    e.addEventListener('compositionend', () => {
      this.composing = false;
      setTimeout(() => {
        this.onInput();
        this.drain();
      }, 0);
    });
    ['select', 'keyup', 'mouseup', 'focus'].forEach(ev => e.addEventListener(ev, () => this.scheduleSel()));
    addEventListener('pagehide', () => this.leave(true));
  },
  /** Called on every local change of the editor text. */
  onInput() {
    if (!this.on || this.applying || this.composing || !this.client) return;
    const v = ed().value;
    if (v === this.last) return;
    const op = LiveOT.Op.fromDiff(this.last, v, ed().selectionEnd);
    this.last = v;
    this.client.local(op);
    this.scheduleSel();
  },
  sendOp(rev, op) {
    const seq = ++this.seq,
      body = { cid: this.cid, rev, op: op.ops, seq, sel: this.selNow() };
    this.sendChain = this.sendChain.then(async () => {
      for (let attempt = 0; this.on && !this.stopped; attempt++) {
        try {
          await Net.api('POST', `live/${encodeURIComponent(this.id)}/op`, body);
          this.status('ok');
          return;
        } catch (e) {
          if (e.status === 409 || e.status === 410 || e.status === 413 || e.status === 403) {
            if (e.status === 413) UI.toast(e.message, 'err', 6000);
            this.rejoin();
            return;
          }
          this.status('lost');
          await new Promise(r => setTimeout(r, Math.min(8000, 800 * (attempt + 1))));
        }
      }
    });
  },
  async poll() {
    const my = this.cid;
    while (this.on && !this.stopped && this.cid === my) {
      try {
        const q = `live/${encodeURIComponent(this.id)}/poll?cid=${my}&rev=${this.client.rev + this.queue.length}&mrev=${this.mrev}&prev=${this.prev}`;
        const r = await Util.fetchT('/api/' + q, {}, 40000);
        let j = null;
        try {
          j = await r.json();
        } catch {}
        if (this.cid !== my) return;
        if (!r.ok) {
          if (r.status === 409 || r.status === 410) {
            this.rejoin();
            return;
          }
          throw new Error((j && j.error) || 'HTTP ' + r.status);
        }
        this.failCount = 0;
        this.status('ok');
        for (const h of j.ops || []) this.queue.push(h);
        this.drain();
        if (j.meta && j.mrev !== this.mrev) this.applyMeta(j.meta);
        this.mrev = j.mrev;
        this.setPeople(j.people || [], j.prev);
      } catch (e) {
        if (this.cid !== my || !this.on) return;
        this.failCount++;
        this.status('lost');
        await new Promise(r => setTimeout(r, Math.min(10000, 1000 * this.failCount)));
      }
    }
  },
  drain() {
    if (this.composing) return;
    while (this.queue.length) {
      const h = this.queue.shift();
      try {
        const op = new LiveOT.Op(h.op);
        this.shadow = op.apply(this.shadow);
        this.client.server(op, h.cid === this.cid);
      } catch (e) {
        console.warn(e);
        this.rejoin();
        return;
      }
      if (h.agent) UI.toast(t('liveAgentChanged', { a: h.agent, r: h.reason || '' }), 'ok', 7000);
    }
  },
  applyRemote(op) {
    const e = ed(),
      s0 = e.selectionStart,
      s1 = e.selectionEnd,
      st = e.scrollTop,
      sl = e.scrollLeft,
      focused = document.activeElement === e;
    const nv = op.apply(this.last);
    this.applying = true;
    e.value = nv;
    this.last = nv;
    if (focused) e.setSelectionRange(op.transformIndex(s0, true), op.transformIndex(s1, true)); // text typed by others at my caret goes after it, so two people typing at the same spot don't interleave
    e.scrollTop = st;
    e.scrollLeft = sl;
    this.applying = false;
    Editor.updateMeta();
    App.onCodeChanged(true);
  },
  /** Lost the session (server restarted, too far behind, …): join again; unsent changes are kept in History. */
  async rejoin() {
    if (this.rejoining || !this.on) return;
    this.rejoining = true;
    this.cid = null;
    this.status('lost');
    for (let attempt = 0; this.on && !this.stopped; attempt++) {
      try {
        const res = await Net.api('POST', `live/${encodeURIComponent(this.id)}/join`, {
          name: S.settings.author || 'Guest'
        });
        const mine = ed().value,
          lost = mine !== res.text;
        // Server still has exactly what we last saw (e.g. it restarted after saving)? Then re-send our unsent changes on top.
        const resend = lost && res.text === this.shadow;
        if (lost) {
          Model.sync();
          Docs.snapshot(S.doc, true);
        }
        this.attach(res, false);
        this.rejoining = false;
        if (resend) {
          Editor.set(mine);
          App.onCodeChanged();
        }
        UI.toast(
          resend ? t('liveRejoinedSent') : lost ? t('liveRejoinedLost') : t('liveRejoined'),
          lost && !resend ? 'warn' : 'ok',
          lost && !resend ? 7000 : 3000
        );
        this.poll();
        return;
      } catch (e) {
        if (e.status === 404) {
          this.rejoining = false;
          this.stop();
          App.fatal(t('reviewGone'));
          return;
        }
        await new Promise(r => setTimeout(r, Math.min(10000, 1500 * (attempt + 1))));
      }
    }
    this.rejoining = false;
  },
  meta() {
    const d = S.doc;
    return {
      name: d.name,
      mode: d.mode,
      dir: d.dir,
      textDir: d.textDir || 'auto',
      theme: d.theme,
      bg: d.bg,
      colors: d.colors || null,
      showNotes: d.showNotes !== false,
      sectionText: d.sectionText || 'inside'
    };
  },
  metaChanged() {
    if (!this.on || this.applying || !this.cid) return;
    Net.api('POST', `live/${encodeURIComponent(this.id)}/meta`, { cid: this.cid, meta: this.meta() })
      .then(r => {
        if (r && r.mrev) this.mrev = r.mrev;
      })
      .catch(() => {});
  },
  applyMeta(m) {
    const d = S.doc;
    let themeChanged = false,
      dirChanged = false;
    if (m.name && m.name !== d.name) {
      d.name = m.name;
      $('docName').value = d.name;
      document.title = d.name + ' – FlowChartCreation';
    }
    if (m.theme && m.theme !== d.theme) {
      d.theme = Valid.theme(m.theme);
      $('themeSelect').value = d.theme;
      Render.configured = null;
      themeChanged = true;
    }
    if (m.bg && m.bg !== d.bg) {
      d.bg = Valid.bg(m.bg);
      $('bgSelect').value = d.bg;
      $('canvasViewport').className = 'bg-' + d.bg;
      themeChanged = true;
    }
    if (m.dir && m.dir !== d.dir) {
      d.dir = m.dir;
      $('dirSelect').value = d.dir;
      dirChanged = true;
    }
    if (m.textDir && m.textDir !== d.textDir) {
      d.textDir = m.textDir;
      dirChanged = true;
    }
    if ('colors' in m && JSON.stringify(Colors.clean(m.colors)) !== JSON.stringify(d.colors || null)) {
      d.colors = Colors.clean(m.colors);
      themeChanged = true;
    }
    if (typeof m.showNotes === 'boolean' && m.showNotes !== (d.showNotes !== false)) {
      d.showNotes = m.showNotes;
      themeChanged = true;
    }
    if (['inside', 'above', 'left', 'right'].includes(m.sectionText) && m.sectionText !== (d.sectionText || 'inside')) {
      d.sectionText = m.sectionText;
      themeChanged = true;
    }
    if (themeChanged || dirChanged) {
      Model.sync();
      App.applyEditorDir();
      if (dirChanged) S.fitOnNextRender = true;
      App.saveNow(true);
      Render.run();
    } else App.saveNow(true);
  },
  selNow() {
    const e = ed();
    return [e.selectionStart, e.selectionEnd];
  },
  scheduleSel() {
    if (!this.on || !this.cid) return;
    clearTimeout(this.selTimer);
    this.selTimer = setTimeout(() => {
      const sel = this.selNow(),
        k = sel.join(',');
      if (k === this.lastSel || (this.client && this.client.pending)) return;
      this.lastSel = k;
      Net.api('POST', `live/${encodeURIComponent(this.id)}/sel`, { cid: this.cid, sel }).catch(() => {});
    }, 350);
  },
  /** After a successful render: tell the server the generated Mermaid code, so the shared file and review links stay complete. */
  rendered() {
    if (!this.on || !this.cid || !Model.isSimple(S.doc)) return;
    clearTimeout(this.codeTimer);
    this.codeTimer = setTimeout(() => {
      if (!this.client || this.client.pending || ed().value !== this.last) return;
      Net.api('POST', `live/${encodeURIComponent(this.id)}/code`, {
        cid: this.cid,
        rev: this.client.rev,
        code: S.doc.code
      }).catch(() => {});
    }, 1200);
  },
  setPeople(list, prev) {
    if (typeof prev === 'number') this.prev = prev;
    this.people = list;
    const box = $('livePeople');
    if (!box) return;
    box.innerHTML = list
      .map(
        p =>
          `<span class="lp" title="${Util.esc(p.name)}"><i style="background:${/^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#888'}"></i>${Util.esc(p.name)}${p.cid === this.cid ? ` <small>(${Util.esc(t('liveYou'))})</small>` : ''}</span>`
      )
      .join('');
    $('liveCount').textContent = t('livePeople', { n: list.length });
    Editor.updateMeta();
  },
  /** Line number → colours of the other editors' carets (for the gutter). */
  marks() {
    const out = {};
    if (!this.on) return out;
    const v = ed().value;
    for (const p of this.people) {
      if (p.cid === this.cid || !p.sel) continue;
      const pos = Math.min(v.length, p.sel[1] | 0);
      let line = 1;
      for (let i = 0; i < pos; i++) if (v.charCodeAt(i) === 10) line++;
      (out[line] = out[line] || []).push(p);
    }
    return out;
  },
  status(st) {
    const b = $('bannerLive');
    if (!b) return;
    b.classList.toggle('lost', st === 'lost');
    $('liveState').textContent = st === 'lost' ? t('liveReconnecting') : t('liveBanner');
  },
  async copyLink() {
    const ok = await Util.copyText(this.linkFor(this.id));
    UI.toast(ok ? t('copied') : t('copyFail'), ok ? 'ok' : 'err');
  },
  leave(silent) {
    if (!this.on) return;
    try {
      if (this.cid)
        navigator.sendBeacon(
          '/api/live/' + encodeURIComponent(this.id) + '/leave',
          new Blob([JSON.stringify({ cid: this.cid })], { type: 'application/json' })
        );
    } catch {}
    if (!silent) {
      App.saveNow(true);
      this.stop();
      if (S.owner) sessionStorage.setItem('fcc.leftLive', this.id); // others may go on: do not join again by itself
      location.href = location.pathname;
    }
  },
  stop() {
    this.on = false;
    this.stopped = true;
    this.cid = null;
    document.body.classList.remove('live');
    $('bannerLive').classList.add('hidden');
  }
};
window.Live = Live;
