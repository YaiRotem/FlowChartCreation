/* ------------------------------ UI ------------------------------ */
const UI = {
  libOpen: false,
  libTab: 'device',
  libFilter: '',
  applyI18n() {
    document.documentElement.lang = S.lang;
    document.documentElement.dir = S.lang === 'he' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach(el => (el.textContent = t(el.dataset.i18n)));
    document.querySelectorAll('[data-i18n-title]').forEach(el => (el.title = t(el.dataset.i18nTitle)));
    $('dirSelect').innerHTML = Simple.DIRS.map(d => `<option value="${d}">${t('dir' + d)}</option>`).join('');
    if (S.doc) $('dirSelect').value = S.doc.dir || 'TD';
    $('textDirSelect').innerHTML = ['auto', 'rtl', 'ltr']
      .map(d => `<option value="${d}">${t('textDir_' + d)}</option>`)
      .join('');
    App.renderGuide();
    App.applyEditorDir();
    $('themeSelect').innerHTML = THEMES.map(
      x => `<option value="${x}">${t('th' + x[0].toUpperCase() + x.slice(1))}</option>`
    ).join('');
    $('bgSelect').innerHTML = BGS.map(
      x => `<option value="${x}">${t('bg' + x[0].toUpperCase() + x.slice(1))}</option>`
    ).join('');
    $('optPdf').innerHTML = PDF_MODES.map(
      x => `<option value="${x}">${t({ fit: 'pdfFit', a4: 'pdfA4', a3: 'pdfA3', a4tiles: 'pdfA4Tiles' }[x])}</option>`
    ).join('');
    $('optSub').innerHTML = ['shown', 'expanded', 'pages']
      .map(
        x =>
          `<option value="${x}">${t({ shown: 'subExpShown', expanded: 'subExpAll', pages: 'subExpPages' }[x])}</option>`
      )
      .join('');
    $('optSub').value = S.settings.subExport;
    $('optPdf').value = S.settings.pdfMode;
    $('optScale').value = String(S.settings.exportScale);
    $('optTitle').checked = !!S.settings.includeTitle;
    if (S.doc) {
      $('themeSelect').value = S.doc.theme;
      $('bgSelect').value = S.doc.bg;
    }
    Editor.updateMeta();
    Render.status($('renderStatus').dataset.st || 'idle');
    App.updateSaveStatus();
    Net.showStatus();
    App.syncLook();
    if (this.libOpen) this.renderLibrary();
  },
  toast(msg, kind = 'ok', ms = 3000) {
    const el = $('toast');
    el.className = 'show ' + kind;
    el.querySelector('span').textContent = msg;
    el.querySelector('use').setAttribute('href', kind === 'ok' ? '#i-check' : '#i-warn');
    clearTimeout(this._tt);
    this._tt = setTimeout(() => (el.className = ''), ms);
  },
  toggleMenu(id, ev) {
    ev && ev.stopPropagation();
    const m = $(id),
      was = m.classList.contains('hidden');
    this.closeMenus();
    if (!was) return;
    if (m.parentNode !== document.body) document.body.appendChild(m); // escape the toolbar's overflow clipping
    const btn = document.querySelector(`[data-menu="${id}"]`),
      r = btn.getBoundingClientRect();
    if (id === 'blocksMenu') Subs.depthLabel();
    m.classList.remove('hidden');
    m.style.top = r.bottom + 6 + 'px';
    m.style.maxHeight = Math.max(160, innerHeight - r.bottom - 14) + 'px';
    // under its button, ending where the button ends, and always inside the window
    const w = m.offsetWidth,
      x = S.lang === 'he' ? r.left : r.right - w;
    m.style.right = 'auto';
    m.style.left = Math.max(8, Math.min(innerWidth - w - 8, x)) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    this.menuBtn = btn;
    if (ev && ev.detail === 0) this.menuStep(m, 1); // opened with the keyboard: go to the first choice
  },
  menuBtn: null,
  closeMenus(back) {
    document.querySelectorAll('.menu').forEach(m => m.classList.add('hidden'));
    const b = this.menuBtn;
    if (!b) return;
    this.menuBtn = null;
    b.setAttribute('aria-expanded', 'false');
    if (back) b.focus();
  },
  menuItems(m) {
    return [...m.querySelectorAll('button, input:not([type=file]), select, a[href]')].filter(
      x => x.offsetParent && !x.disabled
    );
  },
  menuStep(m, d) {
    const all = this.menuItems(m),
      i = all.indexOf(document.activeElement);
    if (all.length) all[i < 0 ? (d > 0 ? 0 : all.length - 1) : (i + d + all.length) % all.length].focus();
  },
  /** Keys inside an open menu: arrows and Tab move, Escape closes it and returns to its button. */
  menuKey(e) {
    const m = document.querySelector('.menu:not(.hidden)');
    if (!m) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.closeMenus(true);
      return;
    }
    const inside = m.contains(document.activeElement);
    if (!inside && document.activeElement !== this.menuBtn) return;
    const onField =
      /^(SELECT|INPUT)$/.test(document.activeElement.tagName) && document.activeElement.type !== 'checkbox';
    const d = e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : onField ? 0 : { ArrowDown: 1, ArrowUp: -1 }[e.key] || 0;
    if (!d) return;
    e.preventDefault();
    this.menuStep(m, d);
  },
  /** "More …" inside a menu: show or hide its extra choices. */
  fold(btn) {
    const box = $(btn.dataset.fold),
      on = box.classList.toggle('hidden');
    btn.setAttribute('aria-expanded', String(!on));
    if (!on) box.scrollIntoView({ block: 'nearest' });
  },
  async copyFrom(id) {
    const ok = await Util.copyText($(id).value);
    this.toast(ok ? t('copied') : t('copyFail'), ok ? 'ok' : 'err');
  },

  /** Generic modal → Promise of clicked button value. */
  dialog({ title, html, buttons = [], size = 'sm', onOpen }) {
    return new Promise(resolve => {
      const host = $('modalHost'),
        before = document.activeElement,
        wrap = document.createElement('div');
      wrap.className = 'overlay';
      wrap.innerHTML = `<div class="modal ${size}" role="dialog" aria-modal="true" aria-label="${Util.esc(title)}" tabindex="-1"><div class="mh"><h3>${Util.esc(title)}</h3><button class="btn ghost icon" data-x title="${Util.esc(t('close'))}"><svg class="i"><use href="#i-x"/></svg></button></div>
        <div class="mb">${html}</div>${buttons.length ? `<div class="mf">${buttons.map((b, i) => `<button class="btn ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''}" data-b="${i}">${Util.esc(b.label)}</button>`).join('')}</div>` : ''}</div>`;
      const close = v => {
        const had = wrap.contains(document.activeElement) || document.activeElement === document.body;
        wrap.remove();
        document.removeEventListener('keydown', key);
        if (had && before && before !== document.body && before.isConnected) before.focus({ preventScroll: true }); // back to where the person was
        resolve(v);
      };
      const key = e => {
        if (!wrap.isConnected) return document.removeEventListener('keydown', key); // closed together with all windows
        if (e.key === 'Escape' && host.lastElementChild === wrap) close(null);
        if (e.key === 'Tab' && host.lastElementChild === wrap) {
          // Tab stays inside the window
          const all = UI.menuItems(wrap).concat(
            [...wrap.querySelectorAll('summary, textarea')].filter(x => x.offsetParent)
          );
          all.sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
          const i = all.indexOf(document.activeElement);
          if (all.length && (i < 0 || (e.shiftKey ? i === 0 : i === all.length - 1))) {
            e.preventDefault();
            all[e.shiftKey ? all.length - 1 : 0].focus();
          }
        }
        if (e.key === 'Enter' && host.lastElementChild === wrap && e.target.tagName === 'INPUT') {
          const p = buttons.findIndex(b => b.primary);
          if (p >= 0) {
            e.preventDefault();
            const v = buttons[p].value;
            close(typeof v === 'function' ? v(wrap) : v);
          }
        }
      };
      wrap.addEventListener('click', e => {
        if (e.target === wrap || e.target.closest('[data-x]')) {
          if (wrap._pick != null) UI._lastPick = wrap._pick;
          return close(null);
        }
        const b = e.target.closest('[data-b]');
        if (b) {
          const btn = buttons[+b.dataset.b];
          close(typeof btn.value === 'function' ? btn.value(wrap) : btn.value);
        }
      });
      document.addEventListener('keydown', key);
      host.appendChild(wrap);
      onOpen && onOpen(wrap);
      const f = wrap.querySelector('input:not([readonly])');
      if (f) {
        f.focus();
        f.select();
      } else wrap.querySelector('.modal').focus({ preventScroll: true });
    });
  },
  prompt(title, label, def) {
    return this.dialog({
      title,
      html: `<div class="field"><label>${Util.esc(label)}</label><input class="inp" id="dlgInput" maxlength="80" value="${Util.esc(def)}"></div>`,
      buttons: [
        { label: t('cancel'), value: null },
        { label: t('ok'), value: w => w.querySelector('#dlgInput').value, primary: true }
      ]
    });
  },
  confirm(title, msg, okLabel, danger) {
    return this.dialog({
      title,
      html: `<p style="margin:0;unicode-bidi:plaintext">${Util.esc(msg)}</p>`,
      buttons: [
        { label: t('cancel'), value: false },
        { label: okLabel || t('ok'), value: true, primary: !danger, danger }
      ]
    });
  },

  /* library */
  openLibrary() {
    App.saveNow();
    if (S.owner) return OwnerLib.open();
    this.libOpen = true;
    const p = this.dialog({
      title: t('libTitle'),
      size: 'md',
      html: '<div id="libBody"></div>',
      onOpen: () => this.renderLibrary()
    });
    p.then(() => {
      this.libOpen = false;
    });
  },
  async renderLibrary() {
    if (S.owner) return OwnerLib.draw();
    const body = $('libBody');
    if (!body) return;
    const tabs = `<div class="tabs" style="margin:-16px -16px 14px"><button class="tab ${this.libTab === 'device' ? 'on' : ''}" onclick="UI.libTab='device';UI.renderLibrary()">${t('libDevice')}</button>
      <button class="tab ${this.libTab === 'net' ? 'on' : ''}" onclick="UI.libTab='net';UI.renderLibrary()">${t('libNetwork')}</button></div>`;
    if (this.libTab === 'device') {
      const f = this.libFilter.toLowerCase();
      const items = Docs.index().filter(d => !f || d.name.toLowerCase().includes(f));
      body.innerHTML =
        tabs +
        `<div style="display:flex;gap:8px;margin-bottom:10px"><input class="inp" style="flex:1" placeholder="${t('search')}" value="${Util.esc(this.libFilter)}" oninput="UI.libFilter=this.value;UI.renderLibrary();" id="libSearch"></div>
        <div class="list">${
          items.length
            ? items
                .map(
                  d => `<div class="row ${S.doc && d.id === S.doc.id ? 'cur' : ''}">
          <div class="nm"><b>${Util.esc(d.name)}</b><span>${Util.esc(d.type || '?')} · ${Util.fmtTime(d.updated)}${d.id === (S.doc && S.doc.id) ? `<span class="tag">${t('current')}</span>` : ''}${d.shared ? `<span class="tag net">${t('sharedTag')}</span>` : ''}</span></div>
          <div class="acts"><button class="btn sm" onclick="App.openById('${d.id}')">${t('open')}</button></div></div>`
                )
                .join('')
            : `<p class="note">${t('noDocs')}</p>`
        }</div>
        <div style="display:flex;gap:8px;align-items:center;margin-top:14px;flex-wrap:wrap">
          <span class="spacer"></span><span style="font-size:11px;color:var(--dim)">${t('storageUse', { n: Util.fmtBytes(Store.usage()) })}</span></div>`;
      const s = $('libSearch');
      if (s && this.libFilter) {
        s.focus();
        s.setSelectionRange(s.value.length, s.value.length);
      }
      return;
    }
    if (!S.server) await Net.detect();
    if (!S.server) {
      body.innerHTML = tabs + `<p class="note">${t('netNone')}<br><br>${t('netHow')}</p>`;
      return;
    }
    body.innerHTML = tabs + `<p class="note">${t('rendering')}</p>`;
    try {
      // shared files can be edited by hand on the server: keep only well-formed entries and escape everything
      const list = ((await Net.list()).items || [])
        .filter(d => d && typeof d.id === 'string' && ID_RE.test(d.id))
        .map(d => ({
          ...d,
          rev: Number.isFinite(+d.rev) ? +d.rev : 0,
          updated: Number.isFinite(+d.updated) ? +d.updated : 0,
          editors: Number.isFinite(+d.editors) ? +d.editors : 0
        }));
      if (this.libTab !== 'net' || !$('libBody')) return;
      body.innerHTML =
        tabs +
        `<div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button class="btn sm" onclick="UI.renderLibrary()"><svg class="i"><use href="#i-refresh"/></svg></button></div><div class="list">` +
        (list.length
          ? list
              .map(
                d => `<div class="row"><div class="nm"><b>${Util.esc(d.name)}${/^agent:/.test(d.owner || '') ? ` <span class="tag agent" title="${Util.esc(t('agentMade'))}"><svg class="i"><use href="#i-robot"/></svg>${Util.esc(d.owner.slice(6))}</span>` : ''}</b><span>${Util.esc(t('by', { a: d.author || '?' }))} · ${Util.esc(t('rev', { r: d.rev }))} · ${Util.esc(Util.fmtTime(d.updated * 1000))}</span></div>
          <div class="acts"><a class="btn sm" href="?view=${encodeURIComponent(d.id)}" target="_blank" rel="noopener"><svg class="i"><use href="#i-eye"/></svg>${t('view')}</a>
          <button class="btn sm" onclick="Audit.open('${d.id}')" title="${Util.esc(t('auditTitle'))}"><svg class="i"><use href="#i-hist"/></svg>${t('auditBtn')}</button>
          <button class="btn sm" onclick="App.importShared('${d.id}')">${t('importToLib')}</button>
          ${S.server.read_only ? '' : `<button class="btn sm" onclick="location.href='?live=${d.id}'"><svg class="i"><use href="#i-users"/></svg>${t('liveLib')}${d.editors ? ` (${d.editors})` : ''}</button>`}
          ${S.server.read_only ? '' : `<button class="btn sm icon danger" title="${t('del')}" onclick="App.deleteShared('${d.id}')"><svg class="i"><use href="#i-trash"/></svg></button>`}</div></div>`
              )
              .join('')
          : `<p class="note">${t('netEmpty')}</p>`) +
        '</div>';
    } catch (e) {
      body.innerHTML = tabs + `<p class="note">${Util.esc(e.message)}</p>`;
    }
  },
  async openHistory(id) {
    if (S.owner) return Owner.history(id);
    const doc = id === S.doc.id ? S.doc : Docs.load(id);
    if (!doc) return;
    const h = Docs.history(id);
    const html = h.length
      ? `<div class="list">${h
          .map((v, i) => {
            const txt = v.mode === 'simple' ? v.src || '' : v.code;
            return `<div class="row"><div class="nm"><b>${Util.fmtTime(v.t)}</b><span>${txt.split('\n').length} ${t('lines')} · ${Util.esc(Model.typeLabel(v))}</span>
        <pre class="code hidden" id="hv${i}">${Util.esc(txt)}</pre></div><div class="acts"><button class="btn sm icon" onclick="document.getElementById('hv${i}').classList.toggle('hidden')"><svg class="i"><use href="#i-eye"/></svg></button>
        <button class="btn sm" data-b-restore="${i}">${t('restoreVer')}</button></div></div>`;
          })
          .join('')}</div>`
      : `<p class="note">${t('histEmpty')}</p>`;
    let chosen = null;
    await this.dialog({
      title: t('histTitle', { n: doc.name }),
      size: 'md',
      html,
      buttons: [{ label: t('close'), value: null }],
      onOpen: w =>
        w.querySelectorAll('[data-b-restore]').forEach(
          b =>
            (b.onclick = () => {
              chosen = +b.dataset.bRestore;
              w.querySelector('[data-x]').click();
            })
        )
    });
    if (chosen == null) return;
    const v = h[chosen];
    Docs.snapshot(doc, true);
    Object.assign(
      doc,
      Model.normalize({ ...doc, code: v.code, src: v.src, mode: v.mode || 'mermaid', dir: v.dir || doc.dir })
    );
    try {
      Docs.save(doc);
    } catch (e) {
      UI.toast(e.message, 'err');
      return;
    }
    if (doc.id === S.doc.id) App.openDoc(doc);
    else App.openDoc(doc);
    UI.toast(t('histRestored'));
  },
  /** About window: what the program is, its version and who made it (details come from the ABOUT block at the top of the file). */
  openAbout() {
    const A = window.FCC_ABOUT && typeof window.FCC_ABOUT === 'object' ? window.FCC_ABOUT : {};
    const val = k => (typeof A[k] === 'string' ? A[k].trim() : '');
    const creator = val('creator'),
      email = val('email'),
      org = val('organization');
    const okMail = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email);
    const row = (k, v) => `<div class="kv"><span>${Util.esc(k)}</span><b dir="auto">${v}</b></div>`;
    const notSet = `<i style="color:var(--muted);font-weight:400">${Util.esc(t('aboutNotSet'))}</i>`;
    UI.dialog({
      title: t('aboutTitle'),
      size: 'md',
      html: `
      <div style="display:flex;gap:14px;align-items:center;margin-bottom:12px"><svg class="i" style="width:44px;height:44px;color:var(--accent)"><use href="#i-logo"/></svg>
        <div><div style="font-size:18px;font-weight:700">FlowChartCreation</div><div style="color:var(--muted)">${Util.esc(t('aboutTagline'))}</div></div></div>
      <p style="margin:0 0 12px">${Util.esc(t('aboutDesc'))}</p>
      <div class="kvs">
        ${row(t('aboutVersion'), Util.esc(APP_VERSION) + ` <span style="color:var(--muted);font-weight:400">(${Util.esc(BUILD_DATE)})</span>`)}
        ${row(t('aboutCreator'), creator ? Util.esc(creator) : notSet)}
        ${org ? row(t('aboutOrg'), Util.esc(org)) : ''}
        ${row(t('aboutEmail'), email ? (okMail ? `<a href="mailto:${Util.esc(email)}" style="color:var(--accent)">${Util.esc(email)}</a>` : Util.esc(email)) : notSet)}
        ${row(t('aboutLibs'), `Mermaid ${Util.esc(MERMAID_VERSION)} · jsPDF ${Util.esc(JSPDF_VERSION)} (MIT)`)}
        ${row(t('aboutMode'), Util.esc(S.server ? t('aboutModeServer', { h: location.host }) : t('aboutModeLocal')))}
      </div>
      ${creator && email ? '' : `<p class="note" style="margin-top:12px">${t('aboutHowEdit')}</p>`}
      <p class="note" style="margin-top:8px">${Util.esc(t('aboutVerify'))}</p>`,
      buttons: [{ label: t('close'), value: null, primary: true }]
    });
  },
  openHelp() {
    const ex = id =>
      `<pre class="code" id="hx-${id}">${Util.esc(HELP_EX[id])}</pre>${S.review ? '' : `<button class="btn sm primary" onclick="UI.useHelp('${id}')"><svg class="i"><use href="#i-down"/></svg>${t('loadIntoEditor')}</button>`}`;
    const he = S.lang === 'he';
    const html = `<div class="hp">
      <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap"><button class="btn sm" onclick="document.querySelectorAll('.overlay').forEach(o=>o.remove());Guides.open('readme')"><svg class="i"><use href="#i-book"/></svg>${t('guideUser')}</button><button class="btn sm" onclick="document.querySelectorAll('.overlay').forEach(o=>o.remove());Guides.open('agents')"><svg class="i"><use href="#i-robot"/></svg>${t('guideAgents')}</button></div>
      <div class="card" style="margin-bottom:14px;border-color:var(--accent)"><h4>${t('wfHelpTitle')}</h4><p style="margin:0 0 8px;font-size:12px;color:var(--muted)">${t('wfHelpIntro')}</p>
        <div class="grid2"><div>${App.guideHtml()}</div><div><pre class="code">${Util.esc(WF_TEMPLATES[he ? 0 : 1].src)}</pre>
        ${S.review ? '' : `<button class="btn sm primary" onclick="App.loadPreset('${WF_TEMPLATES[he ? 0 : 1].key}')"><svg class="i"><use href="#i-down"/></svg>${t('loadIntoEditor')}</button>`}</div></div></div>
      <h4 style="margin:4px 0 10px;color:var(--muted)">${t('tplAdvanced')}</h4>
      <div class="grid2">
        <div class="card"><h4>Flowchart / ${he ? 'תרשים זרימה' : 'process flow'}</h4><ul>
          <li><code>flowchart TD</code> ${he ? 'למעלה→למטה' : 'top-down'} · <code>LR</code> · <code>RL</code> ${he ? '(מומלץ לעברית)' : '(best for Hebrew)'}</li>
          <li><code>A[...]</code> ${he ? 'שלב' : 'step'} · <code>A(...)</code> ${he ? 'מעוגל' : 'rounded'} · <code>A([...])</code> ${he ? 'התחלה/סיום' : 'start/end'}</li>
          <li><code>A{...}</code> ${he ? 'החלטה' : 'decision'} · <code>A[(...)]</code> ${he ? 'מסד נתונים' : 'database'} · <code>A((...))</code> ${he ? 'עיגול' : 'circle'}</li>
          <li><code>A --&gt; B</code> · <code>A -- ${he ? 'כן' : 'Yes'} --&gt; B</code> · <code>A -.-&gt; B</code> · <code>A ==&gt; B</code></li>
          <li><code>subgraph X [${he ? 'כותרת' : 'Title'}] ... end</code></li></ul>${ex('flow')}</div>
        <div class="card"><h4>${he ? 'עברית ו-RTL' : 'Hebrew & RTL'}</h4><ul>
          <li>${he ? 'מזהי צמתים באנגלית (A, B, step1), תוויות בעברית חופשית.' : 'Use English node IDs (A, B, step1); labels can be any Hebrew.'}</li>
          <li>${he ? 'השתמשו ב-<code>flowchart RL</code> כדי שהזרימה תהיה מימין לשמאל.' : 'Use <code>flowchart RL</code> for right-to-left flow.'}</li>
          <li>${he ? 'תווית עם סוגריים/סימנים – עטפו במירכאות: <code>A["טקסט (X)"]</code>' : 'Labels with ( ) or symbols – wrap in quotes: <code>A["טקסט (X)"]</code>'}</li>
          <li>${he ? 'ברצף: <code>participant S as שרת</code>' : 'Sequence: <code>participant S as שרת</code>'}</li>
          <li>${he ? 'הייצוא ל-PNG/PDF שומר על כיוון הטקסט והסימנים.' : 'PNG/PDF export preserves text direction and punctuation.'}</li></ul>${ex('heb')}</div>
        <div class="card"><h4>Sequence / ${he ? 'רצף' : 'interactions'}</h4>${ex('seq')}</div>
        <div class="card"><h4>Gantt / ${he ? 'לוח זמנים' : 'schedule'}</h4>${ex('gantt')}</div>
        <div class="card"><h4>State / ${he ? 'מצבים' : 'states'}</h4>${ex('state')}</div>
        <div class="card"><h4>Class / ${he ? 'מחלקות' : 'OOP'}</h4>${ex('cls')}</div>
        <div class="card"><h4>${t('saving_h')}</h4><ul>
          <li>${he ? `כל שינוי נשמר אוטומטית ${S.owner ? 'כקובץ במחשב הזה' : 'בדפדפן הזה'}, כולל היסטוריית גרסאות (⋯ ← היסטוריית התרשים).` : `Every change is saved automatically ${S.owner ? 'to a file on this computer' : 'in this browser'}, with version history (⋯ → Chart history).`}</li>
          <li>${he ? '„שמירה בשם” יוצרת עותק כקובץ ‎.flowchart‎ להעברה/גיבוי. „גיבוי הכל” (בתפריט ⋯) שומר את כל הספרייה.' : '“Save as…” writes a copy as a portable .flowchart file. “Backup all” (in the ⋯ menu) saves the whole library.'}</li>
          <li>${he ? 'גררו קובץ ‎.flowchart / .mmd‎ לחלון כדי לפתוח.' : 'Drag a .flowchart / .mmd file onto the window to open it.'}</li>
          <li>${he ? 'שיתוף ברשת: הפעילו את start_server ולחצו „שיתוף” – הסוקרים רואים עדכונים בזמן אמת.' : 'LAN sharing: run start_server, press “Share” – reviewers see updates live.'}</li></ul></div>
        <div class="card"><h4>${t('shortcuts')}</h4><ul>
          <li><code>Ctrl+Enter</code> ${t('render')}</li><li><code>Ctrl+S</code> ${t('save')}</li><li><code>Ctrl+Shift+S</code> ${t('saveFile')}</li>
          <li><code>Ctrl+O</code> ${t('library')}</li><li>${he ? 'גלגלת: זום סביב הסמן · גרירה בלחצן שמאלי: הזזה · לחיצה כפולה: התאמה לחלון · Shift+גלגלת: הזזה' : 'Wheel: zoom around cursor · Left-drag: move · Double-click: fit · Shift+wheel: scroll'}</li><li>${he ? 'על התרשים: ‎+ / − / 0‎ וחיצים' : 'On the diagram: + / − / 0 and arrow keys'}</li><li><code>Tab / Shift+Tab</code> ${he ? 'הזחה' : 'indent'}</li></ul></div>
      </div>
      <div class="card" style="margin-top:14px"><h4>${he ? 'הנחיה למודל שפה (LLM)' : 'Prompt for an LLM'}</h4><pre class="code" id="llmPrompt" style="white-space:pre-wrap;color:#cbd5e1">${Util.esc(HELP_EX[he ? 'llm_he' : 'llm'])}</pre>
        <button class="btn sm" onclick="Util.copyText(document.getElementById('llmPrompt').textContent).then(ok=>UI.toast(ok?t('copied'):t('copyFail'),ok?'ok':'err'))"><svg class="i"><use href="#i-copy"/></svg>${t('copy')}</button></div>
    </div>`;
    this.dialog({ title: t('helpTitle'), size: '', html, buttons: [{ label: t('close'), value: null }] });
  },
  useHelp(id) {
    App.newFrom({ mode: 'mermaid', code: HELP_EX[id] });
  }
};

const HELP_EX = {
  flow: `flowchart TD
    Start([User Logs In]) --> Auth{Authenticated?}
    Auth -- Yes --> Dash[Open Dashboard]
    Auth -- No --> Retry[Show Error]
    Retry --> Start
    Dash --> DB[(Save Session)]`,
  heb: `flowchart RL
    A([התחלת פנייה]) --> B{אימות פרטים?}
    B -- תקין --> C[שמירה במערכת]
    B -- לא תקין --> D["הודעת שגיאה (קוד 401)"]
    C --> E[(מסד נתונים)]`,
  seq: `sequenceDiagram
    autonumber
    actor Client
    participant API
    participant DB
    Client->>API: POST /v1/auth
    API->>DB: Verify password hash
    DB-->>API: Match OK
    API-->>Client: 200 Token issued`,
  gantt: `gantt
    dateFormat YYYY-MM-DD
    title Project Delivery Roadmap
    section Architecture
    Planning     :done, des1, 2026-01-01, 2026-01-10
    DB Schema    :active, des2, 2026-01-11, 10d
    section Development
    Backend API  :des3, after des2, 15d
    Frontend UI  :des4, after des3, 12d`,
  state: `stateDiagram-v2
    [*] --> Disconnected
    Disconnected --> Connecting : User Login
    Connecting --> Connected : Success
    Connecting --> Error : Failed
    Connected --> Disconnected : Logout`,
  cls: `classDiagram
    class Vehicle {
        +String brand
        +startEngine()
    }
    class Car {
        +int doors
        +park()
    }
    Vehicle <|-- Car`,
  llm: `You are a diagramming assistant. Create valid Mermaid.js (v10) code for:
[DESCRIBE YOUR PROCESS HERE]

Rules:
1. Output ONLY the raw Mermaid code inside a \`\`\`mermaid block.
2. Use short English node IDs (A, B, step1); put the readable text in labels.
3. Wrap labels that contain ( ) : ; or quotes in double quotes, e.g. A["Check (step 2)"].
4. Use flowchart TD / LR, sequenceDiagram, stateDiagram-v2 or gantt as appropriate.`,
  llm_he: `אתה עוזר לבניית תרשימים. צור קוד Mermaid.js (גרסה 10) תקין עבור:
[תארו כאן את התהליך]

כללים:
1. החזר רק את קוד ה-Mermaid בתוך בלוק \`\`\`mermaid.
2. מזהי צמתים קצרים באנגלית (A, B, step1), והטקסט בעברית בתוך התוויות.
3. תוויות עם סוגריים, נקודתיים או מירכאות – עטוף במירכאות כפולות, למשל A["בדיקה (שלב 2)"].
4. לתרשים זרימה בעברית השתמש ב-flowchart RL.`
};
