/* ---------------------------- editor ---------------------------- */
const Editor = {
  init() {
    const e = ed();
    e.addEventListener('input', () => {
      Live.onInput();
      this.updateMeta();
      App.onCodeChanged();
    });
    e.addEventListener('scroll', () => {
      $('gutter').scrollTop = e.scrollTop;
    });
    e.addEventListener('keydown', ev => {
      if (
        ev.key === 'Enter' &&
        !ev.ctrlKey &&
        !ev.metaKey &&
        !ev.altKey &&
        !ev.shiftKey &&
        !e.readOnly &&
        Model.isSimple(S.doc) &&
        e.selectionStart === e.selectionEnd
      ) {
        // smart indentation: keep indent; go deeper after a question or an empty "answer:"; an empty indented line steps back out
        const pos = e.selectionStart,
          ls = e.value.lastIndexOf('\n', pos - 1) + 1,
          before = e.value.slice(ls, pos);
        const ind = before.length - before.trimStart().length,
          tx = before.trim();
        ev.preventDefault();
        if (!tx && ind > 0) {
          const ni = Math.max(0, ind - 2);
          e.setRangeText(' '.repeat(ni), ls, pos, 'end');
          e.dispatchEvent(new Event('input'));
          return;
        }
        const deeper = /[?？]$/.test(tx) || /^(if|אם)\s/i.test(tx) || /^[^:]{1,40}:$/.test(tx);
        e.setRangeText('\n' + ' '.repeat(ind + (deeper ? 2 : 0)), pos, pos, 'end');
        e.dispatchEvent(new Event('input'));
        return;
      }
      if (ev.key === 'Tab' && !ev.ctrlKey && !ev.altKey && !e.readOnly) {
        ev.preventDefault();
        const s = e.selectionStart,
          en = e.selectionEnd;
        if (ev.shiftKey) {
          const ls = e.value.lastIndexOf('\n', s - 1) + 1;
          const m = e.value.slice(ls).match(/^ {1,4}/);
          if (m) {
            e.setRangeText('', ls, ls + m[0].length, 'preserve');
          }
        } else {
          e.setRangeText('    ', s, en, 'end');
        }
        e.dispatchEvent(new Event('input'));
      }
    });
    this.updateMeta();
  },
  updateMeta() {
    const v = ed().value;
    let n = 1;
    for (let i = v.indexOf('\n'); i !== -1; i = v.indexOf('\n', i + 1)) n++;
    $('charCounter').classList.toggle('hidden', v.length < LIMITS.codeChars * 0.8); // only when the limit is near
    $('charCounter').textContent =
      `${n} ${t('lines')} · ${v.length.toLocaleString()} / ${LIMITS.codeChars.toLocaleString()} ${t('chars')}`;
    const g = $('gutter');
    let html = '';
    const marks = S.lineMarks || {},
      lm = Live.on ? Live.marks() : {};
    // the line-number column only changes with the line count or the marks – not on every keystroke
    const sig = n + '|' + JSON.stringify(marks) + '|' + (Live.on ? JSON.stringify(lm) : '');
    if (g._sig === sig) {
      g.scrollTop = ed().scrollTop;
      return;
    }
    g._sig = sig;
    for (let i = 1; i <= n; i++) {
      const p = lm[i] && lm[i][0];
      if (p && !marks[i])
        html += `<div class="liveline" style="background:${/^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#888'}" title="${Util.esc(lm[i].map(x => x.name).join(', '))}">${i}</div>`;
      else html += `<div${marks[i] ? ` class="${marks[i]}line"` : ''}>${i}</div>`;
    }
    g.innerHTML = html;
    g.scrollTop = ed().scrollTop;
  },
  /** Caret positions of text a, carried over to text b (the part that changed lies in between). */
  mover(a, b) {
    let p = 0,
      q = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
    return x => (x <= p ? x : x >= a.length - q ? x + b.length - a.length : Math.min(x, b.length - q));
  },
  set(code) {
    ed().value = code;
    this.updateMeta();
    if (Live.on && !Live.applying) Live.onInput();
  },
  /** Insert a snippet on a new line below the caret line, with the right indentation, and select its placeholder. */
  async insert(kind) {
    const e = ed();
    if (e.readOnly) return;
    let text, sel;
    if (kind === 'goto') {
      Model.sync();
      const names = [
        ...new Set(((S.compiled && S.compiled.nodes) || []).filter(x => x.shape !== 'end').map(x => x.text))
      ];
      if (!names.length) {
        UI.toast(t('gotoEmpty'), 'warn');
        return;
      }
      const pick = await UI.dialog({
        title: t('gotoTitle'),
        html: `<div class="pick">${names.map((nm, i) => `<button data-pick="${i}">${Util.esc(nm)}</button>`).join('')}</div>`,
        buttons: [{ label: t('cancel'), value: null }],
        onOpen: w =>
          w.querySelectorAll('[data-pick]').forEach(
            b =>
              (b.onclick = () => {
                w._pick = +b.dataset.pick;
                w.querySelector('[data-x]').click();
              })
          ),
        returnPick: true
      });
      const idx = UI._lastPick;
      UI._lastPick = null;
      if (idx == null) return;
      text = (S.lang === 'he' ? 'חזור ל' : '→ ') + names[idx];
      sel = null;
    } else {
      const map = {
        note: ['snipNote', 'snipNoteSel'],
        branch: ['snipBranch', 'snipBranchSel'],
        step: ['snipStep', 'snipStep'],
        question: ['snipQ', 'snipQSel'],
        end: ['snipEnd', 'snipEndSel'],
        data: ['snipData', 'snipDataSel'],
        group: ['snipGroup', 'snipGroupSel']
      };
      text = t(map[kind][0]);
      sel = t(map[kind][1]);
    }
    const v = e.value,
      pos = e.selectionEnd,
      ls = v.lastIndexOf('\n', pos - 1) + 1;
    let le = v.indexOf('\n', pos);
    if (le < 0) le = v.length;
    const line = v.slice(ls, le),
      tx = line.trim();
    let ind = line.length - line.trimStart().length;
    if (/[?？]$/.test(tx) || /^[^:]{1,40}:$/.test(tx)) ind += 2;
    if (kind === 'group') ind = 0;
    if (kind === 'note') {
      ind += 2;
      text = t('snipNote');
      sel = t('snipNoteSel');
    } // a note always goes under the current block
    if (kind === 'branch') {
      // under a plain step: indented lines = branches from it; otherwise a new step with two branches
      const c = tx ? Simple.classify(tx) : null;
      if (c && c.type === 'node' && c.shape !== 'end' && !/^[^:]{1,40}:/.test(tx)) {
        text = t('snipBranchKids');
        ind += 2;
      }
      sel = t('snipBranchSel');
    }
    const block = text
      .split('\n')
      .map(l => ' '.repeat(ind) + l)
      .join('\n');
    const insertAt = tx ? le : ls,
      prefix = tx ? '\n' : '',
      suffix = !tx && le < v.length ? '' : '';
    e.setRangeText(prefix + block + suffix, insertAt, tx ? le : le, 'end');
    const start = insertAt + prefix.length;
    if (sel) {
      const k = block.indexOf(sel);
      if (k >= 0) e.setSelectionRange(start + k, start + k + sel.length);
    }
    e.focus();
    e.dispatchEvent(new Event('input'));
  },
  jumpToLine(n) {
    if (!n) return;
    const e = ed(),
      lines = e.value.split('\n');
    let pos = 0;
    for (let i = 0; i < n - 1 && i < lines.length; i++) pos += lines[i].length + 1;
    e.focus();
    e.setSelectionRange(pos, pos + (lines[n - 1] || '').length);
    const lh = parseFloat(getComputedStyle(e).lineHeight) || 20;
    e.scrollTop = Math.max(0, (n - 4) * lh);
  }
};
