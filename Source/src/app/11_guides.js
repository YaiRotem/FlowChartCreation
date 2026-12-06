/* ------------------------------ guides ------------------------------ */
// The user guide and the agents guide (README / AGENT_GUIDE, English and Hebrew) are built into this file,
// so they can be read offline. They follow the app's language.
const Guides = {
  data: null,
  cur: 'readme',
  langOverride: null,
  box: null,
  load() {
    if (this.data) return this.data;
    try {
      this.data = JSON.parse(($('fccDocs') || {}).textContent || '{}');
    } catch {
      this.data = {};
    }
    return this.data;
  },
  lang() {
    return this.langOverride || S.lang;
  },
  text(which, lang) {
    const d = this.load()[which] || {};
    return d[lang] || d.en || '';
  },
  open(which) {
    this.cur = which === 'agents' ? 'agents' : 'readme';
    this.langOverride = null;
    UI.dialog({
      title: t('guidesTitle'),
      size: 'xl',
      html: `<div class="gtabs"><button class="btn sm" data-g="readme"><svg class="i"><use href="#i-book"/></svg><span>${Util.esc(t('guideUser'))}</span></button><button class="btn sm" data-g="agents"><svg class="i"><use href="#i-robot"/></svg><span>${Util.esc(t('guideAgents'))}</span></button><span style="flex:1"></span><span class="note" style="margin:0" id="guideLangNote"></span></div><div class="md" id="guidesDoc"></div>`,
      buttons: [{ label: t('close'), value: null, primary: true }],
      onOpen: w => {
        this.box = w;
        w.querySelectorAll('[data-g]').forEach(
          b =>
            (b.onclick = () => {
              this.cur = b.dataset.g;
              this.langOverride = null;
              this.render();
            })
        );
        w.querySelector('#guidesDoc').addEventListener('click', e => {
          const a = e.target.closest('a[data-doc]');
          if (!a) return;
          e.preventDefault();
          this.cur = a.dataset.doc;
          this.langOverride = a.dataset.lang || null;
          this.render();
        });
        this.render();
      }
    }).then(() => {
      this.box = null;
    });
  },
  /** Called when the app language changes while the guides are open. */
  langChanged() {
    if (this.box && document.body.contains(this.box)) {
      this.langOverride = null;
      this.render();
    }
  },
  render() {
    const w = this.box;
    if (!w) return;
    const lang = this.lang(),
      body = w.querySelector('#guidesDoc');
    // labels follow the app language too (the language can change while the window is open)
    const h3 = w.querySelector('.mh h3');
    if (h3) h3.textContent = t('guidesTitle');
    const cl = w.querySelector('.mf .btn');
    if (cl) cl.textContent = t('close');
    w.querySelectorAll('[data-g]').forEach(b => {
      b.classList.toggle('primary', b.dataset.g === this.cur);
      b.lastChild.textContent = t(b.dataset.g === 'agents' ? 'guideAgents' : 'guideUser');
    });
    w.querySelector('.gtabs').dir = S.lang === 'he' ? 'rtl' : 'ltr';
    body.dir = lang === 'he' ? 'rtl' : 'ltr';
    body.lang = lang;
    body.innerHTML = this.md(this.text(this.cur, lang));
    body.scrollTop = 0;
    const note = w.querySelector('#guideLangNote');
    if (note) note.textContent = this.langOverride && this.langOverride !== S.lang ? t('guideOtherLang') : '';
  },
  /** Small, safe Markdown renderer: everything is escaped first; only known constructs become HTML. */
  md(src) {
    const esc = Util.esc,
      lines = String(src).replace(/\r\n?/g, '\n').split('\n'),
      out = [];
    const DOCS = {
      'README.md': ['readme', 'en'],
      'README_HE.md': ['readme', 'he'],
      'AGENT_GUIDE.md': ['agents', 'en'],
      'AGENT_GUIDE_HE.md': ['agents', 'he']
    };
    const inline = s => {
      const codes = [];
      let h = esc(s).replace(/`([^`]+)`/g, (m, c) => {
        codes.push(c);
        return '\u0000' + (codes.length - 1) + '\u0000';
      });
      h = h.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) =>
        /^docs\/[\w.-]+\.(png|jpe?g)$/i.test(url)
          ? `<img src="${url}" alt="${alt}" loading="lazy" onerror="this.remove()">`
          : ''
      );
      h = h.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, url) => {
        const raw = url.replace(/&amp;/g, '&');
        if (DOCS[raw]) return `<a href="#" data-doc="${DOCS[raw][0]}" data-lang="${DOCS[raw][1]}">${txt}</a>`;
        if (/^(https?:\/\/|mailto:)[^"'<>\s]+$/i.test(raw))
          return `<a href="${url}" target="_blank" rel="noopener noreferrer">${txt}</a>`;
        return txt;
      });
      h = h.replace(
        /&lt;(https?:\/\/[^\s&]+)&gt;/g,
        (m, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`
      );
      h = h.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<i>$2</i>');
      return h.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${esc(codes[+i])}</code>`);
    };
    const cells = row => {
      // split on | outside `code`
      const out2 = [];
      let cur = '',
        inCode = false;
      const r = row.trim().replace(/^\|/, '').replace(/\|$/, '');
      for (const ch of r) {
        if (ch === '`') inCode = !inCode;
        if (ch === '|' && !inCode) {
          out2.push(cur.trim());
          cur = '';
        } else cur += ch;
      }
      out2.push(cur.trim());
      return out2;
    };
    let i = 0,
      para = [];
    const flush = () => {
      if (para.length) {
        out.push('<p>' + para.map(inline).join(' ') + '</p>');
        para = [];
      }
    };
    while (i < lines.length) {
      const L = lines[i];
      if (/^\s*```/.test(L)) {
        flush();
        const code = [];
        i++;
        const ind = L.match(/^\s*/)[0].length;
        while (i < lines.length && !/^\s*```/.test(lines[i])) {
          code.push(lines[i].slice(Math.min(ind, lines[i].match(/^\s*/)[0].length)));
          i++;
        }
        i++;
        out.push(`<pre dir="ltr"><code>${esc(code.join('\n'))}</code></pre>`);
        continue;
      }
      if (!L.trim()) {
        flush();
        i++;
        continue;
      }
      let m;
      if ((m = /^(#{1,6})\s+(.*)$/.exec(L))) {
        flush();
        const n = m[1].length;
        out.push(`<h${n}>${inline(m[2])}</h${n}>`);
        i++;
        continue;
      }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(L)) {
        flush();
        out.push('<hr>');
        i++;
        continue;
      }
      if (/^\s*\|/.test(L) && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
        flush();
        const head = cells(L);
        i += 2;
        const rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) {
          rows.push(cells(lines[i]));
          i++;
        }
        out.push(
          `<div class="tw"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
        );
        continue;
      }
      if (/^\s*>/.test(L)) {
        flush();
        const q = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          q.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out.push(`<blockquote>${q.map(inline).join(' ')}</blockquote>`);
        continue;
      }
      if ((m = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(L))) {
        flush();
        const ordered = /\d/.test(m[2]),
          start = ordered ? parseInt(m[2], 10) : 1,
          items = [];
        while (i < lines.length) {
          const x = lines[i],
            mm = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(x);
          if (mm && mm[1].length < 2 && /\d/.test(mm[2]) === ordered) {
            items.push({ text: [mm[3]], sub: [] });
            i++;
            continue;
          }
          if (mm && mm[1].length >= 2 && items.length) {
            items[items.length - 1].sub.push(mm[3]);
            i++;
            continue;
          }
          if (x.trim() && /^\s{2,}\S/.test(x) && !/^\s*```/.test(x) && items.length) {
            items[items.length - 1].text.push(x.trim());
            i++;
            continue;
          }
          break;
        }
        const tag = ordered ? 'ol' : 'ul';
        out.push(
          `<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${items.map(it => `<li>${it.text.map(inline).join('<br>')}${it.sub.length ? `<ul>${it.sub.map(s => `<li>${inline(s)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</${tag}>`
        );
        continue;
      }
      para.push(L.trim());
      i++;
    }
    flush();
    return out.join('\n');
  }
};
