/* ------------------------- history / audit ------------------------- */
// Who changed a shared diagram, what changed and why (people and agents), with Restore.
const Audit = {
  async open(id, name) {
    if (!ID_RE.test(id || '')) return;
    if (!S.server) await Net.detect();
    if (!S.server) {
      UI.toast(t('shareNeedServer'), 'warn');
      return;
    }
    let entries = [];
    try {
      entries = ((await Net.api('GET', 'diagrams/' + encodeURIComponent(id) + '/audit')).entries || []).filter(
        e => e && typeof e === 'object'
      );
    } catch (e) {
      UI.toast(e.message, 'err');
      return;
    }
    const latest = entries.reduce(
      (m, e) => (Number.isInteger(e.rev) && e.action !== 'delete' ? Math.max(m, e.rev) : m),
      0
    );
    const actLabel = a =>
      t(
        'auditAct_' +
          (['create', 'update', 'publish', 'live-edit', 'restore', 'delete'].includes(a) ? a.replace('-', '') : 'other')
      );
    const list = (arr, cls) =>
      arr && arr.length
        ? arr
            .slice(0, 12)
            .map(x => `<span class="${cls}">${Util.esc(x)}</span>`)
            .join(', ') + (arr.length > 12 ? ' …' : '')
        : '';
    const html = entries.length
      ? entries
          .slice()
          .reverse()
          .map((e, i) => {
            const a = e.actor || {},
              isAgent = a.type === 'agent',
              sm = e.summary || {};
            const bits = [];
            if (sm.steps_added && sm.steps_added.length)
              bits.push(Util.esc(t('auditStepsAdded')) + ' ' + list(sm.steps_added, 'add'));
            if (sm.steps_removed && sm.steps_removed.length)
              bits.push(Util.esc(t('auditStepsRemoved')) + ' ' + list(sm.steps_removed, 'rem'));
            if (sm.renamed)
              bits.push(Util.esc(t('auditRenamed', { a: sm.renamed.from || '', b: sm.renamed.to || '' })));
            if (Number.isFinite(sm.lines_added))
              bits.push(Util.esc(t('auditLines', { a: sm.lines_added, r: sm.lines_removed || 0 })));
            const diff =
              Array.isArray(e.diff) && e.diff.length
                ? `<details><summary class="sm">${Util.esc(t('auditShowDiff'))}</summary><pre>${e.diff.map(l => `<span class="${l.startsWith('+') && !l.startsWith('+++') ? 'a' : l.startsWith('-') && !l.startsWith('---') ? 'r' : ''}">${Util.esc(String(l))}</span>`).join('\n')}</pre></details>`
                : '';
            const canRestore =
              Number.isInteger(e.rev) && e.rev < latest && e.action !== 'delete' && !(S.server && S.server.read_only);
            return `<div class="au${isAgent ? ' agent' : ''}"><div class="hd">${isAgent ? `<span class="tag agent"><svg class="i"><use href="#i-robot"/></svg>${Util.esc(t('auditAgent'))}</span>` : ''}
        <span class="who" dir="auto">${Util.esc(a.name || '?')}</span><span class="act">${Util.esc(actLabel(e.action))} · ${Util.esc(t('rev', { r: Number.isInteger(e.rev) ? e.rev : '?' }))} · ${Util.esc(String(e.when || ''))}</span><span class="sp"></span>
        ${canRestore ? `<button class="btn sm" data-restore="${e.rev}"><svg class="i"><use href="#i-hist"/></svg>${Util.esc(t('auditRestore'))}</button>` : ''}</div>
        ${e.reason ? `<div class="why" dir="auto">${isAgent ? '<b>' + Util.esc(t('auditWhy')) + '</b> ' : ''}${Util.esc(String(e.reason))}</div>` : ''}
        ${bits.length ? `<div class="sm">${bits.join(' · ')}</div>` : ''}${diff}</div>`;
          })
          .join('')
      : `<p class="note">${Util.esc(t('auditEmpty'))}</p>`;
    const res = await UI.dialog({
      title: t('auditTitle') + (name ? ' – ' + name : ''),
      size: 'md',
      html: `<p class="note" style="margin-top:0">${Util.esc(t('auditIntro'))}</p>${html}`,
      buttons: [{ label: t('close'), value: null, primary: true }],
      onOpen: w =>
        w.querySelectorAll('[data-restore]').forEach(
          b =>
            (b.onclick = () => {
              const rev = +b.dataset.restore;
              w.querySelector('[data-x]').click();
              Audit.restore(id, rev);
            })
        )
    });
    void res;
  },
  async restore(id, rev) {
    if (!(await UI.confirm(t('auditRestore'), t('auditRestoreQ', { r: rev }), t('auditRestore')))) return;
    try {
      const r = await Net.api('POST', 'diagrams/' + encodeURIComponent(id) + '/restore', {
        rev,
        author: S.settings.author || 'anonymous'
      });
      UI.toast(t('auditRestored', { r: rev, n: r.rev }));
      if (S.review && S.review.id === id) Review.refresh(false);
    } catch (e) {
      UI.toast(e.message, 'err', 6000);
    }
  }
};

/* ---------------------------- review ---------------------------- */
const Review = {
  timer: null,
  async start(id) {
    if (!ID_RE.test(id)) return false;
    await Net.detect();
    if (!S.server) {
      App.fatal(t('shareNeedServer'));
      return false;
    }
    document.body.classList.add('review');
    ed().readOnly = true;
    S.review = { id, rev: null };
    const ok = await this.refresh(true);
    if (!ok) return false;
    this.timer = setInterval(() => this.refresh(false), 4000);
    return true;
  },
  async refresh(first) {
    try {
      const d = await Net.get(S.review.id);
      if (d.rev === S.review.rev) return true;
      const updated = S.review.rev != null;
      S.review.rev = d.rev;
      S.review.data = d;
      S.doc = Model.normalize({
        id: 'review',
        name: d.name,
        code: d.code,
        src: d.src,
        mode: d.mode,
        dir: d.dir,
        theme: Valid.theme(d.theme),
        bg: Valid.bg(d.bg)
      });
      document.body.classList.toggle('simple', Model.isSimple(S.doc));
      App.applyDocToUi(first);
      $('bannerReview').classList.remove('hidden');
      $('bannerReview').querySelector('.lbl').textContent = t('reviewBanner', {
        n: d.name,
        a: d.author || '?',
        r: d.rev,
        t: Util.fmtTime(d.updated * 1000)
      });
      document.title = d.name + ' – FlowChartCreation';
      if (updated) UI.toast(t('reviewUpdated', { r: d.rev }), 'ok');
      return true;
    } catch (e) {
      if (e.status === 404) {
        clearInterval(this.timer);
        App.fatal(t('reviewGone'));
        return false;
      }
      return true; // transient network error – keep polling
    }
  },
  toggleCode() {
    document.body.classList.toggle('showcode');
    setTimeout(() => View.fit(), 50);
  },
  copyToLibrary() {
    const d = S.review && S.review.data;
    if (!d) return;
    const nd = Model.normalize({
      id: Util.newId(),
      name: d.name,
      code: d.code,
      src: d.src,
      mode: d.mode,
      dir: d.dir,
      theme: Valid.theme(d.theme),
      bg: Valid.bg(d.bg),
      sharedId: S.review.id,
      sharedRev: d.rev
    });
    try {
      Docs.save(nd);
      App.setSetting('lastId', nd.id);
    } catch (e) {
      UI.toast(e.message, 'err');
      return;
    }
    location.href = location.pathname;
  },
  exit() {
    location.href = location.pathname;
  }
};
