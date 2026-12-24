/* ----------------------------- tests ---------------------------- */
const Tests = {
  results: [],
  async open() {
    const html = `<div id="testSummary" style="font-weight:700;margin-bottom:10px"></div><div class="list" id="testList"></div>`;
    const p = UI.dialog({
      title: t('testsTitle'),
      size: 'md',
      html,
      buttons: [
        { label: t('copyReport'), value: 'copy' },
        { label: t('runTests'), value: 'rerun' },
        { label: t('close'), value: null, primary: true }
      ]
    });
    this.run();
    const v = await p;
    if (v === 'rerun') this.open();
    if (v === 'copy') {
      const ok = await Util.copyText(this.report());
      UI.toast(ok ? t('copied') : t('copyFail'), ok ? 'ok' : 'err');
    }
  },
  report() {
    return (
      `FlowChartCreation ${APP_VERSION} self-test – ${new Date().toISOString()}\n${navigator.userAgent}\n` +
      this.results
        .map(r => `[${r.st.toUpperCase()}] ${r.name}${r.detail ? ' – ' + r.detail : ''} (${r.ms} ms)`)
        .join('\n')
    );
  },
  draw() {
    const list = $('testList');
    if (!list) return;
    list.innerHTML = this.results
      .map(
        r =>
          `<div class="test ${r.st}"><span class="st">${r.st === 'run' ? t('running') : t(r.st)}</span><span class="tn">${Util.esc(r.name)}${r.detail ? `<span class="td">${Util.esc(r.detail)}</span>` : ''}</span><span class="ms">${r.ms != null ? r.ms + 'ms' : ''}</span></div>`
      )
      .join('');
    const c = { pass: 0, fail: 0, skip: 0 };
    this.results.forEach(r => c[r.st] != null && c[r.st]++);
    $('testSummary').textContent = t('testsSummary', { p: c.pass, f: c.fail, s: c.skip });
    $('testSummary').style.color = c.fail ? 'var(--err)' : 'var(--ok)';
  },
  hiddenHost() {
    let h = $('testHost');
    if (!h) {
      h = document.createElement('div');
      h.id = 'testHost';
      h.style.cssText = 'position:fixed;left:-20000px;top:0;width:4000px;opacity:0;pointer-events:none;direction:ltr';
      document.body.appendChild(h);
    }
    return h;
  }, // ltr like the chart view: in the Hebrew UI, SVG text would otherwise start from its right end
  /** Arrow labels: (1) on no block and across no arrow, not on another label; (2) its own arrow clearly the nearest
   *  (at least 6 px closer than any other); (3) a question's answer label next to the destination block. Also used by
   *  tests/bilingual.py. Returns { prob: [...], n }. */
  labelCheck(el, dir) {
    const prob = [];
    const abs = e => {
      let m = el.createSVGMatrix();
      for (let x = e; x && x !== el; x = x.parentNode) {
        const tl = x.transform && x.transform.baseVal;
        if (tl && tl.numberOfItems) m = tl.consolidate().matrix.multiply(m);
      }
      return m;
    };
    const box = g => {
      const b = g.getBBox(),
        m = abs(g);
      return { x1: m.e + b.x, x2: m.e + b.x + b.width, y1: m.f + b.y, y2: m.f + b.y + b.height };
    };
    const strip = t => t.replace(/[\u200e\u200f\u202a-\u202e\u2063]/g, '').trim();
    const nodes = new Map();
    for (const g of el.querySelectorAll('g.node')) {
      const id = (/^flowchart-(.+)-\d+$/.exec(g.id) || [])[1];
      if (!id) continue;
      const sh = g.querySelector(':scope > polygon');
      let dia = false;
      if (sh && sh.points.numberOfItems === 4) {
        const sb = sh.getBBox();
        dia = [...sh.points].some(q => Math.abs(q.x - (sb.x + sb.width / 2)) < 1 && Math.abs(q.y - sb.y) < 1);
      }
      nodes.set(id, { b: box(g), dia, name: strip(g.textContent) });
    }
    const paths = new Map();
    for (const p of el.querySelectorAll('path.flowchart-link')) {
      const m = abs(p),
        L = p.getTotalLength(),
        pts = [];
      for (let t = 0; t <= L; t += 2) {
        const q = p.getPointAtLength(t);
        pts.push({ x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f });
      }
      const cls = p.getAttribute('class') || '';
      paths.set(p.id, {
        both: p.classList.contains('fc-both'),
        pts,
        s: (/LS-(\S+)/.exec(cls) || [])[1],
        t: (/LE-(\S+)/.exec(cls) || [])[1],
        route: p.dataset.fcRoute
      });
    }
    const dist = (R, q) => Math.hypot(Math.max(0, R.x1 - q.x, q.x - R.x2), Math.max(0, R.y1 - q.y, q.y - R.y2));
    const hit = (a, b, pad) =>
      Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > pad && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > pad;
    const labs = [];
    for (const g of el.querySelectorAll('g.edgeLabel')) {
      const text = strip(g.textContent);
      if (!text) continue;
      const R = box(g.querySelector('rect') || g),
        own = paths.get(g.getAttribute('data-fc-for'));
      labs.push({ text, R });
      if (!own) {
        prob.push('label "' + text + '" is not linked to an arrow');
        continue;
      }
      for (const [, n] of nodes) if (hit(R, n.b, 1)) prob.push('label "' + text + '" is on block "' + n.name + '"');
      const inner = { x1: R.x1 + 1, x2: R.x2 - 1, y1: R.y1 + 1, y2: R.y2 - 1 };
      for (const [, q] of paths)
        if (q.pts.some(pt => dist(inner, pt) === 0)) {
          prob.push('label "' + text + '" lies across an arrow');
          break;
        }
      const dOwn = Math.min(...own.pts.map(pt => dist(R, pt)));
      // an arrow behind the label's own line (the own line runs between them) cannot be mistaken for it
      const mid0 = { x: (R.x1 + R.x2) / 2, y: (R.y1 + R.y2) / 2 };
      const cross = (p1, p2, q1, q2) => {
        const o = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
        return o(p1, p2, q1) * o(p1, p2, q2) < 0 && o(q1, q2, p1) * o(q1, q2, p2) < 0;
      };
      const behind = pt => {
        for (let i = 1; i < own.pts.length; i++) if (cross(mid0, pt, own.pts[i - 1], own.pts[i])) return true;
        return false;
      };
      let dOther = Infinity;
      for (const [, q] of paths) {
        if (q === own) continue;
        for (const pt of q.pts)
          if (!own.pts.some(o => Math.abs(o.x - pt.x) < 1.6 && Math.abs(o.y - pt.y) < 1.6) && !behind(pt))
            dOther = Math.min(dOther, dist(R, pt));
      }
      if (dOther < dOwn + 6) prob.push('label "' + text + '" is as close to another arrow as to its own');
      const S = nodes.get(own.s),
        T = nodes.get(own.t);
      if (S && S.dia && T && !own.both) {
        const gap = B => Math.hypot(Math.max(0, B.x1 - R.x2, R.x1 - B.x2), Math.max(0, B.y1 - R.y2, R.y1 - B.y2));
        if (gap(T.b) > 60 || gap(T.b) >= gap(S.b))
          prob.push('answer label "' + text + '" is not next to "' + T.name + '"');
      }
    }
    // (4) clear of section (comment) and lane (group) names, with room to spare
    for (const t of el.querySelectorAll('text.fc-band-label, text.fc-lane-label')) {
      const N = box(t),
        name = strip(t.firstChild ? t.firstChild.textContent || '' : '');
      for (const l of labs) {
        const g = Math.hypot(Math.max(0, N.x1 - l.R.x2, l.R.x1 - N.x2), Math.max(0, N.y1 - l.R.y2, l.R.y1 - N.y2));
        if (g < 12) prob.push('label "' + l.text + '" is too close to the name "' + name + '"');
      }
    }
    for (let i = 0; i < labs.length; i++)
      for (let j = i + 1; j < labs.length; j++)
        if (hit(labs[i].R, labs[j].R, 1)) prob.push('labels "' + labs[i].text + '" and "' + labs[j].text + '" overlap');
    return { prob, n: labs.length };
  },
  /** Sections along branches (3.0.1): every block of the section inside its outline, every other block (with a margin)
   *  outside it, no arrow label across its border, its name clear of arrow lines. comp = the checker result. Returns
   *  { prob: [...], n }. Also used by tests/bilingual.py. */
  sectionCheck(el, comp) {
    const prob = [];
    const abs = e => {
      let m = el.createSVGMatrix();
      for (let x = e; x && x !== el; x = x.parentNode) {
        const tl = x.transform && x.transform.baseVal;
        if (tl && tl.numberOfItems) m = tl.consolidate().matrix.multiply(m);
      }
      return m;
    };
    const box = g => {
      const b = g.getBBox(),
        m = abs(g);
      return { x1: m.e + b.x, x2: m.e + b.x + b.width, y1: m.f + b.y, y2: m.f + b.y + b.height };
    };
    const strip = t => t.replace(/[\u200e\u200f\u202a-\u202e\u2063]/g, '').trim();
    const nodes = new Map();
    for (const g of el.querySelectorAll('g.node')) {
      const id = (/^flowchart-(.+)-\d+$/.exec(g.id) || [])[1];
      if (id) nodes.set(id, { b: box(g), name: strip(g.textContent) });
    }
    const top = new Set(((comp.levels || {}).nodes || []).map(n => n[0]));
    let n = 0;
    for (const g of el.querySelectorAll('g.fc-band-outline')) {
      const shape = g.querySelector('.fc-band-shape'),
        inv = abs(shape).inverse();
      const inFill = (x, y) => {
        const q = new DOMPoint(x, y).matrixTransform(inv);
        return shape.isPointInFill(q);
      };
      const mem = new Set();
      for (const b of comp.levels.bands || []) if (b[2] && b[0] === g.dataset.band) b[1].forEach(id => mem.add(id));
      for (const [id, N] of nodes) {
        if (!top.has(id)) continue;
        const B = N.b,
          cx = (B.x1 + B.x2) / 2,
          cy = (B.y1 + B.y2) / 2;
        if (mem.has(id)) {
          // a section split in parts by the blocks left out may show only some of them in one shape: all of its own
          // blocks must be in some outline of its name
          const shapes = [...el.querySelectorAll('g.fc-band-outline')].filter(o => o.dataset.band === g.dataset.band);
          if (
            !shapes.some(o => {
              const sh = o.querySelector('.fc-band-shape');
              return sh.isPointInFill(new DOMPoint(cx, cy).matrixTransform(abs(sh).inverse()));
            })
          )
            prob.push('block "' + N.name + '" is not inside its section "' + g.dataset.band + '"');
          n++;
        } else {
          const M = 8,
            pts = [
              [cx, cy],
              [B.x1 - M, B.y1 - M],
              [B.x2 + M, B.y1 - M],
              [B.x1 - M, B.y2 + M],
              [B.x2 + M, B.y2 + M]
            ];
          if (pts.some(([x, y]) => inFill(x, y)))
            prob.push('block "' + N.name + '" lies inside the section "' + g.dataset.band + '"');
          n++;
        }
      }
      for (const L of el.querySelectorAll('g.edgeLabel')) {
        if (!strip(L.textContent)) continue;
        const R = box(L),
          c = [
            [R.x1, R.y1],
            [R.x2, R.y1],
            [R.x1, R.y2],
            [R.x2, R.y2]
          ].map(([x, y]) => inFill(x, y));
        if (c.some(Boolean) && !c.every(Boolean))
          prob.push(
            'label "' + strip(L.textContent) + '" lies across the border of the section "' + g.dataset.band + '"'
          );
      }
    }
    return { prob, n };
  },
  /** Every arrow touches its blocks' real outline (start on the edge, arrowhead tip on it); arrows on the top / bottom
   *  of a question block use its tip. Returns { prob: [...], n }. Also used by tests/bilingual.py. */
  edgeCheck(el, dir) {
    const TIP = 4,
      prob = [];
    const abs = e => {
      let m = el.createSVGMatrix();
      for (let x = e; x && x !== el; x = x.parentNode) {
        const tl = x.transform && x.transform.baseVal;
        if (tl && tl.numberOfItems) m = tl.consolidate().matrix.multiply(m);
      }
      return m;
    };
    const shapes = new Map();
    for (const g of el.querySelectorAll('g.node')) {
      const id = (/^flowchart-(.+)-\d+$/.exec(g.id) || [])[1];
      if (!id) continue;
      const sh = [...g.children].find(c => /^(polygon|rect|path|circle|ellipse)$/i.test(c.tagName));
      if (!sh) continue;
      const inv = abs(sh).inverse(),
        name = g.textContent.trim();
      const inside = p => {
        const q = { x: inv.a * p.x + inv.c * p.y + inv.e, y: inv.b * p.x + inv.d * p.y + inv.f };
        return sh.isPointInFill(q);
      };
      let tips = null;
      if (sh.tagName.toLowerCase() === 'polygon' && sh.points.numberOfItems === 4) {
        const m = abs(sh),
          pts = [...sh.points].map(p => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }));
        const al = p => ({ TD: p.y, BT: -p.y, LR: p.x, RL: -p.x })[dir],
          xs = pts.map(p => p.x),
          cx = (Math.min(...xs) + Math.max(...xs)) / 2;
        const sb = sh.getBBox();
        if ([...sh.points].some(q => Math.abs(q.x - (sb.x + sb.width / 2)) < 1 && Math.abs(q.y - sb.y) < 1)) {
          const s = pts.slice().sort((a, b) => al(a) - al(b));
          tips = { top: s[0], bottom: s[3] };
        }
      }
      shapes.set(id, { inside, tips, name });
    }
    const unit = (a, b) => {
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
    };
    let n = 0;
    for (const p of el.querySelectorAll('path.flowchart-link')) {
      const cls = p.getAttribute('class') || '',
        s = (/LS-(\S+)/.exec(cls) || [])[1],
        t = (/LE-(\S+)/.exec(cls) || [])[1];
      const m = abs(p),
        L = p.getTotalLength();
      if (L < 2) continue;
      const at = k => {
        const q = p.getPointAtLength(k);
        return { x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f };
      };
      const P0 = at(0),
        P1 = at(Math.min(2, L)),
        Z = at(L),
        Z0 = at(Math.max(0, L - 2)),
        d0 = unit(P0, P1),
        d1 = unit(Z0, Z);
      const S = shapes.get(s),
        T = shapes.get(t),
        route = p.dataset.fcRoute,
        both = p.classList.contains('fc-both');
      const off = (P, d, k) => ({ x: P.x + d.x * k, y: P.y + d.y * k });
      if (S) {
        const P = both ? off(P0, d0, -TIP) : P0;
        if (!(S.inside(off(P, d0, -1.5)) && !S.inside(off(P, d0, 1.5))))
          prob.push('arrow does not start on the edge of "' + S.name + '"');
        if (
          S.tips &&
          (route === 'next' || route === 'skip') &&
          Math.hypot(P.x - S.tips.bottom.x, P.y - S.tips.bottom.y) > 1.5
        )
          prob.push('arrow leaves question "' + S.name + '" beside its tip');
      }
      if (T) {
        const Q = off(Z, d1, TIP);
        if (!(T.inside(off(Q, d1, 1.5)) && !T.inside(off(Q, d1, -1.5))))
          prob.push('arrowhead does not touch "' + T.name + '"');
        if (
          T.tips &&
          (route === 'next' || route === 'skip') &&
          Math.hypot(Q.x - T.tips.top.x, Q.y - T.tips.top.y) > 1.5
        )
          prob.push('arrow enters question "' + T.name + '" beside its tip');
      }
      n++;
    }
    // two-way arrows: drawn as a double line, and no end shared with another arrow (one-way arrows must not look two-way)
    const all = [...el.querySelectorAll('path.flowchart-link')].map(p => {
      const m = abs(p),
        L = p.getTotalLength(),
        a = p.getPointAtLength(0),
        z = p.getPointAtLength(L);
      return {
        p,
        both: p.classList.contains('fc-both'),
        a: { x: m.a * a.x + m.c * a.y + m.e, y: m.b * a.x + m.d * a.y + m.f },
        z: { x: m.a * z.x + m.c * z.y + m.e, y: m.b * z.x + m.d * z.y + m.f }
      };
    });
    const nBoth = all.filter(x => x.both).length;
    if (el.querySelectorAll('path.fc-both-rail').length !== 2 * nBoth)
      prob.push('a two-way arrow is not drawn as a double line');
    for (const x of all.filter(q => q.both))
      for (const y of all)
        if (y !== x)
          for (const P of [x.a, x.z])
            for (const Q of [y.a, y.z])
              if (Math.hypot(P.x - Q.x, P.y - Q.y) < 5) {
                prob.push('a two-way arrow shares an end point with another arrow');
                break;
              }
    return { prob, n };
  },
  async renderInto(code, theme = 'default', o = null) {
    const svg = await Render.toSvg((o && o.layoutCode) || code, theme);
    const h = this.hiddenHost();
    h.innerHTML = svg;
    const el = h.querySelector('svg');
    Render.finalize(
      el,
      o
        ? {
            code,
            loops: o.loops,
            edges: o.edges,
            rtl: o.rtl,
            notesOf: o.notesOf,
            levels: o.levels,
            bandAt: o.bandAt,
            bg: o.bg,
            theme
          }
        : { code }
    );
    Render.configured = null;
    return el;
  },
  defs() {
    const T = [];
    const add = (name, fn) => T.push({ name, fn });
    add('Bundled libraries loaded (offline)', async () => {
      if (typeof mermaid === 'undefined' || !mermaid.render) throw new Error('Mermaid missing');
      if (!window.jspdf || !window.jspdf.jsPDF) throw new Error('jsPDF missing');
      const ext = performance
        .getEntriesByType('resource')
        .filter(e => /^https?:/.test(e.name) && !e.name.startsWith(location.origin));
      if (ext.length)
        throw new Error(
          'External requests: ' +
            ext
              .map(e => e.name)
              .slice(0, 3)
              .join(', ')
        );
      return 'mermaid ' + (mermaid.version || '__MERMAID_VERSION__') + ', jsPDF ' + (window.jspdf.jsPDF.version || '');
    });
    add('Browser storage read/write (incl. Hebrew)', async () => {
      if (!S.storageOk) return { skip: t('storageUnavailable') };
      const k = 'selftest.' + Date.now(),
        v = { s: 'שלום עולם – Hello ✓', n: 42 };
      Store.set(k, v);
      const b = Store.get(k);
      Store.del(k);
      if (!b || b.s !== v.s || b.n !== 42) throw new Error('round-trip mismatch');
      return Util.fmtBytes(Store.usage()) + ' used';
    });
    add('Diagram save → verify → history → delete', async () => {
      const d = { id: Util.newId(), name: 'בדיקה עצמית test', code: 'flowchart LR\n A-->B', theme: 'dark', bg: 'dark' };
      Docs.save(d);
      const b = Docs.load(d.id);
      if (!b || b.code !== d.code || b.name !== d.name) throw new Error('load mismatch');
      if (!Docs.index().some(x => x.id === d.id)) throw new Error('index missing entry');
      if (!Docs.history(d.id).length) throw new Error('history snapshot missing');
      Docs.remove(d.id);
      if (Docs.load(d.id) || Docs.history(d.id).length) throw new Error('delete incomplete');
    });
    add('Current work is saved', async () => {
      if (S.review) return { skip: 'review mode' };
      if (!S.storageOk) return { skip: t('storageUnavailable') };
      App.saveNow();
      const b = Docs.load(S.doc.id);
      if (!b || b.code !== S.doc.code || (b.src || '') !== (S.doc.src || '') || Model.editorText(b) !== ed().value)
        throw new Error('stored copy differs from editor');
      return S.doc.name + ' (' + (S.doc.mode || 'mermaid') + ')';
    });
    for (const p of PRESETS)
      add('Render template: ' + p.en, async () => {
        const el = await this.renderInto(p.code);
        const fo = el.querySelectorAll('foreignObject').length;
        if (!el.querySelector('text, tspan')) throw new Error('no text in SVG');
        if (fo) throw new Error(fo + ' HTML labels – export may lose text');
        if (p.key.includes('he') || p.key.includes('mixed')) {
          const txt = el.textContent;
          if (!HEB_RE.test(txt)) throw new Error('Hebrew text missing');
          if (!txt.includes('\u202B')) throw new Error('RTL isolation not applied');
        }
        return Math.round(el.viewBox.baseVal.width) + '×' + Math.round(el.viewBox.baseVal.height);
      });
    add('Hebrew labels stay centered on their shapes', async () => {
      const el = await this.renderInto(PRESETS[2].code, 'dark');
      let worst = 0,
        n = 0;
      el.querySelectorAll('.edgeLabel, .node, .label').forEach(g => {
        const r = g.querySelector('rect, polygon, path'),
          tx = g.querySelector('text');
        if (!r || !tx || !HEB_RE.test(tx.textContent)) return;
        const a = r.getBoundingClientRect(),
          b = tx.getBoundingClientRect();
        if (!a.width || !b.width) return;
        worst = Math.max(worst, Math.abs(a.left + a.width / 2 - (b.left + b.width / 2)));
        n++;
      });
      if (!n) throw new Error('no Hebrew labels measured');
      if (worst > 4) throw new Error('label offset ' + worst.toFixed(1) + 'px');
      return n + ' labels, max offset ' + worst.toFixed(1) + 'px';
    });
    add('Every menu opens on top and every choice is clickable', async () => {
      const bad = [];
      let n = 0;
      for (const b of [...document.querySelectorAll('[data-menu]')].filter(x => x.offsetParent)) {
        const m = $(b.dataset.menu);
        if (b.dataset.menu === 'shareMenu') {
          if (!S.owner) continue; // there the button opens a window, not a menu
          Owner.drawShare();
        } else if (b.dataset.menu === 'netMenu') Owner.drawMenu();
        UI.toggleMenu(b.dataset.menu);
        const folds = [...m.querySelectorAll('.fold.hidden')];
        folds.forEach(f => f.classList.remove('hidden'));
        await Util.sleep(30);
        for (const it of [...m.querySelectorAll('.mi, .seg button, .opt select')].filter(x => x.offsetParent)) {
          it.scrollIntoView({ block: 'nearest' });
          const r = it.getBoundingClientRect(),
            el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          n++;
          if (!el || !it.contains(el)) bad.push(b.dataset.menu + ': ' + it.textContent.trim().slice(0, 30));
        }
        folds.forEach(f => f.classList.add('hidden'));
        UI.closeMenus();
      }
      if (bad.length) throw new Error(`${bad.length} of ${n} hidden or covered: ${bad.slice(0, 4).join(', ')}`);
      return `${n} choices reachable`;
    });
    add('Mouse wheel zooms around the cursor', async () => {
      if (!S.natural) return { skip: t('exportNone') };
      const v = View.vp(),
        z0 = S.zoom,
        px0 = View.panX,
        py0 = View.panY,
        r = v.getBoundingClientRect();
      const cx = r.left + r.width * 0.3,
        cy = r.top + r.height * 0.4,
        wx = (cx - r.left - View.panX) / S.zoom,
        wy = (cy - r.top - View.panY) / S.zoom;
      v.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -200, clientX: cx, clientY: cy, bubbles: true, cancelable: true })
      );
      const z1 = S.zoom,
        ex = Math.abs(wx * S.zoom + View.panX - (cx - r.left)),
        ey = Math.abs(wy * S.zoom + View.panY - (cy - r.top));
      S.zoom = z0;
      View.panX = px0;
      View.panY = py0;
      View.apply();
      if (!(z1 > z0)) throw new Error('wheel did not zoom');
      if (ex > 0.5 || ey > 0.5) throw new Error('drift ' + ex.toFixed(2) + ',' + ey.toFixed(2));
      return `${Math.round(z0 * 100)}% → ${Math.round(z1 * 100)}%, point stays under cursor`;
    });
    add('Left-button drag moves the diagram', async () => {
      if (!S.natural) return { skip: t('exportNone') };
      const v = View.vp(),
        r = v.getBoundingClientRect(),
        x = r.left + 100,
        y = r.top + 100,
        px0 = View.panX,
        py0 = View.panY;
      const ev = (type, dx, dy) =>
        v.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 77,
            button: 0,
            buttons: 1,
            clientX: x + dx,
            clientY: y + dy,
            bubbles: true,
            cancelable: true,
            isPrimary: true
          })
        );
      ev('pointerdown', 0, 0);
      ev('pointermove', 60, 35);
      ev('pointerup', 60, 35);
      const dx = View.panX - px0,
        dy = View.panY - py0;
      View.panX = px0;
      View.panY = py0;
      View.apply();
      if (Math.abs(dx - 60) > 0.5 || Math.abs(dy - 35) > 0.5) throw new Error(`moved ${dx},${dy} instead of 60,35`);
      return 'moved exactly with the mouse';
    });
    add('Workflow text: steps, question, branches re-join, loop back', async () => {
      const r = Simple.compile(
        'Receive order\nIn stock?\n  Yes: Ship\n  No:\n    Order more\n    → Receive order\nend: Done'
      );
      const lab = r.edges
        .map(e => e.label)
        .filter(Boolean)
        .join(',');
      if (!r.ok || r.nodes.length !== 5) throw new Error('nodes ' + r.nodes.length);
      if (lab !== 'Yes,No') throw new Error('labels ' + lab);
      if (!r.edges.some(e => e.jump)) throw new Error('loop missing');
      const ship = r.nodes.find(n => n.text === 'Ship'),
        done = r.nodes.find(n => n.text === 'Done');
      if (!r.edges.some(e => e.from === ship.id && e.to === done.id)) throw new Error('branch does not re-join');
      if (r.nodes[0].shape !== 'start' || done.shape !== 'end') throw new Error('start/end shapes');
      return `${r.nodes.length} shapes, ${r.edges.length} arrows`;
    });
    add('Workflow text: Hebrew keywords, groups and nested questions', async () => {
      const r = Simple.compile(
        '# מכירות\nפנייה\nמאושר?\n  כן:\n    תקציב קיים?\n      כן: חתימה\n      לא: סוף: נדחה\n  לא: חזור לפנייה\n# כספים\nנתונים: חשבונית\nסוף'
      );
      if (!r.ok) throw new Error(JSON.stringify(r.issues));
      if (!/subgraph g1\["מכירות"\]/.test(r.code) || !/subgraph g2\["כספים"\]/.test(r.code)) throw new Error('groups');
      if (!r.nodes.some(n => n.shape === 'data' && n.text === 'חשבונית')) throw new Error('data shape');
      if (r.nodes.filter(n => n.shape === 'decision').length !== 2) throw new Error('nested question');
      const el = await this.renderInto(r.code, 'dark');
      return Math.round(el.viewBox.baseVal.width) + '×' + Math.round(el.viewBox.baseVal.height);
    });
    add('Workflow text: plain-language errors with suggestion', async () => {
      const r = Simple.compile('Check stock\nApprove?\n→ Chek stok');
      const j = r.issues.find(i => i.code === 'jumpNotFound'),
        nb = r.issues.find(i => i.code === 'noBranches');
      if (!j || j.line !== 3 || j.s !== 'Check stock') throw new Error('no suggestion: ' + JSON.stringify(r.issues));
      if (!nb || nb.line !== 2) throw new Error('missing "no answers" warning');
      return Render.friendly([j])[0].msg;
    });
    for (const w of WF_TEMPLATES)
      add('Workflow template: ' + w.en, async () => {
        const r = Simple.compile(w.src, { dir: w.dir });
        if (!r.ok || r.issues.some(i => i.level !== 'info')) throw new Error(JSON.stringify(r.issues));
        const el = await this.renderInto(r.code, 'dark');
        if (el.querySelectorAll('foreignObject').length) throw new Error('HTML labels');
        return r.nodes.length + ' shapes';
      });
    add('Syntax errors are reported with line number', async () => {
      try {
        await Render.toSvg('flowchart TD\n A-->B\n B-->{{{', 'default');
      } catch (e) {
        const m = String(e.message || e.str || e);
        if (!/line\s+\d+/i.test(m)) throw new Error('no line info: ' + m.slice(0, 80));
        return 'ok';
      } finally {
        Render.configured = null;
      }
      throw new Error('invalid code was accepted');
    });
    add('PNG export pipeline (Hebrew, high-res, not blank)', async () => {
      const el = await this.renderInto(PRESETS[2].code, 'default');
      const r = await Export.rasterize(el, { scale: 3, bgKey: 'light', title: { name: 'בדיקה – Test', date: 'now' } });
      const b = await Export.toBlob(r.canvas);
      const exp = Math.ceil(r.W * r.scale);
      if (r.canvas.width !== exp) throw new Error('size mismatch');
      return `${r.canvas.width}×${r.canvas.height}px, ${Util.fmtBytes(b.size)}`;
    });
    for (const m of PDF_MODES)
      add(
        'PDF export pipeline: ' + t({ fit: 'pdfFit', a4: 'pdfA4', a3: 'pdfA3', a4tiles: 'pdfA4Tiles' }[m]),
        async () => {
          const el = await this.renderInto(PRESETS[1].code, 'dark');
          const { blob } = await Export.buildPdf(el, m, 2, 'dark', null);
          return Util.fmtBytes(blob.size);
        }
      );
    add('SVG export is standalone & valid XML', async () => {
      const el = await this.renderInto(PRESETS[0].code);
      const { xml } = Export.buildSvg(el, 'light');
      const doc = new DOMParser().parseFromString(xml, 'image/svg+xml');
      if (doc.querySelector('parsererror')) throw new Error('XML parse error');
      if (!/xmlns="http:\/\/www.w3.org\/2000\/svg"/.test(xml)) throw new Error('namespace missing');
      return Util.fmtBytes(xml.length);
    });
    add('Project file validation (accept good / reject bad)', async () => {
      const good1 = Valid.projectText(
        JSON.stringify({ version: '1.0', code: 'flowchart TD\nA-->B', theme: 'dark', bg: 'bg-white' }),
        'old.flowchart'
      );
      const good2 = Valid.projectText(
        JSON.stringify({
          app: 'FlowChartCreation',
          format: 2,
          doc: { name: 'תהליך', code: 'graph LR\nA-->B', theme: 'evil', bg: 'x' }
        }),
        'a'
      );
      const good3 = Valid.projectText('flowchart LR\n A-->B', 'plain.mmd');
      const bad = [
        Valid.projectText('{oops', 'x'),
        Valid.projectText('{"foo":1}', 'x'),
        Valid.projectText(JSON.stringify({ code: 'x'.repeat(LIMITS.codeChars + 1) }), 'x'),
        Valid.projectText('', 'x')
      ];
      if (!good1.ok || good1.docs[0].bg !== 'light') throw new Error('v1 file rejected');
      if (!good2.ok || good2.docs[0].theme !== 'dark') throw new Error('v2 file not sanitized');
      if (!good3.ok) throw new Error('plain .mmd rejected');
      if (bad.some(b => b.ok)) throw new Error('bad file accepted');
    });
    add('Name validation', async () => {
      if (!Valid.name('תהליך קליטה – Intake').ok) throw new Error('valid Hebrew name rejected');
      if (Valid.name('').ok || Valid.name('a/b').ok || Valid.name('x'.repeat(81)).ok)
        throw new Error('invalid name accepted');
    });
    add('Local network server (share & review)', async () => {
      await Net.detect();
      if (!S.server) return { skip: t('netNone') };
      if (S.server.read_only) {
        await Net.list();
        return { skip: t('readOnlyServer') };
      }
      const id = 'selftest-' + Date.now().toString(36),
        code = 'flowchart RL\n A[בדיקה] --> B[Test]';
      const r1 = await Net.put(id, {
        name: 'self test',
        code,
        theme: 'dark',
        bg: 'dark',
        author: 'selftest',
        base_rev: null
      });
      const g = await Net.get(id);
      if (g.code !== code) throw new Error('round-trip mismatch');
      let conflict = false;
      try {
        await Net.put(id, { name: 'x', code, theme: 'dark', bg: 'dark', author: 'x', base_rev: r1.rev - 1 });
      } catch (e) {
        conflict = e.status === 409;
      }
      await Net.del(id);
      if (!conflict) throw new Error('conflict detection missing');
      return (S.server.lan_urls || []).join(', ') || location.host;
    });
    add('Loop arrows: leave from the bottom, enter from the side, separate lanes', async () => {
      const src =
        'Receive order\nIn stock?\n  Yes: Pack\n  No:\n    Order from supplier\n    → In stock?\nShip\nPaid?\n  No: → Receive order\n  Yes:\nend: Done';
      const comp = Simple.compile(src, { dir: 'TD' });
      if (comp.loops.length !== 2) throw new Error('expected 2 loops, got ' + comp.loops.length);
      if (comp.layoutCode.includes('-.->') || !comp.code.includes('-.->'))
        throw new Error('loops must stay in the Mermaid code but not in the layout');
      const el = await this.renderInto(comp.code, 'default', comp);
      const paths = [...el.querySelectorAll('path.fc-loop')];
      if (paths.length !== 2) throw new Error('loop arrows drawn: ' + paths.length);
      const box = id => {
        const g = [...el.querySelectorAll('g.node')].find(n => n.id.startsWith('flowchart-' + id + '-'));
        const t = g.transform.baseVal.consolidate().matrix,
          b = g.getBBox();
        return { x1: t.e + b.x, x2: t.e + b.x + b.width, y1: t.f + b.y, y2: t.f + b.y + b.height };
      };
      const lanes = new Set();
      for (const p of paths) {
        const cls = p.getAttribute('class'),
          from = /LS-(\S+)/.exec(cls)[1],
          to = /LE-(\S+)/.exec(cls)[1];
        const len = p.getTotalLength(),
          a = p.getPointAtLength(0),
          z = p.getPointAtLength(len),
          S = box(from),
          T = box(to);
        const sideStart = Math.abs(a.x - S.x1) < 2 || Math.abs(a.x - S.x2) < 2,
          bottomStart = Math.abs(a.y - S.y2) < 2;
        if (!bottomStart && !sideStart) throw new Error('loop from ' + from + ' does not start at the bottom/side');
        if (a.y < S.y1 + (S.y2 - S.y1) / 2 - 1) throw new Error('loop from ' + from + ' starts on the upper half');
        if (!(z.x < T.x1 + 1 || z.x > T.x2 - 1)) throw new Error('loop into ' + to + ' does not enter from the side');
        lanes.add(Math.round(p.getPointAtLength(len / 2).x));
      }
      if (lanes.size !== 2) throw new Error('loops share a lane');
      const mm = await this.renderInto(
        'flowchart TD\n A[Start] --> B{OK?}\n B -->|No| C[Fix]\n C --> B\n B -->|Yes| D[End]'
      );
      if (!mm.querySelector('path.fc-loop')) throw new Error('Mermaid-mode back edge not re-routed');
      return '2 loops on separate lanes + Mermaid mode';
    });
    add('Arrow labels sit beside their line, not on it', async () => {
      const comp = Simple.compile('Start\nOK?\n  Yes: Alpha\n  No: Beta\nend: Done\nAgain?\n  Yes: → Start\n  No:', {
        dir: 'TD'
      });
      const el = await this.renderInto(comp.code, 'default', comp);
      const labels = [...el.querySelectorAll('.edgeLabels g.edgeLabel')].filter(l => l.textContent.trim());
      if (labels.length < 3) throw new Error('labels found: ' + labels.length);
      const abs = e => {
        let m = el.createSVGMatrix();
        for (let x = e; x && x !== el; x = x.parentNode) {
          const tl = x.transform && x.transform.baseVal;
          if (tl && tl.numberOfItems) m = tl.consolidate().matrix.multiply(m);
        }
        return m;
      };
      const pts = [...el.querySelectorAll('.edgePaths path')].flatMap(p => {
        const m = abs(p),
          L = p.getTotalLength(),
          out = [];
        for (let i = 0; i <= 80; i++) {
          const q = p.getPointAtLength((L * i) / 80);
          out.push({ x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f });
        }
        return out;
      });
      let onLine = 0;
      for (const l of labels) {
        const b = l.getBBox(),
          m = abs(l),
          x1 = m.e + b.x,
          y1 = m.f + b.y,
          x2 = x1 + b.width,
          y2 = y1 + b.height;
        if (pts.some(q => q.x > x1 + 1 && q.x < x2 - 1 && q.y > y1 + 1 && q.y < y2 - 1)) onLine++;
      }
      if (onLine) throw new Error(onLine + ' label(s) still on top of a line');
      return labels.length + ' labels clear of the lines';
    });
    add('Level layout: rows by level, parallel starts, empty levels, side arrows, lanes, comment band', async () => {
      const src =
        '# Field\nparallel:\n  Sensor A\n    Filter A\n  Sensor B\n# Control\nsection: Ethernet from here\nFuse data\nValid?\n  Yes:\n    Check\n    Store\n  No:\n    ...\n    Log fault\n    → Filter A\nsection: end\nReport';
      const comp = Simple.compile(src, { dir: 'TD' });
      if (comp.issues.length) throw new Error('unexpected issues: ' + comp.issues.map(i => i.code).join(','));
      const el = await this.renderInto(comp.code, 'default', comp);
      if (!el.querySelector('.fc-levels-back')) throw new Error('level layout not applied');
      const abs = e => {
        let m = el.createSVGMatrix();
        for (let x = e; x && x !== el; x = x.parentNode) {
          const tl = x.transform && x.transform.baseVal;
          if (tl && tl.numberOfItems) m = tl.consolidate().matrix.multiply(m);
        }
        return m;
      };
      const box = txt => {
        const g = [...el.querySelectorAll('g.node')].find(n => n.textContent.trim() === txt);
        const b = g.getBBox(),
          m = abs(g);
        return {
          x1: m.e + b.x,
          x2: m.e + b.x + b.width,
          y1: m.f + b.y,
          y2: m.f + b.y + b.height,
          cy: m.f + b.y + b.height / 2
        };
      };
      const near = (a, b) => Math.abs(a - b) < 1.5;
      if (!near(box('Sensor A').cy, box('Sensor B').cy)) throw new Error('parallel starts are not on one row');
      if (!near(box('Log fault').cy, box('Store').cy)) throw new Error('"..." did not leave one level empty');
      if (!(box('Check').cy < box('Store').cy && box('Store').cy < box('Report').cy))
        throw new Error('levels out of order');
      const routes = [...el.querySelectorAll('path.flowchart-link')].map(p => p.dataset.fcRoute);
      if (!routes.includes('skip') || !routes.includes('loop'))
        throw new Error('side arrows missing: ' + routes.join(','));
      for (const p of el.querySelectorAll('path.fc-side, path.fc-loop')) {
        // side arrows start and end on a side
        const cls = p.getAttribute('class'),
          from = /LS-(\S+)/.exec(cls)[1],
          to = /LE-(\S+)/.exec(cls)[1],
          m = abs(p),
          L = p.getTotalLength();
        const a = p.getPointAtLength(0),
          z = p.getPointAtLength(L),
          A = { x: m.e + a.x, y: m.f + a.y },
          Z = { x: m.e + z.x, y: m.f + z.y };
        const nb = id => {
          const g = [...el.querySelectorAll('g.node')].find(n => n.id.startsWith('flowchart-' + id + '-'));
          const b = g.getBBox(),
            mm = abs(g);
          return { x1: mm.e + b.x, x2: mm.e + b.x + b.width };
        };
        const S = nb(from),
          T = nb(to);
        if (!(near(A.x, S.x1) || near(A.x, S.x2)))
          throw new Error('side arrow from ' + from + ' does not leave a side');
        if (!((Z.x < T.x1 + 6 && Z.x > T.x1 - 8) || (Z.x > T.x2 - 6 && Z.x < T.x2 + 8)))
          throw new Error('side arrow into ' + to + ' does not enter a side');
      }
      const lanes = [...el.querySelectorAll('g.fc-lane')].map(g => g.dataset.lane);
      if (lanes.join('|') !== 'Field|Control') throw new Error('lanes: ' + lanes.join('|'));
      if (!/Ethernet from here/.test((el.querySelector('g.fc-band') || {}).textContent || ''))
        throw new Error('comment band missing');
      // comment text: on its own line on the left (English), clear of arrows; border BP clear of blocks; dragged above → outside the band
      const bandText = svg => {
        const g = svg.querySelector('g.fc-band'),
          r = g.querySelector('.fc-band-shape').getBBox(),
          tx = g.querySelector('text').getBBox();
        return { r, tx };
      };
      const nb = (svg, txt) => {
        const g = [...svg.querySelectorAll('g.node')].find(
          n => n.textContent.replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim() === txt
        );
        const b = g.getBBox(),
          m = abs(g);
        return { x1: m.e + b.x, x2: m.e + b.x + b.width, y1: m.f + b.y, y2: m.f + b.y + b.height };
      };
      {
        const { r, tx } = bandText(el),
          F = nb(el, 'Fuse data');
        if (!(tx.y >= r.y && tx.y + tx.height <= r.y + r.height))
          throw new Error('comment text is not inside its band');
        if (!(tx.x + tx.width < F.x1 + (F.x2 - F.x1) / 2 - 8))
          throw new Error('comment text is not on the left, clear of the arrow into the first block');
        if (!(tx.x - r.x < 22 && tx.y - r.y < 22))
          throw new Error('comment text is not in the top-left corner of its band');
        if (!(F.y1 - (tx.y + tx.height) > 4 && tx.y - r.y > 4))
          throw new Error('comment text touches the border or a block');
        for (const n of ['Fuse data', 'Valid?', 'Log fault']) {
          const B = nb(el, n);
          if (B.x1 - r.x < 15 || B.y1 - r.y < 15 || r.x + r.width - B.x2 < 15)
            throw new Error('band border too close to ' + n);
        }
      }
      const up = await this.renderInto(comp.code, 'default', { ...comp, bandAt: 'above' });
      {
        const { r, tx } = bandText(up);
        if (!(tx.y + tx.height <= r.y + 1)) throw new Error('dragged-above comment text is not above its band');
      }
      for (const sd of ['left', 'right']) {
        const el4 = await this.renderInto(comp.code, 'default', { ...comp, bandAt: sd }),
          { r, tx } = bandText(el4);
        if (sd === 'left' ? !(tx.x + tx.width <= r.x - 4) : !(tx.x >= r.x + r.width + 4))
          throw new Error('comment text is not beside its band on the ' + sd);
        if (!(tx.y >= r.y - 2 && tx.y < r.y + 30))
          throw new Error('comment text beside the band is not level with its top');
      }
      const he = Simple.compile('במקביל:\n  חיישן א\n  חיישן ב\nקטע: מכאן אתרנט\nאיחוד\nסיום', {
          dir: 'TD',
          rtl: true
        }),
        el3 = await this.renderInto(he.code, 'default', he);
      {
        const { r, tx } = bandText(el3),
          A = nb(el3, 'איחוד');
        if (!(tx.x > A.x1 + (A.x2 - A.x1) / 2 + 8)) throw new Error('Hebrew comment text is not on the right');
        if (!(r.x + r.width - (tx.x + tx.width) < 22))
          throw new Error('Hebrew comment text is not in the top-right corner');
      }
      const lr = Simple.compile(src, { dir: 'LR' }),
        el2 = await this.renderInto(lr.code, 'default', lr);
      if (!el2.querySelector('.fc-levels-back')) throw new Error('left-to-right not laid out');
      return (
        'rows, empty level, ' +
        routes.filter(r => r !== 'next').length +
        ' side arrows, 2 lanes, band text in corner left / right, above, beside, LR'
      );
    });
    add('Cross arrows between branches: blocks stay on their branch, arrows take a short way', async () => {
      const src =
        'Start\nType?\n  Hardware:\n    Inspect\n    Replace part\n    Test device\n    → Update ticket\n  Software:\n    Remote session\n    Install fix\n    Update ticket\n    → Test device\nWide step on the far side\n\n== x ==\nx';
      const src2 =
        'Start\nRoute?\n  A:\n    A1\n    A2\n    A3\n    A4\n    A5\n  B:\n    B1\n    B2\n      Next: B3\n      Cross: → A4\n    B4\n      Retry: → A2\n      Go on: B5\nend: Done';
      const abs = (svg, e) => {
        let m = svg.createSVGMatrix();
        for (let x = e; x && x !== svg; x = x.parentNode) {
          const tl = x.transform && x.transform.baseVal;
          if (tl && tl.numberOfItems) m = tl.consolidate().matrix.multiply(m);
        }
        return m;
      };
      const box = (svg, txt) => {
        const g = [...svg.querySelectorAll('g.node')].find(n => n.textContent.trim() === txt);
        const b = g.getBBox(),
          m = abs(svg, g);
        return {
          x1: m.e + b.x,
          x2: m.e + b.x + b.width,
          y1: m.f + b.y,
          y2: m.f + b.y + b.height,
          cy: m.f + b.y + b.height / 2
        };
      };
      const c1 = Simple.compile(src, { dir: 'TD' }),
        el = await this.renderInto(c1.code, 'default', c1);
      if (Math.abs(box(el, 'Test device').cy - box(el, 'Update ticket').cy) > 1.5)
        throw new Error('a "go to" between the branches moved a block to another level');
      const routes = [...el.querySelectorAll('path.flowchart-link')].filter(p => p.dataset.fcRoute !== 'next');
      if (routes.length !== 2 || routes.some(p => p.dataset.fcRoute !== 'same'))
        throw new Error('expected two short same-level arrows, got ' + routes.map(p => p.dataset.fcRoute).join(','));
      const c2 = Simple.compile(src2, { dir: 'TD' }),
        el2 = await this.renderInto(c2.code, 'default', c2);
      const lo = Math.min(box(el2, 'A2').x1, box(el2, 'A4').x1),
        hi = Math.max(box(el2, 'B2').x2, box(el2, 'B4').x2);
      for (const p of el2.querySelectorAll('path.fc-side, path.fc-loop')) {
        const m = abs(el2, p),
          L = p.getTotalLength();
        for (let t = 0; t <= L; t += 4) {
          const q = p.getPointAtLength(t),
            x = m.e + q.x;
          if (x < lo - 2 || x > hi + 2)
            throw new Error('a cross arrow leaves the two branches (goes the long way round)');
        }
      }
      return (
        'same level kept, ' +
        el2.querySelectorAll('path.fc-side, path.fc-loop').length +
        ' cross arrows between the branches'
      );
    });
    add(
      'Arrow rules: down a level = bottom → top (all directions); returning arrows never on top of another arrow',
      async () => {
        const two =
          'Start\nRoute?\n  A:\n    A1\n    A2\n    A3\n    A4\n    A5\n  B:\n    B1\n    B2\n      Next: B3\n      Cross: → A4\n    B4\n      Retry: → A2\n      Go on: B5\nend: Done';
        const three =
          'Start\nRoute?\n  A:\n    A1\n    A2\n    A3\n    A4\n  B:\n    B1\n    B2\n    B3\n    B4\n  C:\n    C1\n      Ok: C2\n      To A: → A3\n    C3\nend: Done';
        const short = 'Order OK?\n  Yes:\n    Pack\n    Label\n    Weigh\n  No: Call customer\nShip';
        const tpl = (WF_TEMPLATES.find(t => t.key === 'wf_approval') || {}).src || short;
        const charts = [
          [two, 'TD'],
          [two, 'LR'],
          [two, 'BT'],
          [two, 'RL'],
          [three, 'TD'],
          [short, 'TD'],
          [tpl, 'TD']
        ];
        const abs = (svg, e) => {
          let m = svg.createSVGMatrix();
          for (let x = e; x && x !== svg; x = x.parentNode) {
            const tl = x.transform && x.transform.baseVal;
            if (tl && tl.numberOfItems) m = tl.consolidate().matrix.multiply(m);
          }
          return m;
        };
        let downs = 0,
          backs = 0;
        for (const [src, dir] of charts) {
          const c = Simple.compile(src, { dir }),
            el = await this.renderInto(c.code, 'default', c);
          if (!el.querySelector('.fc-levels-back')) throw new Error('level layout not applied (' + dir + ')');
          const nodeOf = id => {
            const g = [...el.querySelectorAll('g.node')].find(n => n.id.startsWith('flowchart-' + id + '-'));
            const b = g.getBBox(),
              m = abs(el, g);
            return {
              x1: m.e + b.x,
              x2: m.e + b.x + b.width,
              y1: m.f + b.y,
              y2: m.f + b.y + b.height,
              cx: m.e + b.x + b.width / 2,
              cy: m.f + b.y + b.height / 2,
              dia: !!g.querySelector(':scope > polygon')
            };
          };
          // flow coordinate: how far along the flow a point is, and the block's start (top) / end (bottom) edges in it
          const along = p => ({ TD: p.y, BT: -p.y, LR: p.x, RL: -p.x })[dir];
          const ends = B =>
            ({ TD: [B.y1, B.y2, B.cy], BT: [-B.y2, -B.y1, -B.cy], LR: [B.x1, B.x2, B.cx], RL: [-B.x2, -B.x1, -B.cx] })[
              dir
            ];
          const samples = new Map();
          const paths = [...el.querySelectorAll('path.flowchart-link')];
          for (const p of paths) {
            const m = abs(el, p),
              L = p.getTotalLength(),
              pts = [];
            for (let t = 0; t <= L; t += 2) {
              const q = p.getPointAtLength(t);
              pts.push({ x: m.e + q.x, y: m.f + q.y });
            }
            samples.set(p, pts);
            const route = p.dataset.fcRoute;
            if (route !== 'next' && route !== 'skip') continue;
            const cls = p.getAttribute('class'),
              S = nodeOf(/LS-(\S+)/.exec(cls)[1]),
              T = nodeOf(/LE-(\S+)/.exec(cls)[1]);
            const a = along(pts[0]),
              z = along(pts[pts.length - 1]),
              [s1, s2, sc] = ends(S),
              [t1, , tc] = ends(T);
            const fromBottom = a > sc && a <= s2 + 1.5; // bottom half; exact outline: edgeCheck
            const intoTop = z < tc && z >= t1 - 8;
            if (!fromBottom || !intoTop)
              throw new Error(
                dir +
                  ': arrow ' +
                  /LS-(\S+)/.exec(cls)[1] +
                  ' → ' +
                  /LE-(\S+)/.exec(cls)[1] +
                  ' does not go from the bottom of its block to the top of the next'
              );
            downs++;
          }
          // returning / same-level arrows: no stretch longer than 10 px on top of another arrow
          for (const p of paths.filter(x => x.dataset.fcRoute === 'loop' || x.dataset.fcRoute === 'same')) {
            backs++;
            const mine = samples.get(p);
            for (const q of paths) {
              if (q === p) continue;
              const other = samples.get(q);
              let run = 0;
              for (const a of mine) {
                const close = other.some(b => Math.abs(a.x - b.x) < 1.6 && Math.abs(a.y - b.y) < 1.6);
                run = close ? run + 1 : 0;
                if (run > 6) throw new Error(dir + ': a returning arrow runs on top of another arrow');
              }
            }
          }
        }
        return (
          downs +
          ' arrows down checked bottom → top in 4 directions, ' +
          backs +
          ' returning arrows clear of the others'
        );
      }
    );
    add('Text on a go-to arrow: "label: → step" in a sequence (English and Hebrew)', async () => {
      const he = Simple.compile('האם קרה A?\n  כן: תעשה B\n  לא:\n    תעשה C\n    חזור: -> תעשה B', {
        dir: 'TD',
        rtl: true
      });
      const en = Simple.compile('Did A happen?\n  Yes: Do B\n  No:\n    Do C\n    Back: → Do B', { dir: 'TD' });
      const keep = Simple.compile('Start\nPhase 1: Design\n  note: → not a jump\nEnd', { dir: 'TD' });
      for (const [c, lab, b, from] of [
        [he, 'חזור', 'תעשה B', 'תעשה C'],
        [en, 'Back', 'Do B', 'Do C']
      ]) {
        const id = t => (c.nodes.find(n => n.text === t) || {}).id;
        if (c.nodes.some(n => /->|→/.test(n.text))) throw new Error('the go-to line became a block');
        const e = c.edges.find(x => x.jump && x.from === id(from) && x.to === id(b));
        if (!e || e.label !== lab) throw new Error('no go-to arrow labelled "' + lab + '"');
      }
      if (!keep.nodes.some(n => n.text === 'Phase 1: Design') || keep.edges.some(x => x.jump))
        throw new Error('"Phase 1: Design" or a note was taken as a go-to');
      const el = await this.renderInto(he.code, 'default', he);
      if (![...el.querySelectorAll('.edgeLabel')].some(l => l.textContent.replace(/[‎‏‪-‮]/g, '').trim() === 'חזור'))
        throw new Error('the label is not drawn on the arrow');
      return 'labelled go-to in both languages; "Phase 1: Design" and notes unchanged';
    });
    add(
      'Two-way arrows: "<->" / "הלוך ושוב ל…", heads at both ends, the path goes on, same routing rules',
      async () => {
        const src =
          'Start\nController\n  Ethernet: <-> Sensor unit\n  Status: <-> HMI panel\nCompute\nActuate\nHMI panel\nend: Done\nSensor unit';
        const c = Simple.compile(src, { dir: 'TD' }),
          id = t => (c.nodes.find(n => n.text === t) || {}).id;
        if (c.issues.length) throw new Error('unexpected issues: ' + c.issues.map(i => i.code).join(','));
        const both = c.edges.filter(e => e.bidi);
        if (
          both.length !== 2 ||
          !both.some(e => e.label === 'Ethernet' && e.to === id('Sensor unit')) ||
          !both.some(e => e.label === 'Status' && e.to === id('HMI panel'))
        )
          throw new Error('two-way arrows not understood');
        const flow = c.edges.filter(e => !e.bidi && e.from === id('Controller'));
        if (flow.length !== 1 || flow[0].to !== id('Compute') || flow[0].label)
          throw new Error('the path did not go on unchanged after the two-way lines');
        if ((c.nodes.find(n => n.text === 'Sensor unit') || {}).shape !== 'step')
          throw new Error('a block reached only two-way should be an ordinary step');
        const he = Simple.compile('התחלה\nבקר\n  אתרנט: הלוך ושוב ליחידת חיישן\nסוף\nיחידת חיישן', {
          dir: 'TD',
          rtl: true
        });
        if (!he.edges.some(e => e.bidi && e.label === 'אתרנט')) throw new Error('Hebrew two-way arrow not understood');
        const el = await this.renderInto(c.code, 'default', c);
        const ps = [...el.querySelectorAll('path.fc-both')];
        if (ps.length !== 2 || ps.some(p => !p.getAttribute('marker-start') || !p.getAttribute('marker-end')))
          throw new Error('two-way arrows need a head at each end');
        const ec = this.edgeCheck(el, 'TD');
        if (ec.prob.length) throw new Error(ec.prob[0]);
        const abs = e => {
          let m = el.createSVGMatrix();
          for (let x = e; x && x !== el; x = x.parentNode) {
            const tl = x.transform && x.transform.baseVal;
            if (tl && tl.numberOfItems) m = tl.consolidate().matrix.multiply(m);
          }
          return m;
        };
        const cy = t => {
          const g = [...el.querySelectorAll('g.node')].find(n => n.textContent.trim() === t);
          const b = g.getBBox(),
            m = abs(g);
          return m.f + b.y + b.height / 2;
        };
        if (Math.abs(cy('Sensor unit') - cy('Controller')) > 1.5)
          throw new Error('"Sensor unit" should sit beside its partner');
        const st = ps.find(p => p.dataset.fcRoute !== 'same');
        if (!st || st.dataset.fcRoute !== 'skip')
          throw new Error('the two-way arrow between levels should follow the bottom → top rule');
        return '2 two-way arrows, path unchanged, Hebrew, bottom → top between levels';
      }
    );
    add(
      'Arrow text sits on its background in both UI languages (charts drawn off-screen for exports too)',
      async () => {
        const keep = document.documentElement.dir,
          out = [];
        try {
          for (const d of ['ltr', 'rtl']) {
            document.documentElement.dir = d;
            for (const src of [
              'Order OK?\n  Yes: Pack\n  No: Call customer\nShip',
              'ההזמנה תקינה?\n  כן: אריזה\n  לא: התקשרות ללקוח\nמשלוח'
            ]) {
              const c = Simple.compile(src, { dir: 'TD', rtl: /[֐-׿]/.test(src) }),
                el = await this.renderInto(c.code, 'default', c);
              for (const g of el.querySelectorAll('g.edgeLabel')) {
                const t = g.querySelector('text'),
                  r = g.querySelector('rect');
                if (!t || !t.textContent.trim()) continue;
                const a = t.getBBox(),
                  b = r.getBBox();
                if (a.x < b.x - 1 || a.x + a.width > b.x + b.width + 1)
                  throw new Error('page ' + d + ': text "' + t.textContent.trim() + '" is off its background');
                out.push(1);
              }
            }
          }
        } finally {
          document.documentElement.dir = keep;
        }
        return out.length + ' labels checked with the page left-to-right and right-to-left';
      }
    );
    add(
      'Arrows touch the real outline of every block; question blocks use their tips (4 directions, English and Hebrew)',
      async () => {
        const en =
          'Start\nCheck A?\n  Yes:\n    Step 1\n    Step 2\n    Step 3\n  No: → Review?\n  Later: → Orders DB\nPrepare\ninput: Form\nReview?\n  OK:\n    data: Orders DB\n    end: Done\n  Again: → Step 1\n  Skip: → Done';
        const he =
          'התחלה\nבדיקה א?\n  כן:\n    שלב 1\n    שלב 2\n    שלב 3\n  לא: -> סקירה?\n  אחר כך: -> מסד הזמנות\nהכנה\nקלט: טופס\nסקירה?\n  בסדר:\n    נתונים: מסד הזמנות\n    סוף: הסתיים\n  שוב: -> שלב 1\n  דלג: -> הסתיים';
        let n = 0;
        for (const [src, rtl] of [
          [en, false],
          [he, true]
        ])
          for (const dir of ['TD', 'LR', 'RL', 'BT']) {
            const c = Simple.compile(src, { dir, rtl }),
              el = await this.renderInto(c.code, 'default', c);
            if (c.issues.length) throw new Error('unexpected issues: ' + c.issues.map(i => i.code).join(','));
            const r = this.edgeCheck(el, (/^flowchart (\w+)/.exec(c.code) || [])[1] || dir);
            if (r.prob.length) throw new Error((rtl ? 'he ' : 'en ') + dir + ': ' + r.prob[0]);
            n += r.n;
          }
        return n + ' arrow ends checked on questions, rounded, data, input and plain blocks';
      }
    );
    add(
      'Arrow labels: clear of blocks and arrows, never ambiguous, answers next to their destination (4 directions, English and Hebrew)',
      async () => {
        const charts = [
          [
            'Start\nCheck A?\n  Yes:\n    Step 1\n    Step 2\n    Step 3\n  No: → Review?\n  Later: → Orders DB\nPrepare\ninput: Form\nReview?\n  OK:\n    data: Orders DB\n    end: Done\n  Again: → Step 1\n  Skip: → Done',
            false
          ],
          [
            'Start\nRoute?\n  A:\n    A1\n    A2\n    A3\n    A4\n    A5\n  B:\n    B1\n    B2\n      Next: B3\n      Cross: → A4\n    B4\n      Retry: → A2\n      Go on: B5\nend: Done',
            false
          ],
          [
            'Order type?\n  Online: Web shop\n  Phone: Call centre\n  Store: Counter\n  Partner: Reseller\nInvoice\nPaid?\n  Yes: end: Closed\n  No:\n    Send reminder\n    Wait 7 days\n    Try again: → Paid?',
            false
          ],
          [
            'Start\nMode?\n  Auto:\n    section: Automatic\n    Measure\n    Adjust\n    section: end\n  Manual: Wait for operator\nend: Done',
            false
          ],
          [
            'האם קרה A?\n  כן: תעשה B\n  לא:\n    תעשה C\n    חזור: -> תעשה B\nבקר\n  אתרנט: הלוך ושוב ליחידת חיישן\nסוף: הסתיים\nיחידת חיישן',
            true
          ]
        ];
        let n = 0;
        for (const [src, rtl] of charts)
          for (const dir of ['TD', 'LR', 'RL', 'BT']) {
            const c = Simple.compile(src, { dir, rtl }),
              el = await this.renderInto(c.code, 'default', c);
            const r = this.labelCheck(el, (/^flowchart (\w+)/.exec(c.code) || [])[1] || dir);
            if (r.prob.length) throw new Error((rtl ? 'he ' : 'en ') + dir + ': ' + r.prob[0]);
            n += r.n;
          }
        return n + ' labels checked';
      }
    );
    add(
      'Overlapping sections: "section: end Name", nesting, borders never on top of each other (English and Hebrew)',
      async () => {
        const cases = [
          [
            'Start\nsection: Ethernet link\nConnect\nsection: Encrypted\nSend data\nsection: end Ethernet link\nReceive ack\nsection: end Encrypted\nend: Done',
            false,
            [
              ['Ethernet link', 2],
              ['Encrypted', 2]
            ]
          ],
          [
            'Start\nsection: Outer\nsection: Inner\nStep A\nStep B\nsection: end Inner\nStep C\nsection: end\nend: Done',
            false,
            [
              ['Outer', 3],
              ['Inner', 2]
            ]
          ],
          [
            'התחלה\nקטע: קישור\nהתחברות\nקטע: מוצפן\nשליחה\nקטע: סוף קישור\nאישור\nקטע: סוף מוצפן\nסוף: הסתיים',
            true,
            [
              ['קישור', 2],
              ['מוצפן', 2]
            ]
          ]
        ];
        let n = 0;
        for (const [src, rtl, want] of cases) {
          const c = Simple.compile(src, { dir: 'TD', rtl });
          if (c.issues.length) throw new Error('unexpected issues: ' + c.issues.map(i => i.code).join(','));
          const got = c.levels.bands.map(b => [b[0], b[1].length]);
          if (JSON.stringify(got) !== JSON.stringify(want))
            throw new Error('sections understood as ' + JSON.stringify(got));
          for (const dir of ['TD', 'LR', 'BT', 'RL'])
            for (const at of ['inside', 'above', 'left', 'right']) {
              const c2 = Simple.compile(src, { dir, rtl }),
                el = await this.renderInto(c2.code, 'default', Object.assign({}, c2, { bandAt: at }));
              const rects = [...el.querySelectorAll('g.fc-band .fc-band-shape')].map(r => r.getBBox()),
                texts = [...el.querySelectorAll('g.fc-band text')].map(t => t.getBBox());
              if (rects.length !== want.length) throw new Error(dir + ' ' + at + ': ' + rects.length + ' bands drawn');
              for (let i = 0; i < rects.length; i++)
                for (let j = i + 1; j < rects.length; j++) {
                  const a = rects[i],
                    b = rects[j];
                  const ov = (p1, p2, q1, q2) => Math.min(p2, q2) - Math.max(p1, q1) > 2;
                  const same = (x, y) => Math.abs(x - y) < 2;
                  if (
                    (ov(a.y, a.y + a.height, b.y, b.y + b.height) &&
                      (same(a.x, b.x) || same(a.x + a.width, b.x + b.width))) ||
                    (ov(a.x, a.x + a.width, b.x, b.x + b.width) &&
                      (same(a.y, b.y) || same(a.y + a.height, b.y + b.height)))
                  )
                    throw new Error(dir + ' ' + at + ': two section borders lie on top of each other');
                  const A = texts[i],
                    B = texts[j];
                  if (
                    Math.min(A.x + A.width, B.x + B.width) - Math.max(A.x, B.x) > 0 &&
                    Math.min(A.y + A.height, B.y + B.height) - Math.max(A.y, B.y) > 0
                  )
                    throw new Error(dir + ' ' + at + ': section texts overlap');
                }
              n++;
            }
        }
        const w = Simple.compile('Start\nsection: A\nOne\nsection: B\nTwo\nend: Done', { dir: 'TD' }).issues.map(
          i => i.code
        );
        const nf = Simple.compile(
          'Start\nsection: Ethernet\nOne\nsection: end Etherent\nTwo\nsection: end\nend: Done',
          { dir: 'TD' }
        ).issues;
        if (!w.includes('sectionOverlap')) throw new Error('old-style overlap not pointed out');
        if (!nf.some(i => i.code === 'sectionEndNotFound' && i.s === 'Ethernet'))
          throw new Error('a misspelt section end gets no "did you mean"');
        const q = Simple.compile(
          'Start\nPressure OK?\n  Query: <-> Sensor\n  Yes: Run\n  No: Stop\nend: Done\nSensor',
          { dir: 'TD' }
        );
        if (q.edges.some(e => e.label === 'Query') || !q.issues.some(i => i.code === 'bidiNotAllowed'))
          throw new Error('a two-way arrow at a question is not refused');
        if (
          !Simple.compile('Start\nController\n  Link: <-> Done\nend: Done', { dir: 'TD' }).issues.some(
            i => i.code === 'bidiNotAllowed'
          )
        )
          throw new Error('a two-way arrow to an end is not refused');
        return n + ' drawings checked; warnings and "did you mean" in place';
      }
    );
    add(
      'Sections along branches: never the other branches, "no Name" + a section in its place, same name = one section, "section all:" (English and Hebrew)',
      async () => {
        const en =
          'Start\nOrder type?\n  Online:\n    section: Web\n    Check cart\n    Payment?\n      Card:\n        Charge card\n      Voucher:\n        section: no Web\n        section: Office\n        Call office\n        Approve\n      PayPal:\n        Redirect\n    Save order\n    section: end\n  Phone:\n    Take details\n    section: Web\n    Create invoice\n    section: end\nPack order\nend: Done';
        const he =
          'התחלה\nסוג הזמנה?\n  אתר:\n    קטע: אינטרנט\n    בדיקת עגלה\n    תשלום?\n      כרטיס:\n        חיוב\n      שובר:\n        קטע: ללא אינטרנט\n        קטע: משרד\n        התקשרות\n        אישור\n      פייפאל:\n        הפניה\n    שמירה\n    קטע: סוף\n  טלפון:\n    פרטים\n    קטע: אינטרנט\n    חשבונית\n    קטע: סוף\nאריזה\nסוף: הסתיים';
        let n = 0;
        for (const [src, rtl] of [
          [en, false],
          [he, true]
        ]) {
          const c = Simple.compile(src, { dir: 'TD', rtl });
          if (c.issues.length) throw new Error('unexpected issues: ' + c.issues.map(i => i.code).join(','));
          const txt = Object.fromEntries(c.nodes.map(x => [x.id, x.text]));
          const got = c.levels.bands.map(b => [
            b[0],
            b[1]
              .map(id => txt[id])
              .sort()
              .join('|'),
            (b[2] || []).length
          ]);
          const want = rtl
            ? [
                ['אינטרנט', ['בדיקת עגלה', 'תשלום?', 'חיוב', 'הפניה', 'שמירה', 'חשבונית'].sort().join('|'), 3],
                ['משרד', ['התקשרות', 'אישור'].sort().join('|'), 0]
              ]
            : [
                [
                  'Web',
                  ['Check cart', 'Payment?', 'Charge card', 'Redirect', 'Save order', 'Create invoice']
                    .sort()
                    .join('|'),
                  3
                ],
                ['Office', ['Call office', 'Approve'].sort().join('|'), 0]
              ];
          if (JSON.stringify(got) !== JSON.stringify(want))
            throw new Error('sections understood as ' + JSON.stringify(got));
          for (const dir of ['TD', 'LR', 'BT', 'RL'])
            for (const at of ['inside', 'above', 'left', 'right']) {
              const c2 = Simple.compile(src, { dir, rtl }),
                el = await this.renderInto(c2.code, 'default', Object.assign({}, c2, { bandAt: at }));
              const shapes = el.querySelectorAll('g.fc-band-outline path.fc-band-shape');
              if (shapes.length !== 3) throw new Error(dir + ' ' + at + ': ' + shapes.length + ' outlines drawn');
              const r = this.sectionCheck(el, c2);
              if (r.prob.length) throw new Error(dir + ' ' + at + ': ' + r.prob[0]);
              n++;
            }
        }
        // a section opened in a branch runs to its end (here: the end of the chart) but never takes the other branch;
        // "section all:" goes across as before
        const one = Simple.compile('Start\nX?\n  A:\n    section: S\n    A1\n  B:\n    B1\nend: Done', { dir: 'TD' }),
          all = Simple.compile('Start\nX?\n  A:\n    section all: S\n    A1\n  B:\n    B1\nend: Done', { dir: 'TD' });
        const txt1 = Object.fromEntries(one.nodes.map(x => [x.id, x.text]));
        if (one.levels.bands[0].length !== 3 || one.levels.bands[0][1].map(id => txt1[id]).join('|') !== 'A1|Done')
          throw new Error('a section in a branch takes the other branch, or stops at the join');
        const d1 = Simple.compile(
            'Start\nOK?\n  Yes:\n    section: Web\n    A\n  No:\n    B\nC\nsection: end\nend: Done',
            {
              dir: 'TD'
            }
          ),
          txt2 = Object.fromEntries(d1.nodes.map(x => [x.id, x.text]));
        if (
          d1.levels.bands[0][1].map(id => txt2[id]).join('|') !== 'A|C' ||
          d1.levels.bands[0][2].map(id => txt2[id]).join('|') !== 'B'
        )
          throw new Error('a section from a branch to after the join is not "A and C, B left out"');
        const d1el = await this.renderInto(d1.code, 'default', d1),
          d1r = this.sectionCheck(d1el, d1);
        if (d1r.prob.length) throw new Error('branch to after the join: ' + d1r.prob[0]);
        if (all.levels.bands[0].length !== 2 || all.levels.bands[0][1].length !== 3)
          throw new Error('"section all:" is not across the chart');
        const w1 = Simple.compile('Start\nsection: no\nA\nend: Done', { dir: 'TD' }).issues,
          w2 = Simple.compile('Start\nsection: Web\nX?\n  Y:\n    section: no Webb\n    A\nsection: end\nend: Done', {
            dir: 'TD'
          }).issues;
        if (!w1.some(i => i.code === 'sectionNoOpen'))
          throw new Error('"section: no" with nothing open is not pointed out');
        // a section called "No …" / "ללא …" stays a section (closed sections and finished branches never count)
        const r1 = Simple.compile('התחלה\nקטע: רשת\nחיבור\nקטע: סוף\nקטע: ללא רשת\nעבודה מקומית\nקטע: סוף\nסיום', {
          dir: 'TD',
          rtl: true
        });
        if (r1.issues.length || r1.levels.bands.length !== 2 || r1.levels.bands[1][0] !== 'ללא רשת')
          throw new Error('a section called "ללא …" is not kept as a section');
        const l1 = Simple.compile(
          'Start\nOK?\n  Yes:\n    section: Web\n    A\n  No:\n    section: no\n    B\nC\nend: Done',
          {
            dir: 'TD'
          }
        );
        if (!l1.issues.some(i => i.code === 'sectionNoOpen'))
          throw new Error('"section: no" finds a section whose branch has ended');
        if (!w2.some(i => i.code === 'sectionNoNotFound' && i.s === 'Web'))
          throw new Error('a misspelt "section: no" gets no "did you mean"');
        if (!t('iss_sectionNoOpen') || /iss_/.test(t('iss_sectionNoNotFound')))
          throw new Error('warning texts missing');
        return n + ' drawings checked (4 directions × 4 text places, English and Hebrew); warnings in place';
      }
    );
    add('A new chart starts with no sub-flow expanded from the previous chart', async () => {
      const keep = S.doc.id;
      App.newDoc();
      const e = $('codeEditor');
      e.value = 'Start\nsub: Check\nend: Done\n== Check ==\nLook';
      e.dispatchEvent(new Event('input'));
      Model.sync();
      const id = Object.keys(Model.compile(S.doc).blockMap || {})[0];
      if (!id) throw new Error('no sub-flow block');
      Subs.toggleExpand(id);
      if (!S.expanded.includes(id)) throw new Error('did not expand');
      const first = S.doc.id;
      App.newDoc();
      const ok = !S.expanded.length && !(S.viewPath || []).length;
      try {
        Docs.remove(S.doc.id);
        Docs.remove(first);
      } catch {}
      App.openById(keep);
      if (!ok) throw new Error('expanded blocks carried over to the new chart');
      return 'cleared';
    });
    add('Hebrew text → right-to-left editor and diagram', async () => {
      if (Simple.hebrewRatio('קבלת הזמנה\nיש במלאי?') < 0.9 || Simple.hebrewRatio('Receive order') > 0)
        throw new Error('language detection');
      const d = { mode: 'simple', src: 'התחלה\nתקין?\n  כן: אלף\n  לא: בית', dir: 'LR', textDir: 'auto' };
      if (!Model.isRtl(d)) throw new Error('Hebrew text not detected as RTL');
      if (!Model.compile(d).code.startsWith('flowchart RL')) throw new Error('left-to-right flow not mirrored');
      if (Model.isRtl({ ...d, textDir: 'ltr' })) throw new Error('manual LTR ignored');
      if (!Model.isRtl({ mode: 'simple', src: 'Start', textDir: 'rtl' })) throw new Error('manual RTL ignored');
      const el = await this.renderInto(Model.compile({ ...d, dir: 'TD' }).code);
      const pos = txt => {
        const g = [...el.querySelectorAll('g.node')].find(n => n.textContent.includes(txt));
        return g.transform.baseVal.consolidate().matrix.e;
      };
      if (!(pos('אלף') > pos('בית'))) throw new Error('first answer is not on the right');
      return 'detected, mirrored, first answer on the right';
    });
    add('Live editing engine (merging simultaneous typing)', async () => {
      const { Op, Client } = LiveOT;
      let server = 'שלום world',
        hist = [];
      const inbox = [];
      const mk = k => {
        const c = { k, text: server, seen: 0 };
        c.cl = new Client(0, {
          send: (rev, op) => inbox.push({ k, rev, op }),
          applyRemote: op => {
            c.text = op.apply(c.text);
          }
        });
        return c;
      };
      const A = mk(0),
        B = mk(1),
        type = (c, at, s) => {
          const nt = c.text.slice(0, at) + s + c.text.slice(at);
          c.cl.local(Op.fromDiff(c.text, nt));
          c.text = nt;
        };
      const deliver = () => {
        while (inbox.length) {
          const m = inbox.shift();
          let op = m.op;
          for (const h of hist.slice(m.rev)) op = Op.transform(op, h.op)[0];
          server = op.apply(server);
          hist.push({ op, k: m.k });
        }
        for (const c of [A, B])
          while (c.seen < hist.length) {
            const h = hist[c.seen++];
            c.cl.server(h.op, h.k === c.k);
          }
      };
      type(A, 0, 'A1 ');
      type(B, 4, ' B1');
      type(A, 3, 'A2 ');
      deliver();
      type(B, 0, 'B2 ');
      type(A, A.text.length, ' A3');
      deliver();
      deliver();
      if (A.text !== B.text || A.text !== server) throw new Error('editors diverged: ' + A.text + ' | ' + B.text);
      return server;
    });
    add('Live editing through the server', async () => {
      await Net.detect();
      if (!S.server) return { skip: t('netNone') };
      if (S.server.read_only || !S.server.live) return { skip: t('readOnlyServer') };
      const id = 'selftest-live-' + Date.now().toString(36);
      await Net.put(id, {
        name: 'live test',
        code: 'flowchart TD\n a-->b',
        src: 'a\nb',
        mode: 'simple',
        theme: 'dark',
        bg: 'dark',
        author: 'selftest',
        base_rev: null
      });
      const j1 = await Net.api('POST', `live/${id}/join`, { name: 'one' }),
        j2 = await Net.api('POST', `live/${id}/join`, { name: 'two' });
      await Net.api('POST', `live/${id}/op`, { cid: j1.cid, rev: 0, op: ['X', 3], seq: 1 });
      await Net.api('POST', `live/${id}/op`, { cid: j2.cid, rev: 0, op: [3, 'Y'], seq: 1 }); // concurrent with the first
      const p = await Net.api('GET', `live/${id}/poll?cid=${j2.cid}&rev=0&mrev=-1&prev=-1`);
      let text = j2.text;
      for (const h of p.ops) text = new LiveOT.Op(h.op).apply(text);
      if (text !== 'Xa\nbY') throw new Error('server merge gave ' + JSON.stringify(text));
      if (p.people.length !== 2) throw new Error('presence list');
      await Net.api('POST', `live/${id}/leave`, { cid: j1.cid });
      await Net.api('POST', `live/${id}/leave`, { cid: j2.cid });
      await new Promise(r => setTimeout(r, 1900));
      const saved = await Net.get(id);
      await Net.del(id);
      if (saved.src !== 'Xa\nbY') throw new Error('not saved to the shared file');
      return 'merged, presence, saved';
    });
    add('Change history and restore through the server', async () => {
      await Net.detect();
      if (!S.server) return { skip: t('netNone') };
      if (S.server.read_only) return { skip: t('readOnlyServer') };
      const id = 'selftest-hist-' + Date.now().toString(36);
      const r1 = await Net.put(id, {
        name: 'history test',
        code: 'flowchart TD\n a-->b',
        src: 'a\nb',
        mode: 'simple',
        author: 'selftest',
        base_rev: null
      });
      await Net.put(id, {
        name: 'history test',
        code: 'flowchart TD\n a-->b-->c',
        src: 'a\nb\nc',
        mode: 'simple',
        author: 'selftest',
        base_rev: r1.rev
      });
      const au = (await Net.api('GET', `diagrams/${id}/audit`)).entries;
      if (au.length !== 2 || au[1].summary.steps_added[0] !== 'c')
        throw new Error('audit entries: ' + JSON.stringify(au.map(e => e.action)));
      await Net.api('POST', `diagrams/${id}/restore`, { rev: 1, author: 'selftest' });
      const back = await Net.get(id);
      await Net.del(id);
      if (back.src !== 'a\nb' || back.rev !== 3)
        throw new Error('restore gave ' + JSON.stringify(back.src) + ' rev ' + back.rev);
      return 'who/what/why recorded, version 1 restored as rev 3';
    });
    add('Guides inside the app (English and Hebrew)', async () => {
      const d = Guides.load();
      for (const k of ['readme', 'agents'])
        for (const l of ['en', 'he'])
          if (!(d[k] && d[k][l] && d[k][l].length > 1000)) throw new Error(`guide missing: ${k}/${l}`);
      const html = Guides.md(
        '# T\n\n<scr' +
          'ipt>alert(1)</scr' +
          'ipt> **b** `c` [x](javascript:alert(1)) [y](README_HE.md)\n\n| a | b |\n|---|---|\n| 1 | 2 |'
      );
      const box = document.createElement('div');
      box.innerHTML = html;
      if (box.querySelector('script') || /javascript:/i.test(box.innerHTML.replace(/&[a-z]+;/g, '')))
        throw new Error('unsafe markup got through');
      if (
        !box.querySelector('h1') ||
        !box.querySelector('table') ||
        !box.querySelector('a[data-doc="readme"][data-lang="he"]')
      )
        throw new Error('markdown not rendered');
      const he = Guides.md(d.readme.he);
      if (!/מדריך למשתמש/.test(he)) throw new Error('Hebrew guide text');
      return '4 guides embedded, safe rendering';
    });
    const SUBSRC =
      'Receive order\nsub: Check stock\n  Yes: Ship order\n  No: sub: Reorder\nend: Done\n\n== Check stock ==\nLook up item\nAvailable?\n  Yes: end: Yes\n  No: end: No\n\n== Reorder ==\nCreate purchase order\nWait for supplier\n';
    add('Sub-flows: blocks, exits, depth and loop check', async () => {
      const r = Simple.compileDoc(SUBSRC, { dir: 'TD' });
      if (!r.ok || r.issues.length) throw new Error('unexpected problems: ' + r.issues.map(i => i.code).join(','));
      if (r.depth !== 2 || r.uses.local.join() !== 'Check stock,Reorder')
        throw new Error(`depth ${r.depth}, uses ${r.uses.local}`);
      if (!/%% sub-flow: Check stock/.test(r.main.code))
        throw new Error('sub-flow name comment missing from Mermaid code');
      const cyc = Simple.compileDoc('a\nsub: A\n\n== A ==\nx\nsub: B\n\n== B ==\nsub: A\n', { dir: 'TD' });
      if (!cyc.issues.some(i => i.code === 'subCycle')) throw new Error('loop A → B → A not refused');
      const miss = Simple.compileDoc(
        SUBSRC.replace('  No: sub: Reorder', '  No: Reorder').replace('  Yes: Ship order\n', ''),
        { dir: 'TD' }
      );
      if (!miss.issues.some(i => i.code === 'subNeedsAnswers' || i.code === 'subExitMissing'))
        throw new Error('missing exit answer not reported');
      const deep =
        'a\nsub: L1\n' +
        Array.from(
          { length: 7 },
          (_, i) => `\n== L${i + 1} ==\nstep ${i + 1}\n` + (i < 6 ? `sub: L${i + 2}\n` : '')
        ).join('');
      const dr = Simple.compileDoc(deep, { dir: 'TD' });
      if (dr.depth !== 8 || dr.depthNeeded !== 8 || !dr.ok)
        throw new Error(`depth raise: depth ${dr.depth}, needed ${dr.depthNeeded}`);
      return 'depth 2, exits as answers, loop refused, limit raised 5 → 8';
    });
    add('Sub-flows: open, expand here and export pages', async () => {
      const doc = { ...Simple.compileDoc(SUBSRC, { dir: 'TD' }), opts: { dir: 'TD', rtl: false, stepsWord: 'steps' } };
      const top = Simple.view(SUBSRC, doc, [], []),
        id = Object.keys(top.blockMap).find(k => top.blockMap[k].name === 'Check stock');
      if (!id || !top.blockMap[id].linked) throw new Error('block for "Check stock" missing');
      const inner = Simple.view(SUBSRC, doc, ['Check stock'], []);
      if (inner.nodes.length !== 4) throw new Error('inner level has ' + inner.nodes.length + ' steps');
      const exp = Simple.view(SUBSRC, doc, [], [id]);
      if (!/subgraph /.test(exp.layoutCode) || !exp.blockMap[id].expanded)
        throw new Error('"Expand here" did not draw the sub-flow in place');
      const el = await this.renderInto(exp.code, 'default', exp);
      if (!el.querySelector('g.cluster')) throw new Error('expanded sub-flow not drawn');
      const keep = S.doc;
      S.doc = Model.normalize({ id: 'selftest-sub', name: 'Self-test', mode: 'simple', src: SUBSRC, dir: 'TD' });
      try {
        const pages = await Export.pages();
        if (pages.length !== 3 || !pages[1].usedIn) throw new Error('pages: ' + pages.map(p => p.crumb).join(' | '));
      } finally {
        S.doc = keep;
      }
      return 'drill-down 4 steps, expanded in place, 3 PDF pages with "used in"';
    });
    add('Sub-flows: server check matches the browser', async () => {
      await Net.detect();
      if (!S.server) return { skip: t('netNone') };
      const r = await Net.api('POST', 'check', { src: SUBSRC + '\nsub: Nowhere\n', dir: 'TD', name: 'selftest' });
      const mine = Simple.compileDoc(SUBSRC + '\nsub: Nowhere\n', { dir: 'TD', selfName: 'selftest' });
      const a = mine.issues
          .map(i => i.code + ':' + i.line)
          .sort()
          .join(),
        b = (r.issues || [])
          .map(i => i.code + ':' + i.line)
          .sort()
          .join();
      if (a !== b || r.depth !== mine.depth) throw new Error(`browser ${a} / server ${b}`);
      return 'same result (' + (a || 'no problems') + ')';
    });
    add('Branches from a plain step (tree)', async () => {
      const r = Simple.compile('Start\nNotify customer\n  Email: Send email\n  Phone: Call\n  SMS\nLog it\nDone', {
        dir: 'TD'
      });
      const from = r.edges.filter(e => e.from === 'n2');
      if (from.length !== 3 || from[0].label !== 'Email' || from[2].label !== '')
        throw new Error('branches: ' + JSON.stringify(from));
      if (r.edges.filter(e => e.to === 'n6').length !== 3) throw new Error('branches did not rejoin at "Log it"');
      const old = Simple.compile('Start\nIn stock?\n  Yes: Ship\n    Pack\n    Label\nDone', { dir: 'TD' });
      if (
        old.edges.some(
          e =>
            e.from === old.nodes.find(n => n.text === 'Ship').id && e.to !== old.nodes.find(n => n.text === 'Pack').id
        )
      )
        throw new Error('steps under "Yes: Ship" must stay in a row');
      const one = Simple.compile('A\n  B\nC', { dir: 'TD' });
      if (one.edges.length !== 2) throw new Error('a single indented line should just continue');
      return '3 branches (2 labelled), rejoined; answers unchanged';
    });
    add('Block colours (app default + chart)', async () => {
      const keepS = S.settings.blockColors,
        d = { mode: 'simple', colors: { step: { fill: '#2563eb', stroke: '#1e3a8a' } } };
      try {
        S.settings.blockColors = { end: { fill: '#e11d48' }, step: { fill: '#000000' } };
        const c = Simple.compile('Start\nWork\nDone', { dir: 'TD' }),
          out = Colors.paint(c.layoutCode, d);
        if (!/class n2 fcCstep/.test(out) || !/classDef fcCstep fill:#2563eb/.test(out))
          throw new Error('chart colour not used for steps');
        if (!/class n3 fcCend/.test(out) || !/classDef fcCend fill:#e11d48/.test(out))
          throw new Error('app default not used for the end');
        if (Colors.clean({ step: { fill: 'red;}' } })) throw new Error('bad colour accepted');
        const el = await this.renderInto(c.code, 'default', { ...c, layoutCode: out });
        const sh = el.querySelector('g.node.fcCstep rect');
        if (!sh) throw new Error('coloured step not drawn');
        const tx = el.querySelector('g.node.fcCstep text, g.node.fcCstep tspan');
        if (!tx || !/248|f8fafc/i.test(tx.style.fill)) throw new Error('text not made readable on dark fill');
      } finally {
        S.settings.blockColors = keepS;
      }
      return 'chart colour wins, default fills the rest, readable text';
    });
    add('Block notes (note: lines)', async () => {
      const src =
        'Receive order\n  note: From the portal\n  note: or by email\nIn stock?\n  note: Free stock only\n  Yes: Ship\n  No: Reorder\nnote: lost';
      const r = Simple.compile(src, { dir: 'TD' });
      const n1 = r.nodes[0],
        q = r.nodes[1];
      if (n1.notes.join('|') !== 'From the portal|or by email' || q.notes[0] !== 'Free stock only')
        throw new Error('notes not attached: ' + JSON.stringify(r.nodes.map(n => n.notes)));
      if (r.nodes.length !== 4) throw new Error('note lines must not become steps');
      if (!/%% note: From the portal/.test(r.code) || !/⁣From the portal/.test(r.layoutCode))
        throw new Error('notes missing from the code / drawing');
      if (!r.issues.some(i => i.code === 'noteNoBlock' && i.line === 8))
        throw new Error('a note under nothing was not reported');
      const off = Simple.compile(src, { dir: 'TD', notes: false });
      if (/⁣/.test(off.layoutCode) || !/Receive order ✎/.test(off.layoutCode))
        throw new Error('hidden notes should show only a ✎ mark');
      const el = await this.renderInto(r.code, 'default', r);
      if (!el.querySelector('tspan.fcNoteRow')) throw new Error('note rows not styled');
      if (!el.querySelector('g.node title')) throw new Error('no hover text with the notes');
      return '3 notes on 2 blocks, smaller rows, hover text, hide → ✎';
    });
    add('Sub-flow with several entries (in:)', async () => {
      const src =
        'Receive request\nUrgent?\n  Yes: → Approval: Urgent\n  No: Log it\nsub: Approval\nend: Done\n\n== Approval ==\nCheck request\nin: Urgent\nManager signs\n';
      const d = Simple.compileDoc(src, { dir: 'TD' });
      if (!d.ok || d.issues.length) throw new Error('problems: ' + d.issues.map(i => i.code).join(','));
      if ((d.subInfo.approval.entries || []).join() !== 'Urgent') throw new Error('entry not found in the sub-flow');
      const e = d.main.edges.find(x => x.entry === 'Urgent');
      if (!e || e.label !== 'Yes · Urgent') throw new Error('entry arrow: ' + JSON.stringify(e));
      const bad = Simple.compileDoc(src.replace('→ Approval: Urgent', '→ Approval: Urgnt'), { dir: 'TD' });
      const iss = bad.issues.find(i => i.code === 'subEntryUnknown');
      if (!iss || iss.s !== 'Urgent') throw new Error('unknown entry not reported with a suggestion');
      const doc = { ...d, opts: { dir: 'TD' } },
        top = Simple.view(src, doc, [], []),
        id = Object.keys(top.blockMap)[0];
      const exp = Simple.view(src, doc, [], [id]);
      if (!new RegExp(`n2 -\\.->\\|"Yes · Urgent"\\| ${id}_n2`).test(exp.layoutCode))
        throw new Error('expanded: the entry arrow should go straight to "Manager signs"');
      return 'entry found, arrow labelled, typo suggested, expanded arrow lands on the entry step';
    });
    add('Sub-flow used twice: own names, go-to and rename', async () => {
      const src =
        'Receive\nsub: First check = Check stock\nPack\nsub: Second check = Check stock\nDamaged?\n  Yes: → Second check\n  No: Ship\n\n== Check stock ==\nLook up\nin: Urgent\nCount\n';
      const at = s => {
        const r = Simple.compileDoc(s, { dir: 'TD' });
        return {
          r,
          to: r.main.edges.filter(e => e.jump).map(e => r.main.nodes.find(n => n.id === e.to).line),
          codes: r.issues.map(i => i.code).join()
        };
      };
      let x = at(src);
      if (x.codes || x.to.join() !== '4') throw new Error('go-to by own name: ' + JSON.stringify([x.to, x.codes]));
      x = at(src.replace('→ Second check', '→ Second check: Urgent'));
      if (x.codes || x.to.join() !== '4') throw new Error('entry by own name: ' + JSON.stringify([x.to, x.codes]));
      const plain = src
        .replace('First check = ', '')
        .replace('Second check = ', '')
        .replace('→ Second check', '→ Check stock');
      x = at(plain);
      if (x.codes !== 'jumpAmbiguous' || x.to.join() !== '2')
        throw new Error('ambiguous go-to not reported: ' + x.codes);
      const same = at(src.replace('First check', 'Second check'));
      if (!same.codes.includes('subOwnTaken')) throw new Error('same name twice not reported');
      const he = at(
        'קבלה\nתת-תהליך: בדיקה ראשונה = מלאי\nאריזה\nתת-תהליך: בדיקה שנייה = מלאי\nפגום?\n  כן: חזור לבדיקה שנייה\n  לא: משלוח\n\n== מלאי ==\nספירה\n'
      );
      if (he.codes || he.to.join() !== '4') throw new Error('Hebrew names: ' + JSON.stringify([he.to, he.codes]));
      // rename: the block's line and only the go-to lines that lead to it
      const view = s => Simple.view(s, { ...Simple.compileDoc(s, { dir: 'TD' }), opts: { dir: 'TD' } }, [], []);
      const blk = (s, line) => Object.values(view(s).blockMap).find(b => b.line === line);
      const a = Subs.renamed(plain, blk(plain, 2), 'First check');
      if (
        !a ||
        a.gotos !== 1 ||
        !/Yes: → First check\n/.test(a.src) ||
        !/\nsub: First check = Check stock\n/.test(a.src)
      )
        throw new Error('rename: ' + JSON.stringify(a));
      const b = Subs.renamed(src, blk(src, 4), '');
      if (!b || !/\nsub: Check stock\n/.test(b.src) || !/Yes: → Check stock\n/.test(b.src))
        throw new Error('name removed: ' + JSON.stringify(b));
      const el = await this.renderInto(view(src).code, 'default', view(src));
      const texts = [...el.querySelectorAll('g.node')].map(g => g.textContent.replace(/\u2063/g, ''));
      if (!texts.some(s => s.includes('Second check') && s.includes('Check stock'))) throw new Error('names not drawn');
      return 'go-to and entry reach the named block, clashes reported, Hebrew, rename updates its go-to lines';
    });
    add('Export never leaves an empty file', async () => {
      const mk = fail => {
        let n = 0,
          data = new Blob([]);
        return {
          name: 't.png',
          async createWritable() {
            if (++n <= fail) {
              const e = new Error('in use');
              e.name = 'NoModificationAllowedError';
              throw e;
            }
            const ch = [];
            return {
              async write(b) {
                ch.push(b);
              },
              async close() {
                data = new Blob(ch);
              },
              async abort() {}
            };
          },
          async getFile() {
            return data;
          },
          async remove() {}
        };
      };
      const blob = new Blob(['x'.repeat(1000)]);
      const a = await Files.writeHandle(mk(2), blob);
      if (!a.ok) throw new Error('a file busy for a moment should still be written');
      const b = await Files.writeHandle(mk(99), blob);
      if (b.ok) throw new Error('a folder that always refuses must be reported');
      const keep = { pick: window.showSaveFilePicker, np: Files.noPicker, dl: Files.download, dlg: UI.dialog };
      let picked = 0,
        downloaded = 0;
      try {
        window.showSaveFilePicker = async () => {
          picked++;
          return mk(99);
        };
        Files.noPicker = false;
        Files.download = () => {
          downloaded++;
        };
        let threw = false;
        try {
          await Files.saveAs({
            title: 'x',
            suggested: 'x',
            ext: '.png',
            mime: 'image/png',
            desc: 'x',
            build: async () => {
              throw new Error('broken');
            }
          });
        } catch {
          threw = true;
        }
        if (!threw || picked) throw new Error('a failed build must stop before any file is created');
        UI.dialog = async () => true; // "Download instead"
        const r = await Files.saveAs({
          title: 'x',
          suggested: 'x',
          ext: '.png',
          mime: 'image/png',
          desc: 'x',
          build: async () => blob
        });
        if (!r || !r.fallback || r.verified || downloaded !== 1)
          throw new Error('a refused folder must offer a normal download, never "saved and verified"');
      } finally {
        window.showSaveFilePicker = keep.pick;
        Files.noPicker = keep.np;
        Files.download = keep.dl;
        UI.dialog = keep.dlg;
      }
      return 'busy file retried, failed build creates nothing, refused folder → download';
    });
    add('Each chart remembers its save folder', async () => {
      const keep = { pick: window.showSaveFilePicker, np: Files.noPicker, doc: S.doc };
      const seen = [];
      const mk = n => ({
        name: n,
        _d: new Blob([]),
        async createWritable() {
          const me = this,
            ch = [];
          return {
            async write(b) {
              ch.push(b);
            },
            async close() {
              me._d = new Blob(ch);
            },
            async abort() {}
          };
        },
        async getFile() {
          return this._d;
        }
      });
      const A = { id: 'selftest-a' },
        B = { id: 'selftest-b' };
      try {
        Files.noPicker = false;
        let next = null;
        window.showSaveFilePicker = async o => {
          seen.push(o.startIn);
          return next;
        };
        const save = async (d, h) => {
          S.doc = { ...keep.doc, ...d };
          next = h;
          await Files.saveAs({
            title: 'x',
            suggested: 'x',
            ext: '.svg',
            mime: 'image/svg+xml',
            desc: 'x',
            place: SaveDir.keyFor(S.doc),
            build: async () => new Blob(['<svg/>'])
          });
        };
        const ha = mk('a.svg'),
          hb = mk('b.svg'),
          ha2 = mk('a2.svg');
        await save(A, ha);
        await save(B, hb);
        await save(A, ha2);
        await save(A, ha2);
        await save(B, hb);
        const names = seen.map(x => (typeof x === 'string' ? x : x.name)).join(',');
        if (names !== 'documents,documents,a.svg,a2.svg,b.svg') throw new Error('start folders were ' + names);
      } finally {
        window.showSaveFilePicker = keep.pick;
        Files.noPicker = keep.np;
        S.doc = keep.doc;
        SaveDir.forget('doc:selftest-a');
        SaveDir.forget('doc:selftest-b');
      }
      return 'new chart → Documents; each chart then starts in its own last folder';
    });
    add('About window details', async () => {
      if (!/^\d+\.\d+\.\d+$/.test(APP_VERSION)) throw new Error('version missing');
      if (!window.FCC_ABOUT || typeof window.FCC_ABOUT !== 'object')
        throw new Error('ABOUT block missing at the top of the file');
      return (
        'v' + APP_VERSION + (window.FCC_ABOUT.creator ? ' · ' + window.FCC_ABOUT.creator : ' · creator not set yet')
      );
    });
    return T;
  },
  run() {
    return Owner.pauseFor(() => this.runAll());
  },
  async runAll() {
    const defs = this.defs();
    this.results = defs.map(d => ({ name: d.name, st: 'run', detail: '', ms: null }));
    this.draw();
    for (let i = 0; i < defs.length; i++) {
      const t0 = performance.now(),
        r = this.results[i];
      try {
        const out = await defs[i].fn();
        if (out && out.skip) {
          r.st = 'skip';
          r.detail = out.skip;
        } else {
          r.st = 'pass';
          r.detail = typeof out === 'string' ? out : '';
        }
      } catch (e) {
        r.st = 'fail';
        r.detail = String((e && (e.message || e.str)) || e).slice(0, 200);
      }
      r.ms = Math.round(performance.now() - t0);
      this.draw();
    }
    $('testHost')?.remove();
    Render.configured = null;
    return this.results;
  }
};
