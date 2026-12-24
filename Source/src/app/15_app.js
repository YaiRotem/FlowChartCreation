/* ------------------------------ app ----------------------------- */
const App = {
  fatal(msg) {
    const b = $('bannerFatal');
    b.classList.remove('hidden');
    b.querySelector('.lbl').textContent = msg;
  },
  setSetting(k, v) {
    S.settings[k] = v;
    try {
      Store.set('settings', S.settings);
    } catch {}
  },
  updateSaveStatus() {
    const el = $('saveStatus');
    if (!el || !S.doc) return;
    const st = S.saveState,
      own = st !== 'error' && (Live.headState() || (S.owner && Owner.state()));
    if (S.owner) Owner.drawFlag();
    if (own) {
      el.className = 'pill edit-only ' + own.cls;
      el.querySelector('.lbl').textContent = own.text;
      el.title = own.title || own.text;
      return;
    }
    el.className = 'pill edit-only ' + ({ saved: 'ok', dirty: 'warn', error: 'err' }[st] || '');
    el.querySelector('.lbl').textContent =
      st === 'saved'
        ? S.doc.updated
          ? t('savedAt', { t: Util.fmtTime(S.doc.updated) })
          : t('saved')
        : st === 'dirty'
          ? t('unsaved')
          : t('saveFailed');
    el.title = st === 'error' ? S.saveError || '' : '';
  },
  onCodeChanged(remote) {
    if (S.review) return;
    S.saveState = 'dirty';
    this.updateSaveStatus();
    // Checking the text is the expensive part of a keystroke: do it once typing pauses (everything that needs a fresh
    // result – drawing, saving, exporting, sharing – checks again itself first).
    clearTimeout(S.syncTimer);
    S.syncTimer = setTimeout(() => {
      if (!S.doc || S.review) return;
      const wasRtl = S.compiled ? S.compiled.rtl : null;
      Model.sync();
      if (S.compiled && S.compiled.rtl !== wasRtl) this.applyEditorDir();
    }, 90);
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(() => this.saveNow(), 700);
    if (S.autoRender) Render.schedule();
  },
  /** Save current doc with verification; returns true on success. */
  saveNow(silent) {
    clearTimeout(S.saveTimer);
    if (!S.doc || S.review) return false;
    Model.sync();
    try {
      Docs.save(S.doc);
      S.saveState = 'saved';
      S.saveError = null;
      this.setSetting('lastId', S.doc.id);
    } catch (e) {
      S.saveState = 'error';
      S.saveError = Store.isQuota(e) ? t('storageFull') : e.message;
      if (!silent) UI.toast(S.saveError, 'err', 6000);
      this.updateSaveStatus();
      return false;
    }
    this.updateSaveStatus();
    return true;
  },
  applyDocToUi(fit = true) {
    document.body.classList.toggle('simple', Model.isSimple(S.doc));
    Editor.set(Model.editorText(S.doc));
    $('docName').value = S.doc.name;
    $('dirSelect').value = S.doc.dir || 'TD';
    $('backToSimple').classList.toggle('hidden', typeof S.doc.src !== 'string');
    this.applyEditorDir();
    this.applyPanels();
    $('themeSelect').value = S.doc.theme;
    $('bgSelect').value = S.doc.bg;
    $('canvasViewport').className = 'bg-' + S.doc.bg;
    this.syncLook();
    if (!S.review) document.title = S.doc.name + ' – FlowChartCreation';
    S.fitOnNextRender = fit;
    Render.run();
  },
  openDoc(doc) {
    if (Live.on && !Live.applying) {
      Live.leave(true);
      Live.stop();
      history.replaceState(null, '', location.pathname);
    } // opening another diagram ends live editing
    if (!S.doc || S.doc.id !== doc.id) {
      S.navStack = [];
      S.viewPath = [];
      S.expanded = [];
      S.subCheck = null;
    } // another chart: no sub-flows expanded or entered from the last one
    S.doc = Model.normalize({ theme: 'dark', bg: 'dark', ...doc, theme: Valid.theme(doc.theme), bg: Valid.bg(doc.bg) });
    S.saveState = 'saved';
    this.setSetting('lastId', S.doc.id);
    this.applyDocToUi(true);
    this.updateSaveStatus();
  },
  /** Notes inside blocks on/off for this chart (saved with it; export follows). */
  setNotes(on) {
    if (!S.doc || on === (S.doc.showNotes !== false)) return;
    S.doc.showNotes = on;
    this.saveNow(true);
    if (window.Live && Live.on) Live.metaChanged();
    this.syncLook();
    S.fitOnNextRender = true;
    Model.sync();
    Render.run();
  },
  /** A comment text was dragged: just above its band → every comment text above its band; beside it (left / right) → beside; inside → top corner. */
  dropBandText(B, e) {
    const el = B.el,
      band = el.closest('g.fc-band'),
      r = band && band.querySelector('.fc-band-shape');
    let mode = null;
    if (r && Math.hypot(e.clientX - B.x, e.clientY - B.y) >= 5) {
      const R = r.getBoundingClientRect(),
        T = el.getBoundingClientRect(),
        cx = (T.left + T.right) / 2,
        cy = (T.top + T.bottom) / 2;
      const within = cx >= R.left && cx <= R.right,
        alongside = cy > R.top - 2 * T.height && cy < R.bottom;
      if (within && cy < R.top && cy > R.top - 4 * T.height - 40) mode = 'above';
      else if (within && cy >= R.top && cy <= R.bottom) mode = 'inside';
      else if (alongside && cx < R.left && cx > R.left - Math.max(3 * T.width, 200)) mode = 'left';
      else if (alongside && cx > R.right && cx < R.right + Math.max(3 * T.width, 200)) mode = 'right';
    }
    if (mode && S.doc && mode !== (S.doc.sectionText || 'inside')) {
      S.doc.sectionText = mode;
      this.saveNow(true);
      if (window.Live && Live.on) Live.metaChanged();
      Model.sync();
      Render.run();
      UI.toast(t({ above: 'bandAbove', inside: 'bandInside', left: 'bandSide', right: 'bandSide' }[mode]));
    } else {
      el.removeAttribute('transform'); // back to its place
      if (B.chip) B.chip.removeAttribute('transform');
    }
  },
  /** The Appearance menu shows how the open chart looks now. */
  syncLook() {
    if (!S.doc) return;
    const mark = (box, key, v) =>
      $(box)
        .querySelectorAll('button')
        .forEach(b => {
          b.classList.toggle('on', b.dataset[key] === v);
          b.setAttribute('aria-pressed', String(b.dataset[key] === v));
        });
    mark('lookSeg', 'look', S.doc.bg);
    mark('notesSeg', 'notes', S.doc.showNotes !== false ? '1' : '0');
  },
  /** Dark or white: the background and a theme that fits it (setBg pairs them). */
  setLook(v) {
    $('bgSelect').value = v;
    this.setBg(v);
  },
  /** An action from the ⋯ menu on the open chart; the example of a first start becomes a real chart first. */
  current(fn, any) {
    if (!S.doc || S.review) return;
    if (Live.on && !(S.owner && Owner.isOpen(Live.id))) return UI.toast(t('liveNoAct'), 'warn', 5000);
    if (S.owner && Owner.isOpen(Owner.orphan) && !any) return UI.toast(t('ownOrphan', { n: S.doc.name }), 'warn', 6000);
    if (S.owner && Owner.draft === S.doc.id) Owner.keepDraft();
    else if (!Live.on) this.saveNow();
    return fn(S.doc.id);
  },
  /** Help: the short guide beside the text; where that panel cannot be shown, the help window. */
  help() {
    if (S.doc && Model.isSimple(S.doc)) this.togglePanel('guide');
    else UI.openHelp();
  },
  openById(id) {
    this.saveNow();
    const d = Docs.load(id);
    if (d) {
      S.navStack = [];
      S.viewPath = [];
      S.expanded = [];
      S.subCheck = null;
      this.openDoc(d);
      document.querySelectorAll('.overlay').forEach(o => o.remove());
      UI.libOpen = false;
    }
  },
  /** New chart, asked for by the person: its name and the folder it is saved in. The folder of the open chart is the suggestion. */
  async create(from = {}) {
    if (S.review) return;
    if (!S.owner) return this.newDoc(null, from); // without the server there are no folders
    const open = S.doc && Owner.draft !== S.doc.id && Owner.list.get(S.doc.id);
    const r = await OwnerLib.askNew(from.name || this.nextName(), (open && open.folder) || '');
    if (r) this.newDoc(r.folder, { ...from, name: r.name }, true);
  },
  nextName() {
    return (S.lang === 'he' ? 'תרשים ' : 'Chart ') + (Docs.index().length + 1);
  },
  newDoc(folder, from, named) {
    if (S.review) return; // a reviewer looks at one chart
    this.saveNow();
    const d = Model.normalize({
      id: Util.newId(),
      name: this.nextName(),
      mode: 'simple',
      src: t('newStarterSimple'),
      dir: 'TD',
      theme: 'dark',
      bg: 'dark',
      ...(from || {}),
      folder: typeof folder === 'string' ? folder : undefined
    });
    try {
      Docs.save(d);
    } catch (e) {
      if (S.storageOk) UI.toast(e.message, 'err');
    }
    this.openDoc(d);
    document.querySelectorAll('.overlay').forEach(o => o.remove());
    UI.libOpen = false;
    if (named) return setTimeout(() => ed().focus(), 50); // it has its name: go on with the text
    setTimeout(() => {
      $('docName').focus();
      $('docName').select();
    }, 50);
  },
  /** A new chart that starts from a template or a help example; the open chart stays as it is. */
  newFrom({ mode, src, code, dir, name }) {
    return this.create({
      ...(mode === 'simple' ? { mode, src, dir: dir || 'TD' } : { mode: 'mermaid', src: undefined, code }),
      ...(name ? { name } : {})
    });
  },
  async pickTemplate(kind) {
    const list = kind === 'mermaid' ? PRESETS : WF_TEMPLATES;
    const k = await UI.dialog({
      title: t(kind === 'mermaid' ? 'mermaidTemplates' : 'tplPick'),
      html: `<div class="pick">${list.map(p => `<button data-tpl="${p.key}">${Util.esc(p[S.lang])}</button>`).join('')}</div>`,
      buttons: [{ label: t('cancel'), value: null }],
      onOpen: w =>
        w.querySelectorAll('[data-tpl]').forEach(
          b =>
            (b.onclick = () => {
              w.querySelector('[data-x]').click();
              this.loadPreset(b.dataset.tpl);
            })
        )
    });
    return k;
  },
  duplicateDoc(id, open) {
    const d = id === S.doc.id ? (this.saveNow(), S.doc) : Docs.load(id);
    if (!d) return;
    const nd = {
      id: Util.newId(),
      name: (d.name + t('copySuffix')).slice(0, LIMITS.nameChars),
      code: d.code,
      src: d.src,
      mode: d.mode,
      dir: d.dir,
      theme: d.theme,
      bg: d.bg,
      textDir: d.textDir,
      colors: d.colors,
      showNotes: d.showNotes,
      sectionText: d.sectionText,
      depthLimit: d.depthLimit,
      subLinks: d.subLinks,
      ...(S.owner ? { folder: d.folder } : {})
    };
    try {
      Docs.save(nd);
    } catch (e) {
      UI.toast(e.message, 'err');
      return;
    }
    if (open) {
      this.openById(nd.id);
      UI.toast(t('duplicated', { n: nd.name }));
    }
    UI.renderLibrary();
  },
  /** Delete, from the ⋯ menu: the example of a first start is not a file, so there is nothing to delete. */
  deleteOpen() {
    if (S.owner && Owner.draft === S.doc.id) return UI.toast(t('ownDraft'));
    return this.current(id => this.deleteDoc(id));
  },
  async deleteDoc(id) {
    if (S.owner) return Owner.del(id);
    const d = Docs.load(id) || (S.doc.id === id ? S.doc : null);
    if (!d) return;
    if (!(await UI.confirm(t('del'), t('confirmDelete', { n: d.name }), t('del'), true))) return;
    Docs.remove(id);
    if (S.doc.id === id) {
      const next = Docs.index()[0];
      if (next) this.openDoc(Docs.load(next.id));
      else {
        S.doc = null; // nothing of the deleted chart is saved again
        this.newDoc();
      }
    }
    UI.renderLibrary();
  },
  async importShared(id) {
    try {
      const d = await Net.get(id);
      const nd = Model.normalize({
        id: Util.newId(),
        name: d.name,
        code: d.code,
        src: d.src,
        mode: d.mode,
        dir: d.dir,
        theme: Valid.theme(d.theme),
        bg: Valid.bg(d.bg),
        sharedId: id,
        sharedRev: d.rev
      });
      Docs.save(nd);
      this.openById(nd.id);
      UI.toast(t('openOk', { n: d.name }));
    } catch (e) {
      UI.toast(e.message, 'err');
    }
  },
  async deleteShared(id) {
    if (!(await UI.confirm(t('del'), t('confirmDelete', { n: id }), t('del'), true))) return;
    try {
      await Net.del(id);
    } catch (e) {
      UI.toast(e.message, 'err');
    }
    UI.renderLibrary();
  },
  /** Replace the current content with a template (simple workflow text or Mermaid). Previous content goes to History. */
  loadTemplate({ mode, src, code, dir }) {
    if (S.review) return;
    Model.sync();
    Docs.snapshot(S.doc, true);
    if (mode === 'simple') Object.assign(S.doc, { mode: 'simple', src, dir: dir || S.doc.dir || 'TD' });
    else Object.assign(S.doc, { mode: 'mermaid', code });
    Model.normalize(S.doc);
    this.applyDocToUi(true);
    this.saveNow(true);
    UI.toast(t('presetLoaded'));
  },
  replaceCode(code) {
    this.loadTemplate({ mode: 'mermaid', code });
  },
  loadPreset(key) {
    const w = WF_TEMPLATES.find(x => x.key === key);
    const named = x =>
      Valid.name(x[S.lang].replace(/ \/ /g, ' – ')).ok ? x[S.lang].replace(/ \/ /g, ' – ') : undefined;
    if (w) return this.newFrom({ mode: 'simple', src: w.src, dir: w.dir, name: named(w) });
    const p = PRESETS.find(x => x.key === key);
    if (p) this.newFrom({ mode: 'mermaid', code: p.code, name: named(p) });
  },
  setDir(v) {
    if (!S.doc) return;
    S.doc.dir = Simple.DIRS.includes(v) ? v : 'TD';
    S.fitOnNextRender = true;
    Model.sync();
    if (!S.review) this.saveNow(true);
    Render.run();
    Live.metaChanged();
  },
  async toAdvanced() {
    if (S.review || !Model.isSimple(S.doc)) return;
    if (Live.on) {
      UI.toast(t('liveNoMode'), 'warn', 5000);
      return;
    }
    if (!(await UI.confirm(t('toAdvTitle'), t('toAdvMsg'), t('editAsMermaid')))) return;
    Model.sync();
    Docs.snapshot(S.doc, true);
    S.doc.mode = 'mermaid';
    this.applyDocToUi(false);
    this.saveNow(true);
  },
  async toSimple() {
    if (S.review || Model.isSimple(S.doc)) return;
    if (Live.on) {
      UI.toast(t('liveNoMode'), 'warn', 5000);
      return;
    }
    if (typeof S.doc.src !== 'string') {
      UI.dialog({
        title: t('backToSimple'),
        html: `<p class="note">${Util.esc(t('noSimpleSrc'))}</p>`,
        buttons: [{ label: t('ok'), value: null, primary: true }]
      });
      return;
    }
    Model.sync();
    const unchanged = Simple.compile(S.doc.src, { dir: S.doc.dir }).code === S.doc.code;
    if (!unchanged && !(await UI.confirm(t('toSimpleTitle'), t('toSimpleMsg'), t('backToSimple')))) return;
    Docs.snapshot(S.doc, true);
    S.doc.mode = 'simple';
    Model.normalize(S.doc);
    this.applyDocToUi(false);
    this.saveNow(true);
  },
  /** Clicking a shape in the preview selects its line in the workflow text. */
  revealNode(g, ev) {
    if (!Model.isSimple(S.doc)) return;
    const m = (g.id || '').match(/^flowchart-(.+)-\d+$/),
      comp = S.compiledShown || S.compiled;
    if (!m || !comp) return;
    if (ev && comp.blockMap && comp.blockMap[m[1]]) Subs.pop(m[1], ev.clientX, ev.clientY);
    else Subs.hidePop();
    const line = comp.lineOf[m[1]];
    if (!line) return;
    if (S.review && !document.body.classList.contains('showcode')) Review.toggleCode();
    Editor.jumpToLine(line);
  },
  togglePanel(which) {
    const key = which === 'mmd' ? 'showMermaid' : 'showGuide',
      other = which === 'mmd' ? 'showGuide' : 'showMermaid';
    const on = !S.settings[key];
    this.setSetting(key, on);
    if (on) this.setSetting(other, false); // one panel at a time keeps the editor usable
    this.applyPanels();
    if (on && which === 'mmd' && S.review && !document.body.classList.contains('showcode')) Review.toggleCode(); // the panel is beside the text
  },
  applyPanels() {
    $('mmdPanel').classList.toggle('hidden', !S.settings.showMermaid);
    $('guidePanel').classList.toggle('hidden', !S.settings.showGuide);
    $('mmdToggle').setAttribute('aria-pressed', String(!!S.settings.showMermaid));
    $('guideToggle').setAttribute('aria-pressed', String(!!S.settings.showGuide));
    this.updateMermaidPanel();
  },
  updateMermaidPanel() {
    const o = $('mmdOut');
    if (o && S.doc && S.settings.showMermaid) o.textContent = S.doc.code || '';
  },
  async copyMermaid() {
    Model.sync();
    const ok = await Util.copyText(S.doc.code || '');
    UI.toast(ok ? t('copiedCode') : t('copyFail'), ok ? 'ok' : 'err');
  },
  /** Editor follows the text: right-to-left (and right-aligned) for Hebrew workflows, left-to-right for Mermaid code. */
  applyEditorDir() {
    const e = ed();
    if (!e) return;
    const rtl = !!S.doc && Model.isSimple(S.doc) && Model.isRtl(S.doc);
    e.style.direction = rtl ? 'rtl' : 'ltr';
    e.style.unicodeBidi = rtl ? 'normal' : '';
    e.style.textAlign = rtl ? 'right' : '';
    const w = e.parentNode;
    if (w) w.dir = rtl ? 'rtl' : 'ltr';
    document.body.classList.toggle('textrtl', rtl);
    const sel = $('textDirSelect');
    if (sel && S.doc) sel.value = S.doc.textDir || 'auto';
  },
  setTextDir(v) {
    if (!S.doc || S.review) return;
    Model.sync();
    S.doc.textDir = ['auto', 'rtl', 'ltr'].includes(v) ? v : 'auto';
    Model.sync();
    this.applyEditorDir();
    S.fitOnNextRender = true;
    this.saveNow(true);
    Render.run();
    Live.metaChanged();
  },
  guideHtml() {
    const he = S.lang === 'he';
    const rows = he
      ? [
          ['שלב', 'סתם שורה', 'בדיקת מלאי'],
          ['שאלה', 'שורה שמסתיימת ב-?', 'יש במלאי?'],
          ['תשובות', 'שורות מוזחות עם „תשובה:”', '  כן: שליחה ללקוח\n  לא: הזמנת רכש'],
          ['כמה שלבים בתשובה', 'מתחת לתשובה, מוזח עוד', '  לא:\n    הזמנת רכש\n    המתנה לסחורה'],
          ['חזרה לשלב', '„חזור ל…” או →', 'חזור לבדיקת מלאי'],
          ['סיום', 'סוף: …', 'סוף: ההזמנה נשלחה'],
          ['נתונים', 'נתונים: …', 'נתונים: SQL Server'],
          ['הערה בתוך בלוק', 'שורה מוזחת „הערה:” מתחת לבלוק', 'בדיקת מלאי\n  הערה: לפי ה-ERP'],
          ['כניסה לתת-תהליך', '„כניסה: שם” בתת-התהליך, „עבור ל…: כניסה” בראשי', 'עבור לאישור: דחוף'],
          ['ענפים בלי שאלה (עץ)', 'שורות מוזחות מתחת לשלב', 'יידוע הלקוח\n  מייל: שליחת מייל\n  SMS'],
          ['התחלות במקביל', '„במקביל:” ומתחתיו המסלולים, מוזחים', 'במקביל:\n  חיישן א\n  חיישן ב\nאיחוד נתונים'],
          ['רמה ריקה', '„...” (או „... 2”) – משאיר רמה ריקה במקום הזה', '  לא:\n    ...\n    רישום תקלה'],
          ['הערה לקטע', '„קטע: …” עד „קטע: סוף” – פס הערה על הרמות', 'קטע: מכאן תקשורת באתרנט'],
          [
            'קטעים חופפים',
            '„קטע: סוף שם” מסיים את הקטע הזה; האחרים נשארים פתוחים',
            'קטע: אתרנט\nהתחברות\nקטע: מוצפן\nשליחה\nקטע: סוף אתרנט'
          ],
          [
            'קטע בתוך ענף',
            'לא לוקח בלוקים של הענפים האחרים; „קטע לרוחב:” – לרוחב כל התרשים; קטעים עם אותו שם הם קטע אחד',
            '  אתר:\n    קטע: אינטרנט\n    בדיקת עגלה'
          ],
          [
            'ענף מחוץ לקטע',
            '„קטע: ללא שם” – תת-הענף הזה לא בקטע; „קטע: משרד” מיד אחריו – בקטע אחר',
            '      שובר:\n        קטע: ללא אינטרנט\n        קטע: משרד'
          ],
          ['טקסט על חץ חזרה', '„תווית:” לפני החזרה', '  תעשה C\n  חזור: -> תעשה B'],
          [
            'חץ דו-כיווני',
            '„הלוך ושוב ל…” (או <->) ושלב אחר – קו כפול; לא שאלות או סיומים',
            '  אתרנט: הלוך ושוב ליחידת חיישן'
          ],
          ['קבוצה / מחלקה', '# שם (נתיב לאורך הזרימה)', '# מחסן'],
          ['תת-תהליך מקומי', 'בלוק + קטע „== שם ==” בסוף', 'תת-תהליך: אישור\n\n== אישור ==\nבדיקת הבקשה'],
          ['תת-תהליך משותף', 'תרשים נפרד, עם @', 'תת-תהליך: @אישור'],
          [
            'אותו תת-תהליך פעמיים',
            '„שם = תת-תהליך” נותן לכל בלוק שם משלו עבור „חזור ל…”',
            'תת-תהליך: בדיקה ראשונה = אישור\nתת-תהליך: בדיקה שנייה = אישור\nחזור לבדיקה שנייה'
          ],
          ['כמה יציאות', 'שורות סוף: בתת-התהליך = תשובות', 'תת-תהליך: אישור\n  אושר: שליחה\n  נדחה: סוף: בוטל'],
          ['הערה', '// …', '// לא יוצג בתרשים']
        ]
      : [
          ['Step', 'any plain line', 'Check stock'],
          ['Question', 'line ending with ?', 'In stock?'],
          ['Answers', 'indented "answer:" lines', '  Yes: Ship to customer\n  No: Order more'],
          ['Several steps in an answer', 'indent further below it', '  No:\n    Create PO\n    Wait for goods'],
          ['Go back / jump', '→ or "go to"', '→ Check stock'],
          ['End', 'end: …', 'end: Order shipped'],
          ['Data / database', 'data: …', 'data: SQL Server'],
          [
            'Note inside a block',
            'an indented "note:" line under the block',
            'Check stock\n  note: Use the ERP figure'
          ],
          [
            'Entry into a sub-flow',
            '"in: Name" in the sub-flow, "→ Sub: Entry" in the main flow',
            '→ Approval: Urgent'
          ],
          [
            'Branches without a question (tree)',
            'indented lines under a step',
            'Notify customer\n  Email: Send email\n  SMS'
          ],
          [
            'Parallel starts',
            '"parallel:" with the paths indented under it',
            'parallel:\n  Sensor A\n  Sensor B\nFuse data'
          ],
          ['Empty level', '"..." (or "... 2") leaves a level empty here', '  No:\n    ...\n    Log fault'],
          [
            'Comment over a section',
            '"section: …" until "section: end" – a band over those levels',
            'section: Ethernet from here on'
          ],
          [
            'Overlapping sections',
            '"section: end Name" ends that one; the others stay open',
            'section: Ethernet\nConnect\nsection: Encrypted\nSend\nsection: end Ethernet'
          ],
          [
            'Section inside a branch',
            'never takes the other branches; "section all:" goes across the chart; one name = one section',
            '  Online:\n    section: Web\n    Check cart'
          ],
          [
            'Branch left out',
            '"section: no Name" – this sub-branch is not in it; "section: Office" right after – in another one',
            '      Voucher:\n        section: no Web\n        section: Office'
          ],
          ['Text on a go-to arrow', '"label:" in front of the go-to', '  Do C\n  Back: → Do B'],
          [
            'Two-way arrow',
            '"<->" (or ↔) and another step – a double line; not questions or ends',
            '  Ethernet: <-> Sensor unit'
          ],
          ['Group / department', '# name (a lane across the flow)', '# Warehouse'],
          [
            'Local sub-flow',
            'a block + a "== name ==" section at the end',
            'sub: Approval\n\n== Approval ==\nCheck request'
          ],
          ['Shared sub-flow', 'a separate chart, with @', 'sub: @Approval'],
          [
            'The same sub-flow, used twice',
            '"name = sub-flow" gives each block its own name for go-to',
            'sub: First check = Approval\nsub: Second check = Approval\n→ Second check'
          ],
          [
            'Several exits',
            'the end: lines of the sub-flow = answers',
            'sub: Approval\n  Approved: Ship\n  Rejected: end: Cancelled'
          ],
          ['Comment', '// …', '// not shown']
        ];
    return `<div class="guide">${rows
      .map(
        r =>
          `<b style="color:var(--text);font-size:12px">${Util.esc(r[0])}</b><div style="display:flex;gap:10px;align-items:baseline;flex-wrap:wrap"><span style="display:inline-flex;flex-direction:column;gap:2px">${r[2]
            .split('\n')
            .map(l => `<code dir="auto" style="display:block">${Util.esc(l)}</code>`)
            .join('')}</span><span style="font-size:11px">${Util.esc(r[1])}</span></div>`
      )
      .join('')}</div>
      <p style="margin:10px 0 0;font-size:11.5px">${he ? 'אחרי התשובות, השורה הלא-מוזחת הבאה מחברת את כל הענפים. Enter שומר על ההזחה; Enter בשורה ריקה חוזר רמה אחת. לחיצה על צורה בתרשים מסמנת את השורה שלה.' : 'After the answers, the next un-indented line joins all branches again. Enter keeps the indentation; Enter on an empty line steps one level back. Click a shape in the diagram to find its line.'}</p>
      <p style="margin:6px 0 0;font-size:11.5px">${he ? 'בלוק ⊕ הוא תת-תהליך: לחיצה כפולה פותחת אותו, לחיצה רגילה מציעה „הרחבה במקום”. סרגל הנתיב מעל התרשים מחזיר לרמה הקודמת.' : 'A ⊕ block is a sub-flow: double-click opens it, a single click offers "Expand here". The path bar above the diagram takes you back up.'}</p>`;
  },
  renderGuide() {
    const b = $('guideBody');
    if (b) b.innerHTML = this.guideHtml();
  },
  setTheme(v) {
    S.doc.theme = Valid.theme(v);
    Render.configured = null;
    if (!S.review) this.saveNow(true);
    Render.run();
    Live.metaChanged();
  },
  setBg(v) {
    S.doc.bg = Valid.bg(v);
    $('canvasViewport').className = 'bg-' + S.doc.bg;
    if (!S.review) this.saveNow(true);
    Live.metaChanged();
    let drawn = false;
    if (S.doc.bg === 'light' && S.doc.theme === 'dark') {
      $('themeSelect').value = 'default';
      this.setTheme('default');
      drawn = true;
    }
    if (S.doc.bg === 'dark' && (S.doc.theme === 'default' || S.doc.theme === 'neutral' || S.doc.theme === 'forest')) {
      $('themeSelect').value = 'dark';
      this.setTheme('dark');
      drawn = true;
    }
    this.syncLook();
    if (!drawn && Model.isSimple(S.doc)) Render.run(); // section, label and line colours follow the background
  },
  setAutoRender(v) {
    S.autoRender = v;
    document.body.classList.toggle('manual', !v);
    this.setSetting('autoRender', v);
    if (v) Render.run();
  },
  toggleLang() {
    S.lang = S.lang === 'en' ? 'he' : 'en';
    this.setSetting('lang', S.lang);
    UI.applyI18n();
    Guides.langChanged();
    Render.run(); // words the app itself writes into the chart ("4 steps") follow the language
  },
  async copyCode() {
    const ok = await Util.copyText(ed().value);
    UI.toast(ok ? t('copiedCode') : t('copyFail'), ok ? 'ok' : 'err');
  },
  initSplitter() {
    const sp = $('splitter'),
      ep = $('editorPanel');
    ep.style.width = S.settings.editorWidth + '%';
    sp.addEventListener('pointerdown', e => {
      sp.classList.add('drag');
      sp.setPointerCapture(e.pointerId);
      const mv = ev => {
        const W = document.body.clientWidth;
        let x = (ev.clientX / W) * 100;
        if (S.lang === 'he') x = 100 - x;
        x = Math.min(75, Math.max(20, x));
        ep.style.width = x + '%';
        S.settings.editorWidth = Math.round(x);
      };
      const up = () => {
        sp.classList.remove('drag');
        sp.removeEventListener('pointermove', mv);
        sp.removeEventListener('pointerup', up);
        this.setSetting('editorWidth', S.settings.editorWidth);
        View.apply();
      };
      sp.addEventListener('pointermove', mv);
      sp.addEventListener('pointerup', up);
    });
  },
  initKeys() {
    addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        Render.run();
      } else if (mod && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        if (S.review) return;
        if (e.shiftKey) Files.saveProject();
        else if (this.saveNow()) UI.toast(t('saved'));
      } else if (mod && (e.key === 'o' || e.key === 'O')) {
        e.preventDefault();
        if (!S.review) UI.openLibrary();
      }
    });
    document.addEventListener('click', () => UI.closeMenus());
    // a choice closes its menu first, so that what it opens gets the focus
    document.addEventListener(
      'click',
      e => {
        const x = e.target.closest && e.target.closest('.menu .mi');
        if (x && !('keep' in x.dataset)) UI.closeMenus(true);
      },
      true
    );
    let width = innerWidth;
    addEventListener('resize', () => {
      if (innerWidth !== width) UI.closeMenus(); // not for a tablet's keyboard, which changes the height only
      width = innerWidth;
    });
    document.addEventListener('keydown', e => UI.menuKey(e), true);
    $('docName').addEventListener('change', () => {
      const nv = Valid.name($('docName').value);
      if (!nv.ok) {
        UI.toast(nv.msg, 'err');
        $('docName').value = S.doc.name;
        return;
      }
      S.doc.name = nv.value;
      this.saveNow();
      document.title = S.doc.name + ' – FlowChartCreation';
      Live.metaChanged();
    });
    $('docName').addEventListener('keydown', e => {
      if (e.key === 'Enter') e.target.blur();
    });
    addEventListener('beforeunload', e => {
      if (S.review) return;
      const ok = this.saveNow(true);
      if (Live.on && Live.unsafe) {
        e.preventDefault();
        e.returnValue = t('unsavedLeave');
      } else if (S.owner ? !ok || Owner.unsafe : !ok || !S.storageOk) {
        e.preventDefault();
        e.returnValue = t('unsavedLeave');
      }
    });
    addEventListener('storage', e => {
      if (e.key === LS_PREFIX + 'index' && UI.libOpen) UI.renderLibrary();
    });
  },
  async init() {
    // 1) environment checks
    if (typeof mermaid === 'undefined' || typeof Simple === 'undefined') {
      this.fatal(t('fatalLib', { l: typeof mermaid === 'undefined' ? 'Mermaid' : 'Simple' }));
      return;
    }
    if (!window.jspdf) this.fatal(t('fatalLib', { l: 'jsPDF' }));
    S.storageOk = Store.available();
    await Owner.init(); // the computer that runs the server: the charts are files there
    if (!S.storageOk && !S.owner) $('bannerStorage').classList.remove('hidden');
    SaveDir.load(); // safety check for the remembered save folders
    // 2) settings
    const st = Store.get('settings', {});
    if (st && typeof st === 'object') Object.assign(S.settings, st);
    if (!THEMES.length || !PDF_MODES.includes(S.settings.pdfMode)) S.settings.pdfMode = 'fit';
    if (![2, 3, 4].includes(S.settings.exportScale)) S.settings.exportScale = 3;
    if (!['shown', 'expanded', 'pages'].includes(S.settings.subExport)) S.settings.subExport = 'shown';
    S.settings.blockColors = Colors.clean(S.settings.blockColors);
    S.settings.editorWidth = Math.min(75, Math.max(20, +S.settings.editorWidth || 42));
    S.lang = S.settings.lang || ((navigator.language || '').startsWith('he') ? 'he' : 'en');
    S.autoRender = S.settings.autoRender !== false;
    $('autoRenderToggle').checked = S.autoRender;
    document.body.classList.toggle('manual', !S.autoRender);
    UI.applyI18n();
    Editor.init();
    View.initPan();
    Files.initDrop();
    this.initSplitter();
    this.initKeys();
    setTimeout(() => LiveKeep.init(), 400); // live text an earlier window could not hand over
    // 3) review mode?
    const params = new URLSearchParams(location.search);
    if (params.get('view')) {
      window.__fccAppReady = true;
      S.doc = { id: 'review', name: '', code: '', mode: 'mermaid', theme: 'dark', bg: 'dark' };
      await Review.start(params.get('view'));
      return;
    }
    if (params.get('live')) {
      S.doc = Model.normalize({ id: 'live', name: 'Live', mode: 'simple', src: '', theme: 'dark', bg: 'dark' });
      window.__fccAppReady = true;
      await Live.start(params.get('live'));
      return;
    }
    // 4) restore last work (with index repair)
    Docs.repairIndex();
    let doc = S.settings.lastId && Docs.load(S.settings.lastId);
    if (!doc && S.owner && S.settings.lastId) doc = await Owner.lostChart(S.settings.lastId);
    if (!doc) {
      const first = Docs.index()[0];
      doc = first && Docs.load(first.id);
    }
    if (!doc && S.owner) {
      if (S.settings.showGuide == null) this.setSetting('showGuide', true); // first start: the short guide is open
      Owner.openDraft();
      window.__fccAppReady = true;
      if (params.get('selftest') === '1') window.__selftest = await Tests.run();
      else Owner.welcome();
      return;
    }
    if (!doc) {
      // migrate legacy v1 autosave if present, else start with a template
      const w = WF_TEMPLATES[S.lang === 'he' ? 0 : 1];
      doc = Model.normalize({
        id: Util.newId(),
        name: S.lang === 'he' ? 'התהליך הראשון שלי' : 'My first workflow',
        mode: 'simple',
        src: w.src,
        dir: w.dir,
        theme: 'dark',
        bg: 'dark'
      });
      if (S.settings.showGuide == null) this.setSetting('showGuide', true);
      try {
        Docs.save(doc);
      } catch {}
    }
    this.openDoc(doc);
    window.__fccAppReady = true;
    Net.detect();
    if (params.get('selftest') === '1') {
      window.__selftest = await Tests.run();
    }
  }
};

window.addEventListener('load', () => {
  App.init().catch(e => App.fatal('Startup error: ' + (e.message || e)));
});
