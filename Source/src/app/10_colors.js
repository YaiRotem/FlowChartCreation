/* ------------------------------ block colours ------------------------------ */
/** Colours per block type: an app default (Settings) that every chart uses unless the chart has its own. */
const Colors = {
  TYPES: ['start', 'step', 'decision', 'end', 'data', 'io', 'sub'],
  HEX: /^#[0-9a-f]{6}$/i,
  PRESETS: {
    soft: {
      start: { fill: '#d1fae5', stroke: '#10b981' },
      step: { fill: '#e0e7ff', stroke: '#6366f1' },
      decision: { fill: '#fef3c7', stroke: '#d97706' },
      end: { fill: '#ffe4e6', stroke: '#f43f5e' },
      data: { fill: '#cffafe', stroke: '#0891b2' },
      io: { fill: '#f3e8ff', stroke: '#9333ea' },
      sub: { fill: '#ede9fe', stroke: '#7c3aed' }
    },
    bold: {
      start: { fill: '#059669', stroke: '#064e3b' },
      step: { fill: '#2563eb', stroke: '#1e3a8a' },
      decision: { fill: '#f59e0b', stroke: '#92400e' },
      end: { fill: '#e11d48', stroke: '#881337' },
      data: { fill: '#0891b2', stroke: '#164e63' },
      io: { fill: '#9333ea', stroke: '#581c87' },
      sub: { fill: '#7c3aed', stroke: '#4c1d95' }
    },
    print: {
      start: { fill: '#ffffff', stroke: '#111827' },
      step: { fill: '#ffffff', stroke: '#111827' },
      decision: { fill: '#f3f4f6', stroke: '#111827' },
      end: { fill: '#ffffff', stroke: '#111827' },
      data: { fill: '#f9fafb', stroke: '#374151' },
      io: { fill: '#ffffff', stroke: '#374151' },
      sub: { fill: '#f3f4f6', stroke: '#111827' }
    }
  },
  clean(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out = {};
    for (const k of this.TYPES) {
      const x = v[k];
      if (!x || typeof x !== 'object') continue;
      const e = {};
      for (const c of ['fill', 'stroke'])
        if (typeof x[c] === 'string' && this.HEX.test(x[c])) e[c] = x[c].toLowerCase();
      if (Object.keys(e).length) out[k] = e;
    }
    return Object.keys(out).length ? out : null;
  },
  /** What a chart is drawn with: its own colour for a type, else the app default, else the theme. */
  effective(d) {
    const own = S.colorPreview && S.colorPreview.doc === d ? S.colorPreview.chart : d.colors,
      app = S.colorPreview && S.colorPreview.doc === d ? S.colorPreview.app : S.settings.blockColors;
    const out = {};
    for (const k of this.TYPES) {
      const v = (own && own[k]) || (app && app[k]);
      if (v) out[k] = v;
    }
    return out;
  },
  textOn(hex) {
    const n = parseInt(hex.slice(1), 16),
      r = n >> 16,
      g = (n >> 8) & 255,
      b = n & 255;
    return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111827' : '#f8fafc';
  },
  /** Mermaid doesn't colour plain SVG text from classDef – set readable text on coloured blocks after drawing. */
  textFix(svgEl) {
    svgEl.querySelectorAll('g.node').forEach(n => {
      if (![...n.classList].some(c => /^fcC/.test(c))) return;
      const sh = n.querySelector('rect, polygon, path, circle, ellipse');
      if (!sh) return;
      const m = getComputedStyle(sh).fill.match(/rgb\((\d+),\s*(\d+),\s*(\d+)/);
      if (!m) return;
      const hex = '#' + [m[1], m[2], m[3]].map(x => (+x).toString(16).padStart(2, '0')).join('');
      n.querySelectorAll('text, tspan').forEach(tx => (tx.style.fill = this.textOn(hex)));
    });
  },
  style(c, width) {
    return [
      c.fill && `fill:${c.fill}`,
      c.stroke && `stroke:${c.stroke}`,
      width && `stroke-width:${width}`,
      c.fill && `color:${this.textOn(c.fill)}`
    ]
      .filter(Boolean)
      .join(',');
  },
  /** Add the colours to generated Mermaid (workflow-text charts): one class per block type. */
  paint(code, d) {
    const eff = this.effective(d);
    if (!code || !Object.keys(eff).length) return code;
    const lines = code.split('\n'),
      special = new Set(),
      byType = { start: [], end: [], step: [], decision: [], data: [], io: [], sub: [] };
    const BR = [
      ['[[', 'sub'],
      ['[(', 'data'],
      ['[/', 'io'],
      ['([', null],
      ['{', 'decision'],
      ['[', 'step']
    ];
    for (const l of lines) {
      const m = l.match(/^\s*class\s+(\S+)\s+fc(Start|End|Sub)\s*$/);
      if (m)
        m[1].split(',').forEach(id => {
          special.add(id);
          byType[m[2].toLowerCase()].push(id);
        });
    }
    for (const l of lines) {
      const m = l.match(/^\s*([A-Za-z0-9_-]+)(\[\[|\[\(|\[\/|\(\[|\{|\[)"/);
      if (!m || /^(subgraph|class|classDef|end)$/.test(m[1])) continue;
      const tp = (BR.find(b => b[0] === m[2]) || [])[1];
      if (tp && !(tp === 'sub' && special.has(m[1])) && byType[tp]) byType[tp].push(m[1]);
    }
    const out = lines.slice(); // our classes come last, so they win over the built-in start/end/sub-flow styles
    for (const [tp, ids] of Object.entries(byType))
      if (ids.length && eff[tp])
        out.push(
          `    class ${[...new Set(ids)].join(',')} fcC${tp}`,
          `    classDef fcC${tp} ${this.style(eff[tp], tp === 'sub' && ids.some(i => special.has(i)) ? '3px' : '')}`
        );
    return out.join('\n');
  },
  /* ---------- dialog ---------- */
  open() {
    if (!S.doc) return;
    const isSimple = Model.isSimple(S.doc);
    const st = {
      scope: 'chart',
      chart: JSON.parse(JSON.stringify(S.doc.colors || {})),
      app: JSON.parse(JSON.stringify(S.settings.blockColors || {}))
    };
    const doc = S.doc,
      he = S.lang === 'he';
    const preview = () => {
      S.colorPreview = { doc, chart: this.clean(st.chart), app: this.clean(st.app) };
      Model.sync();
      Render.run();
    };
    const shape = (tp, c) => {
      const f = (c && c.fill) || 'none',
        k = (c && c.stroke) || 'currentColor',
        a = `fill="${f}" stroke="${k}" stroke-width="2"`;
      const sh = {
        start: `<rect x="3" y="5" width="42" height="18" rx="9" ${a}/>`,
        end: `<rect x="3" y="5" width="42" height="18" rx="9" ${a}/>`,
        step: `<rect x="3" y="5" width="42" height="18" ${a}/>`,
        decision: `<path d="M24 2 L45 14 L24 26 L3 14 Z" ${a}/>`,
        data: `<path d="M5 8 v12 a19 4 0 0 0 38 0 v-12" ${a}/><ellipse cx="24" cy="8" rx="19" ry="4" ${a}/>`,
        io: `<path d="M10 5 H45 L38 23 H3 Z" ${a}/>`,
        sub: `<rect x="3" y="5" width="42" height="18" ${a}/><path d="M8 5 v18 M40 5 v18" stroke="${k}" stroke-width="2"/>`
      }[tp];
      return `<svg width="48" height="28" viewBox="0 0 48 28" style="color:var(--muted)">${sh}</svg>`;
    };
    const DEF = this.PRESETS.soft;
    const body = w => {
      const set = st[st.scope];
      w.querySelector('#colRows').innerHTML = this.TYPES.map(tp => {
        const c = set[tp],
          inh = st.scope === 'chart' && !c && st.app[tp];
        return `<tr><td>${shape(tp, c || inh)}</td><td><b>${t('col_' + tp)}</b>${inh ? `<div class="muted" style="font-size:11px">${t('colFromApp')}</div>` : !c ? `<div class="muted" style="font-size:11px">${t('colTheme')}</div>` : ''}</td>
          <td><input type="color" data-t="${tp}" data-c="fill" value="${(c && c.fill) || (inh && inh.fill) || DEF[tp].fill}" title="${t('colFill')}"></td>
          <td><input type="color" data-t="${tp}" data-c="stroke" value="${(c && c.stroke) || (inh && inh.stroke) || DEF[tp].stroke}" title="${t('colStroke')}"></td>
          <td>${c ? `<button class="btn sm ghost" data-reset="${tp}" title="${t('colResetOne')}">↺</button>` : ''}</td></tr>`;
      }).join('');
      w.querySelectorAll('input[type=color]').forEach(
        inp =>
          (inp.oninput = () => {
            const tp = inp.dataset.t,
              cur = st[st.scope][tp] || {
                fill: w.querySelector(`input[data-t="${tp}"][data-c=fill]`).value,
                stroke: w.querySelector(`input[data-t="${tp}"][data-c=stroke]`).value
              };
            cur[inp.dataset.c] = inp.value;
            st[st.scope][tp] = cur;
            preview();
            clearTimeout(this._t);
            this._t = setTimeout(() => body(w), 250);
          })
      );
      w.querySelectorAll('[data-reset]').forEach(
        b =>
          (b.onclick = () => {
            delete st[st.scope][b.dataset.reset];
            preview();
            body(w);
          })
      );
      w.querySelectorAll('[name=colScope]').forEach(r => (r.checked = r.value === st.scope));
    };
    UI.dialog({
      title: t('colTitle'),
      size: 'sm',
      html: `${isSimple ? '' : `<p class="note">${t('colMermaidOnly')}</p>`}
        <div class="seg" style="display:flex;gap:14px;margin-bottom:10px;flex-wrap:wrap">
          <label class="chk"><input type="radio" name="colScope" value="chart"> ${t('colScopeChart')}</label>
          <label class="chk"><input type="radio" name="colScope" value="app"> ${t('colScopeApp')}</label></div>
        <table class="coltab"><thead><tr><th></th><th></th><th>${t('colFill')}</th><th>${t('colStroke')}</th><th></th></tr></thead><tbody id="colRows"></tbody></table>
        <div style="display:flex;gap:6px;align-items:center;margin-top:10px;flex-wrap:wrap"><span class="muted">${t('colPresets')}</span>
          ${Object.keys(this.PRESETS)
            .map(k => `<button class="btn sm" data-preset="${k}">${t('colPreset_' + k)}</button>`)
            .join('')}
          <button class="btn sm ghost" data-preset="">${t('colPreset_none')}</button></div>
        <p class="muted" style="font-size:11.5px;margin:10px 0 0">${t('colNote')}</p>`,
      buttons: [
        { label: t('cancel'), value: false },
        { label: t('save'), value: true, primary: true }
      ],
      onOpen: w => {
        // keep the diagram visible beside the dialog, so the colours can be judged while choosing
        const ov = w.closest('.overlay') || w;
        ov.style.backdropFilter = 'none';
        ov.style.background = 'rgba(0,0,0,.12)';
        ov.style.justifyContent = 'flex-start';
        ov.style.paddingInline = '20px';
        body(w);
        w.querySelectorAll('[name=colScope]').forEach(
          r =>
            (r.onchange = () => {
              st.scope = r.value;
              body(w);
            })
        );
        w.querySelectorAll('[data-preset]').forEach(
          b =>
            (b.onclick = () => {
              st[st.scope] = b.dataset.preset ? JSON.parse(JSON.stringify(this.PRESETS[b.dataset.preset])) : {};
              preview();
              body(w);
            })
        );
      }
    }).then(ok => {
      S.colorPreview = null;
      if (ok) {
        doc.colors = this.clean(st.chart);
        App.setSetting('blockColors', this.clean(st.app));
        App.saveNow(true);
        if (window.Live && Live.on) Live.metaChanged();
        UI.toast(t('colSaved'), 'ok');
      }
      Model.sync();
      Render.run();
    });
  }
};
