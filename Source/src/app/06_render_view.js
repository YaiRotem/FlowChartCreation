/* ---------------------------- render ---------------------------- */
const Render = {
  configured: null,
  configure(theme) {
    if (this.configured === theme) return;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      fontFamily: FONT_STACK,
      htmlLabels: false, // real SVG <text> → exact PNG/PDF export and correct Hebrew shaping
      themeVariables: { fontFamily: FONT_STACK },
      flowchart: { htmlLabels: false, useMaxWidth: false, curve: 'basis' },
      sequence: { useMaxWidth: false },
      gantt: { useMaxWidth: false },
      class: { useMaxWidth: false, htmlLabels: false },
      state: { useMaxWidth: false },
      er: { useMaxWidth: false },
      journey: { useMaxWidth: false },
      pie: { useMaxWidth: false },
      mindmap: { useMaxWidth: false },
      timeline: { useMaxWidth: false },
      gitGraph: { useMaxWidth: false }
    });
    this.configured = theme;
  },
  /** Render code to an SVG string (no DOM side effects left behind). */
  _lock: Promise.resolve(),
  /** Serialized: configure + render must be atomic, otherwise overlapping renders can pick up another theme. */
  toSvg(code, theme) {
    const job = this._lock.then(() => this._toSvg(code, theme));
    this._lock = job.catch(() => {});
    return job;
  },
  async _toSvg(code, theme) {
    this.configure(theme);
    const id = 'mmd' + ++S.renderSeq + '_' + Math.random().toString(36).slice(2, 6);
    try {
      await mermaid.parse(code);
      const { svg } = await mermaid.render(id, code);
      return svg;
    } finally {
      for (const x of [id, 'd' + id, 'i' + id]) document.getElementById(x)?.remove();
    }
  },
  /** Post-process: fix Hebrew bidi in SVG text and record natural size. */
  finalize(svgEl, o = {}) {
    svgEl.removeAttribute('style');
    svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    // tidy loop arrows (simple mode: draw the loops left out of the layout; Mermaid mode: re-route upstream arrows)
    try {
      const dir = Arrows.flowDir(o.code || '');
      if (dir && svgEl.getAttribute('aria-roledescription') === 'flowchart-v2') {
        let done = false; // workflow text: the level layout places every block and arrow (Mermaid's own layout stays as the fallback)
        if (o.levels) {
          try {
            done = Levels.apply(svgEl, o, {
              dir,
              rtl: !!o.rtl,
              bandAt: o.bandAt,
              hint: t('bandDragHint'),
              bg: o.bg,
              theme: o.theme
            });
          } catch (e) {
            console.warn('level layout skipped:', e);
          }
        }
        if (!done) {
          if (o.loops)
            Arrows.drawLoops(svgEl, o.loops, {
              dir,
              rtl: !!o.rtl,
              edges: (o.edges || []).filter(e => !o.loops.some(l => l.from === e.from && l.to === e.to))
            });
          else Arrows.fixBackEdges(svgEl, { dir, rtl: !!o.rtl });
          Arrows.offsetLabels(svgEl, { dir, rtl: !!o.rtl }); // Yes / No labels beside their arrow, not on top of it
        }
      }
    } catch (e) {
      console.warn('arrow routing skipped:', e);
    }
    try {
      Colors.textFix(svgEl);
    } catch (e) {
      /* cosmetic only */
    }
    try {
      Notes.style(svgEl, o);
    } catch (e) {
      /* cosmetic only */
    }
    // expanded sub-flows: title in the corner, so the arrow coming in doesn't cross it
    try {
      svgEl.querySelectorAll('g.cluster').forEach(c => {
        const r = c.querySelector(':scope > rect'),
          lab = c.querySelector(':scope > g.cluster-label');
        if (!r || !lab || !/⊖/.test(lab.textContent)) return;
        const m = (lab.getAttribute('transform') || '').match(/translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/);
        if (!m) return;
        const bb = lab.getBBox(),
          rx = +r.getAttribute('x'),
          rw = +r.getAttribute('width');
        const x = o.rtl ? rx + rw - 12 - (bb.x + bb.width) : rx + 12 - bb.x; // bb is in the label's own coordinates
        lab.setAttribute('transform', `translate(${x}, ${m[2]})`);
      });
    } catch (e) {
      /* cosmetic only */
    }
    const walker = document.createTreeWalker(svgEl, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const RLE = '‫',
      PDF_ = '‬';
    const targets = nodes.filter(n => {
      const p = n.parentNode,
        s = n.nodeValue;
      return p && /^(text|tspan)$/i.test(p.nodeName) && s && HEB_RE.test(s) && !s.startsWith(RLE);
    });
    // Measure all → mutate → measure again, so every label stays exactly where Mermaid placed it.
    const box = el => {
      try {
        const b = el.getBBox();
        return b.width ? b : null;
      } catch {
        return null;
      }
    };
    const before = targets.map(n => box(n.parentNode));
    // Isolate as an RTL run so punctuation (?, !, :, parentheses) and embedded English land on the correct side
    targets.forEach(n => {
      n.nodeValue = RLE + n.nodeValue + PDF_;
    });
    targets.forEach((n, i) => {
      const el = n.parentNode,
        b0 = before[i],
        b1 = b0 && box(el);
      if (!b1) return;
      const dx = b0.x + b0.width / 2 - (b1.x + b1.width / 2);
      if (Math.abs(dx) < 0.5) return;
      if (el.nodeName.toLowerCase() === 'tspan')
        el.setAttribute('dx', ((parseFloat(el.getAttribute('dx')) || 0) + dx).toFixed(2));
      else el.setAttribute('transform', `translate(${dx.toFixed(2)},0) ` + (el.getAttribute('transform') || ''));
    });
    svgEl.querySelectorAll('foreignObject div, foreignObject span').forEach(el => el.setAttribute('dir', 'auto'));
    const vb = svgEl.viewBox && svgEl.viewBox.baseVal;
    let w = vb && vb.width,
      h = vb && vb.height;
    if (!w || !h) {
      w = parseFloat(svgEl.getAttribute('width')) || 800;
      h = parseFloat(svgEl.getAttribute('height')) || 600;
      svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
    }
    return { w, h };
  },
  timer: null,
  schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), 350);
  },
  async run() {
    clearTimeout(this.timer);
    const out = $('diagramOutput');
    Model.sync();
    const simple = Model.isSimple(S.doc),
      comp = simple ? (S.review ? Model.compile(S.doc) : S.compiled) : null;
    const code = S.doc.code || '';
    App.updateMermaidPanel();
    if (simple ? comp.empty : !code.trim()) {
      out.innerHTML = `<div class="empty">${Util.esc(t(simple ? 'emptySimple' : 'emptyPreview'))}</div>`;
      out.classList.remove('stale');
      out.classList.add('isEmpty');
      out.style.transform = '';
      S.lastRenderOk = false;
      S.lastRenderedCode = code;
      S.natural = null;
      S.compiledShown = comp;
      this.showIssues([]);
      this.status('idle');
      return;
    }
    const cv = Valid.code(code);
    if (!cv.ok) {
      this.showIssues([{ level: 'error', msg: cv.msg }]);
      return;
    }
    this.status('busy');
    try {
      const svg = await this.toSvg(simple && comp.layoutCode ? comp.layoutCode : code, S.doc.theme);
      if ((S.doc.code || '') !== code) return; // superseded by newer edits
      out.innerHTML = svg;
      out.classList.remove('stale', 'isEmpty');
      const el = out.querySelector('svg');
      S.natural = this.finalize(
        el,
        simple
          ? {
              code,
              loops: comp.loops,
              edges: comp.edges,
              rtl: comp.rtl,
              notesOf: comp.notesOf,
              levels: comp.levels,
              bandAt: comp.bandAt,
              bg: S.doc.bg,
              theme: S.doc.theme
            }
          : { code, rtl: Model.isRtl(S.doc) }
      );
      S.compiledShown = comp;
      S.lastRenderedCode = code;
      const issues = simple ? this.friendly(comp.issues) : [];
      S.lastRenderOk = !issues.some(i => i.level === 'error');
      this.showIssues(issues);
      this.status(S.lastRenderOk ? 'ok' : 'warn');
      if (S.lastRenderOk) Live.rendered();
      Subs.bar();
      Updates.check();
      if (S.fitOnNextRender) {
        S.fitOnNextRender = false;
        View.fit();
      } else View.apply();
    } catch (err) {
      if ((S.doc.code || '') !== code) return;
      S.lastRenderOk = false;
      out.classList.add('stale');
      this.showIssues([
        simple
          ? { level: 'error', msg: t('iss_internal', { e: String(err.str || err.message || err).split('\n')[0] }) }
          : this.mermaidIssue(err)
      ]);
      this.status('err');
    }
  },
  /** Compiler issue codes → plain-language messages in the UI language. */
  friendly(list) {
    const NO_SUGGEST = new Set([
      'sectionOverlap',
      'subOwnTaken',
      'jumpAmbiguous',
      'subNeedsAnswers',
      'subExitMissing',
      'subSingleExit',
      'subCycle',
      'subTooDeep',
      'subDepthRaised'
    ]);
    return (list || [])
      .filter(i => i.code !== 'empty')
      .map(i => ({
        level: i.level,
        line: i.line,
        msg:
          t('iss_' + i.code, { n: i.line, x: i.x || '', s: i.s || '' }) +
          (i.s && !NO_SUGGEST.has(i.code) ? t('iss_didYouMean', { s: i.s }) : '')
      }));
  },
  mermaidIssue(err) {
    let msg = String((err && (err.str || err.message)) || err)
      .replace(/^Error:\s*/, '')
      .split('\n')
      .slice(0, 4)
      .join('\n');
    const m = msg.match(/line\s+(\d+)/i) || (err && err.hash && err.hash.line != null ? [0, err.hash.line + 1] : null);
    return { level: 'error', line: m ? +m[1] : null, msg, mono: true };
  },
  setError(err) {
    this.showIssues(err ? [typeof err === 'string' ? { level: 'error', msg: err } : this.mermaidIssue(err)] : []);
  },
  showIssues(list) {
    const p = $('errorPanel'),
      shown = list.filter(i => i.level !== 'info' || list.length <= 3).slice(0, 6);
    S.lineMarks = {};
    list.forEach(i => {
      if (i.line && i.level !== 'info')
        S.lineMarks[i.line] = S.lineMarks[i.line] === 'err' ? 'err' : i.level === 'error' ? 'err' : 'warn';
    });
    S.errLine = (list.find(i => i.line && i.level === 'error') || {}).line || null;
    if (!shown.length) {
      p.classList.add('hidden');
      p.innerHTML = '';
      Editor.updateMeta();
      return;
    }
    p.innerHTML = shown
      .map(
        (i, k) =>
          `<button class="iss ${i.level}${i.mono ? ' mono' : ''}" data-line="${i.line || ''}"><svg class="i"><use href="#${i.level === 'info' ? 'i-help' : 'i-warn'}"/></svg><span>${Util.esc(i.msg)}</span></button>`
      )
      .join('');
    p.querySelectorAll('[data-line]').forEach(
      b =>
        (b.onclick = () => {
          const n = +b.dataset.line;
          if (n) Editor.jumpToLine(n);
        })
    );
    p.classList.remove('hidden');
    Editor.updateMeta();
  },
  status(st) {
    const el = $('renderStatus');
    el.className = 'pill ' + ({ ok: 'ok', err: 'err', busy: 'warn', warn: 'warn' }[st] || '');
    el.querySelector('.lbl').textContent =
      st === 'ok'
        ? t('rendered')
        : st === 'err'
          ? t('renderErr')
          : st === 'busy'
            ? t('rendering')
            : st === 'warn'
              ? t('needsFix')
              : '—';
    el.dataset.st = st;
  }
};

/* ----------------------------- view ----------------------------- */
const View = {
  panX: 0,
  panY: 0,
  out() {
    return $('diagramOutput');
  },
  vp() {
    return $('canvasViewport');
  },
  /** The SVG itself is resized (stays vector-sharp at any zoom); it is positioned with translate. */
  apply() {
    const out = this.out(),
      svg = out.querySelector('svg');
    $('zoomLevel').textContent = Math.round(S.zoom * 100) + '%';
    if (!svg || !S.natural) {
      out.style.transform = '';
      return;
    }
    svg.setAttribute('width', (S.natural.w * S.zoom).toFixed(2));
    svg.setAttribute('height', (S.natural.h * S.zoom).toFixed(2));
    out.style.transform = `translate(${this.panX.toFixed(1)}px, ${this.panY.toFixed(1)}px)`;
  },
  /** Zoom by factor f keeping point (cx, cy) – in viewport coordinates – fixed under the cursor. */
  zoomAt(f, cx, cy) {
    const z0 = S.zoom,
      z1 = Math.min(8, Math.max(0.05, z0 * f));
    if (z1 === z0) return;
    this.panX = cx - (cx - this.panX) * (z1 / z0);
    this.panY = cy - (cy - this.panY) * (z1 / z0);
    S.zoom = z1;
    this.apply();
  },
  zoomBy(f) {
    const v = this.vp();
    this.zoomAt(f, v.clientWidth / 2, v.clientHeight / 2);
  },
  setZoom(z) {
    this.zoomBy(z / S.zoom);
  },
  panBy(dx, dy) {
    this.panX += dx;
    this.panY += dy;
    this.apply();
  },
  fit() {
    if (!S.natural) return;
    const v = this.vp(),
      W = v.clientWidth,
      H = v.clientHeight;
    let z = Math.min((W - 48) / S.natural.w, (H - 48) / S.natural.h, 2);
    if (!(z > 0)) z = 1;
    S.zoom = z;
    this.panX = (W - S.natural.w * z) / 2;
    this.panY = (H - S.natural.h * z) / 2;
    this.apply();
  },
  initPan() {
    const v = this.vp(),
      pts = new Map();
    let pinch = null;
    v.addEventListener('pointerdown', e => {
      if (e.button !== 0 && e.button !== 1) return;
      const bl = e.button === 0 && e.target.closest && e.target.closest('#diagramOutput .fc-band-label');
      if (bl) {
        // dragging a comment text: inside its band, or just above it (the choice applies to every comment in the chart)
        e.preventDefault();
        e.stopPropagation();
        try {
          v.setPointerCapture(e.pointerId);
        } catch {}
        const m = bl.getScreenCTM();
        const chip = bl.previousElementSibling;
        this._band = {
          el: bl,
          chip: chip && chip.classList.contains('fc-band-chip') ? chip : null,
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          k: m ? Math.hypot(m.a, m.b) || 1 : 1
        };
        bl.classList.add('dragging');
        this.hideHint();
        return;
      }
      if (e.target.closest && e.target.closest('#subPop')) return; // the sub-flow popover's buttons must get their click
      e.preventDefault();
      v.focus({ preventScroll: true });
      try {
        v.setPointerCapture(e.pointerId);
      } catch {}
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this._down = {
        x: e.clientX,
        y: e.clientY,
        node: e.target.closest && e.target.closest('g.node'),
        cluster: e.target.closest && e.target.closest('g.cluster')
      };
      if (pts.size === 2) {
        const [p1, p2] = [...pts.values()];
        pinch = { d: Math.hypot(p1.x - p2.x, p1.y - p2.y) };
      }
      v.classList.add('panning');
      this.hideHint();
    });
    v.addEventListener('pointermove', e => {
      const B = this._band;
      if (B && B.id === e.pointerId) {
        const tf = `translate(${((e.clientX - B.x) / B.k).toFixed(1)}, ${((e.clientY - B.y) / B.k).toFixed(1)})`;
        B.el.setAttribute('transform', tf);
        if (B.chip) B.chip.setAttribute('transform', tf);
        return;
      }
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      pts.set(e.pointerId, cur);
      if (pts.size === 2 && pinch) {
        // touch pinch-zoom
        const [p1, p2] = [...pts.values()],
          d = Math.hypot(p1.x - p2.x, p1.y - p2.y),
          r = v.getBoundingClientRect();
        if (pinch.d > 0) this.zoomAt(d / pinch.d, (p1.x + p2.x) / 2 - r.left, (p1.y + p2.y) / 2 - r.top);
        pinch.d = d;
        return;
      }
      this.panBy(cur.x - prev.x, cur.y - prev.y);
    });
    const end = e => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (!pts.size) v.classList.remove('panning');
    };
    v.addEventListener('pointerup', e => {
      const B = this._band;
      if (B && B.id === e.pointerId) {
        this._band = null;
        B.el.classList.remove('dragging');
        App.dropBandText(B, e);
        return;
      }
      const d = this._down;
      this._down = null;
      if (d && e.type === 'pointerup' && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) {
        if (d.node) App.revealNode(d.node, e);
        else if (d.cluster && (S.compiledShown || {}).blockMap && S.compiledShown.blockMap[d.cluster.id])
          Subs.pop(d.cluster.id, e.clientX, e.clientY);
        else Subs.hidePop();
      }
      end(e);
    });
    v.addEventListener('pointercancel', end);
    v.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        const r = v.getBoundingClientRect(),
          unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
        if (e.shiftKey && !e.ctrlKey) {
          this.panBy(-e.deltaY * unit, -e.deltaX * unit);
          return;
        }
        this.zoomAt(Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
        this.hideHint();
      },
      { passive: false }
    );
    v.addEventListener('dblclick', e => {
      e.preventDefault();
      const hit = document.elementFromPoint(e.clientX, e.clientY); // the viewport captures the pointer, so look under it
      const g = hit && hit.closest && hit.closest('g.node'),
        m = g && (g.id || '').match(/^flowchart-(.+)-\d+$/),
        bm = (S.compiledShown || {}).blockMap;
      if (m && bm && bm[m[1]] && bm[m[1]].linked) {
        Subs.open(m[1]);
        return;
      } // double-click a sub-flow block = drill down
      this.fit();
    });
    v.addEventListener('auxclick', e => {
      if (e.button === 1) e.preventDefault();
    });
    v.addEventListener('keydown', e => {
      const k = e.key,
        step = e.shiftKey ? 120 : 40;
      if (k === '+' || k === '=') this.zoomBy(1.2);
      else if (k === '-' || k === '_') this.zoomBy(1 / 1.2);
      else if (k === '0') this.fit();
      else if (k === '1') this.setZoom(1);
      else if (k === 'ArrowLeft') this.panBy(step, 0);
      else if (k === 'ArrowRight') this.panBy(-step, 0);
      else if (k === 'ArrowUp') this.panBy(0, step);
      else if (k === 'ArrowDown') this.panBy(0, -step);
      else return;
      e.preventDefault();
    });
    setTimeout(() => this.hideHint(), 10000);
  },
  hideHint() {
    const h = $('viewHint');
    if (h) h.style.opacity = '0';
  }
};
