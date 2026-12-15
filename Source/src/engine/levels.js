/* =====================================================================
   Levels – the level (hierarchy) layout for workflow-text charts (v2.9).

   Mermaid draws the blocks (shapes, text, colours); this module then moves them and redraws every arrow:
     • level of a block = its longest route from a start ("..." lines leave empty levels on the way)
     • blocks on one level sit side by side in one row, centred under / over the blocks they connect to
     • an arrow to the next level leaves the bottom and enters the top, with square bends on separate tracks
     • loops, arrows that skip levels and arrows within one level leave a side and enter a side,
       along their own lanes beside the blocks
     • groups (# lines) are lanes across the flow, one after another; where two groups share a level
       the lane border steps around their blocks; a group written again gets a new lane further on
     • "section: …" comments are bands over the levels they cover
     • expanded sub-flows are frames laid out the same way inside
   Works in flow coordinates (u = along the flow, v = across), so TD / BT / LR / RL share one engine.
   ===================================================================== */
const Levels = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const NODE_GAP = 36,
    LANE_EXTRA = 28,
    RANK_GAP = 50,
    TRACK = 12,
    STRIP = 26,
    PAD = 18,
    EDGE_PAD = 16;
  const BP = 16,
    LH = 16,
    LANE = 14; // comment bands: clearance between the band border and blocks / arrows; height of the comment text line
  const SIDE = 20,
    SIDE_STEP = 14,
    R = 8,
    TIP = 4,
    LGAP = 5;
  const AX = {
    TD: { r: (u, v) => [v, u] },
    BT: { r: (u, v) => [v, -u] },
    LR: { r: (u, v) => [u, v] },
    RL: { r: (u, v) => [-u, v] }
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
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  const fbox = (uc, vc, al, ac) => ({ u1: uc - al / 2, u2: uc + al / 2, v1: vc - ac / 2, v2: vc + ac / 2, uc, vc });
  const shift = (b, du, dv) => fbox(b.uc + du, b.vc + dv, b.u2 - b.u1, b.v2 - b.v1);

  /** Isotonic placement: keep the order, at least sep[i] between neighbours, as close as possible to the wished positions. */
  function pav(want, sep) {
    const n = want.length,
      c = [0];
    for (let i = 1; i < n; i++) c[i] = c[i - 1] + sep[i - 1];
    const st = [];
    for (let i = 0; i < n; i++) {
      st.push({ s: want[i] - c[i], k: 1 });
      while (st.length > 1 && st[st.length - 2].s / st[st.length - 2].k > st[st.length - 1].s / st[st.length - 1].k) {
        const b = st.pop();
        st[st.length - 1].s += b.s;
        st[st.length - 1].k += b.k;
      }
    }
    const out = [];
    let i = 0;
    for (const b of st) {
      const y = b.s / b.k;
      for (let j = 0; j < b.k; j++, i++) out.push(y + c[i]);
    }
    return out;
  }

  /** Main entry. comp = checker result (levels, loops); opts = { dir, rtl }. Returns true when the level layout was applied. */
  function apply_(svg, comp, opts = {}) {
    const LV = comp && comp.levels;
    if (!LV || !LV.nodes || !LV.nodes.length) return false;
    const dir = AX[opts.dir] ? opts.dir : 'TD',
      ax = AX[dir],
      vert = dir === 'TD' || dir === 'BT',
      rtl = !!opts.rtl;
    // where comment texts sit: in the band's top corner ('inside'), just above it ('above'), or beside it ('left' / 'right')
    const bandAt = ['above', 'left', 'right'].includes(opts.bandAt) ? opts.bandAt : 'inside',
      above = bandAt === 'above',
      besides = bandAt === 'left' || bandAt === 'right';
    const els = new Map();
    svg.querySelectorAll('g.node').forEach(g => {
      const m = /^flowchart-(.+)-\d+$/.exec(g.id || '');
      if (m) els.set(m[1], g);
    });
    const clusterEls = new Map();
    svg.querySelectorAll('g.cluster').forEach(c => {
      if (c.id) clusterEls.set(c.id, c);
    });
    const flowSize = rb => (vert ? { al: rb.y2 - rb.y1, ac: rb.x2 - rb.x1 } : { al: rb.x2 - rb.x1, ac: rb.y2 - rb.y1 });
    const sizeOf = new Map(),
      diamond = new Set();
    // outline: the shape of every block that is not a plain rectangle (question, rounded start / end, data, input …), so
    // arrows end on the real edge instead of the block's outer frame; a question block (a diamond) gets every top / bottom
    // arrow on its tip
    const outline = new Map(),
      AU = ax.r(1, 0),
      AV = ax.r(0, 1);
    for (const [id, g] of els) {
      const rb = rootBox(g, svg);
      if (!rb) continue;
      sizeOf.set(id, flowSize(rb));
      const shape = [...g.children].find(c => /^(polygon|rect|path|circle|ellipse)$/i.test(c.tagName));
      if (!shape || typeof shape.isPointInFill !== 'function') continue;
      let sb;
      try {
        sb = shape.getBBox();
      } catch {
        continue;
      }
      if (shape.tagName.toLowerCase() === 'rect' && !(parseFloat(shape.getAttribute('rx')) > 0)) continue;
      outline.set(id, { el: shape, x: sb.x + sb.width / 2, y: sb.y + sb.height / 2 });
      if (shape.tagName.toLowerCase() === 'polygon' && shape.points && shape.points.numberOfItems === 4) {
        // a diamond has a corner in the middle of its top
        const pts = [...shape.points],
          cx = sb.x + sb.width / 2;
        if (pts.some(q => Math.abs(q.x - cx) < 1 && Math.abs(q.y - sb.y) < 1)) diamond.add(id);
      }
    }
    // how far in from the block's frame its real outline is: 't' top / 'b' bottom at offset off across the flow,
    // '+' / '-' the two sides at offset off along it (0 for a rectangle)
    const depthMemo = new Map();
    const depth = (id, X, kind, off) => {
      const o = outline.get(id);
      if (!o) return 0;
      const key = id + kind + Math.round(off * 4);
      if (depthMemo.has(key)) return depthMemo.get(key);
      const hh = (X.u2 - X.u1) / 2,
        hw = (X.v2 - X.v1) / 2,
        s = kind === '-' ? -1 : 1;
      const [su, sv, du, dv, max] =
        kind === 't' ? [-hh, off, 1, 0, hh] : kind === 'b' ? [hh, off, -1, 0, hh] : [off, s * hw, 0, -s, hw];
      const inF = k => {
        const u = su + du * k,
          v = sv + dv * k;
        try {
          return o.el.isPointInFill({ x: o.x + AU[0] * u + AV[0] * v, y: o.y + AU[1] * u + AV[1] * v });
        } catch {
          return true;
        }
      };
      let r = 0;
      if (!inF(0.5) && inF(max)) {
        let lo = 0.5,
          hi = max;
        for (let i = 0; i < 14; i++) {
          const m = (lo + hi) / 2;
          if (inF(m)) hi = m;
          else lo = m;
        }
        r = hi;
      }
      depthMemo.set(key, r);
      return r;
    };

    // ---- graphs: the main flow and one per expanded sub-flow (frame) ----
    const graphOf = new Map(),
      frameGraph = new Map();
    const mk = (lv, frameId, parent) => {
      const G = {
        lv,
        frameId,
        parent,
        ids: lv.nodes.map(n => n[0]),
        group: new Map(lv.nodes.map(n => [n[0], n[1]])),
        minLevel: new Map(lv.nodes.map(n => [n[0], n[2] || 0])),
        loops: []
      };
      G.ids.forEach(id => graphOf.set(id, G));
      G.kids = Object.keys(lv.frames || {})
        .filter(f => G.group.has(f))
        .map(f => {
          const k = mk(lv.frames[f], f, G);
          frameGraph.set(f, k);
          return k;
        });
      return G;
    };
    const top = mk(LV, null, null);
    const rep = (id, G) => {
      let H = graphOf.get(id);
      while (H && H !== G) {
        if (H.parent === G) return H.frameId;
        H = H.parent;
      }
      return H === G ? id : null;
    };
    const lca = (a, b) => {
      const A = new Set();
      for (let H = graphOf.get(a); H; H = H.parent) A.add(H);
      for (let H = graphOf.get(b); H; H = H.parent) if (A.has(H)) return H;
      return null;
    };
    for (const l of comp.loops || []) {
      if (!graphOf.has(l.from) || !graphOf.has(l.to)) continue;
      const G = lca(l.from, l.to);
      if (G) G.loops.push(l);
    }
    for (const id of graphOf.keys()) if (!sizeOf.has(id) && !frameGraph.has(id)) return false; // a block we can't measure – keep Mermaid's layout

    // label sizes (arrow labels are drawn by us, measured with a hidden sample)
    const root = svg.querySelector('g.root') || svg.querySelector(':scope > g') || svg;
    const labelLayer = root.querySelector(':scope > g.edgeLabels') || root;
    const labCache = new Map();
    const labelSize = text => {
      if (!text) return null;
      if (labCache.has(text)) return labCache.get(text);
      const L = makeLabel(text);
      labelLayer.appendChild(L.g);
      const tb = L.tx.getBBox();
      L.g.remove();
      const s = { w: tb.width + 4, h: tb.height + 2, ty: tb.y - 1 };
      s.al = vert ? s.h : s.w;
      s.ac = vert ? s.w : s.h;
      labCache.set(text, s);
      return s;
    };
    const nameCache = new Map();
    const nameSize = text => {
      // lane / comment names: 13px, semi-bold
      if (nameCache.has(text)) return nameCache.get(text);
      const t = document.createElementNS(NS, 'text');
      t.style.fontSize = '13px';
      t.style.fontWeight = '600';
      t.textContent = text;
      labelLayer.appendChild(t);
      let b;
      try {
        b = t.getBBox();
      } catch {
        b = { width: text.length * 7, height: 16 };
      }
      t.remove();
      const r = { w: b.width || text.length * 7, h: b.height || 16 };
      nameCache.set(text, r);
      return r;
    };
    const titleOf = fid => {
      const c = clusterEls.get(fid),
        lab = c && c.querySelector(':scope > g.cluster-label');
      const b = lab && rootBox(lab, svg);
      return b ? { w: b.x2 - b.x1, h: b.y2 - b.y1 } : { w: 60, h: 18 };
    };
    const pref = rtl && vert ? -1 : 1;

    /* ---------------- one graph, laid out in its own coordinates ---------------- */
    /** Lay a graph out; where an arrow would run on top of another one (or a label has no room), widen exactly that gap and lay out again. */
    const kidCache = new Map();
    function layoutGraphW(G) {
      if (kidCache.has(G)) return kidCache.get(G);
      const wv = new Map(),
        wu = new Map();
      let r;
      for (let pass = 0; pass < 6; pass++) {
        r = layoutGraph(G, wv, wu);
        let grew = false;
        for (const n of r.need) {
          const m = n.type === 'v' ? wv : wu,
            cur = m.get(n.key) || 0;
          if (cur + n.amt <= 8 * LANE) {
            m.set(n.key, cur + n.amt);
            grew = true;
          }
        }
        if (!grew) break;
      }
      kidCache.set(G, r);
      return r;
    }
    function layoutGraph(G, wv, wu) {
      const sub = new Map();
      for (const K of G.kids) sub.set(K.frameId, layoutGraphW(K));
      const title = new Map();
      const sz = id => {
        if (!sub.has(id)) return sizeOf.get(id);
        const r = sub.get(id),
          t = titleOf(id);
        title.set(id, t);
        const al = r.U + 2 * PAD + (vert ? t.h + 10 : 0),
          ac = Math.max(r.V + 2 * PAD + (vert ? 0 : t.h + 10), vert ? t.w + 28 : 0);
        return { al, ac };
      };
      const S = new Map(G.ids.map(id => [id, sz(id)]));
      const idx = new Map(G.ids.map((id, i) => [id, i]));
      const laneOrder = new Map((G.lv.groups || []).map((g, i) => [g[0], i + 1]));
      const hasLanes = laneOrder.size > 0;
      const laneOf = id => laneOrder.get(G.group.get(id)) || 0;

      // arrows of this graph (by the blocks of this graph they connect)
      const E = (G.lv.edges || [])
        .map(([from, to, label, gap, jump]) => ({
          from,
          to,
          label,
          gap,
          jump: !!jump,
          bidi: jump === 2,
          rf: rep(from, G),
          rt: rep(to, G)
        }))
        .filter(e => e.rf && e.rt && graphOf.has(e.from) && graphOf.has(e.to));
      // arrows closing a circle (possible with "go to" lines that point forward) are treated as loops
      const out = new Map();
      E.forEach(e => {
        if (!out.has(e.rf)) out.set(e.rf, []);
        out.get(e.rf).push(e);
      });
      const color = new Map();
      const dfs = n => {
        color.set(n, 1);
        for (const e of out.get(n) || []) {
          const c = color.get(e.rt) || 0;
          if (e.rf === e.rt || c === 1) e.back = true;
          else if (!c) dfs(e.rt);
        }
        color.set(n, 2);
      };
      G.ids.forEach(id => {
        if (!color.get(id)) dfs(id);
      });
      const fwd = E.filter(e => !e.back);
      // levels: longest route along the ordinary arrows, at least the empty levels asked for. "Go to" arrows don't move a
      // block that ordinary arrows already place (a cross connection never reshapes the branches); a block reached only
      // by "go to" arrows sits one level below the furthest of them.
      const lev = new Map(G.ids.map(id => [id, G.minLevel.get(id) || 0]));
      const indeg = new Map(G.ids.map(id => [id, 0]));
      fwd.forEach(e => indeg.set(e.rt, indeg.get(e.rt) + 1));
      const plain = new Set(fwd.filter(e => !e.jump && e.rf !== e.rt).map(e => e.rt));
      const q = G.ids.filter(id => !indeg.get(id));
      while (q.length) {
        const n = q.shift();
        for (const e of out.get(n) || []) {
          if (e.back) continue;
          if (!e.jump || !plain.has(e.rt))
            lev.set(e.rt, Math.max(lev.get(e.rt), lev.get(n) + (e.bidi ? 0 : 1 + (e.gap || 0)))); // a block reached only two-way sits beside its partner
          indeg.set(e.rt, indeg.get(e.rt) - 1);
          if (!indeg.get(e.rt)) q.push(e.rt);
        }
      }
      // two-way arrows have no direction of their own: always drawn from the upper block to the lower one (or across one level)
      for (const e of E)
        if (e.bidi) {
          e.back = false;
          if (lev.get(e.rt) < lev.get(e.rf)) [e.from, e.to, e.rf, e.rt] = [e.to, e.from, e.rt, e.rf];
        }
      const maxL = Math.max(0, ...lev.values());
      const rows = [];
      for (let L = 0; L <= maxL; L++) rows.push([]);
      G.ids.forEach(id => rows[lev.get(id)].push(id));
      rows.forEach(r => r.sort((a, b) => laneOf(a) - laneOf(b) || idx.get(a) - idx.get(b)));
      const preds = new Map(G.ids.map(id => [id, []])),
        succs = new Map(G.ids.map(id => [id, []]));
      // positions follow the ordinary arrows only: a "go to" into a block that ordinary arrows already reach never pulls it sideways
      fwd.forEach(e => {
        if (e.rf !== e.rt && (!e.jump || !plain.has(e.rt))) {
          preds.get(e.rt).push(e.rf);
          succs.get(e.rf).push(e.rt);
        }
      });
      // order within each level: under the blocks they connect to (fewer crossing arrows); writing order breaks ties
      const frac = new Map(),
        setFrac = () => rows.forEach(r => r.forEach((id, i) => frac.set(id, r.length > 1 ? i / (r.length - 1) : 0.5)));
      const crossCount = () => {
        let c = 0;
        for (let L = 0; L < maxL; L++) {
          const es = fwd.filter(e => lev.get(e.rf) === L && lev.get(e.rt) === L + 1);
          for (let i = 0; i < es.length; i++)
            for (let j = i + 1; j < es.length; j++) {
              const a = es[i],
                b = es[j];
              if ((frac.get(a.rf) - frac.get(b.rf)) * (frac.get(a.rt) - frac.get(b.rt)) < 0) c++;
            }
        }
        return c;
      };
      setFrac();
      let best = rows.map(r => r.slice()),
        bestC = crossCount();
      const sortBy = (L, nb) => {
        const k = new Map(
          rows[L].map(id => {
            const a = nb.get(id);
            return [id, a.length ? mean(a.map(x => frac.get(x))) : frac.get(id)];
          })
        );
        rows[L].sort((a, b) => laneOf(a) - laneOf(b) || k.get(a) - k.get(b) || idx.get(a) - idx.get(b));
        rows[L].forEach((id, i) => frac.set(id, rows[L].length > 1 ? i / (rows[L].length - 1) : 0.5));
      };
      for (let it = 0; it < 4 && bestC > 0; it++) {
        for (let L = 1; L <= maxL; L++) sortBy(L, preds);
        for (let L = maxL - 1; L >= 0; L--) sortBy(L, succs);
        const c = crossCount();
        if (c < bestC) {
          bestC = c;
          best = rows.map(r => r.slice());
        }
      }
      best.forEach((r, L) => {
        rows[L] = r;
      });

      // across: centred on the blocks they connect to, never overlapping
      const v = new Map();
      const sepOf = (a, b) =>
        (S.get(a).ac + S.get(b).ac) / 2 +
        NODE_GAP +
        (hasLanes && laneOf(a) !== laneOf(b) ? LANE_EXTRA : 0) +
        (wv.get(a + '|' + b) || 0);
      const place = (row, wish) => {
        const p = pav(
          row.map(wish),
          row.slice(1).map((id, i) => sepOf(row[i], id))
        );
        row.forEach((id, i) => v.set(id, p[i]));
      };
      rows.forEach(row => {
        let x = 0;
        row.forEach(id => {
          v.set(id, x + S.get(id).ac / 2);
          x += S.get(id).ac + NODE_GAP;
        });
      });
      const wishBy = nb => id => {
        const a = nb.get(id);
        return a.length ? mean(a.map(x => v.get(x))) : v.get(id);
      };
      for (let it = 0; it < 8; it++) {
        for (let L = 1; L <= maxL; L++) place(rows[L], wishBy(preds));
        for (let L = maxL - 1; L >= 0; L--) place(rows[L], wishBy(succs));
      }
      for (let L = 1; L <= maxL; L++) place(rows[L], wishBy(preds));
      // straight columns: a block whose only predecessor has only this one successor (a plain chain) sits exactly under it,
      // when its row has room – so widening a gap never makes a branch zig-zag
      const chainUp = id => {
        const p = preds.get(id);
        return p.length === 1 && succs.get(p[0]).length === 1 && laneOf(p[0]) === laneOf(id) ? p[0] : null;
      };
      const chainDown = id => {
        const c = succs.get(id);
        return c.length === 1 && preds.get(c[0]).length === 1 && laneOf(c[0]) === laneOf(id) ? c[0] : null;
      };
      const tryMove = (row, i, t) => {
        const id = row[i],
          lo = i > 0 ? v.get(row[i - 1]) + sepOf(row[i - 1], id) : -Infinity,
          hi = i < row.length - 1 ? v.get(row[i + 1]) - sepOf(id, row[i + 1]) : Infinity;
        if (t >= lo - 0.01 && t <= hi + 0.01) {
          v.set(id, t);
          return true;
        }
        return false;
      };
      for (let pass = 0; pass < 3; pass++) {
        for (let L = 1; L <= maxL; L++) {
          const r = rows[L];
          for (const dirn of [1, -1])
            for (let k = 0; k < r.length; k++) {
              const i = dirn > 0 ? k : r.length - 1 - k,
                p = chainUp(r[i]);
              if (p) tryMove(r, i, v.get(p));
            }
        }
        for (let L = maxL - 1; L >= 0; L--) {
          const r = rows[L];
          for (const dirn of [1, -1])
            for (let k = 0; k < r.length; k++) {
              const i = dirn > 0 ? k : r.length - 1 - k,
                c = chainDown(r[i]);
              if (c) tryMove(r, i, v.get(c));
            }
        }
      }

      // where every block (also inside frames) sits across, before rows are spaced along the flow
      const H = rows.map(r => (r.length ? Math.max(...r.map(id => S.get(id).al)) : 40));
      const offs = (fid, vc, uc) => {
        // top-left corner of a frame's inside, in this graph
        const s = S.get(fid),
          t = title.get(fid) || { h: 0 };
        return {
          du: uc - s.al / 2 + PAD + (dir === 'TD' ? t.h + 10 : 0),
          dv: vc - s.ac / 2 + PAD + (vert ? 0 : t.h + 10)
        };
      };
      const vAbs = id => {
        const r = rep(id, G);
        if (r === id) return v.get(id);
        const o = offs(r, v.get(r), 0);
        return o.dv + sub.get(r).boxes.get(id).vc;
      };

      // tracks for the square bends of arrows to the next level
      // a two-way arrow is never an ordinary next-level arrow: it gets its own start and end points (see 'side' below)
      const isNormal = e => !e.back && !e.bidi && lev.get(e.rt) === lev.get(e.rf) + 1;
      const normal = E.filter(e => !e.back && isNormal(e)),
        trackOf = new Map(),
        tracks = new Array(maxL + 1).fill(1),
        labRoom = new Array(maxL + 1).fill(0),
        bent = new Array(maxL + 1).fill(false);
      normal.forEach(e => {
        const s = labelSize(e.label),
          L = lev.get(e.rf);
        if (s) labRoom[L] = Math.max(labRoom[L], s.al);
        if (Math.abs(vAbs(e.from) - vAbs(e.to)) > 1) bent[L] = true;
      });
      for (let L = 0; L < maxL; L++) {
        const es = normal.filter(e => lev.get(e.rf) === L && Math.abs(vAbs(e.from) - vAbs(e.to)) > 1);
        if (!es.length) continue;
        const par = es.map((_, i) => i),
          find = i => (par[i] === i ? i : (par[i] = find(par[i])));
        es.forEach((a, i) =>
          es.forEach((b, j) => {
            if (j > i && (a.from === b.from || a.to === b.to)) par[find(j)] = find(i);
          })
        );
        const cl = new Map();
        es.forEach((e, i) => {
          const k = find(i);
          if (!cl.has(k)) cl.set(k, { lo: Infinity, hi: -Infinity, es: [] });
          const c = cl.get(k);
          c.es.push(e);
          c.lo = Math.min(c.lo, vAbs(e.from), vAbs(e.to));
          c.hi = Math.max(c.hi, vAbs(e.from), vAbs(e.to));
        });
        const ends = [];
        [...cl.values()]
          .sort((a, b) => a.lo - b.lo)
          .forEach(c => {
            let k = ends.findIndex(x => x < c.lo - 6);
            if (k < 0) {
              k = ends.length;
              ends.push(0);
            }
            ends[k] = c.hi;
            c.es.forEach(e => trackOf.set(e, k));
          });
        tracks[L] = ends.length;
      }
      // along: rows one after another; room for lane and comment headers where a lane / comment starts (top-to-bottom flows)
      const bandsLv = (G.lv.bands || [])
        .map(([text, ids]) => {
          const ls = ids.filter(id => lev.has(id)).map(id => lev.get(id));
          return ls.length ? { text, lo: Math.min(...ls), hi: Math.max(...ls) } : null;
        })
        .filter(Boolean);
      // overlapping comments (2.9.8): d = how many earlier-opened bands it overlaps (its border is drawn that many steps
      // inside theirs), kLo / kHi = its rank among bands starting / ending on the same level (outer first)
      bandsLv.forEach((b, i) => {
        b.d = bandsLv.slice(0, i).filter(o => o.lo <= b.hi && o.hi >= b.lo).length;
        b.kLo = bandsLv.slice(0, i).filter(o => o.lo === b.lo).length;
        b.kHi = bandsLv.slice(0, i).filter(o => o.hi === b.hi).length;
      });
      const bandD = bandsLv.reduce((m, b) => Math.max(m, b.d), 0);
      const laneRange = new Map();
      if (hasLanes)
        G.ids.forEach(id => {
          const k = laneOf(id);
          if (!k) return;
          const L = lev.get(id),
            r = laneRange.get(k);
          laneRange.set(k, r ? { lo: Math.min(r.lo, L), hi: Math.max(r.hi, L) } : { lo: L, hi: L });
        });
      const strip = rows.map((_, L) => (vert && [...laneRange.values()].some(r => r.lo === L) ? STRIP : 0));
      // room around each comment band: its border stays BP clear of blocks and arrows on both sides, plus a line for its text
      // on the screen-top side (inside the band, or just above it)
      const preIn = rows.map(() => 0),
        preOut = rows.map(() => 0),
        postIn = rows.map(() => 0),
        postOut = rows.map(() => 0);
      const TXT = 10 + LH + 8;
      // bands starting (ending) on the same level: each further one steps in – by a text line on the text's side
      const textLo = dir === 'TD' && !besides,
        textHi = dir === 'BT' && !besides;
      const stepLo = textLo || (vert && besides) ? TXT : 12,
        stepHi = textHi || (vert && besides) ? TXT : 12;
      for (const b of bandsLv) {
        preIn[b.lo] = Math.max(preIn[b.lo], BP + b.kLo * stepLo);
        preOut[b.lo] = Math.max(preOut[b.lo], BP);
        postIn[b.hi] = Math.max(postIn[b.hi], BP + b.kHi * stepHi);
        postOut[b.hi] = Math.max(postOut[b.hi], BP);
        if (dir === 'TD' && !besides) {
          if (above) preOut[b.lo] = Math.max(preOut[b.lo], TXT);
          else preIn[b.lo] = Math.max(preIn[b.lo], TXT + b.kLo * stepLo);
        }
        if (dir === 'BT' && !besides) {
          if (above) postOut[b.hi] = Math.max(postOut[b.hi], TXT);
          else postIn[b.hi] = Math.max(postIn[b.hi], TXT + b.kHi * stepHi);
        }
        if (!vert && besides) {
          // flows across: the text beside the band needs room along the flow on that side
          const room = nameSize(b.text).w + 24,
            screenLeftIsLo = dir === 'LR',
            lo = (bandAt === 'left') === screenLeftIsLo;
          if (lo) preOut[b.lo] = Math.max(preOut[b.lo], room);
          else postOut[b.hi] = Math.max(postOut[b.hi], room);
        }
      }
      // a band's ends along the flow (its own step in on a shared level), and how far outside the innermost band it is drawn
      const bandU = b => ({
        u1: rowTop[b.lo] - strip[b.lo] - preIn[b.lo] + b.kLo * stepLo,
        u2: rowBot(b.hi) + postIn[b.hi] - b.kHi * stepHi
      });
      const ACR = !vert ? TXT : besides ? Math.max(0, ...bandsLv.map(b => nameSize(b.text).w)) + 24 : 12;
      const bandOut = b => (bandD - b.d) * ACR;
      const before = L => strip[L] + preIn[L] + preOut[L],
        after = L => postIn[L] + postOut[L];
      const rowTop = [],
        gapAfter = [];
      let u = before(0);
      for (let L = 0; L <= maxL; L++) {
        rowTop[L] = u;
        const base = Math.max(RANK_GAP, 36 + (tracks[L] - 1) * TRACK);
        gapAfter[L] =
          (bent[L] ? base + (labRoom[L] ? labRoom[L] + 8 : 0) : Math.max(base, labRoom[L] + 24)) +
          (wu.get(String(L)) || 0) +
          after(L) +
          (L < maxL ? before(L + 1) : 0);
        u += H[L] + gapAfter[L];
      }
      const rowBot = L => rowTop[L] + H[L];
      const chanA = L => rowBot(L) + after(L),
        chanB = L => rowTop[L + 1] - before(L + 1); // the free stretch between two rows
      const beforeRow = L => (L > 0 ? chanB(L - 1) - 6 : rowTop[0] - before(0) - 10),
        afterRow = L => (L < maxL ? chanA(L) + 6 : chanA(L) + 10);
      const trackU = (L, k) => {
        const room = labRoom[L] ? labRoom[L] + 8 : 0,
          mid = (chanA(L) + chanB(L) - room) / 2;
        return mid + (k - (tracks[L] - 1) / 2) * TRACK;
      };

      // boxes of every block (and frame) in this graph's coordinates
      const boxes = new Map(),
        frames = new Map(),
        paths = [],
        lanes = [],
        bands = [],
        labels = [];
      for (const id of G.ids) {
        const L = lev.get(id),
          uc = rowTop[L] + H[L] / 2,
          s = S.get(id);
        const b = fbox(uc, v.get(id), s.al, s.ac);
        if (sub.has(id)) {
          frames.set(id, b);
          const r = sub.get(id),
            o = offs(id, b.vc, b.uc);
          for (const [k, x] of r.boxes) boxes.set(k, shift(x, o.du, o.dv));
          for (const [k, x] of r.frames) frames.set(k, shift(x, o.du, o.dv));
          for (const p of r.paths)
            paths.push({
              ...p,
              pts: p.pts.map(([a, c]) => [a + o.du, c + o.dv]),
              lab: p.lab && { ...p.lab, at: [p.lab.at[0] + o.du, p.lab.at[1] + o.dv] }
            });
          for (const l of r.lanes)
            lanes.push({
              ...l,
              polys: l.polys.map(P => P.map(([a, c]) => [a + o.du, c + o.dv])),
              at: [l.at[0] + o.du, l.at[1] + o.dv]
            });
          for (const x of r.bands)
            bands.push({
              ...x,
              u1: x.u1 + o.du,
              u2: x.u2 + o.du,
              v1: x.v1 + o.dv,
              v2: x.v2 + o.dv,
              at: [x.at[0] + o.du, x.at[1] + o.dv]
            });
        } else boxes.set(id, b);
      }
      const box = id => boxes.get(id) || frames.get(id);
      const lab = text => labelSize(text);

      // where an arrow meets a block: on its real outline (see depth), not on its outer frame
      const sideV = (X, ss, id, du) => X.vc + ss * ((X.v2 - X.v1) / 2 - depth(id, X, ss > 0 ? '+' : '-', du));
      const endU = (X, id, dv, bottom) => (bottom ? X.u2 - depth(id, X, 'b', dv) : X.u1 + depth(id, X, 't', dv));
      // ---- arrows to the next level: bottom → top, square bends ----
      for (const e of normal) {
        const A = box(e.from),
          B = box(e.to);
        if (!A || !B) continue;
        const ls = lab(e.label),
          base = { from: e.from, to: e.to, jump: e.jump && !e.bidi, bidi: e.bidi, kind: 'next' };
        if (Math.abs(A.vc - B.vc) <= 1) {
          paths.push({
            ...base,
            pts: [
              [endU(A, e.from, 0, true), A.vc],
              [endU(B, e.to, 0, false) - TIP, A.vc]
            ],
            lab: ls && {
              text: e.label,
              s: ls,
              at: [Math.max(A.u2, chanA(lev.get(e.rf))) + 8 + ls.al / 2, A.vc + pref * (ls.ac / 2 + LGAP)]
            }
          });
        } else {
          const tu = trackU(lev.get(e.rf), trackOf.get(e) || 0),
            sd = Math.sign(B.vc - A.vc);
          const uL = chanB(lev.get(e.rf)) - 6 - (ls ? ls.al / 2 : 0);
          paths.push({
            ...base,
            pts: [
              [endU(A, e.from, 0, true), A.vc],
              [tu, A.vc],
              [tu, B.vc],
              [endU(B, e.to, 0, false) - TIP, B.vc]
            ],
            lab: ls && {
              text: e.label,
              s: ls,
              at: [Math.min(uL, B.u1 - 6 - ls.al / 2), B.vc + sd * (ls.ac / 2 + LGAP)]
            }
          });
        }
      }

      // ---- lane and comment names (top-to-bottom flows: in the header strip, anchored to the blocks; side arrows keep clear) ----
      const NV0 = Math.min(...[...boxes.values(), ...frames.values()].map(b => b.v1)),
        NV1 = Math.max(...[...boxes.values(), ...frames.values()].map(b => b.v2));
      const labelBlocks = [],
        laneName = new Map(),
        bandName = [];
      if (vert) {
        // a free stretch of the header strip: not where an arrow comes down into the row, not on another name
        const freeAt = (L, w, fromLow, lo, hi) => {
          const busy = labelBlocks
            .filter(b => Math.abs((b.u1 + b.u2) / 2 - (rowTop[L] - strip[L] / 2 - 2)) < 1)
            .map(b => [b.v1 - 10, b.v2 + 10]);
          normal.forEach(e => {
            if (lev.get(e.rt) === L) {
              const B = box(e.to);
              if (B) busy.push([B.vc - 5, B.vc + 5]);
            }
          });
          if (fromLow) {
            let x = lo;
            for (let i = 0; i < 50; i++) {
              const c = busy.find(([a, b]) => a < x + w && b > x);
              if (!c) break;
              x = c[1];
            }
            return x + w <= hi ? x : null;
          }
          let x = hi;
          for (let i = 0; i < 50; i++) {
            const c = busy.find(([a, b]) => a < x && b > x - w);
            if (!c) break;
            x = c[0];
          }
          return x - w >= lo ? x - w : null;
        };
        for (const [gid, name] of G.lv.groups || []) {
          const k = laneOrder.get(gid),
            r = laneRange.get(k);
          if (!r) continue;
          const xs = rows[r.lo].filter(id => laneOf(id) === k).map(id => box(id));
          if (!xs.length) continue;
          const w = nameSize(name).w,
            uu = rowTop[r.lo] - strip[r.lo] / 2 - 2,
            lo = Math.min(...xs.map(b => b.v1)),
            hi = Math.max(...xs.map(b => b.v2));
          // stay inside this lane's own stretch of the row when another lane shares it
          const before = rows[r.lo].filter(id => laneOf(id) < k).map(id => box(id).v2),
            after = rows[r.lo].filter(id => laneOf(id) > k).map(id => box(id).v1);
          const a0 = before.length ? (Math.max(...before) + lo) / 2 + 6 : Math.min(lo, NV0),
            a1 = after.length ? (Math.min(...after) + hi) / 2 - 6 : Math.max(hi, NV1);
          let x = freeAt(r.lo, w, pref > 0, a0, a1);
          if (x == null) x = pref > 0 ? (before.length ? a0 : NV0 - w - 12) : after.length ? a1 - w : NV1 + 12;
          laneName.set(k, { at: [uu, pref > 0 ? x : x + w], anchor: pref > 0 ? 'start' : 'end' });
          labelBlocks.push({ u1: uu - 9, u2: uu + 9, v1: x, v2: x + w });
        }
      }

      // ---- the other arrows. Down to a later level (skips, cross arrows between branches): bottom → top, like every arrow
      // down. Back up (returning) and within one level: side → side. Each takes the shortest square-cornered path through
      // the free gaps that does not run on top of another arrow; where that is impossible the gap is widened (see layoutGraphW).
      const side = [
        ...E.filter(e => !isNormal(e)).map(e => ({
          ...e,
          kind: lev.get(e.rt) === lev.get(e.rf) ? 'same' : lev.get(e.rt) > lev.get(e.rf) ? 'skip' : 'loop'
        })),
        ...G.loops.map(l => ({
          from: l.from,
          to: l.to,
          label: l.label || '',
          jump: true,
          kind: 'loop',
          rf: rep(l.from, G),
          rt: rep(l.to, G)
        }))
      ]
        .filter(e => box(e.from) && box(e.to))
        .map(e => (e.kind === 'skip' && e.back ? { ...e, kind: 'loop' } : e));
      const all = [...boxes.values()];
      const obstacles = e => {
        const o = all.slice();
        for (const [fid, fb] of frames) {
          const inF = id => {
            for (let H2 = graphOf.get(id); H2; H2 = H2.parent) if (H2.frameId === fid) return true;
            return false;
          };
          if (!inF(e.from) && !inF(e.to)) o.push(fb);
        }
        return o.concat(labelBlocks);
      };
      const tidy = pts => {
        const o = [];
        for (const p of pts) {
          const q = o[o.length - 1];
          if (q && Math.abs(q[0] - p[0]) < 0.01 && Math.abs(q[1] - p[1]) < 0.01) continue;
          o.push(p);
        }
        for (let i = o.length - 2; i > 0; i--) {
          const a = o[i - 1],
            b = o[i],
            c = o[i + 1];
          if (
            (Math.abs(a[0] - b[0]) < 0.01 && Math.abs(b[0] - c[0]) < 0.01) ||
            (Math.abs(a[1] - b[1]) < 0.01 && Math.abs(b[1] - c[1]) < 0.01)
          )
            o.splice(i, 1);
        }
        return o;
      };
      const usedSegs = []; // every arrow already drawn (the bottom → top ones too): running on top of one is avoided
      const addSegs = P => {
        for (let i = 1; i < P.length; i++) usedSegs.push([P[i - 1], P[i]]);
      };
      paths.forEach(p => addSegs(p.pts));
      // ports already taken on a block's bottom / top (the arrows to the next level use the middle)
      const portUsed = new Map();
      normal.forEach(e => {
        const kb = e.from + '|b',
          kt = e.to + '|t';
        portUsed.set(kb, (portUsed.get(kb) || []).concat(0));
        portUsed.set(kt, (portUsed.get(kt) || []).concat(0));
      });
      // straight same-level arrows between neighbours (both ways between the same pair get separate heights)
      const pairN = new Map(),
        pairI = new Map();
      for (const e of side) {
        if (e.kind !== 'same' || e.from === e.to) continue;
        const A = box(e.from),
          B = box(e.to),
          sd = Math.sign(B.vc - A.vc) || pref;
        const between = all.some(
          o =>
            o !== A &&
            o !== B &&
            o.u2 > Math.max(A.u1, B.u1) &&
            o.u1 < Math.min(A.u2, B.u2) &&
            (sd > 0 ? o.v1 > A.v2 - 1 && o.v2 < B.v1 + 1 : o.v2 < A.v1 + 1 && o.v1 > B.v2 - 1)
        );
        e.sd = sd;
        e.straight = !between && Math.max(A.u1, B.u1) < Math.min(A.u2, B.u2) - 8;
        if (e.straight) {
          const k = [e.from, e.to].sort().join('|');
          pairN.set(k, (pairN.get(k) || 0) + 1);
        }
      }
      const slotN = new Map();
      const slotOf = (id, ss, half) => {
        const k = id + '|' + ss,
          i = slotN.get(k) || 0;
        const off = [0, 10, -10, 20, -20, 30, -30][i] || 0;
        return Math.max(-half + 4, Math.min(half - 4, off));
      };
      const order = { same: 0, skip: 1, loop: 2 };
      side.sort(
        (a, b) =>
          (b.straight ? 1 : 0) - (a.straight ? 1 : 0) ||
          order[a.kind] - order[b.kind] ||
          Math.abs(box(a.from).uc - box(a.to).uc) - Math.abs(box(b.from).uc - box(b.to).uc)
      );

      // the search: a grid of free lines (block edges ± M, lanes LANE apart in the gaps), A* with a cost per bend and a high
      // cost for running on top of another arrow. S0 / E0: first and last grid point with the direction of travel there.
      const M = 14,
        BEND = 26,
        ON_TOP = 40;
      const DU = [1, -1, 0, 0],
        DV = [0, 0, 1, -1]; // directions: 0 u+, 1 u-, 2 v+, 3 v-
      function search(e, A, B, S0, E0) {
        const obs = obstacles(e);
        const R = {
          u1: Math.min(A.u1, B.u1) - 260,
          u2: Math.max(A.u2, B.u2) + 260,
          v1: Math.min(A.v1, B.v1) - 260,
          v2: Math.max(A.v2, B.v2) + 260
        };
        const near = obs.filter(o => o.u2 > R.u1 - M && o.u1 < R.u2 + M && o.v2 > R.v1 - M && o.v1 < R.v2 + M);
        let gu1 = Infinity,
          gu2 = -Infinity,
          gv1 = Infinity,
          gv2 = -Infinity;
        for (const o of obs) {
          gu1 = Math.min(gu1, o.u1);
          gu2 = Math.max(gu2, o.u2);
          gv1 = Math.min(gv1, o.v1);
          gv2 = Math.max(gv2, o.v2);
        }
        const U = [S0.u, E0.u],
          Vs = [S0.v, E0.v];
        for (let k = 0; k < 4; k++) {
          U.push(gu1 - M - k * LANE, gu2 + M + k * LANE);
          Vs.push(gv1 - M - k * LANE, gv2 + M + k * LANE);
        }
        for (const o of near) {
          U.push(o.u1 - M, o.u2 + M);
          Vs.push(o.v1 - M, o.v2 + M);
        }
        for (let L = 0; L < maxL; L++) U.push((chanA(L) + chanB(L)) / 2);
        const uniq = a => {
          a.sort((x, y) => x - y);
          const o = [];
          for (const x of a) if (!o.length || x - o[o.length - 1] > 1) o.push(x);
          return o;
        };
        const fill = a => {
          const o = a.slice();
          for (let i = 1; i < a.length; i++) {
            const gap = a[i] - a[i - 1];
            if (gap >= 2 * LANE) {
              const n = Math.floor(gap / LANE);
              for (let k = 1; k < n; k++) o.push(a[i - 1] + (gap * k) / n);
            }
          }
          return uniq(o);
        };
        const UU = fill(uniq(U)),
          VV = fill(uniq(Vs));
        const inside = (u, v, m) => near.some(o => u > o.u1 - m && u < o.u2 + m && v > o.v1 - m && v < o.v2 + m);
        const memo = new Map();
        const segFree = (u1, v1, u2, v2) => {
          const m = M - 2,
            a1 = Math.min(u1, u2),
            a2 = Math.max(u1, u2),
            b1 = Math.min(v1, v2),
            b2 = Math.max(v1, v2);
          const k = a1 + ',' + a2 + ',' + b1 + ',' + b2;
          if (memo.has(k)) return memo.get(k);
          const inR = a1 >= R.u1 && a2 <= R.u2 && b1 >= R.v1 && b2 <= R.v2,
            list = inR ? near : obs;
          let ok = true;
          for (const o of list)
            if (a2 > o.u1 - m && a1 < o.u2 + m && b2 > o.v1 - m && b1 < o.v2 + m) {
              ok = false;
              break;
            }
          memo.set(k, ok);
          return ok;
        };
        const used = usedSegs.filter(
          ([p, q]) =>
            Math.max(p[0], q[0]) > R.u1 - 300 &&
            Math.min(p[0], q[0]) < R.u2 + 300 &&
            Math.max(p[1], q[1]) > R.v1 - 300 &&
            Math.min(p[1], q[1]) < R.v2 + 300
        );
        const onTop = (u1, v1, u2, v2) => {
          let c = 0;
          for (const [p, q] of used) {
            if (u1 === u2 && Math.abs(p[0] - u1) < 4 && Math.abs(q[0] - u1) < 4) {
              const o =
                Math.min(Math.max(v1, v2), Math.max(p[1], q[1])) - Math.max(Math.min(v1, v2), Math.min(p[1], q[1]));
              if (o > 0) c += o;
            } else if (v1 === v2 && Math.abs(p[1] - v1) < 4 && Math.abs(q[1] - v1) < 4) {
              const o =
                Math.min(Math.max(u1, u2), Math.max(p[0], q[0])) - Math.max(Math.min(u1, u2), Math.min(p[0], q[0]));
              if (o > 0) c += o;
            }
          }
          return c;
        };
        const ni = UU.length,
          nj = VV.length,
          at = (arr, x) => arr.findIndex(y => Math.abs(y - x) <= 1);
        const iS = at(UU, S0.u),
          jS = at(VV, S0.v),
          iE = at(UU, E0.u),
          jE = at(VV, E0.v);
        if (iS < 0 || jS < 0 || iE < 0 || jE < 0) return null;
        const key = (i, j, d) => (i * nj + j) * 4 + d;
        const g = new Map(),
          from = new Map(),
          heap = [];
        const push = (f, k) => {
          heap.push([f, k]);
          let c = heap.length - 1;
          while (c > 0) {
            const p = (c - 1) >> 1;
            if (heap[p][0] <= heap[c][0]) break;
            [heap[p], heap[c]] = [heap[c], heap[p]];
            c = p;
          }
        };
        const pop = () => {
          const top = heap[0],
            last = heap.pop();
          if (heap.length) {
            heap[0] = last;
            let c = 0;
            for (;;) {
              const l = 2 * c + 1,
                r = l + 1;
              let m = c;
              if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
              if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
              if (m === c) break;
              [heap[m], heap[c]] = [heap[c], heap[m]];
              c = m;
            }
          }
          return top;
        };
        const h = (i, j) => Math.abs(UU[i] - E0.u) + Math.abs(VV[j] - E0.v);
        const k0 = key(iS, jS, S0.d);
        g.set(k0, 0);
        push(h(iS, jS), k0);
        let goal = null,
          steps = 0;
        while (heap.length && steps++ < 80000) {
          const [, k] = pop(),
            d = k % 4,
            ij = (k - d) / 4,
            i = Math.floor(ij / nj),
            j = ij % nj,
            gc = g.get(k);
          if (i === iE && j === jE) {
            goal = k;
            if (d !== E0.d) g.set(k, gc + BEND);
            break;
          }
          for (let nd = 0; nd < 4; nd++) {
            if (d >> 1 === nd >> 1 && d !== nd) continue; // no turning back
            const i2 = i + DU[nd],
              j2 = j + DV[nd];
            if (i2 < 0 || j2 < 0 || i2 >= ni || j2 >= nj) continue;
            if (!(i2 === iE && j2 === jE) && inside(UU[i2], VV[j2], M - 1)) continue;
            if (!segFree(UU[i], VV[j], UU[i2], VV[j2])) continue;
            const len = Math.abs(UU[i2] - UU[i]) + Math.abs(VV[j2] - VV[j]);
            const c = gc + len + (nd !== d ? BEND : 0) + ON_TOP * onTop(UU[i], VV[j], UU[i2], VV[j2]);
            const k2 = key(i2, j2, nd);
            if (!g.has(k2) || c < g.get(k2)) {
              g.set(k2, c);
              from.set(k2, k);
              push(c + h(i2, j2) + (i2 === iE && j2 === jE && nd !== E0.d ? BEND : 0), k2);
            }
          }
        }
        if (goal == null) return null;
        const pts = [];
        for (let k = goal; k != null; k = from.get(k)) {
          const d = k % 4,
            ij = (k - d) / 4;
          pts.push([UU[Math.floor(ij / nj)], VV[ij % nj]]);
        }
        pts.reverse();
        return { pts, cost: g.get(goal) };
      }

      const need = []; // gaps to widen (an arrow on top of another one, a label with no room)
      // widen the gap at v0 on every row that has blocks on both sides of it, so whole columns move apart and stay straight
      const widenAt = (v0, amt) =>
        rows.forEach(r => {
          for (let k = 1; k < r.length; k++) {
            const x = box(r[k - 1]),
              y = box(r[k]);
            if (x && y && x.v2 <= v0 + M && y.v1 >= v0 - M) need.push({ type: 'v', key: r[k - 1] + '|' + r[k], amt });
          }
        });
      for (const e of side) {
        const A = box(e.from),
          B = box(e.to),
          ls = lab(e.label);
        const base = {
          from: e.from,
          to: e.to,
          jump: !e.bidi && (e.jump || e.kind === 'loop'),
          bidi: !!e.bidi,
          kind: e.kind
        };
        if (e.straight) {
          const k = [e.from, e.to].sort().join('|'),
            n = pairN.get(k) || 1,
            i = pairI.get(k) || 0;
          pairI.set(k, i + 1);
          const uu = (Math.max(A.u1, B.u1) + Math.min(A.u2, B.u2)) / 2 + (i - (n - 1) / 2) * 10,
            s = e.sd;
          const p = [
            [uu, sideV(A, s, e.from, uu - A.uc)],
            [uu, sideV(B, -s, e.to, uu - B.uc) - s * TIP]
          ];
          // this side point is taken: a later arrow at the same side uses the next slot, never the same point
          for (const [id, ss] of [
            [e.from, s],
            [e.to, -s]
          ])
            slotN.set(id + '|' + ss, (slotN.get(id + '|' + ss) || 0) + 1);
          let at = ls && [uu - 4 - ls.al / 2, (p[0][1] + p[1][1]) / 2];
          if (ls && Math.abs(p[1][1] - p[0][1]) < ls.ac + 8)
            need.push({
              type: 'v',
              key: s > 0 ? e.from + '|' + e.to : e.to + '|' + e.from,
              amt: Math.ceil(ls.ac + 10 - Math.abs(p[1][1] - p[0][1]))
            });
          paths.push({ ...base, pts: p, lab: ls && { text: e.label, s: ls, at } });
          addSegs(p);
          continue;
        }
        const self = e.from === e.to,
          toward = Math.abs(B.vc - A.vc) > 4 ? Math.sign(B.vc - A.vc) : pref;
        let best = null;
        if (e.kind === 'skip') {
          // bottom of the source → top of the target, on ports beside the middle when the middle is taken
          const hwA = (A.v2 - A.v1) / 2,
            hwB = (B.v2 - B.v1) / 2;
          const ports = (id, half, side0, node) => {
            if (diamond.has(node)) return [0]; // a question block: always its tip
            const usedP = portUsed.get(id) || [],
              o = Math.max(6, Math.min(14, half - 8)),
              c = [0, side0 * o, -side0 * o, side0 * 2 * o, -side0 * 2 * o].filter(x => Math.abs(x) <= half - 4);
            return c.filter(x => !usedP.some(y => Math.abs(y - x) < 6)).slice(0, 2);
          };
          const pa = ports(e.from + '|b', hwA, toward, e.from),
            pb = ports(e.to + '|t', hwB, -toward, e.to);
          for (const oa of pa.length ? pa : [toward * Math.min(14, hwA - 4)])
            for (const ob of pb.length ? pb : [-toward * Math.min(14, hwB - 4)]) {
              const ua = endU(A, e.from, oa, true),
                ub = endU(B, e.to, ob, false);
              const r = search(e, A, B, { u: A.u2 + M, v: A.vc + oa, d: 0 }, { u: B.u1 - M, v: B.vc + ob, d: 0 });
              if (r && (!best || r.cost < best.cost - 0.5)) best = { ...r, oa, ob, ua, ub };
            }
          if (best) {
            portUsed.set(e.from + '|b', (portUsed.get(e.from + '|b') || []).concat(best.oa));
            portUsed.set(e.to + '|t', (portUsed.get(e.to + '|t') || []).concat(best.ob));
            best.P = tidy([[best.ua, A.vc + best.oa], ...best.pts, [best.ub - TIP, B.vc + best.ob]]);
          }
        } else {
          for (const [sA, sB] of [
            [toward, -toward],
            [toward, toward],
            [-toward, -toward],
            [-toward, toward]
          ]) {
            if (self && sA !== sB) continue;
            const uA = A.uc + slotOf(e.from, sA, (A.u2 - A.u1) / 2) + (self ? 6 : 0),
              uB = B.uc + slotOf(e.to, sB, (B.u2 - B.u1) / 2) - (self ? 6 : 0);
            const vA = sideV(A, sA, e.from, uA - A.uc),
              vB = sideV(B, sB, e.to, uB - B.uc);
            const r = search(
              e,
              A,
              B,
              { u: uA, v: vA + sA * M, d: sA > 0 ? 2 : 3 },
              { u: uB, v: vB + sB * M, d: sB > 0 ? 3 : 2 }
            );
            if (r && (!best || r.cost < best.cost - 0.5)) best = { ...r, sA, sB, uA, uB, vA, vB };
          }
          if (best) {
            for (const [id, ss] of [
              [e.from, best.sA],
              [e.to, best.sB]
            ])
              slotN.set(id + '|' + ss, (slotN.get(id + '|' + ss) || 0) + 1);
            best.P = tidy([[best.uA, best.vA], ...best.pts, [best.uB, best.vB + best.sB * TIP]]);
          }
        }
        let P;
        if (best) P = best.P;
        else {
          // no free path at all (very crowded): around everything on the preferred side
          const s = pref,
            vA = sideV(A, s, e.from, 0),
            vB = sideV(B, s, e.to, 0);
          let lane = s > 0 ? -Infinity : Infinity;
          for (const o of obstacles(e)) lane = s > 0 ? Math.max(lane, o.v2) : Math.min(lane, o.v1);
          lane += s * SIDE;
          P = tidy([
            [A.uc, vA],
            [A.uc, lane],
            [B.uc, lane],
            [B.uc, vB + s * TIP]
          ]);
        }
        // where this arrow still runs on top of another one, ask for that gap to be widened
        for (let i = 1; i < P.length; i++) {
          const [p, q] = [P[i - 1], P[i]];
          for (const [a, b] of usedSegs) {
            const vert = Math.abs(p[1] - q[1]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5 && Math.abs(p[1] - a[1]) < 4;
            const hori = Math.abs(p[0] - q[0]) < 0.5 && Math.abs(a[0] - b[0]) < 0.5 && Math.abs(p[0] - a[0]) < 4;
            if (!vert && !hori) continue;
            const ix = vert ? 0 : 1,
              lo = Math.max(Math.min(p[ix], q[ix]), Math.min(a[ix], b[ix])),
              hi = Math.min(Math.max(p[ix], q[ix]), Math.max(a[ix], b[ix]));
            if (hi - lo < 6) continue;
            // arrows that meet at a question block's tip share the last stretch before it (like the branches leaving it)
            if (vert && diamond.has(e.to) && Math.abs(p[1] - B.vc) < 0.5 && lo >= B.u1 - M - 1 && hi <= B.u1 + 0.5)
              continue;
            if (vert && diamond.has(e.from) && Math.abs(p[1] - A.vc) < 0.5 && lo >= A.u2 - 0.5 && hi <= A.u2 + M + 1)
              continue;
            if (vert) {
              // along the flow: widen between the blocks it squeezes past
              const v0 = p[1];
              widenAt(v0, LANE);
            } else {
              const u0 = p[0];
              for (let L = 0; L < maxL; L++)
                if (u0 > rowTop[L] + H[L] && u0 < rowTop[L + 1]) need.push({ type: 'u', key: String(L), amt: LANE });
            }
          }
        }
        addSegs(P);
        paths.push({ ...base, pts: P, lab: ls && { text: e.label, s: ls, at: null } });
      }

      // a two-way line also has an arrowhead at its start: begin it one arrowhead away from the block, like the end
      for (const p of paths) {
        if (!p.bidi || p.pts.length < 2) continue;
        const [a, b] = p.pts,
          len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len > TIP + 2)
          p.pts = [[a[0] + ((b[0] - a[0]) * TIP) / len, a[1] + ((b[1] - a[1]) * TIP) / len], ...p.pts.slice(1)];
      }

      // ---- labels last, when every line is known. A label must be (1) clear – on no block, no arrow line and no other
      // label; (2) unambiguous – its own arrow clearly the nearest one (AMBIG closer than any other arrow); (3) on an
      // answer leaving a question block: beside the last stretch, next to the destination block. No such spot → the gap
      // it sits in is widened by the label's size (see layoutGraphW) ----
      const AMBIG = 10;
      const allLines = [];
      paths.forEach((p, pi) => {
        for (let i = 1; i < p.pts.length; i++) allLines.push([p.pts[i - 1], p.pts[i], pi]);
      });
      const placed = [];
      const allObs = [...boxes.values(), ...frames.values()];
      const SEC = 12; // distance an arrow label keeps from a lane (group) or comment (section) name
      // where each comment text will sit (top-to-bottom flows, in or above the band's top corner): reserved now, so arrow
      // labels keep away from it; the text itself is placed later and also steps past any label on its row
      const secBlocks = [];
      if (vert && !besides)
        bandsLv.forEach(b => {
          const w = nameSize(b.text).w,
            { u1, u2 } = bandU(b);
          const topU = dir === 'TD' ? u1 : u2,
            inward = dir === 'TD' ? 1 : -1,
            uu = above ? topU - inward * (6 + LH / 2) : topU + inward * (10 + LH / 2);
          secBlocks.push({
            u1: uu - LH / 2,
            u2: uu + LH / 2,
            v1: rtl ? NV1 - w - 8 + bandOut(b) : NV0 - 8 - bandOut(b),
            v2: rtl ? NV1 + 8 + bandOut(b) : NV0 + w + 8 - bandOut(b)
          });
        });
      const segDist = (r, a, b) => {
        const u1 = Math.min(a[0], b[0]),
          u2 = Math.max(a[0], b[0]),
          v1 = Math.min(a[1], b[1]),
          v2 = Math.max(a[1], b[1]);
        return Math.hypot(Math.max(0, u1 - r.u2, r.u1 - u2), Math.max(0, v1 - r.v2, r.v1 - v2));
      };
      // do the segments p1-p2 and q1-q2 cross (touching ends do not count)?
      const crosses = (p1, p2, q1, q2) => {
        const o = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
        return o(p1, p2, q1) * o(p1, p2, q2) < 0 && o(q1, q2, p1) * o(q1, q2, p2) < 0;
      };
      // a stretch of another arrow that runs on this arrow (a shared trunk) does not make a label ambiguous
      const onPath = (a, b, P) => {
        for (let i = 1; i < P.length; i++) {
          const c = P[i - 1],
            d = P[i];
          if (
            Math.abs(a[1] - b[1]) < 0.5 &&
            Math.abs(c[1] - d[1]) < 0.5 &&
            Math.abs(a[1] - c[1]) < 1.5 &&
            Math.max(a[0], b[0]) <= Math.max(c[0], d[0]) + 1 &&
            Math.min(a[0], b[0]) >= Math.min(c[0], d[0]) - 1
          )
            return true;
          if (
            Math.abs(a[0] - b[0]) < 0.5 &&
            Math.abs(c[0] - d[0]) < 0.5 &&
            Math.abs(a[0] - c[0]) < 1.5 &&
            Math.max(a[1], b[1]) <= Math.max(c[1], d[1]) + 1 &&
            Math.min(a[1], b[1]) >= Math.min(c[1], d[1]) - 1
          )
            return true;
        }
        return false;
      };
      paths.forEach((p, pi) => {
        if (!p.lab) return;
        const ls = p.lab.s,
          P = p.pts;
        const rect = c => ({ u1: c[0] - ls.al / 2, u2: c[0] + ls.al / 2, v1: c[1] - ls.ac / 2, v2: c[1] + ls.ac / 2 });
        const hitLine = c => {
          const r = rect(c);
          return allLines.some(
            ([a, b]) => segDist({ u1: r.u1 - 1, u2: r.u2 + 1, v1: r.v1 - 1, v2: r.v2 + 1 }, a, b) === 0
          );
        };
        const clear = c => {
          const r = rect(c),
            near = (o, g) => r.u2 > o.u1 - g && r.u1 < o.u2 + g && r.v2 > o.v1 - g && r.v1 < o.v2 + g;
          return !allObs.concat(placed).some(o => near(o, 2)) && !labelBlocks.concat(secBlocks).some(o => near(o, SEC));
        };
        // an arrow on the far side of this label's own line (the own line runs between them) cannot be mistaken for it
        const behindOwn = (c, a, b) => {
          const q = [
            Math.max(Math.min(c[0], Math.max(a[0], b[0])), Math.min(a[0], b[0])),
            Math.max(Math.min(c[1], Math.max(a[1], b[1])), Math.min(a[1], b[1]))
          ];
          for (let i = 1; i < P.length; i++) if (crosses(c, q, P[i - 1], P[i])) return true;
          return false;
        };
        const margin = c => {
          const r = rect(c);
          let own = Infinity,
            other = Infinity;
          for (let i = 1; i < P.length; i++) own = Math.min(own, segDist(r, P[i - 1], P[i]));
          for (const [a, b, qi] of allLines)
            if (qi !== pi && !onPath(a, b, P) && !behindOwn(c, a, b)) other = Math.min(other, segDist(r, a, b));
          for (const o of placed)
            // a label right next to another label reads as one phrase
            other = Math.min(
              other,
              Math.hypot(Math.max(0, o.u1 - r.u2, r.u1 - o.u2), Math.max(0, o.v1 - r.v2, r.v1 - o.v2)) + own
            );
          return own <= LGAP + 4 ? other - own : -Infinity; // how much nearer its own arrow is than any other
        };
        const distinct = c => margin(c) >= AMBIG;
        const good = c => clear(c) && !hitLine(c) && distinct(c);
        const fromQuestion = diamond.has(p.from) && !p.bidi; // any answer of a question, forward or looping back (a two-way arrow has no single destination)
        // candidates beside a stretch a→b: at t along it, or (near the end) just before its end b
        let pairId = 0;
        const beside = (a, b, u, v, out) => {
          const k = out.length;
          if (Math.abs(a[1] - b[1]) < 0.01)
            out.push([u, v + (ls.ac / 2 + LGAP), a, b], [u, v - (ls.ac / 2 + LGAP), a, b]);
          else out.push([u - (ls.al / 2 + 4), v, a, b], [u + (ls.al / 2 + 4), v, a, b]);
          pairId++;
          for (let q = k; q < out.length; q++) out[q][5] = pairId; // the two sides of one spot
        };
        const cands = [];
        if (fromQuestion) {
          // from the destination backwards: the last stretch first, starting right before the arrowhead; c[4] = how far
          // back along the arrow the spot is
          let acc = 0;
          for (let i = P.length - 1; i > 0; i--) {
            const a = P[i - 1],
              b = P[i],
              len = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
            const half = Math.abs(a[1] - b[1]) < 0.01 ? ls.al / 2 : ls.ac / 2,
              first = half + (i === P.length - 1 ? TIP + 3 : 2);
            for (let d = first; d <= len - half + 0.01 || d === first; d += 6) {
              const t = Math.min(1, d / Math.max(1, len)),
                k = cands.length;
              beside(a, b, b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t, cands);
              for (let q = k; q < cands.length; q++) cands[q][4] = acc + d;
              if (d > len) break;
            }
            acc += len;
          }
        } else {
          if (p.lab.at) cands.push([p.lab.at[0], p.lab.at[1], null, null]);
          const segs = [];
          for (let i = 1; i < P.length; i++)
            segs.push([P[i - 1], P[i], Math.abs(P[i][0] - P[i - 1][0]) + Math.abs(P[i][1] - P[i - 1][1])]);
          segs.sort((x, y) => y[2] - x[2]);
          for (const [a, b, len] of segs) {
            if (len < 16) continue;
            for (const t of [0.5, 0.3, 0.7, 0.15, 0.85, 0.05, 0.95])
              beside(a, b, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, cands);
          }
        }
        // an answer: a spot near its destination wins over a far one, also when it is only fairly (6 px) unambiguous
        const near = fromQuestion ? cands.filter(c => c[4] <= 120) : [];
        let ok =
          cands.find(good) && (!near.length || near.find(good))
            ? cands.find(good)
            : near.find(c => clear(c) && !hitLine(c) && margin(c) >= 6) || cands.find(good);
        if (ok && ok[5]) {
          // of the two sides of that spot, the one where its own arrow is more clearly the nearest
          const sib = cands.find(x => x !== ok && x[5] === ok[5]);
          if (sib && clear(sib) && !hitLine(sib) && margin(sib) > margin(ok) + 2 && margin(sib) >= 6) ok = sib;
        }
        // no spot meets every rule: of the clear spots, the one whose own arrow is most clearly the nearest (for an
        // answer, on the last two stretches before the destination when one is clear there)
        const bestClear = list => {
          let best = null,
            bm = -Infinity;
          for (const c of list)
            if (clear(c) && !hitLine(c)) {
              const m = margin(c);
              if (m > bm + 0.5) ((best = c), (bm = m));
            }
          return best;
        };
        const nearEnd = fromQuestion ? cands.filter(c => c[3] === P[P.length - 1] || c[3] === P[P.length - 2]) : [];
        const c =
          ok ||
          (nearEnd.length && bestClear(nearEnd)) ||
          bestClear(cands) ||
          cands.find(clear) ||
          cands[0] ||
          (p.lab.at ? [...p.lab.at, null, null] : null);
        if (!c) {
          p.lab = null;
          return;
        }
        p.lab.at = [c[0], c[1]];
        placed.push(rect(p.lab.at));
        if (!ok && fromQuestion) {
          // an answer label needs room just before its destination: grow the row gap the arrow ends in (along the flow)
          const u0 = P[P.length - 1][0];
          for (let L = 0; L < maxL; L++)
            if (u0 > rowTop[L] + H[L] - 1 && u0 < rowTop[L + 1] + 1)
              need.push({ type: 'u', key: String(L), amt: Math.ceil(ls.al + 2 * LGAP + TIP) });
          widenAt(P[P.length - 1][1], Math.ceil(ls.ac + 2 * LGAP)); // and room beside the last stretch
        }
        if (!ok && !fromQuestion) {
          // widen the gap this label sits in (along the flow: between the blocks beside it; across: the row gap)
          const a = c[2] || P[P.length - 2] || P[0],
            b = c[3] || P[P.length - 1];
          if (Math.abs(a[1] - b[1]) < 0.01) widenAt(a[1], Math.ceil(ls.ac + 2 * LGAP));
          else {
            const u0 = a[0];
            widenAt((a[1] + b[1]) / 2, Math.ceil(ls.ac + 2 * LGAP)); // a label over a side-to-side line: room across too
            let hit = false;
            for (let L = 0; L < maxL; L++)
              if (u0 > rowTop[L] + H[L] - 1 && u0 < rowTop[L + 1] + 1) {
                need.push({ type: 'u', key: String(L), amt: Math.ceil(ls.al + 2 * LGAP) });
                hit = true;
              }
            if (!hit) {
              const L = Math.max(0, Math.min(maxL - 1, rows.findIndex((_, k) => rowTop[k] > u0) - 1));
              need.push({ type: 'u', key: String(L), amt: Math.ceil(ls.al + 2 * LGAP) });
            }
          }
        }
      });

      // ---- extent across (blocks, arrows, labels) ----
      let V0 = Infinity,
        V1 = -Infinity;
      const grow = (a, b) => {
        V0 = Math.min(V0, a);
        V1 = Math.max(V1, b);
      };
      for (const b of [...boxes.values(), ...frames.values()]) grow(b.v1, b.v2);
      for (const p of paths) {
        p.pts.forEach(([, c]) => grow(c, c));
        if (p.lab) grow(p.lab.at[1] - p.lab.s.ac / 2, p.lab.at[1] + p.lab.s.ac / 2);
      }
      for (const x of lanes) x.polys.forEach(P => P.forEach(([, c]) => grow(c, c)));
      for (const x of bands) grow(x.v1, x.v2);
      for (const x of labelBlocks) grow(x.v1, x.v2);
      V0 -= EDGE_PAD;
      V1 += EDGE_PAD;
      if (!vert && hasLanes) V0 -= STRIP; // lane names above the lanes (flows across)
      const rowStart = L => (L === 0 ? rowTop[0] - before(0) - 8 : (chanA(L - 1) + chanB(L - 1)) / 2);
      const rowEnd = L => (L === maxL ? chanA(L) + 12 : rowStart(L + 1));

      // ---- comment texts in the corner (top-to-bottom flows): placed before the lanes, so lanes and band share one outer edge ----
      const crossings = uu => {
        const xs = [];
        for (const p of paths)
          for (let i = 1; i < p.pts.length; i++) {
            const [a1, c1] = p.pts[i - 1],
              [a2, c2] = p.pts[i];
            if (Math.abs(c1 - c2) < 0.01 && (a1 - uu) * (a2 - uu) <= 0 && Math.abs(a1 - a2) > 0.01) xs.push(c1);
          }
        return xs;
      };
      const cornerText = new Map();
      if (vert && !besides)
        bandsLv.forEach(b => {
          const w = nameSize(b.text).w,
            { u1, u2 } = bandU(b);
          const topU = dir === 'TD' ? u1 : u2,
            inward = dir === 'TD' ? 1 : -1;
          const uu = above ? topU - inward * (6 + LH / 2) : topU + inward * (10 + LH / 2),
            xs = crossings(uu).map(v => [v, v]);
          // arrow labels on the text's row are stepped past like crossing lines (same distance)
          for (const p of paths)
            if (p.lab && p.lab.at && Math.abs(p.lab.at[0] - uu) < p.lab.s.al / 2 + LH / 2 + 16)
              xs.push([p.lab.at[1] - p.lab.s.ac / 2 - 6, p.lab.at[1] + p.lab.s.ac / 2 + 6]); // + 6: 16 px from a label
          if (!rtl) {
            let x = V0 - 8 - bandOut(b) + 12;
            for (let i = 0; i < 30; i++) {
              const c = xs.filter(([a, z]) => z > x - 10 && a < x + w + 10);
              if (!c.length) break;
              x = Math.min(...c.map(([a]) => a)) - 12 - w;
            }
            V0 = Math.min(V0, x - 4 + bandOut(b)); // only what the text stepped out beyond its band's corner
            cornerText.set(b, { uu, x });
          } else {
            let x = V1 + 8 + bandOut(b) - 12;
            for (let i = 0; i < 30; i++) {
              const c = xs.filter(([a, z]) => z > x - w - 10 && a < x + 10);
              if (!c.length) break;
              x = Math.max(...c.map(([, z]) => z)) + 12 + w;
            }
            V1 = Math.max(V1, x + 4 - bandOut(b));
            cornerText.set(b, { uu, x });
          }
        });

      // ---- lanes (groups) across the flow, stepped where two share a level ----
      if (hasLanes) {
        const present = L => {
          const ks = [...new Set(rows[L].map(laneOf))];
          return ks;
        };
        const ivOf = new Map(); // lane → level → [v1, v2]
        for (let L = 0; L <= maxL; L++) {
          const ks = present(L),
            bound = [];
          const ext = ks.map(k => {
            const xs = rows[L].filter(id => laneOf(id) === k).map(id => box(id));
            return [Math.min(...xs.map(b => b.v1)), Math.max(...xs.map(b => b.v2))];
          });
          for (let i = 0; i < ks.length; i++)
            bound.push([
              i === 0 ? V0 : (ext[i - 1][1] + ext[i][0]) / 2,
              i === ks.length - 1 ? V1 : (ext[i][1] + ext[i + 1][0]) / 2
            ]);
          ks.forEach((k, i) => {
            if (!k) return;
            if (!ivOf.has(k)) ivOf.set(k, new Map());
            ivOf.get(k).set(L, bound[i]);
          });
          // a lane passing through a level where none of its blocks sit: whole width if nobody else is there
          for (const [k, r] of laneRange)
            if (L > r.lo && L < r.hi && !ks.includes(k) && !ks.some(Boolean)) {
              if (!ivOf.has(k)) ivOf.set(k, new Map());
              ivOf.get(k).set(L, [V0, V1]);
            }
        }
        for (const [gid, name] of G.lv.groups) {
          const k = laneOrder.get(gid),
            r = laneRange.get(k),
            iv = ivOf.get(k);
          if (!r || !iv) continue;
          const polys = [];
          let cur = [];
          const flush = () => {
            if (!cur.length) return;
            const P = [];
            cur.forEach(([L, a, b]) => P.push([rowStart(L) + 2, b - 2], [rowEnd(L) - 2, b - 2]));
            for (let i = cur.length - 1; i >= 0; i--) {
              const [L, a] = cur[i];
              P.push([rowEnd(L) - 2, a + 2], [rowStart(L) + 2, a + 2]);
            }
            polys.push(P);
            cur = [];
          };
          for (let L = r.lo; L <= r.hi; L++) {
            const x = iv.get(L);
            if (x) cur.push([L, x[0], x[1]]);
            else flush();
          }
          flush();
          const f = iv.get(r.lo) || [V0, V1],
            ln = laneName.get(k);
          const at = vert
            ? ln
              ? ln.at
              : [rowTop[r.lo] - strip[r.lo] / 2 - 2, pref > 0 ? f[0] + 12 : f[1] - 12]
            : [(rowStart(r.lo) + rowEnd(r.hi)) / 2, f[0] + STRIP / 2 + 2];
          lanes.push({ name, k, polys, at, anchor: vert ? (pref > 0 ? 'start' : 'end') : 'middle' });
        }
      }
      // ---- comment bands ----
      // the band encloses the lanes across. Its text: in the top corner (left in English, right in Hebrew) on its own line,
      // just above the band, or beside it; arrows crossing the text line push the text – and the band border – further out
      let bV0 = V0,
        bV1 = V1;
      bandsLv.forEach(b => {
        const w = nameSize(b.text).w;
        const { u1, u2 } = bandU(b);
        let v1 = V0 - 8 - bandOut(b),
          v2 = V1 + 8 + bandOut(b),
          at,
          anchor;
        if (vert) {
          const topU = dir === 'TD' ? u1 : u2,
            inward = dir === 'TD' ? 1 : -1; // the band's screen-top border, and the way into the band
          if (besides) {
            const uu = topU + inward * (8 + LH / 2);
            if (bandAt === 'left') {
              at = [uu, v1 - 12];
              anchor = 'end';
              bV0 = Math.min(bV0, v1 - 12 - w - 8);
            } else {
              at = [uu, v2 + 12];
              anchor = 'start';
              bV1 = Math.max(bV1, v2 + 12 + w + 8);
            }
          } else {
            const ct = cornerText.get(b);
            at = [ct.uu, ct.x];
            anchor = rtl ? 'end' : 'start';
          }
        } else {
          if (!above && !besides) v1 -= TXT;
          const sl = dir === 'LR' ? u1 : u2,
            sr = dir === 'LR' ? u2 : u1,
            out = dir === 'LR' ? 1 : -1; // screen left / right edges along the flow
          if (besides) {
            const vt = v1 + 8 + LH / 2,
              edge = bandAt === 'left' ? sl : sr,
              way = bandAt === 'left' ? -out : out; // the text runs from the band edge outwards, along the flow
            // step further out past any arrow label on the text's row (16 px clear)
            let G = 12;
            for (let k = 0; k < 20; k++) {
              const t1 = edge + way * G,
                t2 = edge + way * (G + w);
              const hit = paths.find(p => {
                if (!p.lab || !p.lab.at || Math.abs(p.lab.at[1] - vt) >= p.lab.s.ac / 2 + LH / 2 + 16) return false;
                const a1 = p.lab.at[0] - p.lab.s.al / 2 - 16,
                  a2 = p.lab.at[0] + p.lab.s.al / 2 + 16;
                return a2 > Math.min(t1, t2) && a1 < Math.max(t1, t2);
              });
              if (!hit) break;
              G = Math.max(
                G + 4,
                way > 0 ? hit.lab.at[0] + hit.lab.s.al / 2 + 16 - edge : edge - (hit.lab.at[0] - hit.lab.s.al / 2 - 16)
              );
            }
            at = [edge + way * G, vt];
            anchor = bandAt === 'left' ? 'end' : 'start';
          } else {
            const vt = above ? v1 - 6 - LH / 2 : v1 + 10 + LH / 2;
            at = [rtl ? sr - out * 12 : sl + out * 12, vt];
            anchor = rtl ? 'end' : 'start';
            if (above) bV0 = Math.min(bV0, vt - LH / 2 - 6);
          }
        }
        bands.push({ text: b.text, u1, u2, v1, v2, at, anchor, w });
        bV0 = Math.min(bV0, v1 - 4);
        bV1 = Math.max(bV1, v2 + 4);
      });
      V0 = bV0;
      V1 = bV1;

      // ---- normalise to (0, 0) ----
      let U0 = Infinity,
        U1 = -Infinity;
      for (const b of [...boxes.values(), ...frames.values()]) {
        U0 = Math.min(U0, b.u1);
        U1 = Math.max(U1, b.u2);
      }
      for (const p of paths)
        p.pts.forEach(([a]) => {
          U0 = Math.min(U0, a);
          U1 = Math.max(U1, a);
        });
      for (const x of lanes)
        x.polys.forEach(P =>
          P.forEach(([a]) => {
            U0 = Math.min(U0, a);
            U1 = Math.max(U1, a);
          })
        );
      for (const x of bands) {
        let a = x.at[0] - 12,
          z = x.at[0] + 12;
        if (!vert && besides) {
          const scrLeftward = (x.anchor === 'end') === (dir === 'LR');
          if (scrLeftward) a = x.at[0] - x.w - 8;
          else z = x.at[0] + x.w + 8;
        }
        U0 = Math.min(U0, x.u1, a);
        U1 = Math.max(U1, x.u2, z);
      }
      const du = -U0,
        dv = -V0,
        mv = ([a, c]) => [a + du, c + dv];
      const res = {
        U: U1 - U0,
        V: V1 - V0,
        boxes: new Map(),
        frames: new Map(),
        paths: [],
        lanes: [],
        bands: [],
        need: [...new Map(need.map(n => [n.type + n.key, n])).values()]
      };
      for (const [k, b] of boxes) res.boxes.set(k, shift(b, du, dv));
      for (const [k, b] of frames) res.frames.set(k, shift(b, du, dv));
      res.paths = paths.map(p => ({ ...p, pts: p.pts.map(mv), lab: p.lab && { ...p.lab, at: mv(p.lab.at) } }));
      res.lanes = lanes.map(l => ({ ...l, polys: l.polys.map(P => P.map(mv)), at: mv(l.at) }));
      res.bands = bands.map(b => ({ ...b, u1: b.u1 + du, u2: b.u2 + du, v1: b.v1 + dv, v2: b.v2 + dv, at: mv(b.at) }));
      return res;
    }

    const res = layoutGraphW(top);

    /* ---------------- draw ---------------- */
    const scr = (u, v) => {
      const [x, y] = ax.r(u, v);
      return { x, y };
    };
    // blocks
    for (const [id, b] of res.boxes) {
      const g = els.get(id);
      if (!g) continue;
      const lb = g.getBBox(),
        c0 = { x: lb.x + lb.width / 2, y: lb.y + lb.height / 2 };
      const p = scr(b.uc, b.vc),
        inv = absMatrix(g.parentNode, svg).inverse(),
        q = apply(inv, p.x, p.y);
      g.setAttribute('transform', `translate(${(q.x - c0.x).toFixed(2)}, ${(q.y - c0.y).toFixed(2)})`);
    }
    // frames (expanded sub-flows)
    for (const [fid, b] of res.frames) {
      const c = clusterEls.get(fid);
      if (!c) continue;
      const r = c.querySelector(':scope > rect'),
        labEl = c.querySelector(':scope > g.cluster-label');
      const p1 = scr(b.u1, b.v1),
        p2 = scr(b.u2, b.v2),
        inv = absMatrix(c, svg).inverse();
      const a = apply(inv, Math.min(p1.x, p2.x), Math.min(p1.y, p2.y)),
        z = apply(inv, Math.max(p1.x, p2.x), Math.max(p1.y, p2.y));
      if (r) {
        r.setAttribute('x', a.x);
        r.setAttribute('y', a.y);
        r.setAttribute('width', z.x - a.x);
        r.setAttribute('height', z.y - a.y);
      }
      if (labEl) {
        const lb = labEl.getBBox(),
          li = absMatrix(labEl.parentNode, svg).inverse();
        const ty = dir === 'BT' ? Math.max(p1.y, p2.y) - 6 - lb.height : Math.min(p1.y, p2.y) + 6;
        const tx = rtl ? Math.max(p1.x, p2.x) - 12 - lb.width : Math.min(p1.x, p2.x) + 12;
        const q = apply(li, tx, ty);
        labEl.setAttribute('transform', `translate(${(q.x - lb.x).toFixed(2)}, ${(q.y - lb.y).toFixed(2)})`);
      }
    }
    // arrows: replace Mermaid's
    const pathLayer = root.querySelector(':scope > g.edgePaths') || root;
    const tpl = svg.querySelector('.edgePaths path.flowchart-link'),
      mk2 = svg.querySelector('marker[id$="flowchart-pointEnd"]');
    const markerEnd = (tpl && tpl.getAttribute('marker-end')) || (mk2 ? `url(#${mk2.id})` : null);
    const mkS = svg.querySelector('marker[id$="flowchart-pointStart"]'),
      markerStart = mkS ? `url(#${mkS.id})` : null;
    svg.querySelectorAll('.edgePaths path.flowchart-link').forEach(p => p.remove());
    svg.querySelectorAll('.edgeLabels g.edgeLabel').forEach(l => l.remove());
    const pinv = absMatrix(pathLayer, svg).inverse(),
      linv = absMatrix(labelLayer, svg).inverse();
    for (const p of res.paths) {
      const el = document.createElementNS(NS, 'path');
      el.setAttribute(
        'class',
        `edge-thickness-normal ${p.jump ? 'edge-pattern-dotted' : 'edge-pattern-solid'} flowchart-link${p.kind === 'loop' ? ' fc-loop' : p.kind === 'skip' ? ' fc-skip' : p.kind === 'same' ? ' fc-side' : ''} LS-${p.from} LE-${p.to}`
      );
      el.setAttribute('id', 'L-' + p.from + '-' + p.to + '-' + Math.random().toString(36).slice(2, 6));
      el.setAttribute('data-fc-route', p.kind);
      if (markerEnd) el.setAttribute('marker-end', markerEnd);
      if (p.bidi) {
        el.classList.add('fc-both');
        el.setAttribute('data-fc-both', '1');
        if (markerStart) el.setAttribute('marker-start', markerStart);
      }
      const rails = p.bidi ? p.pts.map(([a, c]) => apply(pinv, scr(a, c).x, scr(a, c).y)) : null;
      el.setAttribute('style', 'fill:none;');
      el.setAttribute(
        'd',
        pathD(
          p.pts.map(([a, c]) => {
            const s = scr(a, c);
            return apply(pinv, s.x, s.y);
          })
        )
      );
      pathLayer.appendChild(el);
      if (rails && rails.length > 1) {
        // a two-way arrow is drawn as a double line: two thin rails either side of its (invisible) centre line, which
        // keeps the arrowheads at both ends and the geometry the rest of the app reads
        const col = (getComputedStyle(el).stroke || '').replace(/^none$/, '') || '#94a3b8';
        el.style.strokeOpacity = '0';
        for (const side of [1, -1]) {
          const r = document.createElementNS(NS, 'path');
          r.setAttribute('class', 'fc-both-rail');
          r.setAttribute('d', pathD(offsetLine(rails, side * 1.9)));
          r.setAttribute('style', `fill:none;stroke:${col};stroke-width:1.3px`);
          pathLayer.insertBefore(r, el);
        }
      }
      if (p.lab) {
        const L = makeLabel(p.lab.text);
        labelLayer.appendChild(L.g);
        L.g.setAttribute('data-fc-for', el.id); // which arrow this label belongs to (tests, readers of the SVG)
        const s = scr(p.lab.at[0], p.lab.at[1]),
          q = apply(linv, s.x, s.y),
          z = p.lab.s;
        L.rect.setAttribute('width', z.w);
        L.rect.setAttribute('height', z.h);
        L.rect.setAttribute('x', -2);
        L.rect.setAttribute('y', z.ty);
        L.g.setAttribute('transform', `translate(${q.x.toFixed(2)}, ${q.y.toFixed(2)})`);
        L.inner.setAttribute('transform', `translate(${(-z.w / 2 + 2).toFixed(2)}, ${(-z.h / 2 - z.ty).toFixed(2)})`);
      }
    }
    // lanes and comment bands, behind everything
    const back = document.createElementNS(NS, 'g');
    back.setAttribute('class', 'fc-levels-back');
    root.insertBefore(back, root.firstChild);
    const look = clusterLook(root);
    const binv = absMatrix(back, svg).inverse();
    const P2 = (a, c) => {
      const s = scr(a, c);
      return apply(binv, s.x, s.y);
    };
    const text = (parent, str, at, anchor, cls) => {
      const t = document.createElementNS(NS, 'text'),
        q = P2(at[0], at[1]);
      t.setAttribute('x', q.x.toFixed(2));
      t.setAttribute('y', q.y.toFixed(2));
      t.setAttribute('text-anchor', anchor);
      t.setAttribute('dominant-baseline', 'central');
      t.setAttribute('class', cls);
      t.style.fill = look.text;
      t.style.fontSize = '13px';
      t.style.fontWeight = '600';
      t.textContent = str;
      parent.appendChild(t);
    };
    res.lanes
      .sort((a, b) => a.k - b.k)
      .forEach((l, i) => {
        const g = document.createElementNS(NS, 'g');
        g.setAttribute('class', 'fc-lane');
        g.setAttribute('data-lane', l.name);
        for (const P of l.polys) {
          const el = document.createElementNS(NS, 'path');
          el.setAttribute(
            'd',
            'M' +
              P.map(([a, c]) => {
                const q = P2(a, c);
                return q.x.toFixed(2) + ',' + q.y.toFixed(2);
              }).join(' L') +
              ' Z'
          );
          el.setAttribute(
            'style',
            `fill:${look.fill};fill-opacity:${i % 2 ? 0.35 : 0.9};stroke:${look.stroke};stroke-width:1px`
          );
          g.appendChild(el);
        }
        text(g, l.name, l.at, l.anchor, 'fc-lane-label');
        back.appendChild(g);
      });
    for (const b of res.bands) {
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('class', 'fc-band');
      const a = P2(b.u1, b.v1),
        z = P2(b.u2, b.v2),
        el = document.createElementNS(NS, 'rect');
      el.setAttribute('x', Math.min(a.x, z.x));
      el.setAttribute('y', Math.min(a.y, z.y));
      el.setAttribute('width', Math.abs(z.x - a.x));
      el.setAttribute('height', Math.abs(z.y - a.y));
      el.setAttribute('rx', 10);
      el.setAttribute('style', 'fill:#378ADD;fill-opacity:0.08;stroke:#378ADD;stroke-width:1.2px;stroke-dasharray:7 4');
      g.appendChild(el);
      text(g, b.text, b.at, b.anchor, 'fc-band-label');
      if (opts.hint) {
        const tt = document.createElementNS(NS, 'title');
        tt.textContent = opts.hint;
        g.lastChild.appendChild(tt);
      }
      back.appendChild(g);
    }
    fit(svg);
    return true;
  }

  /** Colours of Mermaid's group boxes in this theme (read from a throw-away sample). */
  function clusterLook(root) {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'cluster');
    const r = document.createElementNS(NS, 'rect'),
      t = document.createElementNS(NS, 'text');
    g.appendChild(r);
    g.appendChild(t);
    root.appendChild(g);
    const cs = getComputedStyle(r),
      ct = getComputedStyle(t);
    const out = {
      fill: cs.fill && cs.fill !== 'none' ? cs.fill : '#f3f4f6',
      stroke: cs.stroke && cs.stroke !== 'none' ? cs.stroke : '#9ca3af',
      text: ct.fill && ct.fill !== 'none' ? ct.fill : '#333'
    };
    g.remove();
    return out;
  }

  /** A polyline moved sideways by off (square corners keep their shape: mitre joins). */
  function offsetLine(P, off) {
    const n = (a, b) => {
      const dx = b.x - a.x,
        dy = b.y - a.y,
        l = Math.hypot(dx, dy) || 1;
      return { x: -dy / l, y: dx / l };
    };
    return P.map((p, i) => {
      const n1 = i > 0 ? n(P[i - 1], p) : n(p, P[i + 1]),
        n2 = i < P.length - 1 ? n(p, P[i + 1]) : n1,
        k = off / (1 + n1.x * n2.x + n1.y * n2.y || 1);
      return { x: p.x + (n1.x + n2.x) * k, y: p.y + (n1.y + n2.y) * k };
    });
  }
  function pathD(P) {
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
      if (!l1 || !l2) {
        d += ` L${b.x.toFixed(2)},${b.y.toFixed(2)}`;
        continue;
      }
      const p1 = { x: b.x - ((b.x - a.x) / l1) * r, y: b.y - ((b.y - a.y) / l1) * r },
        p2 = { x: b.x + ((c.x - b.x) / l2) * r, y: b.y + ((c.y - b.y) / l2) * r };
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
  /** An arrow label shaped like Mermaid's (g.edgeLabel > g.label > rect + text). */
  function makeLabel(text) {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'edgeLabel fc-level-label');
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

  /** The drawing changed completely: the view box is the new content plus a margin. */
  function fit(svg) {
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
    const M = 10,
      x1 = Math.min(p.x, q.x) - M,
      y1 = Math.min(p.y, q.y) - M,
      w = Math.abs(q.x - p.x) + 2 * M,
      h = Math.abs(q.y - p.y) + 2 * M;
    svg.setAttribute('viewBox', `${x1.toFixed(2)} ${y1.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`);
    svg.setAttribute('width', w.toFixed(2));
    svg.setAttribute('height', h.toFixed(2));
  }

  return { apply: apply_ };
})();
if (typeof module !== 'undefined') module.exports = Levels;
