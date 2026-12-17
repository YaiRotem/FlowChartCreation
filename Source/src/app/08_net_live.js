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
  /** Share: on the computer that runs the server a menu (who can see this chart); elsewhere the publish window. */
  shareClick(ev) {
    if (S.owner) return Owner.shareMenu(ev);
    ev.stopPropagation();
    UI.closeMenus();
    this.shareCurrent();
  },
  showStatus() {
    if (!S.owner) $('shareBtn').querySelector('.lbl').textContent = $('shareBtn').title = t('share');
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
      const e = new Error(serverText(j, r.status));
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
    if (S.owner) return Owner.setShared(S.doc.id, true);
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
    if (S.owner) await Owner.sent(); // a save that is still on its way would meet the live session
    let res;
    try {
      res = await Net.api('POST', `live/${encodeURIComponent(id)}/join`, { name, init: init || undefined });
    } catch (e) {
      App.fatal(t('liveJoinFail', { e: e.message }));
      return false;
    }
    this.id = id;
    this.stopped = false;
    this.hist = [];
    this.owed = null;
    this.risk = false;
    LiveKeep.tab = Util.newId(); // an earlier session's unconfirmed text keeps its own place
    this.attach(res, true);
    document.body.classList.add('live');
    $('bannerLive').classList.remove('hidden');
    history.replaceState(null, '', location.pathname + '?live=' + encodeURIComponent(id));
    if (!this.listening) this.listen();
    this.poll();
    UI.toast(t('liveJoined'));
    LiveKeep.recover();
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
    this.remember(res.text);
    this.saveError = res.save_error || null;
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
    setInterval(() => this.beat(), 1500);
  },
  /** Called on every local change of the editor text. */
  onInput() {
    if (!this.on || this.applying || this.composing || !this.client) return;
    const v = ed().value;
    if (v === this.last) return;
    const op = LiveOT.Op.fromDiff(this.last, v, ed().selectionEnd);
    this.last = v;
    this.risk = true;
    this.ackAt = 0;
    this.client.local(op);
    if (!this.keepTimer) this.keepTimer = setTimeout(() => this.keep(), 120);
    this.scheduleSel();
  },
  sendOp(rev, op) {
    const seq = ++this.seq,
      body = { cid: this.cid, rev, op: op.ops, seq, sel: this.selNow() };
    this.sendChain = this.sendChain.then(async () => {
      for (let attempt = 0; this.on && !this.stopped; attempt++) {
        try {
          const r = await Net.api('POST', `live/${encodeURIComponent(this.id)}/op`, body);
          if (body.cid !== this.cid) return;
          this.setSaveError(r && r.save_error);
          this.status('ok');
          return;
        } catch (e) {
          if (body.cid !== this.cid) return; // joined again since: that took the text along
          if (e.status === 409 || e.status === 410 || e.status === 413 || e.status === 403) {
            if (e.status === 413) UI.toast(e.message, 'err', 6000);
            this.rejoin(e.status === 413);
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
        this.setSaveError(j.save_error);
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
        this.remember(this.shadow);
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
  /** Lost the session (server restarted, too far behind, …): join again and join my text with what the server has. */
  async rejoin(refused) {
    if (this.rejoining || !this.on) return;
    this.rejoining = true;
    this.cid = null;
    this.status('lost');
    if (refused) {
      // the server will never take this text (too long): it becomes a chart of its own
      LiveKeep.copy(this.record());
      this.risk = false;
      this.owed = null;
    }
    for (let attempt = 0; this.on && !this.stopped; attempt++) {
      try {
        const res = await Net.api('POST', `live/${encodeURIComponent(this.id)}/join`, {
          name: S.settings.author || 'Guest'
        });
        if (!this.on || this.stopped) break;
        this.onInput();
        const mine = this.mineNow(),
          hist = [...(this.owed ? this.owed.hist : []), ...this.hist],
          e = ed(),
          sel = [e.selectionStart, e.selectionEnd];
        const bring = this.risk && mine !== res.text;
        if (bring) {
          Model.sync();
          Docs.snapshot(S.doc, true);
        }
        this.hist = [];
        this.owed = null;
        this.attach(res, false);
        this.rejoining = false;
        if (bring) this.bring(mine, hist, sel);
        else UI.toast(t('liveRejoined'));
        this.keep();
        this.poll();
        return;
      } catch (e) {
        if (e.status === 404) {
          this.rejoining = false;
          this.keep(true);
          this.stop();
          if (S.owner) history.replaceState(null, '', location.pathname);
          else App.fatal(t('reviewGone'));
          setTimeout(() => LiveKeep.recover(), 300);
          return;
        }
        await new Promise(r => setTimeout(r, Math.min(10000, 1500 * (attempt + 1))));
      }
    }
    this.rejoining = false;
  },
  /* ---------- nothing typed is lost ---------- */
  hist: [], // texts the server had lately, oldest first: after a restart it may be back at any of them
  risk: false, // my typing may not be in the chart's file yet
  owed: null, // my text from before a reconnect, about to be joined with the server's
  saveError: null,
  remember(text) {
    const now = Date.now(),
      h = this.hist;
    if (h.length && h[h.length - 1].text === text) return;
    h.push({ t: now, text });
    while (h.length > 2 && now - h[1].t > 20000) h.shift();
    if (h.length > 60) h.splice(1, 1);
  },
  mineNow() {
    const v = this.last;
    return this.owed ? LiveKeep.merge(this.owed.hist, this.owed.mine, v) : v;
  },
  /** Join my text from before with the text the session has now. Several people may do this at once: one after the other, so shared lines come once. */
  bring(mine, hist, sel) {
    const o = (this.owed = { mine, hist, sel }),
      wait = Math.min(5, Math.max(0, this.people.length - 1)) * 600;
    this.risk = true;
    const go = () => {
      if (this.owed !== o || !this.on || !this.cid) return; // joining again takes it along
      if (this.composing) return setTimeout(go, 200);
      this.onInput();
      const now = this.last,
        m = LiveKeep.merge(hist, mine, now);
      this.owed = null;
      if (m !== now) {
        const keep = sel && Editor.mover(mine, m);
        Editor.set(m);
        if (keep) ed().setSelectionRange(keep(sel[0]), keep(sel[1]));
        App.onCodeChanged();
        UI.toast(t('liveRejoinedSent'), 'ok', 5000);
      } else UI.toast(t('liveRejoined'));
      this.keep();
    };
    if (wait) setTimeout(go, wait);
    else go();
  },
  record() {
    let h = this.owed ? [...this.owed.hist, ...this.hist] : this.hist;
    if (h.length > 8) h = h.filter((x, i) => i === 0 || i >= h.length - 3 || i % Math.ceil(h.length / 5) === 0);
    if (h.length * this.last.length > 1e6) h = [h[0], h[h.length - 1]];
    return {
      id: this.id,
      t: Date.now(),
      mode: S.doc.mode,
      name: S.doc.name,
      dir: S.doc.dir,
      textDir: S.doc.textDir,
      theme: S.doc.theme,
      bg: S.doc.bg,
      colors: S.doc.colors,
      text: this.mineNow(),
      hist: h.map(x => ({ t: x.t, text: x.text }))
    };
  },
  /** My unconfirmed text into this browser's storage; closed = this window will not look after it any more. */
  keep(closed) {
    clearTimeout(this.keepTimer);
    this.keepTimer = null;
    if (!this.on || !this.risk || !this.client) return;
    this.unsafe = !LiveKeep.write({ ...this.record(), closed: !!closed });
  },
  synced() {
    return !!this.client && !this.client.pending && !this.owed && !this.queue.length && !this.rejoining;
  },
  beat() {
    if (!this.on || !this.risk) return;
    if (this.synced() && !this.saveError && this.state === 'ok') {
      this.ackAt = this.ackAt || Date.now();
      if (Date.now() - this.ackAt > 6000) {
        // the server writes the file at the latest 3 seconds after a change
        this.risk = false;
        this.unsafe = false;
        LiveKeep.drop();
        return;
      }
    } else this.ackAt = 0;
    this.keep();
  },
  /** Wait until the server has everything I typed (not when it does not answer). */
  async settle(ms = 3000) {
    this.onInput();
    const end = Date.now() + ms;
    while (this.on && !this.synced() && this.state !== 'lost' && Date.now() < end) await Util.sleep(60);
    return this.synced();
  },
  setSaveError(code) {
    code = code || null;
    if (code === this.saveError) return;
    this.saveError = code;
    this.status(this.state);
  },
  /** For the header, while editing together: {cls, text, title} or null. */
  headState() {
    if (!this.on) return null;
    if (this.state === 'lost') return { cls: 'err', text: t('ownOfflineKept'), title: t('liveReconnecting') };
    if (this.saveError) return { cls: 'err', text: t('notSaved'), title: codeText(this.saveError) };
    return null;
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
      App.syncLook();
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
      App.syncLook();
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
    const was = this.state;
    this.state = st;
    b.classList.toggle('lost', st === 'lost' || !!this.saveError);
    $('liveState').textContent =
      st === 'lost'
        ? t('liveReconnecting')
        : this.saveError
          ? t('liveNotSaved', { e: codeText(this.saveError) })
          : t('liveBanner');
    if (was !== st || this.saveError !== this.shownError) App.updateSaveStatus();
    this.shownError = this.saveError;
  },
  async copyLink() {
    const ok = await Util.copyText(this.linkFor(this.id));
    UI.toast(ok ? t('copied') : t('copyFail'), ok ? 'ok' : 'err');
  },
  /** Leave the session. What the server has not confirmed stays in this browser and is brought in afterwards (LiveKeep). */
  async leave(silent) {
    if (!this.on || (this.leaving && !silent)) return;
    if (!silent) {
      this.leaving = true;
      $('liveState').textContent = t('ownSaving');
      await this.settle(3000);
      this.leaving = false;
      if (!this.on) return;
    } else this.onInput();
    this.keep(true);
    try {
      if (this.cid)
        navigator.sendBeacon(
          '/api/live/' + encodeURIComponent(this.id) + '/leave',
          new Blob([JSON.stringify({ cid: this.cid })], { type: 'application/json' })
        );
    } catch {}
    if (!silent) {
      App.saveNow(true);
      const down = this.state === 'lost';
      this.stop();
      if (S.owner) sessionStorage.setItem('fcc.leftLive', this.id); // others may go on: do not join again by itself
      if (down) {
        history.replaceState(null, '', location.pathname); // the page cannot be loaded now: stay here
        App.updateSaveStatus();
      } else location.href = location.pathname;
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

/* ---------------- live text that the server has not confirmed ---------------- */
// Each window keeps it under its own key. A record whose window was closed, reloaded or crashed is taken up by any window
// of this browser: joined with the chart as it is now, or kept as a chart of its own when there is no such chart any more.
const LiveKeep = {
  tab: Util.newId(),
  page: Util.newId(),
  pre: LS_PREFIX + 'live.',
  busy: false,
  waiting: new Set(), // charts with text that still has to be brought in
  write(rec) {
    try {
      localStorage.setItem(this.pre + this.tab, JSON.stringify(rec));
      return true;
    } catch {
      return false;
    }
  },
  drop() {
    try {
      localStorage.removeItem(this.pre + this.tab);
    } catch {}
  },
  init() {
    if (!/^https?:$/.test(location.protocol)) return;
    this.recover();
    setInterval(() => this.recover(), 3000);
  },
  async recover() {
    if (this.busy || (S.owner && Owner.paused)) return;
    this.busy = true;
    try {
      const keys = Object.keys(localStorage).filter(
        k => k.startsWith(this.pre) && !(Live.on && k === this.pre + this.tab)
      );
      const wait = new Set();
      for (const k of keys) {
        let rec = null;
        try {
          rec = JSON.parse(localStorage.getItem(k));
        } catch {}
        if (!rec || !ID_RE.test(rec.id || '') || typeof rec.text !== 'string' || !Array.isArray(rec.hist)) {
          localStorage.removeItem(k);
          continue;
        }
        if (!rec.closed && Date.now() - rec.t < 7000) {
          if (rec.mine === this.page) wait.add(rec.id);
          continue; // its window is alive
        }
        localStorage.setItem(k, JSON.stringify({ ...rec, closed: false, t: Date.now(), mine: this.page })); // ours for now
        let done = false;
        try {
          done = await this.giveBack(rec);
        } catch (e) {
          if (e.status) console.warn('FlowChartCreation: live text not brought in yet', e);
        }
        if (done) localStorage.removeItem(k);
        else wait.add(rec.id);
      }
      if ([...wait].join() !== [...this.waiting].join()) {
        this.waiting = wait;
        App.updateSaveStatus();
        Owner.drawWarn();
      }
    } catch {
    } finally {
      this.busy = false;
    }
  },
  /** → true when the text is safe elsewhere. */
  async giveBack(rec) {
    if (Live.on && Live.id === rec.id) {
      if (!Live.cid || Live.owed || S.doc.mode !== rec.mode) return false;
      Live.bring(rec.text, rec.hist, null);
      Live.keep();
      return true;
    }
    let cur = null;
    try {
      cur = await Net.get(rec.id);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    if (!cur && S.owner && Owner.list.has(rec.id)) {
      // it is Local now: the owner's own chart
      const doc = Owner.isOpen(rec.id) ? (App.saveNow(true), S.doc) : Docs.load(rec.id);
      if (doc && (doc.mode === 'simple' ? 'simple' : 'mermaid') === rec.mode) {
        const now = Model.editorText(doc),
          m = this.merge(rec.hist, rec.text, now);
        if (m === now) return true;
        const next = { ...doc };
        if (rec.mode === 'simple') next.src = m;
        else next.code = m;
        Model.normalize(next);
        if (doc === S.doc) Owner.show(next);
        Docs.save(doc === S.doc ? S.doc : next);
        UI.toast(t('liveBroughtIn', { n: doc.name }), 'ok', 6000);
        return true;
      }
    }
    if (!cur || (cur.mode === 'simple' ? 'simple' : 'mermaid') !== rec.mode) return this.copy(rec);
    const now = Model.editorText(cur);
    if (this.merge(rec.hist, rec.text, now) === now) return true;
    const base = 'live/' + encodeURIComponent(rec.id) + '/',
      j = await Net.api('POST', base + 'join', { name: S.settings.author || 'Guest' }),
      m = this.merge(rec.hist, rec.text, j.text);
    let bad = null;
    try {
      if (m !== j.text)
        await Net.api('POST', base + 'op', { cid: j.cid, rev: j.rev, op: LiveOT.Op.fromDiff(j.text, m).ops, seq: 1 });
    } catch (e) {
      bad = e;
    }
    const l = await Net.api('POST', base + 'leave', { cid: j.cid }).catch(() => null);
    if (bad) {
      if (bad.status === 413) return this.copy(rec);
      throw bad;
    }
    if (m !== j.text && !rec.told) {
      rec.told = true;
      UI.toast(t('liveBroughtIn', { n: cur.name }), 'ok', 6000);
    }
    return !!l && !l.save_error;
  },
  /** Keep the text as a chart of its own (in the owner's library, or in a colleague's browser). */
  copy(rec) {
    const simple = rec.mode === 'simple';
    const d = Model.normalize({
      id: Util.newId(),
      name: Owner.copyName(rec.name || t('untitled')),
      mode: rec.mode,
      src: simple ? rec.text : undefined,
      code: simple ? '' : rec.text,
      dir: rec.dir,
      textDir: rec.textDir,
      theme: Valid.theme(rec.theme),
      bg: Valid.bg(rec.bg),
      colors: rec.colors
    });
    if (rec.text.length > LIMITS.codeChars) {
      Files.download(new Blob([rec.text], { type: 'text/plain;charset=utf-8' }), Util.safeFileName(d.name) + '.txt');
      UI.toast(t('liveTooLongFile', { n: d.name }), 'warn', 12000);
      return true;
    }
    Docs.save(d);
    UI.toast(t('liveKeptCopy', { n: rec.name || '', c: d.name }), 'warn', 12000);
    return true;
  },
  /** Which of the server's earlier texts did it go on from? The latest one with nothing missing now. */
  pick(hist, theirs) {
    const have = new Set(theirs.split('\n'));
    let best = null,
      least = Infinity;
    for (const h of hist) {
      if (h.text === theirs) return theirs;
      const gone = h.text.split('\n').filter(x => !have.has(x)).length;
      if (gone <= least) {
        least = gone;
        best = h.text;
      }
    }
    return best ?? '';
  },
  /** Pairs [i, j] of equal lines, in order (longest common subsequence). */
  pairs(a, b) {
    const out = [];
    let p = 0,
      q = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) out.push([p, p++]);
    while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
    const n = a.length - p - q,
      m = b.length - p - q;
    if (n && m && n * m <= 9e6) {
      const w = m + 1,
        L = new Uint16Array((n + 1) * w);
      for (let i = n - 1; i >= 0; i--)
        for (let j = m - 1; j >= 0; j--)
          L[i * w + j] =
            a[p + i] === b[p + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      for (let i = 0, j = 0; i < n && j < m;)
        if (a[p + i] === b[p + j]) out.push([p + i++, p + j++]);
        else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++;
        else j++;
    }
    for (let k = q; k > 0; k--) out.push([a.length - k, b.length - k]);
    return out;
  },
  /** Three-way join by lines: both people's changes; where both changed the same place, the lines of both. */
  merge(hist, mine, theirs) {
    if (mine === theirs) return theirs;
    const base = this.pick(hist, theirs);
    if (base === theirs) return mine;
    if (base === mine) return theirs;
    const O = base.split('\n'),
      M = mine.split('\n'),
      T = theirs.split('\n');
    const om = new Map(this.pairs(O, M)),
      ot = new Map(this.pairs(O, T)),
      out = [];
    const part = (o, m, x) => {
      const s = l => l.join('\n') + ':' + l.length;
      if (s(m) === s(o)) return x;
      if (s(x) === s(o) || s(x) === s(m)) return m;
      const old = new Set(o),
        res = [];
      // the same line, typed further on one side only: the longer one is enough
      const grown = (l, other) => other.some(y => y !== l && y.startsWith(l) && o.some(z => z && l.startsWith(z)));
      let i = 0,
        j = 0;
      for (const [a, b] of [...this.pairs(m, x), [m.length, x.length]]) {
        for (; j < b; j++) if (!old.has(x[j]) && !grown(x[j], m)) res.push(x[j]);
        for (; i < a; i++) if (!old.has(m[i]) && !grown(m[i], x)) res.push(m[i]);
        if (a < m.length) res.push(m[a]);
        i = a + 1;
        j = b + 1;
      }
      return res;
    };
    let o0 = 0,
      m0 = 0,
      t0 = 0;
    for (let i = 0; i <= O.length; i++) {
      const end = i === O.length;
      if (!end && !(om.has(i) && ot.has(i))) continue;
      const m1 = end ? M.length : om.get(i),
        t1 = end ? T.length : ot.get(i);
      out.push(...part(O.slice(o0, i), M.slice(m0, m1), T.slice(t0, t1)));
      if (!end) out.push(O[i]);
      o0 = i + 1;
      m0 = m1 + 1;
      t0 = t1 + 1;
    }
    return out.join('\n');
  }
};
window.LiveKeep = LiveKeep;
