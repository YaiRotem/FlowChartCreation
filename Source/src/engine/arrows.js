/* =====================================================================
   Arrows – tidy routing for loop ("go back") arrows in flowcharts.

   Rules (feedback v2.2: "return arrows start from the top and end next to another arrow"):
     • a loop arrow leaves its box from the downstream side (the bottom in a top-to-bottom flow);
       a decision that already has other answers leaves from its side corner instead
     • it runs along its own lane beside the diagram (the side that crosses fewest shapes,
       ties → right, or left in a right-to-left document)
     • it enters the target box from that side – never on top of the arrow that already comes in
     • several loops get separate lanes (shorter loops inside) and separate entry points
   Works in flow coordinates (u = along the flow, v = across), so TD / BT / LR / RL all use one router.
   Two entry points:
     drawLoops(svg, loops, opts)  – simple mode: loops were left out of the Mermaid layout; draw them here
     fixBackEdges(svg, opts)      – Mermaid mode: re-route existing arrows that point upstream
   ===================================================================== */
const Arrows = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const GAP = 16,
    LANE = 20,
    STEP = 16,
    R = 8,
    TIP = 4,
    LGAP = 5;

  function flowDir(code) {
    const m = /^\s*(?:flowchart|graph)\s+(TB|TD|BT|LR|RL)\b/im.exec(code || '');
    return m ? (m[1].toUpperCase() === 'TB' ? 'TD' : m[1].toUpperCase()) : null;
  }
  const AX = {
    TD: { f: (x, y) => [y, x], r: (u, v) => [v, u] },
    BT: { f: (x, y) => [-y, x], r: (u, v) => [v, -u] },
    LR: { f: (x, y) => [x, y], r: (u, v) => [u, v] },
    RL: { f: (x, y) => [-x, y], r: (u, v) => [-u, v] }
  };

  function absMatrix(el, svg) {
    let m = svg.createSVGMatrix();
    for (let e = el; e && e !== svg && e.nodeType === 1; e = e.parentNode) {
      const tl = e.transform && e.transform.baseVal;
      if (tl && tl.numberOfItems) {
        const c = tl.consolidate();
        if (c) m = c.matrix.multiply(m);
      }
    }
    return m;
  }
  const apply = (m, x, y) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });

  /** Box of an element in root coordinates, then in flow coordinates. */
  function rootBox(el, svg) {
    let b;
    try {
      b = el.getBBox();
    } catch {
      return null;
    }
    if (!b || (!b.width && !b.height)) return null;
    const m = absMatrix(el, svg),
      p = [apply(m, b.x, b.y), apply(m, b.x + b.width, b.y + b.height)];
    return {
      x1: Math.min(p[0].x, p[1].x),
      y1: Math.min(p[0].y, p[1].y),
      x2: Math.max(p[0].x, p[1].x),
      y2: Math.max(p[0].y, p[1].y)
    };
  }
  function flowBox(rb, ax) {
    const a = ax.f(rb.x1, rb.y1),
      b = ax.f(rb.x2, rb.y2);
    const u1 = Math.min(a[0], b[0]),
      u2 = Math.max(a[0], b[0]),
      v1 = Math.min(a[1], b[1]),
      v2 = Math.max(a[1], b[1]);
    return { u1, u2, v1, v2, uc: (u1 + u2) / 2, vc: (v1 + v2) / 2 };
  }

  function collect(svg, ax) {
    const nodes = new Map();
    svg.querySelectorAll('g.node').forEach(g => {
      const m = /^flowchart-(.+)-\d+$/.exec(g.id || '');
      if (!m) return;
      const shape =
        g.querySelector(
          ':scope > rect, :scope > polygon, :scope > path, :scope > circle, :scope > ellipse, :scope > g > rect, :scope > g > path'
        ) || g;
      const rb = rootBox(shape, svg) || rootBox(g, svg);
      if (!rb) return;
      const poly = g.querySelector(':scope > polygon');
      const diamond = !!(poly && poly.points && poly.points.numberOfItems === 4);
      nodes.set(m[1], { id: m[1], el: g, rb, fb: flowBox(rb, ax), diamond });
    });
    const clusters = [...svg.querySelectorAll('g.cluster')]
      .map(c => {
        const r = c.querySelector(':scope > rect');
        const rb = r && rootBox(r, svg);
        return rb ? { el: c, rect: r, rb, fb: flowBox(rb, ax) } : null;
      })
      .filter(Boolean);
    return { nodes, clusters };
  }

  const inside = (fb, c) => fb.u1 >= c.u1 - 0.5 && fb.u2 <= c.u2 + 0.5 && fb.v1 >= c.v1 - 0.5 && fb.v2 <= c.v2 + 0.5;
  const overlapU = (fb, a, b) => fb.u2 > a && fb.u1 < b;

  /** Route one loop; returns flow-coordinate points + label anchor. */
  function route(L, ctx, side) {
    const S = L.s.fb,
      T = L.t.fb,
      s = side;
    const pts = [];
    let startU, firstV;
    const sideExit = L.s.diamond && L.otherOut;
    if (sideExit) {
      // decision with other answers → leave from its side corner
      const vS = s > 0 ? S.v2 : S.v1;
      pts.push([S.uc, vS]);
      startU = S.uc;
      firstV = vS;
    } else {
      // leave from the downstream side, nudged toward the lane if the box has other exits
      const ve = S.vc + (L.otherOut ? (s * (S.v2 - S.v1)) / 4 : 0);
      const uExit = S.u2 + Math.min(GAP, Math.max(8, (L.gapBelow || GAP) / 2));
      pts.push([S.u2, ve], [uExit, ve]);
      startU = uExit;
      firstV = ve;
    }
    // entry point on the target's side, spread when several loops enter the same side
    const half = (T.u2 - T.u1) / 2,
      k = L.entryIndex || 0,
      n = L.entryCount || 1;
    const spread = Math.min(12, (half * 1.6) / Math.max(1, n));
    const du = (k - (n - 1) / 2) * spread;
    const uIn = T.uc + du;
    let vIn = s > 0 ? T.v2 : T.v1;
    if (L.t.diamond) {
      const hw = (T.v2 - T.v1) / 2;
      vIn = T.vc + s * hw * (1 - Math.min(1, Math.abs(du) / Math.max(1, half)));
    }
    // lane: beyond every obstacle overlapping the u-range of the loop, and beyond inner lanes
    const ua = Math.min(uIn, startU) - 4,
      ub = Math.max(uIn, startU, S.u2) + 4;
    let lane = s > 0 ? Math.max(S.v2, T.v2) : Math.min(S.v1, T.v1);
    for (const o of ctx.obstacles(L))
      if (overlapU(o, ua, ub)) lane = s > 0 ? Math.max(lane, o.v2) : Math.min(lane, o.v1);
    lane += s * LANE;
    for (const l of ctx.lanes)
      if (l.s === s && l.ub > ua && l.ua < ub)
        lane = s > 0 ? Math.max(lane, l.v + STEP + l.extra) : Math.min(lane, l.v - STEP - l.extra);
    pts.push([startU, lane], [uIn, lane], [uIn, vIn + s * TIP]); // stop just outside the shape; the arrowhead reaches its edge
    // drop duplicate / collinear points
    const out = [];
    for (const p of pts) {
      const q = out[out.length - 1];
      if (q && Math.abs(q[0] - p[0]) < 0.01 && Math.abs(q[1] - p[1]) < 0.01) continue;
      out.push(p);
    }
    const lw = L.labelHalf ? 2 * L.labelHalf + LGAP : 0; // the label sits beside the lane, on its outer side
    ctx.lanes.push({ s, v: lane, ua, ub, extra: lw });
    return { pts: out, lane, labelAt: [(startU + uIn) / 2, lane + s * (L.labelHalf + LGAP)], ua, ub, firstV, vIn, uIn };
  }

  /** How many shapes the horizontal legs would cut through on this side (lower = better). */
  function crossings(L, ctx, side) {
    const S = L.s.fb,
      T = L.t.fb;
    let c = 0;
    const legs = [[T.uc, side > 0 ? T.v2 : -1e9, side > 0 ? 1e9 : T.v1]];
    if (L.s.diamond && L.otherOut) legs.push([S.uc, side > 0 ? S.v2 : -1e9, side > 0 ? 1e9 : S.v1]);
    for (const o of ctx.all) {
      if (o === S || o === T) continue;
      for (const [u, a, b] of legs) if (o.u1 < u && o.u2 > u && o.v2 > a && o.v1 < b) c++;
    }
    return c;
  }

  function pathD(points, ax, inv) {
    const P = points.map(([u, v]) => {
      const [x, y] = ax.r(u, v);
      return apply(inv, x, y);
    });
    let d = `M${P[0].x.toFixed(2)},${P[0].y.toFixed(2)}`;
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1],
        b = P[i],
        c = P[i + 1];
      if (!c) {
        d += ` L${b.x.toFixed(2)},${b.y.toFixed(2)}`;
        break;
      }
      const l1 = Math.hypot(b.x - a.x, b.y - a.y),
        l2 = Math.hypot(c.x - b.x, c.y - b.y),
        r = Math.min(R, l1 / 2, l2 / 2);
      const p1 = { x: b.x - ((b.x - a.x) / (l1 || 1)) * r, y: b.y - ((b.y - a.y) / (l1 || 1)) * r };
      const p2 = { x: b.x + ((c.x - b.x) / (l2 || 1)) * r, y: b.y + ((c.y - b.y) / (l2 || 1)) * r };
      d += ` L${p1.x.toFixed(2)},${p1.y.toFixed(2)} Q${b.x.toFixed(2)},${b.y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`;
    }
    return d;
  }

  function wrapText(text, maxLen) {
    const words = String(text).split(/\s+/);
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

  /** Make an edge label shaped like Mermaid's (g.edgeLabel > g.label > rect + text). */
  function makeLabel(svg, text) {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'edgeLabel fc-loop-label');
    const inner = document.createElementNS(NS, 'g');
    inner.setAttribute('class', 'label');
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('rx', '0');
    rect.setAttribute('ry', '0');
    const tx = document.createElementNS(NS, 'text');
    wrapText(text, 18).forEach((line, i) => {
      const ts = document.createElementNS(NS, 'tspan');
      ts.setAttribute('class', 'row');
      ts.setAttribute('x', '0');
      ts.setAttribute('dy', i ? '1.1em' : '1em');
      ts.setAttribute('xml:space', 'preserve');
      ts.textContent = line;
      tx.appendChild(ts);
    });
    inner.appendChild(rect);
    inner.appendChild(tx);
    g.appendChild(inner);
    return { g, inner, rect, tx };
  }

  function layerOf(svg, cls) {
    const root = svg.querySelector(':scope > g') || svg;
    let layer = root.querySelector(`:scope > g.${cls}`);
    if (!layer) {
      layer = document.createElementNS(NS, 'g');
      layer.setAttribute('class', cls);
      root.appendChild(layer);
    }
    return layer;
  }

  /** Shared driver. items: [{from, to, label, path?, labelEl?}] */
  function layout(svg, items, opts) {
    const dir = opts.dir || 'TD',
      ax = AX[dir] || AX.TD;
    const { nodes, clusters } = collect(svg, ax);
    const loops = items.map(it => ({ ...it, s: nodes.get(it.from), t: nodes.get(it.to) })).filter(L => L.s && L.t);
    if (!loops.length) return 0;
    const all = [...nodes.values()].map(n => n.fb);
    let vMin = Infinity,
      vMax = -Infinity;
    all.forEach(b => {
      vMin = Math.min(vMin, b.v1);
      vMax = Math.max(vMax, b.v2);
    });
    const vMid = (vMin + vMax) / 2,
      pref = opts.rtl ? (dir === 'TD' || dir === 'BT' ? -1 : 1) : 1;
    const outCount = new Map();
    (opts.edges || []).forEach(e => outCount.set(e.from, (outCount.get(e.from) || 0) + 1));
    const ctx = {
      all,
      lanes: [],
      obstacles(L) {
        const out = all.slice();
        for (const c of clusters) if (!(inside(L.s.fb, c.fb) && inside(L.t.fb, c.fb))) out.push(c.fb);
        return out;
      }
    };
    // label sizes first (needed to space lanes)
    const labelLayer = layerOf(svg, 'edgeLabels');
    for (const L of loops) {
      if (!L.label) continue;
      if (L.labelEl) {
        L.lab = { g: L.labelEl };
      } else {
        L.lab = makeLabel(svg, L.label);
        labelLayer.appendChild(L.lab.g);
      }
      const b = rootBox(L.lab.g, svg) || { x1: 0, y1: 0, x2: 0, y2: 0 };
      const w = b.x2 - b.x1,
        h = b.y2 - b.y1;
      if (L.lab.rect) {
        const tb = L.lab.tx.getBBox();
        L.lab.rect.setAttribute('width', tb.width + 4);
        L.lab.rect.setAttribute('height', tb.height + 2);
        L.lab.rect.setAttribute('x', -2);
        L.lab.rect.setAttribute('y', tb.y - 1);
        L.lab.w = tb.width + 4;
        L.lab.h = tb.height + 2;
        L.lab.ty = tb.y - 1;
      } else {
        L.lab.w = w;
        L.lab.h = h;
      }
      L.labelHalf = (dir === 'TD' || dir === 'BT' ? L.lab.w : L.lab.h) / 2;
    }
    // side, entry slots, gap under the source
    for (const L of loops) {
      L.otherOut = (outCount.get(L.from) || 0) > 0;
      const c1 = crossings(L, ctx, 1),
        c2 = crossings(L, ctx, -1);
      const near = Math.sign((L.s.fb.vc + L.t.fb.vc) / 2 - vMid);
      L.side = c1 !== c2 ? (c1 < c2 ? 1 : -1) : near || pref;
      if (Math.abs((L.s.fb.vc + L.t.fb.vc) / 2 - vMid) < 4 && c1 === c2) L.side = pref;
      let gap = Infinity;
      for (const o of all)
        if (o !== L.s.fb && o.u1 >= L.s.fb.u2 && o.v2 > L.s.fb.v1 && o.v1 < L.s.fb.v2)
          gap = Math.min(gap, o.u1 - L.s.fb.u2);
      L.gapBelow = isFinite(gap) ? gap : GAP * 2;
    }
    const groups = new Map();
    for (const L of loops) {
      const k = L.to + '|' + L.side;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(L);
    }
    for (const g of groups.values()) {
      g.sort((a, b) => a.s.fb.uc - b.s.fb.uc);
      g.forEach((L, i) => {
        L.entryIndex = i;
        L.entryCount = g.length;
      });
    }
    // inner (short) loops first so outer loops wrap around them
    loops.sort((a, b) => Math.abs(a.s.fb.u2 - a.t.fb.uc) - Math.abs(b.s.fb.u2 - b.t.fb.uc));
    const pathLayer = layerOf(svg, 'edgePaths');
    const template = svg.querySelector('.edgePaths path.flowchart-link');
    const marker = svg.querySelector('marker[id$="flowchart-pointEnd"]');
    for (const L of loops) {
      const r = route(L, ctx, L.side);
      let p = L.path;
      if (!p) {
        p = document.createElementNS(NS, 'path');
        p.setAttribute(
          'class',
          'edge-thickness-normal edge-pattern-dotted flowchart-link fc-loop LS-' + L.from + ' LE-' + L.to
        );
        p.setAttribute('id', 'L-loop-' + L.from + '-' + L.to + '-' + Math.random().toString(36).slice(2, 6));
        const me = (template && template.getAttribute('marker-end')) || (marker ? `url(#${marker.id})` : null);
        if (me) p.setAttribute('marker-end', me);
        p.setAttribute('style', 'fill:none;');
        pathLayer.appendChild(p);
      } else p.classList.add('fc-loop');
      p.setAttribute('d', pathD(r.pts, ax, absMatrix(p.parentNode, svg).inverse()));
      p.setAttribute('data-fc-route', 'lane');
      if (L.lab) {
        const [x, y] = ax.r(r.labelAt[0], r.labelAt[1]);
        const inv = absMatrix(L.lab.g.parentNode, svg).inverse(),
          q = apply(inv, x, y);
        L.lab.g.setAttribute('transform', `translate(${q.x.toFixed(2)}, ${q.y.toFixed(2)})`);
        const inner = L.lab.inner || L.lab.g.querySelector(':scope > g.label');
        if (inner) {
          const w = L.lab.w != null ? L.lab.w : inner.getBBox().width,
            h = L.lab.h != null ? L.lab.h : inner.getBBox().height;
          const y0 = L.lab.ty != null ? L.lab.ty : 0;
          inner.setAttribute(
            'transform',
            `translate(${(-w / 2 + (L.lab.rect ? 2 : 0)).toFixed(2)}, ${(-h / 2 - y0).toFixed(2)})`
          );
        }
      }
      // a loop inside a group (swim lane) must stay inside it: widen the group box if needed
      for (const c of clusters) {
        if (!(inside(L.s.fb, c.fb) && inside(L.t.fb, c.fb))) continue;
        const need = r.lane + L.side * ((L.labelHalf ? 2 * L.labelHalf + LGAP : 0) + 10);
        if (L.side > 0 && need > c.fb.v2) grow(c, ax, svg, 0, need - c.fb.v2);
        if (L.side < 0 && need < c.fb.v1) grow(c, ax, svg, c.fb.v1 - need, 0);
      }
    }
    fitViewBox(svg);
    return loops.length;
  }

  /** Extend a cluster rect across the flow (v) by `lo` on the low side and `hi` on the high side. */
  function grow(c, ax, svg, lo, hi) {
    const fb = c.fb;
    fb.v1 -= lo;
    fb.v2 += hi;
    const a = ax.r(fb.u1, fb.v1),
      b = ax.r(fb.u2, fb.v2);
    const inv = absMatrix(c.rect, svg).inverse();
    const p = apply(inv, Math.min(a[0], b[0]), Math.min(a[1], b[1])),
      q = apply(inv, Math.max(a[0], b[0]), Math.max(a[1], b[1]));
    c.rect.setAttribute('x', Math.min(p.x, q.x));
    c.rect.setAttribute('y', Math.min(p.y, q.y));
    c.rect.setAttribute('width', Math.abs(q.x - p.x));
    c.rect.setAttribute('height', Math.abs(q.y - p.y));
  }

  function fitViewBox(svg) {
    const root = svg.querySelector(':scope > g');
    if (!root) return;
    let b;
    try {
      b = root.getBBox();
    } catch {
      return;
    }
    const m = absMatrix(root, svg),
      p = apply(m, b.x, b.y),
      q = apply(m, b.x + b.width, b.y + b.height);
    const vb = svg.viewBox.baseVal;
    const x1 = Math.min(vb.x, p.x - 8),
      y1 = Math.min(vb.y, p.y - 8),
      x2 = Math.max(vb.x + vb.width, q.x + 8),
      y2 = Math.max(vb.y + vb.height, q.y + 8);
    svg.setAttribute('viewBox', `${x1} ${y1} ${x2 - x1} ${y2 - y1}`);
    svg.setAttribute('width', (x2 - x1).toFixed(2));
    svg.setAttribute('height', (y2 - y1).toFixed(2));
  }

  /** Simple mode: draw loops that were left out of the layout. */
  function drawLoops(svg, loops, opts = {}) {
    if (!loops || !loops.length) return 0;
    return layout(
      svg,
      loops.map(l => ({ from: l.from, to: l.to, label: l.label || '' })),
      opts
    );
  }

  /** Mermaid mode: re-route existing edges whose target lies upstream of the source. */
  function fixBackEdges(svg, opts = {}) {
    const dir = opts.dir || 'TD',
      ax = AX[dir] || AX.TD;
    const { nodes } = collect(svg, ax);
    const paths = [...svg.querySelectorAll('.edgePaths path.flowchart-link')];
    const edges = paths
      .map(p => {
        const cls = p.getAttribute('class') || '',
          a = /\bLS-(\S+)/.exec(cls),
          b = /\bLE-(\S+)/.exec(cls);
        return a && b ? { p, from: a[1], to: b[1] } : null;
      })
      .filter(Boolean);
    const back = edges.filter(e => {
      const s = nodes.get(e.from),
        t = nodes.get(e.to);
      return s && t && (e.from === e.to || t.fb.uc < s.fb.uc - 2);
    });
    if (!back.length) return 0;
    const labels = [...svg.querySelectorAll('.edgeLabels .edgeLabel')].filter(l => l.textContent.trim());
    const used = new Set();
    const items = back.map(e => {
      let labelEl = null,
        best = 30;
      try {
        const len = e.p.getTotalLength(),
          mid = e.p.getPointAtLength(len / 2),
          m = absMatrix(e.p, svg),
          pm = apply(m, mid.x, mid.y);
        for (const l of labels) {
          if (used.has(l)) continue;
          const b = rootBox(l, svg);
          if (!b) continue;
          const d = Math.hypot((b.x1 + b.x2) / 2 - pm.x, (b.y1 + b.y2) / 2 - pm.y);
          if (d < best) {
            best = d;
            labelEl = l;
          }
        }
      } catch {}
      if (labelEl) used.add(labelEl);
      return { from: e.from, to: e.to, path: e.p, labelEl, label: labelEl ? labelEl.textContent.trim() : '' };
    });
    const backSet = new Set(back.map(e => e.p));
    const fwd = edges.filter(e => !backSet.has(e.p)).map(e => ({ from: e.from, to: e.to }));
    return layout(svg, items, { ...opts, edges: fwd });
  }

  /** Move every arrow label (Yes / No / …) next to its line instead of on top of it.
      Vertical-ish line → label to the side (away from the shape the arrow leaves; right, or left in RTL, when straight);
      horizontal-ish line → label above the line. If that spot is taken by a shape, try the other side; else leave it. */
  function offsetLabels(svg, opts = {}) {
    const dir = opts.dir || 'TD',
      ax = AX[dir] || AX.TD;
    const { nodes } = collect(svg, ax);
    const boxes = [...nodes.values()].map(n => n.rb);
    const paths = [...svg.querySelectorAll('.edgePaths path.flowchart-link')]
      .map(p => {
        let len = 0;
        try {
          len = p.getTotalLength();
        } catch {}
        if (!len) return null;
        const m = absMatrix(p, svg),
          n = Math.max(12, Math.min(300, Math.ceil(len / 3))),
          pts = [];
        for (let i = 0; i <= n; i++) {
          const q = p.getPointAtLength((len * i) / n);
          pts.push(apply(m, q.x, q.y));
        }
        const cls = p.getAttribute('class') || '',
          a = /\bLS-(\S+)/.exec(cls);
        return { p, pts, from: a ? nodes.get(a[1]) : null, loop: p.classList.contains('fc-loop') };
      })
      .filter(Boolean);
    const hits = b => boxes.some(o => b.x1 < o.x2 - 1 && b.x2 > o.x1 + 1 && b.y1 < o.y2 - 1 && b.y2 > o.y1 + 1);
    const crosses = (b, pts) =>
      pts.some(q => q.x > b.x1 + 0.5 && q.x < b.x2 - 0.5 && q.y > b.y1 + 0.5 && q.y < b.y2 - 0.5);
    const placed = [];
    let moved = 0;
    for (const lab of svg.querySelectorAll('.edgeLabels g.edgeLabel')) {
      if (!lab.textContent.trim() || lab.classList.contains('fc-loop-label')) continue;
      const b = rootBox(lab, svg);
      if (!b) continue;
      const cx = (b.x1 + b.x2) / 2,
        cy = (b.y1 + b.y2) / 2,
        w = b.x2 - b.x1,
        h = b.y2 - b.y1;
      let best = null,
        bd = Infinity;
      for (const P of paths)
        for (let i = 0; i < P.pts.length; i++) {
          const d = Math.hypot(P.pts[i].x - cx, P.pts[i].y - cy);
          if (d < bd) {
            bd = d;
            best = { P, i };
          }
        }
      if (!best || bd > Math.max(w, h)) continue;
      const { P, i } = best,
        a = P.pts[Math.max(0, i - 2)],
        z = P.pts[Math.min(P.pts.length - 1, i + 2)];
      const vertical = Math.abs(z.y - a.y) >= Math.abs(z.x - a.x);
      const cands = [];
      if (vertical) {
        const near = P.pts.filter(q => q.y >= b.y1 - 3 && q.y <= b.y2 + 3);
        const xs = (near.length ? near : [P.pts[i]]).map(q => q.x);
        const lo = Math.min(...xs),
          hi = Math.max(...xs);
        let side = P.from ? Math.sign(P.pts[i].x - (P.from.rb.x1 + P.from.rb.x2) / 2) : 0;
        if (Math.abs(P.pts[i].x - (P.from ? (P.from.rb.x1 + P.from.rb.x2) / 2 : P.pts[i].x)) < 3) side = 0;
        if (!side) side = opts.rtl ? -1 : 1;
        const at = sd => (sd > 0 ? hi + LGAP + w / 2 : lo - LGAP - w / 2);
        cands.push([at(side), cy], [at(-side), cy]);
      } else {
        const near = P.pts.filter(q => q.x >= b.x1 - 3 && q.x <= b.x2 + 3);
        const ys = (near.length ? near : [P.pts[i]]).map(q => q.y);
        cands.push([cx, Math.min(...ys) - LGAP - h / 2], [cx, Math.max(...ys) + LGAP + h / 2]);
      }
      for (const [nx, ny] of cands) {
        const nb = { x1: nx - w / 2, x2: nx + w / 2, y1: ny - h / 2, y2: ny + h / 2 };
        if (
          hits(nb) ||
          crosses(nb, P.pts) ||
          placed.some(o => nb.x1 < o.x2 && nb.x2 > o.x1 && nb.y1 < o.y2 && nb.y2 > o.y1)
        )
          continue;
        // the label's parent groups only translate, so a root-space shift is the same shift in its own frame
        const tl = lab.transform.baseVal,
          mtx = tl.numberOfItems ? tl.consolidate().matrix : null;
        const tx = (mtx ? mtx.e : 0) + (nx - cx),
          ty = (mtx ? mtx.f : 0) + (ny - cy);
        lab.setAttribute('transform', `translate(${tx.toFixed(2)}, ${ty.toFixed(2)})`);
        lab.classList.add('fc-beside');
        placed.push(nb);
        moved++;
        break;
      }
    }
    if (moved) fitViewBox(svg);
    return moved;
  }

  return { flowDir, drawLoops, fixBackEdges, offsetLabels, wrapText };
})();
if (typeof module !== 'undefined') module.exports = Arrows;
