/* ---------------------------- export ---------------------------- */
const Export = {
  currentSvg() {
    const svg = $('diagramOutput').querySelector('svg');
    if (!svg || !S.natural) throw new Error(t('exportNone'));
    Model.sync();
    if (S.lastRenderedCode !== S.doc.code) throw new Error(t('exportStale'));
    if (!S.lastRenderOk) throw new Error(Model.isSimple(S.doc) ? t('exportIssues') : t('exportStale'));
    return svg;
  },
  /** Build a standalone SVG string at natural size with padding + optional background. */
  buildSvg(svgEl, bgKey, pad = 24) {
    const vb = svgEl.viewBox.baseVal;
    const x = vb.x - pad,
      y = vb.y - pad,
      w = vb.width + pad * 2,
      h = vb.height + pad * 2;
    const c = svgEl.cloneNode(true);
    c.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
    c.setAttribute('width', w);
    c.setAttribute('height', h);
    c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    c.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    c.removeAttribute('style');
    const bg = BG_COLOR[bgKey];
    if (bg) {
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('x', x);
      r.setAttribute('y', y);
      r.setAttribute('width', w);
      r.setAttribute('height', h);
      r.setAttribute('fill', bg);
      c.insertBefore(r, c.firstChild);
    }
    return { xml: '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(c), w, h };
  },
  loadImage(src) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('SVG → image conversion failed'));
      img.src = src;
    });
  },
  /** Rasterize at requested scale (auto-reduced to browser limits), verify not blank. */
  async rasterize(svgEl, { scale = 3, bgKey = 'dark', title = null, forceBg = null } = {}) {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const { xml, w, h } = this.buildSvg(svgEl, 'transparent');
    let tw = 0;
    if (title) {
      const mc = document.createElement('canvas').getContext('2d');
      mc.font = `600 20px ${FONT_STACK}`;
      tw = mc.measureText(title.name).width;
      mc.font = `12px ${FONT_STACK}`;
      tw += mc.measureText(title.date).width + 80;
    }
    const titleH = title ? 56 : 0,
      W = Math.max(w, Math.ceil(tw)),
      H = h + titleH,
      ox = (W - w) / 2;
    let s = scale;
    while (s > 0.5 && (W * s > LIMITS.maxDim || H * s > LIMITS.maxDim || W * H * s * s > LIMITS.maxArea)) s *= 0.9;
    s = Math.round(s * 100) / 100;
    const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
    for (let attempt = 1; ; attempt++) {
      try {
        return await this._draw(src, { W, H, w, h, s, ox, titleH, title, bgKey, forceBg, scale });
      } catch (e) {
        if (attempt >= 3) throw e;
        console.warn('rasterize attempt ' + attempt + ' failed, retrying:', e);
        await new Promise(r => requestAnimationFrame(() => setTimeout(r, 80 * attempt)));
      }
    }
  },
  async _draw(src, { W, H, w, h, s, ox, titleH, title, bgKey, forceBg, scale }) {
    const img = await this.loadImage(src);
    if (img.decode) {
      try {
        await img.decode();
      } catch {}
    } // Chrome can otherwise draw an SVG picture before it is fully ready → blank
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(W * s);
    cv.height = Math.ceil(H * s);
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('Canvas not available');
    ctx.scale(s, s);
    const bg = forceBg || BG_COLOR[bgKey];
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
    }
    if (title) {
      const dark = (bg || '#ffffff').toLowerCase() !== '#ffffff';
      const rtl = HEB_RE.test(title.name);
      ctx.direction = rtl ? 'rtl' : 'ltr';
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = dark ? '#f1f5f9' : '#0f172a';
      ctx.font = `600 20px ${FONT_STACK}`;
      ctx.fillText(title.name, rtl ? W - 24 : 24, 36);
      ctx.fillStyle = dark ? '#94a3b8' : '#64748b';
      ctx.font = `12px ${FONT_STACK}`;
      ctx.textAlign = 'end';
      ctx.fillText(title.date, rtl ? 24 : W - 24, 36);
    }
    ctx.drawImage(img, ox, titleH, w, h);
    // verification: canvas readable (not tainted) and not blank
    const probe = document.createElement('canvas');
    probe.width = 64;
    probe.height = 64;
    const pc = probe.getContext('2d');
    pc.drawImage(cv, 0, Math.round(titleH * s), cv.width, cv.height - Math.round(titleH * s), 0, 0, 64, 64);
    const data = pc.getImageData(0, 0, 64, 64).data; // throws if tainted
    let first = null,
      diff = 0;
    for (let i = 0; i < data.length; i += 4) {
      const px = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2] | (data[i + 3] << 24);
      if (first === null) first = px;
      else if (
        Math.abs(data[i] - ((first >> 16) & 255)) +
          Math.abs(data[i + 1] - ((first >> 8) & 255)) +
          Math.abs(data[i + 2] - (first & 255)) +
          Math.abs(data[i + 3] - ((first >>> 24) & 255)) >
        24
      )
        diff++;
    }
    if (diff < 4) throw new Error(t('exportBlank'));
    return { canvas: cv, W, H, scale: s, reduced: s < scale };
  },
  async toBlob(canvas, type = 'image/png') {
    const b = await new Promise(r => canvas.toBlob(r, type));
    if (!b || !b.size) throw new Error('Empty image');
    const sig = new Uint8Array(await b.slice(0, 8).arrayBuffer());
    if (type === 'image/png' && !(sig[0] === 0x89 && sig[1] === 0x50 && sig[2] === 0x4e && sig[3] === 0x47))
      throw new Error('Invalid PNG signature');
    return b;
  },
  titleInfo() {
    return S.settings.includeTitle
      ? { name: S.doc.name, date: new Date().toLocaleString(S.lang === 'he' ? 'he-IL' : 'en-GB') }
      : null;
  },
  KINDS: {
    png: { ext: '.png', mime: 'image/png', desc: 'PNG image' },
    pdf: { ext: '.pdf', mime: 'application/pdf', desc: 'PDF document' },
    svg: { ext: '.svg', mime: 'image/svg+xml', desc: 'SVG image' },
    mmd: { ext: '.mmd', mime: 'text/plain', desc: 'Mermaid code' }
  },
  /** Validate first (before asking for a name), then Save As, then build → write → verify. */
  busy: false,
  async run(kind, build) {
    UI.closeMenus();
    if (this.busy) {
      UI.toast(t('exportBusy'), 'warn', 2500);
      return null;
    } // a second click while exporting would race the first
    let svg = null;
    Model.sync();
    if (kind !== 'mmd') {
      try {
        svg = this.currentSvg().cloneNode(true);
      } catch (e) {
        UI.toast(e.message, 'err', 6000);
        return null;
      }
    } // a copy: a re-render meanwhile can't touch it
    const k = this.KINDS[kind];
    let note = null;
    this.busy = true;
    try {
      const res = await Files.saveAs({
        title: t('exportAsTitle', { k: kind.toUpperCase() }),
        suggested: S.doc.name,
        ...k,
        place: SaveDir.keyFor(S.doc),
        build: async () => {
          UI.toast(t('exporting'), 'ok', 1500);
          const o = await build(svg);
          note = o.note || null;
          return o.blob;
        }
      });
      if (!res) return null;
      if (note) UI.toast(note, 'warn', 6000);
      else Files.savedToast(res);
      return res;
    } catch (e) {
      console.error('export failed:', e);
      UI.toast(
        [t('exportStale'), t('exportNone'), t('exportBlank'), t('exportIssues')].includes(e.message)
          ? e.message
          : t('exportFail', { e: e.message || e }),
        'err',
        8000
      );
      return null;
    } finally {
      this.busy = false;
    }
  },
  /* ---------- sub-flows in exports: as shown / everything expanded / one page per sub-flow ---------- */
  subMode() {
    return (Model.isSimple(S.doc) && S.compiled && S.compiled.doc && (S.compiled.blocks || []).length) ||
      (S.viewPath || []).length
      ? S.settings.subExport
      : 'shown';
  },
  viewOf(d, path, expandAll) {
    const res = Subs.docResult(d);
    if (!res.ok) throw new Error(t('exportIssues'));
    const opts = { dir: d.dir, rtl: Model.isRtl(d), stepsWord: Subs.stepsWord(), notes: d.showNotes !== false },
      doc = { ...res, opts };
    let exp = [],
      v = Simple.view(d.src || '', doc, path, exp);
    for (let i = 0; expandAll && i < 40; i++) {
      // open every local sub-flow, level by level
      const more = Object.entries(v.blockMap)
        .filter(([id, b]) => b.linked && !b.shared && !b.expanded)
        .map(([id]) => id);
      if (!more.length) break;
      exp = [...exp, ...more];
      v = Simple.view(d.src || '', doc, path, exp);
    }
    if (v.layoutCode) v.layoutCode = Colors.paint(v.layoutCode, d);
    return { ...v, res };
  },
  async svgOf(d, path, expandAll) {
    const v = this.viewOf(d, path, expandAll);
    return { el: await Tests.renderInto(v.code, d.theme, v), v };
  },
  /** Every page of a multi-page export: the chart, each local sub-flow, then each shared one (printed once, with "used in"). */
  async pages() {
    const out = [],
      usedIn = {},
      d0 = S.doc;
    const note = (key, where) => {
      (usedIn[key] = usedIn[key] || new Set()).add(where);
    };
    const add = async (d, path, crumb, key) => {
      const { el, v } = await this.svgOf(d, path, false);
      Object.values(v.blockMap).forEach(b => note((b.shared ? '@' : d.id + ':') + Subs.key(b.name), crumb));
      out.push({ el, crumb, key });
      return v;
    };
    const doDoc = async (d, crumbBase) => {
      const v = await add(d, [], crumbBase, null);
      for (const sec of v.res.sectionList)
        await add(d, [sec.name], crumbBase + ' › ' + sec.name, d.id + ':' + Subs.key(sec.name));
      return v.res;
    };
    const res0 = await doDoc(d0, d0.name);
    const seen = new Set([d0.id]),
      queue = [...res0.uses.shared.map(nm => [nm, d0])];
    while (queue.length && out.length < 60) {
      const [nm, from] = queue.shift();
      let x = null;
      const id = Subs.resolveLocal(nm, from);
      if (id) x = Docs.load(id);
      if (!x && S.server) {
        const sid =
          ((from.subLinks || {})[Subs.key(nm)] || {}).sid ||
          ((S.subCheck && S.subCheck.shared && S.subCheck.shared[nm]) || {}).id;
        if (sid)
          try {
            const sd = await Net.get(sid);
            x = Model.normalize({
              id: 'srv-' + sid,
              name: sd.name,
              src: sd.src,
              mode: sd.mode,
              dir: sd.dir,
              textDir: sd.textDir,
              colors: sd.colors,
              showNotes: d0.showNotes,
              sectionText: d0.sectionText,
              theme: d0.theme,
              bg: d0.bg
            });
          } catch {}
      }
      if (!x || seen.has(x.id) || !Model.isSimple(x)) continue;
      seen.add(x.id);
      const r = await doDoc(x, '@' + x.name);
      out[out.findIndex(p => p.crumb === '@' + x.name)].key = '@' + Subs.key(nm);
      r.uses.shared.forEach(n2 => queue.push([n2, x]));
    }
    out.forEach(p => {
      if (p.key && usedIn[p.key]) p.usedIn = [...usedIn[p.key]];
    });
    return out;
  },
  async multiPdf(bgKey, scale) {
    const { jsPDF } = window.jspdf,
      pages = await this.pages();
    let pdf = null,
      reduced = false;
    for (const pg of pages) {
      const title = {
        name: pg.crumb,
        date: pg.usedIn
          ? t('subUsedIn', { x: pg.usedIn.join(', ') })
          : new Date().toLocaleDateString(S.lang === 'he' ? 'he-IL' : 'en-GB')
      };
      const r = await this.rasterize(pg.el, { scale, bgKey, title, forceBg: BG_COLOR[bgKey] || '#ffffff' });
      reduced = reduced || r.reduced;
      const o = r.W > r.H ? 'l' : 'p';
      if (!pdf) pdf = new jsPDF({ orientation: o, unit: 'pt', format: 'a4', compress: true });
      else pdf.addPage('a4', o);
      const pw = pdf.internal.pageSize.getWidth(),
        ph = pdf.internal.pageSize.getHeight(),
        m = 28,
        wPt = r.W * 0.75,
        hPt = r.H * 0.75;
      const k = Math.min((pw - 2 * m) / wPt, (ph - 2 * m) / hPt, 1.4);
      pdf.addImage(r.canvas, 'PNG', (pw - wPt * k) / 2, m, wPt * k, hPt * k, undefined, 'FAST');
      pdf.setFontSize(8);
      pdf.setTextColor(120);
      pdf.text(`${pdf.internal.getNumberOfPages()} / ${pages.length}`, pw - m, ph - 10, { align: 'right' });
    }
    pdf.setProperties({ creator: 'FlowChartCreation ' + APP_VERSION });
    const blob = pdf.output('blob');
    const head = new TextDecoder().decode(new Uint8Array(await blob.slice(0, 5).arrayBuffer()));
    if (head !== '%PDF-' || blob.size < 500) throw new Error('Invalid PDF output');
    return { blob, pages: pages.length, reduced };
  },
  /** The picture to export, following the "Sub-flows" option. */
  async exportSvg(svg) {
    const m = this.subMode();
    if (m === 'shown') return svg;
    return (await this.svgOf(S.doc, S.viewPath || [], true)).el;
  },
  png() {
    return this.run('png', async svg0 => {
      const svg = await this.exportSvg(svg0);
      const r = await this.rasterize(svg, { scale: S.settings.exportScale, bgKey: S.doc.bg, title: this.titleInfo() });
      return { blob: await this.toBlob(r.canvas), note: r.reduced ? t('exportReduced', { s: r.scale }) : null };
    });
  },
  async buildPdf(svg, mode, scale, bgKey, title) {
    const { jsPDF } = window.jspdf;
    const r = await this.rasterize(svg, { scale, bgKey, title, forceBg: BG_COLOR[bgKey] || '#ffffff' });
    const pxToPt = 0.75,
      wPt = r.W * pxToPt,
      hPt = r.H * pxToPt,
      landscape = r.W > r.H;
    let pdf;
    if (mode === 'fit') {
      const fw = Math.min(wPt, 14400),
        fh = Math.min(hPt, 14400),
        k = Math.min(fw / wPt, fh / hPt);
      pdf = new jsPDF({ orientation: landscape ? 'l' : 'p', unit: 'pt', format: [wPt * k, hPt * k], compress: true });
      pdf.addImage(r.canvas, 'PNG', 0, 0, wPt * k, hPt * k, undefined, 'FAST');
    } else if (mode === 'a4' || mode === 'a3') {
      pdf = new jsPDF({ orientation: landscape ? 'l' : 'p', unit: 'pt', format: mode, compress: true });
      const pw = pdf.internal.pageSize.getWidth(),
        ph = pdf.internal.pageSize.getHeight(),
        m = 28;
      const k = Math.min((pw - 2 * m) / wPt, (ph - 2 * m) / hPt);
      pdf.addImage(r.canvas, 'PNG', (pw - wPt * k) / 2, (ph - hPt * k) / 2, wPt * k, hPt * k, undefined, 'FAST');
    } else {
      // a4tiles: real size (1 CSS px = 0.75pt), split across pages with small overlap
      pdf = new jsPDF({ orientation: landscape ? 'l' : 'p', unit: 'pt', format: 'a4', compress: true });
      const pw = pdf.internal.pageSize.getWidth(),
        ph = pdf.internal.pageSize.getHeight(),
        m = 24,
        ov = 18;
      const cw = pw - 2 * m,
        ch = ph - 2 * m,
        stepX = cw - ov,
        stepY = ch - ov;
      const cols = Math.max(1, Math.ceil((wPt - ov) / stepX)),
        rows = Math.max(1, Math.ceil((hPt - ov) / stepY));
      const ptToCanvas = r.canvas.width / wPt;
      let first = true;
      for (let ry = 0; ry < rows; ry++)
        for (let cx = 0; cx < cols; cx++) {
          const sx = cx * stepX,
            sy = ry * stepY,
            sw = Math.min(cw, wPt - sx),
            sh = Math.min(ch, hPt - sy);
          if (sw <= 0 || sh <= 0) continue;
          const tile = document.createElement('canvas');
          tile.width = Math.ceil(sw * ptToCanvas);
          tile.height = Math.ceil(sh * ptToCanvas);
          tile
            .getContext('2d')
            .drawImage(
              r.canvas,
              sx * ptToCanvas,
              sy * ptToCanvas,
              tile.width,
              tile.height,
              0,
              0,
              tile.width,
              tile.height
            );
          if (!first) pdf.addPage('a4', landscape ? 'l' : 'p');
          first = false;
          pdf.addImage(tile, 'PNG', m, m, sw, sh, undefined, 'FAST');
          pdf.setFontSize(8);
          pdf.setTextColor(120);
          pdf.text(`${ry + 1}-${cx + 1}  (${rows}x${cols})`, pw - m, ph - 10, { align: 'right' });
        }
    }
    if (/^[\x20-\x7e]*$/.test(S.doc.name)) pdf.setProperties({ title: S.doc.name });
    pdf.setProperties({ creator: 'FlowChartCreation ' + APP_VERSION });
    const blob = pdf.output('blob');
    const head = new TextDecoder().decode(new Uint8Array(await blob.slice(0, 5).arrayBuffer()));
    if (head !== '%PDF-' || blob.size < 500) throw new Error('Invalid PDF output');
    return { blob, r };
  },
  pdf() {
    return this.run('pdf', async svg0 => {
      if (this.subMode() === 'pages') {
        const o = await this.multiPdf(S.doc.bg, Math.min(S.settings.exportScale, 3));
        return { blob: o.blob, note: o.reduced ? t('exportReduced', { s: '' }) : null };
      }
      const svg = await this.exportSvg(svg0);
      const { blob, r } = await this.buildPdf(
        svg,
        S.settings.pdfMode,
        S.settings.exportScale,
        S.doc.bg,
        this.titleInfo()
      );
      return { blob, note: r.reduced ? t('exportReduced', { s: r.scale }) : null };
    });
  },
  svg() {
    return this.run('svg', async svg0 => {
      const svg = await this.exportSvg(svg0);
      const { xml } = this.buildSvg(svg, S.doc.bg);
      return { blob: new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }) };
    });
  },
  mmd() {
    return this.run('mmd', async () => ({
      blob: new Blob(['\uFEFF' + (Model.isSimple(S.doc) ? Colors.paint(S.doc.code, S.doc) : S.doc.code)], {
        type: 'text/plain;charset=utf-8'
      })
    }));
  }
};

/* ----------------------------- save folders ---------------------------- */
/**
 * Each chart remembers its own folder: where it was last saved (any format) or the file it was opened from.
 * The Save window starts there; saving somewhere else makes that the chart's folder from then on.
 * A chart that was never saved starts in Documents. Kept in IndexedDB (the only place a browser can keep a folder),
 * so it stays after the browser is closed.
 */
const SaveDir = {
  DEFAULT: 'documents',
  mem: new Map(),
  keyFor(d) {
    return d && d.id ? 'doc:' + d.id : 'none';
  },
  // Safety latch: if reading a stored folder ever crashed this tab, the mark survives the crash and stored folders
  // are not read again (folders are then remembered only while the page stays open).
  LATCH: 'fccSaveDirReading',
  usable() {
    try {
      return localStorage.getItem('fccSaveDirOff') !== '1';
    } catch {
      return false;
    }
  },
  load() {
    try {
      if (localStorage.getItem(this.LATCH)) {
        localStorage.removeItem(this.LATCH);
        localStorage.setItem('fccSaveDirOff', '1');
      }
    } catch {}
  },
  db() {
    return new Promise((res, rej) => {
      try {
        const r = indexedDB.open('flowchartcreation-files', 2);
        r.onupgradeneeded = () => {
          if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv');
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      } catch (e) {
        rej(e);
      }
    });
  },
  /** The remembered folder (a file handle in it) for a chart, or null. */
  async get(key) {
    if (this.mem.has(key)) return this.mem.get(key);
    if (!this.usable() || key === 'none') return null;
    try {
      const db = await this.db();
      localStorage.setItem(this.LATCH, '1');
      const h = await new Promise(res => {
        const q = db.transaction('kv').objectStore('kv').get(key);
        q.onsuccess = () => res(q.result || null);
        q.onerror = () => res(null);
      });
      localStorage.removeItem(this.LATCH);
      if (h) this.mem.set(key, h);
      return h;
    } catch {
      try {
        localStorage.removeItem(this.LATCH);
      } catch {}
      return null;
    }
  },
  async remember(key, handle) {
    if (!handle || key === 'none') return;
    this.mem.set(key, handle);
    if (!this.usable()) return;
    try {
      const db = await this.db();
      db.transaction('kv', 'readwrite').objectStore('kv').put(handle, key);
    } catch {}
  },
  forget(key) {
    this.mem.delete(key);
    this.db()
      .then(db => db.transaction('kv', 'readwrite').objectStore('kv').delete(key))
      .catch(() => {});
  }
};

/* ----------------------------- files ---------------------------- */
const Files = {
  download(blob, name) {
    const url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
  docPayload(d) {
    return {
      id: d.id,
      name: d.name,
      mode: d.mode || 'mermaid',
      src: d.mode === 'simple' ? d.src : undefined,
      dir: d.dir,
      textDir: d.textDir,
      code: d.code,
      theme: d.theme,
      bg: d.bg,
      colors: d.colors || undefined,
      showNotes: d.showNotes === false ? false : undefined,
      sectionText: d.sectionText && d.sectionText !== 'inside' ? d.sectionText : undefined,
      created: d.created,
      updated: d.updated,
      subLinks: d.subLinks,
      depthLimit: d.depthLimit,
      rev: d.rev,
      ...(S.owner ? { author: d.author, folder: d.folder || '', shared: !!d.sharedId } : {})
    };
  },
  /** Shared sub-flows from this browser's library that a chart uses (directly or deeper) – bundled with Save as. */
  linkedDocs(d, seen = new Set([d.id])) {
    const out = [];
    for (const nm of Subs.refs(d)) {
      const id = Subs.resolveLocal(nm, d);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const x = Docs.load(id);
      if (x) {
        out.push(x);
        out.push(...this.linkedDocs(x, seen));
      }
    }
    return out;
  },
  /**
   * Save As: the native "Save as" window (choose folder + name) where the browser supports it (Chrome / Edge),
   * otherwise an in-app file-name dialog followed by a normal download. Returns {name, renameTo} or null if cancelled.
   * The content is built and checked first: the native window creates the (empty) file by itself, so nothing may fail after it.
   * `verified` in the result is true only when the file was written and read back; a download cannot be checked.
   */
  async saveAs({ title, suggested, ext, mime, desc, build, allowRename = false, place = 'none' }) {
    const base = Util.safeFileName(suggested),
      stripExt = n =>
        String(n)
          .trim()
          .replace(new RegExp(ext.replace('.', '\\.') + '$', 'i'), '');
    const canPick =
      typeof window.showSaveFilePicker === 'function' &&
      window.isSecureContext &&
      window.self === window.top &&
      !this.noPicker;
    let handle = null,
      name = null,
      renameTo = null,
      blob = null;
    // Build FIRST, so a failed build never leaves an empty file on disk. (A chosen name that differs is built in later.)
    blob = await this.buildChecked(build);
    if (canPick) {
      const opts = startIn => ({
        suggestedName: base + ext,
        types: [{ description: desc, accept: { [mime]: [ext] } }],
        startIn
      });
      // start in the folder of the last save (this browser session), else the default folder; a folder that no longer opens → default
      // start in this chart's folder (where it was last saved or opened from), else Documents; a folder that no longer opens → Documents
      const startAt = (await SaveDir.get(place)) || SaveDir.DEFAULT;
      const pick = async () => {
        try {
          return await window.showSaveFilePicker(opts(startAt));
        } catch (e) {
          if (
            (e && (e.name === 'AbortError' || e.name === 'SecurityError' || e.name === 'NotAllowedError')) ||
            startAt === SaveDir.DEFAULT
          )
            throw e;
          SaveDir.forget(place);
          return await window.showSaveFilePicker(opts(SaveDir.DEFAULT));
        }
      };
      try {
        handle = await pick();
      } catch (e) {
        if (e && e.name === 'AbortError') return null;
        handle = null;
        // Building took longer than the browser's few-second "user click" window: ask for one more click, then open the picker
        if (blob && e && (e.name === 'SecurityError' || e.name === 'NotAllowedError')) {
          const go = await UI.dialog({
            title,
            html: `<p>${t('exportReadyBody')}</p>`,
            buttons: [
              { label: t('cancel'), value: false },
              { label: t('exportReadySave'), primary: true, value: true }
            ]
          });
          if (!go) return null;
          try {
            handle = await pick();
          } catch (e2) {
            if (e2 && e2.name === 'AbortError') return null;
            handle = null;
          }
        }
      }
      if (handle) name = handle.name;
    }
    if (!handle) {
      const res = await UI.dialog({
        title,
        html: `<div class="field"><label>${t('fileNameLbl')}</label>
          <div style="display:flex;gap:6px;align-items:center;direction:ltr"><input class="inp" id="dlgInput" maxlength="80" value="${Util.esc(base)}" style="flex:1;unicode-bidi:plaintext;text-align:start"><code style="color:var(--muted)">${ext}</code></div></div>
          ${allowRename ? `<label class="chk"><input type="checkbox" id="dlgRename" checked><span>${t('renameToo')}</span></label>` : ''}`,
        buttons: [
          { label: t('cancel'), value: null },
          {
            label: t('save'),
            primary: true,
            value: w => ({ n: w.querySelector('#dlgInput').value, r: !!(w.querySelector('#dlgRename') || {}).checked })
          }
        ]
      });
      if (!res) return null;
      const raw = stripExt(res.n),
        nv = Valid.name(raw);
      if (!nv.ok) {
        UI.toast(nv.msg, 'err', 5000);
        return this.saveAs({ title, suggested: raw || suggested, ext, mime, desc, build, allowRename });
      }
      name = nv.value + ext;
      if (res.r) renameTo = nv.value;
    } else if (allowRename) renameTo = stripExt(name);
    if (renameTo) {
      try {
        blob = await this.buildChecked(build, renameTo);
      } catch (e) {
        if (handle) await this.removeEmpty(handle);
        throw e;
      }
    }
    if (handle) {
      UI.toast(t('savingFile'), 'ok', this.WRITE_MS);
      const w = await this.writeHandle(handle, blob);
      if (!w.ok) {
        // the chosen place refused the file or never answered (locked by another program, antivirus, cloud sync …)
        console.warn('FlowChartCreation: writing to the chosen file failed:', w.error);
        const gone = await this.removeEmpty(handle);
        const reason = w.timeout
          ? t('saveTimeout', { n: this.WRITE_MS / 1000 })
          : String((w.error && (w.error.message || w.error.name)) || w.error);
        $('toast').className = '';
        const go = await UI.dialog({
          title: t('saveFailTitle'),
          html: `<p style="margin-top:0">${Util.esc(t('saveFailBody', { f: name }))}</p><p class="note">${Util.esc(reason)}</p>${gone === false ? `<p>${Util.esc(t('saveFailEmpty', { f: name }))}</p>` : ''}`,
          buttons: [
            { label: t('close'), value: false },
            { label: t('saveFailDownload'), value: true, primary: true }
          ]
        });
        if (!go) return null;
        this.download(blob, name);
        return { name, renameTo, fallback: reason, verified: false };
      }
      SaveDir.remember(place, handle); // this chart's Save window opens in this folder from now on
      return { name, renameTo, verified: true };
    }
    this.download(blob, name);
    return { name, renameTo, verified: false };
  },
  /** After saving: "Saved and verified" only for a file that was read back; a download is only "downloaded". */
  savedToast(res) {
    if (res.verified) UI.toast(t('fileSavedVerified', { f: res.name }), 'ok', 3500);
    else UI.toast(t('fileDownloaded', { f: res.name }), res.fallback ? 'warn' : 'ok', 6000);
  },
  WRITE_MS: 20000,
  /** Resolve p within ms, or throw a "timeout" error. */
  within(p, ms) {
    let tm;
    const late = new Promise((_, rej) => {
      tm = setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), Math.max(0, ms));
    });
    return Promise.race([p, late]).finally(() => clearTimeout(tm));
  },
  /** The Save window creates the file before anything is written: take an empty one away again. false = it is still there. */
  async removeEmpty(handle) {
    try {
      const f = await this.within(handle.getFile(), 2000);
      if (f.size) return null; // something is in it (an older file that was kept): not ours to delete
      if (typeof handle.remove !== 'function') return false;
      await this.within(handle.remove(), 2000);
      return true;
    } catch {
      return false;
    }
  },
  /** Run a build; a passing glitch (image decode, timing) gets two more tries. The result must be a non-empty Blob. */
  async buildChecked(build, arg) {
    const FINAL = new Set([t('exportStale'), t('exportNone'), t('exportIssues')]);
    let last = null;
    for (let i = 0; i < 3; i++) {
      try {
        const b = await build(arg);
        if (!b || !b.size) throw new Error('empty file');
        return b;
      } catch (e) {
        last = e;
        if (FINAL.has(e && e.message)) throw e;
        console.warn('export build attempt ' + (i + 1) + ' failed:', e);
        await new Promise(r => setTimeout(r, 120 * (i + 1)));
      }
    }
    throw last;
  },
  /** Write through a file handle and read it back, with retries (another program may hold the new file for a moment); gives up after WRITE_MS. */
  async writeHandle(handle, blob) {
    let error = null;
    const end = performance.now() + this.WRITE_MS,
      step = p => this.within(p, end - performance.now());
    const same = async f => {
      if (f.size !== blob.size) return false;
      const [a, b] = (await step(Promise.all([f.arrayBuffer(), blob.arrayBuffer()]))).map(x => new Uint8Array(x));
      return a.every((v, i) => v === b[i]);
    };
    for (let i = 0; i < 4; i++) {
      let w = null;
      try {
        w = await step(handle.createWritable({ keepExistingData: false }));
        await step(w.write(blob));
        await step(w.close());
        w = null;
        for (let v = 0; v < 6; v++) {
          // the saved content can show a moment late on some disks / synced folders
          if (await same(await step(handle.getFile()))) return { ok: true };
          await Util.sleep(150);
        }
        throw new Error('verification failed: the written file differs');
      } catch (e) {
        error = e;
        console.warn('write attempt ' + (i + 1) + ' failed:', e);
        if (w) Promise.resolve(w.abort && w.abort()).catch(() => {}); // not awaited: it may hang as well
        if (e && e.name === 'TimeoutError') return { ok: false, error, timeout: true };
        await Util.sleep(300 * (i + 1));
      }
    }
    return { ok: false, error };
  },
  /** Save the current diagram as a .flowchart file; the chosen file name becomes the diagram name (optional in the in-app dialog). */
  async saveProject() {
    if (S.review) return null;
    App.saveNow(true);
    const len = Model.editorText(S.doc).length;
    if (len > LIMITS.codeChars) {
      await UI.dialog({
        title: t('saveFailTitle'),
        html: `<p style="margin:0">${Util.esc(t('saveTooLong', { k: len.toLocaleString('en'), n: LIMITS.codeChars.toLocaleString('en') }))}</p>`,
        buttons: [{ label: t('close'), value: null, primary: true }]
      });
      return null;
    }
    const res = await this.saveAs({
      title: t('saveAsTitle'),
      suggested: S.doc.name,
      ext: '.flowchart',
      mime: 'text/plain',
      desc: 'FlowChartCreation diagram',
      allowRename: true,
      place: SaveDir.keyFor(S.doc),
      build: async renameTo => {
        if (renameTo) {
          const nv = Valid.name(renameTo);
          if (nv.ok && nv.value !== S.doc.name) {
            S.doc.name = nv.value;
            $('docName').value = nv.value;
            document.title = nv.value + ' – FlowChartCreation';
            App.saveNow(true);
          }
        }
        return new Blob([ChartFile.build(S.doc, this.linkedDocs(S.doc))], { type: 'text/plain;charset=utf-8' });
      }
    }).catch(e => {
      UI.toast(t('saveFail', { e: e.message || e }), 'err', 8000);
      return null;
    });
    if (res) this.savedToast(res);
    return res;
  },
  async backupAll() {
    App.saveNow(true);
    const docs = Docs.index()
      .map(i => Docs.load(i.id))
      .filter(Boolean)
      .map(d => this.docPayload(d));
    const res = await this.saveAs({
      title: t('backupAll'),
      suggested: 'FlowChartCreation_backup_' + Util.stamp(),
      ext: '.json',
      mime: 'application/json',
      desc: 'FlowChartCreation backup',
      place: 'backup',
      build: async () =>
        new Blob(
          [
            JSON.stringify(
              {
                app: 'FlowChartCreation',
                format: 2,
                kind: 'library',
                appVersion: APP_VERSION,
                savedAt: new Date().toISOString(),
                docs
              },
              null,
              2
            )
          ],
          { type: 'application/json;charset=utf-8' }
        )
    }).catch(e => {
      UI.toast(t('saveFail', { e: e.message || e }), 'err', 8000);
      return null;
    });
    if (res) this.savedToast(res);
  },
  readFile(file) {
    return new Promise((res, rej) => {
      if (file.size > LIMITS.projectBytes) return rej(new Error(t('errFileTooBig')));
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(r.error || new Error('read error'));
      r.readAsText(file, 'utf-8');
    });
  },
  async openFile(file, handle = null) {
    try {
      const text = await this.readFile(file);
      const v = Valid.projectText(text, file.name);
      if (!v.ok) throw new Error(v.msg);
      App.saveNow();
      if (S.owner && v.isLibrary) {
        await Owner.importDocs(v.docs);
        return;
      }
      let lastDoc = null,
        mainDoc = null;
      for (const d of v.docs) {
        const existing = d.id && Docs.load(d.id);
        if (d._sub && existing) continue; // a bundled sub-flow you already have: keep yours (links point to the same id)
        const sameText = existing && (Model.isSimple(d) ? existing.src === d.src : existing.code === d.code);
        if (sameText && existing.name === d.name) {
          lastDoc = existing;
          if (!mainDoc) mainDoc = existing;
          continue;
        }
        const nd = {
          id: (existing && !d._sub) || !d.id ? Util.newId() : d.id,
          name: d.name,
          code: d.code,
          src: d.src,
          mode: d.mode,
          dir: d.dir,
          textDir: d.textDir,
          theme: d.theme,
          bg: d.bg,
          colors: d.colors,
          showNotes: d.showNotes,
          sectionText: d.sectionText,
          subLinks: d.subLinks,
          depthLimit: d.depthLimit,
          author: d.author,
          extra: d.extra,
          created: d.created
        };
        try {
          Docs.save(nd, v.isLibrary && d.updated);
        } catch (e) {
          if (S.storageOk) throw e;
        }
        lastDoc = nd;
        if (!mainDoc && !d._sub) mainDoc = nd;
      }
      if (!v.isLibrary && mainDoc) lastDoc = mainDoc;
      if (handle && !v.isLibrary && mainDoc) SaveDir.remember(SaveDir.keyFor(mainDoc), handle); // its Save window starts where it was opened from
      if (lastDoc) App.openDoc(lastDoc);
      UI.toast(v.docs.length > 1 ? t('importedN', { n: v.docs.length }) : t('openOk', { n: lastDoc.name }));
      if (UI.libOpen) UI.renderLibrary();
    } catch (e) {
      UI.toast(t('badFile', { e: e.message || e }), 'err', 6000);
    }
  },
  openFromInput(inp) {
    const f = inp.files && inp.files[0];
    inp.value = '';
    if (f) this.openFile(f);
  },
  /** "Open file": the native Open window where available, so the chart knows which folder it came from. */
  openClick(ev) {
    const can =
      typeof window.showOpenFilePicker === 'function' &&
      window.isSecureContext &&
      window.self === window.top &&
      !this.noPicker;
    if (!can) return true; // the plain file input opens as before
    ev.preventDefault();
    (async () => {
      let h;
      try {
        [h] = await window.showOpenFilePicker({
          startIn: (await SaveDir.get(SaveDir.keyFor(S.doc))) || SaveDir.DEFAULT,
          types: [
            {
              description: 'FlowChartCreation / Mermaid',
              accept: { 'application/json': ['.json'], 'text/plain': ['.flowchart', '.mmd', '.txt', '.mermaid'] }
            }
          ]
        });
      } catch (e) {
        if (e && e.name === 'AbortError') return;
        $('fileInput').click();
        return;
      }
      this.openFile(await h.getFile(), h);
    })();
    return false;
  },
  initDrop() {
    let depth = 0;
    const dz = $('dropZone');
    addEventListener('dragenter', e => {
      if (S.review || !e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
      depth++;
      dz.classList.remove('hidden');
    });
    addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) dz.classList.add('hidden');
    });
    addEventListener('dragover', e => e.preventDefault());
    addEventListener('drop', e => {
      e.preventDefault();
      depth = 0;
      dz.classList.add('hidden');
      if (S.review) return;
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) this.openFile(f);
    });
  }
};
