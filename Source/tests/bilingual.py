"""Bilingual check: every layout feature written once in English and once in Hebrew.

For each scenario pair, in all 4 directions and with the app UI in English and in Hebrew:
  1. browser checker: no issues; English and Hebrew give the same structure
  2. server checker (POST /api/check) gives the same Mermaid code and issues as the browser
  3. drawing: level layout applied; arrows down a level go bottom -> top; no arrow runs on
     top of another; no arrow crosses a block; blocks and labels never overlap;
     two-way arrows have two heads; section text in the right corner (Hebrew right,
     English left) and in the chosen place (inside / above / left / right); sections along branches: their own
     blocks inside the outline, every other block outside, no arrow label across a border
  4. arrows touch every block's real outline; top / bottom arrows of a question block use its tip
  5. real editor path: typed into the editor, the chart shows with no problems listed
Usage: python tests/bilingual.py URL     (the app served by server.py; run_all.py starts one)
       set FCC_SHOTS=folder to keep a screenshot of each UI language
"""
import asyncio, json, sys, os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'server_src'))
import workflow_text as W
import _common as C
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else None

S = []
def pair(name, en, he): S.append({'name': name, 'en': en.strip('\n'), 'he': he.strip('\n')})

pair('decision + labelled go-to', '''
Receive order
Order OK?
  Yes:
    Pack
    Label
  No:
    Call customer
    Retry: → Order OK?
Ship
end: Done
''', '''
קבלת הזמנה
ההזמנה תקינה?
  כן:
    אריזה
    מדבקה
  לא:
    התקשרות ללקוח
    נסה שוב: -> ההזמנה תקינה?
משלוח
סוף: הסתיים
''')

pair('cross-branch arrows', '''
Start
Route?
  A:
    A1
    A2
    A3
    A4
    A5
  B:
    B1
    B2
      Next: B3
      Cross: → A4
    B4
      Retry: → A2
      Go on: B5
end: Done
''', '''
התחלה
מסלול?
  א:
    א1
    א2
    א3
    א4
    א5
  ב:
    ב1
    ב2
      הבא: ב3
      הצלבה: -> א4
    ב4
      נסה שוב: -> א2
      המשך: ב5
סוף: הסתיים
''')

pair('three branches + cross', '''
Start
Route?
  A:
    A1
    A2
    A3
    A4
  B:
    B1
    B2
    B3
    B4
  C:
    C1
      Ok: C2
      To A: → A3
    C3
end: Done
''', '''
התחלה
מסלול?
  א:
    א1
    א2
    א3
    א4
  ב:
    ב1
    ב2
    ב3
    ב4
  ג:
    ג1
      בסדר: ג2
      לא׳: חזור לא3
    ג3
סוף: הסתיים
''')

pair('parallel starts + empty levels', '''
parallel:
  Sensor A
    Filter A
  Sensor B
  Sensor C
...
Fuse data
... 2
Report
end: Done
''', '''
במקביל:
  חיישן א
    מסנן א
  חיישן ב
  חיישן ג
...
איחוד נתונים
... 2
דוח
סוף: הסתיים
''')

pair('section comment', '''
Start
section: Ethernet communication
Connect
Send data
Receive ack
section: end
Process
end: Done
''', '''
התחלה
קטע: תקשורת אתרנט
התחברות
שליחת נתונים
קבלת אישור
קטע: סוף
עיבוד
סוף: הסתיים
''')

pair('groups as lanes (group written again)', '''
# Sales
Receive order
Check stock
# Warehouse
Pick items
Pack
# Sales
Send invoice
end: Done
''', '''
# מכירות
קבלת הזמנה
בדיקת מלאי
# מחסן
ליקוט פריטים
אריזה
# מכירות
שליחת חשבונית
סוף: הסתיים
''')

pair('two-way arrows', '''
Start
Controller
  Ethernet: <-> Sensor unit
  Status: <-> HMI panel
Compute
Actuate
HMI panel
end: Done
Sensor unit
''', '''
התחלה
בקר
  אתרנט: הלוך ושוב ליחידת חיישן
  סטטוס: הלוך ושוב לפאנל מפעיל
חישוב
הפעלה
פאנל מפעיל
סוף: הסתיים
יחידת חיישן
''')

pair('notes + loop back (word form)', '''
Start
Write draft
  note: First version
Review?
  Approved: Publish
  Changes: back to Write draft
end: Done
''', '''
התחלה
כתיבת טיוטה
  הערה: גרסה ראשונה
בדיקה?
  מאושר: פרסום
  שינויים: חזור לכתיבת טיוטה
סוף: הסתיים
''')

pair('overlapping sections', '''
Start
section: Ethernet link
Connect
section: Encrypted
Send data
section: end Ethernet link
Receive ack
section: end Encrypted
section: Outer
section: Inner
Check A
section: end Inner
Check B
section: end
end: Done
''', '''
התחלה
קטע: קישור אתרנט
התחברות
קטע: מוצפן
שליחת נתונים
קטע: סוף קישור אתרנט
קבלת אישור
קטע: סוף מוצפן
קטע: חיצוני
קטע: פנימי
בדיקה א
קטע: סוף פנימי
בדיקה ב
קטע: סוף
סוף: הסתיים
''')

pair('two-way arrows, own points', '''
Start
Pressure OK?
  Yes: Run
  No: Hold
Controller
  Query: <-> Sensor
  Status: <-> Display
Display
end: Done
Sensor
''', '''
התחלה
הלחץ תקין?
  כן: הפעלה
  לא: עצירה
בקר
  שאילתה: הלוך ושוב לחיישן
  סטטוס: הלוך ושוב לתצוגה
תצוגה
סוף: הסתיים
חיישן
''')

pair('everything together', '''
# Field
parallel:
  Sensor A
  Sensor B
section: Ethernet link
Gateway
  Link: <-> Cloud
Validate?
  Valid:
    Store
    Alert
  Invalid:
    Log error
    Again: → Gateway
section: end
# Office
Review
...
end: Done
Cloud
''', '''
# שטח
במקביל:
  חיישן א
  חיישן ב
קטע: קישור אתרנט
שער
  קישור: הלוך ושוב לענן
אימות?
  תקין:
    שמירה
    התראה
  לא תקין:
    רישום שגיאה
    שוב: -> שער
קטע: סוף
# משרד
סקירה
...
סוף: הסתיים
ענן
''')

pair('sections along branches', '''
Start
Order type?
  Online:
    section: Web
    Check cart
    Payment?
      Card:
        Charge card
      Voucher:
        section: no Web
        section: Office
        Call office
        Approve
      PayPal:
        Redirect
    Save order
    section: end
  Phone:
    Take details
    section: Web
    Create invoice
    section: end
  Store:
    section all: Counter
    Counter sale
    section: end
Pack order
end: Done
''', '''
התחלה
סוג הזמנה?
  אתר:
    קטע: אינטרנט
    בדיקת עגלה
    תשלום?
      כרטיס:
        חיוב כרטיס
      שובר:
        קטע: ללא אינטרנט
        קטע: משרד
        התקשרות למשרד
        אישור
      פייפאל:
        הפניה
    שמירת הזמנה
    קטע: סוף
  טלפון:
    קבלת פרטים
    קטע: אינטרנט
    הפקת חשבונית
    קטע: סוף
  חנות:
    קטע לרוחב: דלפק
    מכירה בדלפק
    קטע: סוף
אריזה
סוף: הסתיים
''')

pair('section from a branch past the join', '''
Start
Request type?
  Repair:
    section: Workshop
    Inspect
    Fixed?
      Yes: Test
      No: Replace part
  Question:
    Answer
  Return:
    Refund
Close ticket
Send survey
section: end
end: Done
''', '''
התחלה
סוג פנייה?
  תיקון:
    קטע: מעבדה
    בדיקה
    תוקן?
      כן: ניסוי
      לא: החלפת חלק
  שאלה:
    תשובה
  החזרה:
    זיכוי
סגירת פנייה
שליחת סקר
קטע: סוף
סוף: הסתיים
''')

PAGE_JS = r"""
async ({scen, dirs, places}) => {
  const out = [];
  const strip = (s) => s.replace(/[‎‏‪-‮⁣]/g, '').trim();
  const abs = (svg, e) => { let m = svg.createSVGMatrix(); for (let x = e; x && x !== svg; x = x.parentNode) { const tl = x.transform && x.transform.baseVal; if (tl && tl.numberOfItems) m = tl.consolidate().matrix.multiply(m); } return m; };
  const box = (svg, g) => { const b = g.getBBox(), m = abs(svg, g); return { x1: m.e + b.x, x2: m.e + b.x + b.width, y1: m.f + b.y, y2: m.f + b.y + b.height, cx: m.e + b.x + b.width / 2, cy: m.f + b.y + b.height / 2 }; };
  const inter = (a, b, pad) => Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > pad && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > pad;
  const sig = (c) => {
    const lv = c.levels || {};
    return JSON.stringify({
      nodes: c.nodes.length, shapes: c.nodes.map(n => n.shape).sort(),
      edges: c.edges.map(e => [!!e.jump, !!e.bidi, !!e.label]).map(String).sort(),
      levels: (lv.nodes || []).map(n => n[2]).sort((a, b) => a - b),
      lvEdges: (lv.edges || []).map(e => [e[3], e[4], !!e[2]]).map(String).sort(),
      groups: (lv.groups || []).length, bands: (lv.bands || []).map(b => b[1].length)
    });
  };
  const geo = async (c, dir0, he, place) => {
    const prob = [], dir = (/^flowchart (\w+)/.exec(c.code) || [])[1] || dir0;
    const el = await Tests.renderInto(c.code, 'default', Object.assign({}, c, { bandAt: place }));
    if (!el.querySelector('.fc-levels-back')) return ['level layout not applied'];
    prob.push(...Tests.edgeCheck(el, dir).prob);   // arrows on the real outline, question tips
    prob.push(...Tests.labelCheck(el, dir).prob);  // labels: clear, unambiguous, answers next to their destination
    prob.push(...Tests.sectionCheck(el, c).prob);  // sections along branches: own blocks inside, others outside, no label across a border
    const nodes = [...el.querySelectorAll('g.node')].map(g => ({ id: (/^flowchart-(.+)-\d+$/.exec(g.id) || [])[1], b: box(el, g), dia: !!g.querySelector(':scope > polygon'), text: strip(g.textContent) }));
    const nb = (id) => (nodes.find(n => n.id === id) || {});
    // block text: every block text from the checker is drawn
    for (const n of c.nodes) { const t = strip(n.text.split('\n')[0]); if (t && !nodes.some(x => x.text.includes(t))) prob.push('block text missing: ' + t); }
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) if (inter(nodes[i].b, nodes[j].b, 1)) prob.push('blocks overlap: ' + nodes[i].text + ' / ' + nodes[j].text);
    const along = (p) => ({ TD: p.y, BT: -p.y, LR: p.x, RL: -p.x })[dir];
    const ends = (B) => ({ TD: [B.y1, B.y2, B.cy], BT: [-B.y2, -B.y1, -B.cy], LR: [B.x1, B.x2, B.cx], RL: [-B.x2, -B.x1, -B.cx] })[dir];
    const paths = [...el.querySelectorAll('path.flowchart-link')].map(p => {
      const m = abs(el, p), L = p.getTotalLength(), pts = [];
      for (let t = 0; t <= L; t += 2) { const q = p.getPointAtLength(t); pts.push({ x: m.e + q.x, y: m.f + q.y }); }
      const cls = p.getAttribute('class') || '';
      return { p, pts, route: p.dataset.fcRoute, s: (/LS-(\S+)/.exec(cls) || [])[1], t: (/LE-(\S+)/.exec(cls) || [])[1], both: p.classList.contains('fc-both') };
    });
    let down = 0;
    for (const a of paths) {
      if (!a.s || !a.t) { prob.push('arrow without ends'); continue; }
      if (a.route === 'next' || a.route === 'skip') {
        const S = nb(a.s), T = nb(a.t); if (!S.b || !T.b) { prob.push('arrow to unknown block'); continue; }
        const st = along(a.pts[0]), z = along(a.pts[a.pts.length - 1]), [, s2, sc] = ends(S.b), [t1, , tc] = ends(T.b);
        const fromBottom = st > sc && st <= s2 + (a.both ? 4 : 0) + 1.5;   /* a two-way line starts one arrowhead (4) out */   // in the bottom half; touching the real outline is checked by edgeCheck
        const intoTop = z < tc && z >= t1 - 8;
        if (!fromBottom || !intoTop) prob.push('not bottom → top: ' + S.text + ' → ' + T.text);
        down++;
      }
      // never through another block
      for (const n of nodes) { if (n.id === a.s || n.id === a.t) continue; const B = n.b;
        if (a.pts.some(q => q.x > B.x1 + 2 && q.x < B.x2 - 2 && q.y > B.y1 + 2 && q.y < B.y2 - 2)) { prob.push('arrow ' + nb(a.s).text + ' → ' + nb(a.t).text + ' crosses block ' + n.text); break; } }
      if (a.both && (!a.p.getAttribute('marker-start') || !a.p.getAttribute('marker-end'))) prob.push('two-way arrow missing a head');
    }
    // no arrow on top of another (arrows that share a block may meet near it)
    for (let i = 0; i < paths.length; i++) for (let j = i + 1; j < paths.length; j++) {
      const A = paths[i], B = paths[j]; if (A.s === B.s || A.t === B.t || A.s === B.t || A.t === B.s) continue;
      let run = 0;
      for (const q of A.pts) { const close = B.pts.some(r => Math.abs(q.x - r.x) < 1.6 && Math.abs(q.y - r.y) < 1.6); run = close ? run + 1 : 0;
        if (run > 6) { prob.push('arrows on top of each other: ' + nb(A.s).text + '→' + nb(A.t).text + ' / ' + nb(B.s).text + '→' + nb(B.t).text); break; } }
    }
    // labels: clear of blocks and of each other
    const labs = [...el.querySelectorAll('g.edgeLabel')].filter(g => strip(g.textContent)).map(g => ({ t: strip(g.textContent), b: box(el, g) })).filter(l => l.b.x2 - l.b.x1 > 0);
    for (const l of labs) for (const n of nodes) if (inter(l.b, n.b, 2)) prob.push('label "' + l.t + '" over block ' + n.text);
    for (let i = 0; i < labs.length; i++) for (let j = i + 1; j < labs.length; j++) if (inter(labs[i].b, labs[j].b, 2)) prob.push('labels overlap: ' + labs[i].t + ' / ' + labs[j].t);
    const wantLabs = c.edges.filter(e => e.label).map(e => strip(e.label));
    for (const w of wantLabs) if (!labs.some(l => l.t === w)) prob.push('arrow text not drawn: ' + w);
    // section text
    for (const g of el.querySelectorAll('g.fc-band')) {
      const R = box(el, g.querySelector('.fc-band-shape')), T = box(el, g.querySelector('text'));
      if (!place || place === 'inside') {
        const inside = T.x1 >= R.x1 - 1 && T.x2 <= R.x2 + 1 && T.y1 >= R.y1 - 1 && T.y2 <= R.y2 + 1;
        const outl = g.classList.contains('fc-band-outline'), W3 = (R.x2 - R.x1) / 3, nearL = T.x1 - R.x1 <= W3, nearR = R.x2 - T.x2 <= W3;
        if (!inside) prob.push('section text not inside its band');
        // a section along branches may use its other top corner when an arrow comes in at the first one
        else if (outl ? !(nearL || nearR) : he ? !nearR : !nearL) prob.push('section text not in the ' + (he ? 'right' : 'left') + ' corner');
        for (const n of nodes) if (inter(T, n.b, 0)) prob.push('section text over block ' + n.text);
      } else if (place === 'left' && !(T.x2 <= R.x1 + 1)) prob.push('section text not left of the band');
      else if (place === 'right' && !(T.x1 >= R.x2 - 1)) prob.push('section text not right of the band');
      else if (place === 'above' && !(T.y2 <= R.y1 + 1)) prob.push('section text not above the band');
      for (const a of paths) if (a.pts.some(q => q.x > T.x1 && q.x < T.x2 && q.y > T.y1 && q.y < T.y2)) { prob.push('arrow crosses section text'); break; }
    }
    if ((c.levels.groups || []).length && !el.querySelector('g.fc-lane')) prob.push('lanes not drawn');
    return { prob, down, arrows: paths.length };
  };
  for (const sc of scen) {
    const sigs = {};
    for (const lang of ['en', 'he']) {
      const src = sc[lang], he = lang === 'he';
      for (const dir of dirs) {
        const tag = sc.name + ' | ' + lang + ' | ' + dir;
        const prob = [];
        const c = Simple.compile(src, { dir, rtl: he });
        if (c.issues.length) prob.push('issues: ' + c.issues.map(i => i.code + (i.text ? '(' + i.text + ')' : '')).join(', '));
        if (dir === 'TD') sigs[lang] = sig(c);
        try {
          const r = await Net.api('POST', 'check', { src, dir, rtl: he, name: 'bilingual' });
          const mine = Simple.compileDoc(src, { dir, rtl: he, selfName: 'bilingual' });
          const si = (r.issues || []).map(i => i.code + ':' + i.line).sort().join(','), bi = (mine.issues || []).map(i => i.code + ':' + i.line).sort().join(',');
          if (si !== bi) prob.push('server issues [' + si + '] ≠ browser [' + bi + ']');
        } catch (e) { prob.push('server check failed: ' + e.message); }
        let down = 0, arrows = 0;
        for (const place of (sc.name.includes('section') || sc.name.includes('everything') ? places : ['inside'])) {
          try { const g = await geo(c, dir, he, place); if (Array.isArray(g)) prob.push(...g); else { prob.push(...g.prob.map(p => (place !== 'inside' ? '[' + place + '] ' : '') + p)); down += g.down; arrows = g.arrows; } }
          catch (e) { prob.push('render error: ' + e.message); }
        }
        out.push({ tag, ok: !prob.length, prob: [...new Set(prob)], down, arrows });
      }
    }
    out.push({ tag: sc.name + ' | English = Hebrew structure', ok: sigs.en === sigs.he, prob: sigs.en === sigs.he ? [] : ['EN ' + sigs.en, 'HE ' + sigs.he] });
  }
  return out;
}
"""

FULL_JS = r"""
({items}) => items.map(([src, dir, rtl]) => { const pick = r => ({code: r.code, layoutCode: r.layoutCode || '', issues: r.issues.map(i => [i.level, i.code, i.line, i.x || '', i.s || '']), levels: r.levels || null});
  const d = Simple.compileDoc(src, {dir, rtl, selfName: 'bilingual', stepsWord: 'steps'}); return {main: pick(d.main), issues: d.issues.map(i => [i.level, i.code, i.line, i.x || '', i.s || ''])}; })
"""

def py_full(src, d, rtl):
    r = W.compile_doc(src, d, rtl, shared={}, depth_limit=None, self_name='bilingual', steps_word='steps')
    pk = lambda m: {'code': m['code'], 'layoutCode': m.get('layoutCode') or '', 'issues': [[i['level'], i['code'], i['line'], i.get('x', '') or '', i.get('s', '') or ''] for i in m['issues']], 'levels': m.get('levels')}
    return json.loads(json.dumps({'main': pk(r['main']), 'issues': [[i['level'], i['code'], i['line'], i.get('x', '') or '', i.get('s', '') or ''] for i in r['issues']]}))

EDITOR_JS = r"""
async ({src, dir}) => {
  S.doc.dir = dir; S.doc.textDir = 'auto';
  const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input'));
  await new Promise(r => setTimeout(r, 1600));
  const svg = document.querySelector('#diagramOutput svg');
  return { svg: !!svg, levels: !!(svg && svg.querySelector('.fc-levels-back')),
    issues: [...document.querySelectorAll('#errorPanel .iss')].map(x => x.textContent.trim()).filter(Boolean),
    rtl: Model.isRtl(S.doc), uiDir: document.documentElement.dir };
}
"""

async def main():
    fails = 0; total = 0
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for ui in ['en', 'he']:
            ctx = await b.new_context(viewport={'width': 1500, 'height': 1000})
            await ctx.add_init_script("try{const k='fcc.v2.settings';const s=JSON.parse(localStorage.getItem(k)||'{}');s.lang=%s;localStorage.setItem(k,JSON.stringify(s))}catch(e){}" % json.dumps(ui))
            if URL and URL.startswith('http'): C.set_language(URL, ui)
            pg = await ctx.new_page(); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
            await pg.goto(URL); await pg.wait_for_function("typeof Simple !== 'undefined' && typeof Levels !== 'undefined' && typeof S !== 'undefined' && window.__fccAppReady && S.lang && document.querySelector('#codeEditor')", timeout=60000)
            lang = await pg.evaluate("S.lang")
            print(f"\n===== UI language: {lang} (dir={await pg.evaluate('document.documentElement.dir')}) =====")
            if lang != ui: print('[fail] UI language not applied'); fails += 1
            res = await pg.evaluate(PAGE_JS, {'scen': S, 'dirs': ['TD', 'LR', 'RL', 'BT'], 'places': ['inside', 'above', 'left', 'right']})
            for r in res:
                total += 1
                if r['ok']: print(f"[pass] {r['tag']}" + (f" – {r.get('arrows',0)} arrows, {r.get('down',0)} checked bottom→top" if 'arrows' in r else ''))
                else:
                    fails += 1; print(f"[FAIL] {r['tag']}"); [print('       - ' + x) for x in r['prob'][:8]]
            # full result: Python server checker = browser checker (code, layout code, issues, levels)
            items = [[sc[l], d, l == 'he'] for sc in S for l in ['en', 'he'] for d in ['TD', 'LR', 'RL', 'BT']]
            js = await pg.evaluate(FULL_JS, {'items': items})
            for (src, d, rtl), j in zip(items, js):
                total += 1; py = py_full(src, d, rtl); name = next(x['name'] for x in S if src in (x['en'], x['he']))
                ok = py == json.loads(json.dumps(j))
                if not ok: fails += 1
                print(f"[{'pass' if ok else 'FAIL'}] server = browser | {name} | {'he' if rtl else 'en'} | {d}")
            # real editor path, Hebrew and English sources, all directions
            await pg.evaluate("() => App.newDoc('simple')"); await pg.wait_for_timeout(400)
            for sc in S:
                for lang2 in ['en', 'he']:
                    for d in ['TD', 'RL']:
                        total += 1
                        r = await pg.evaluate(EDITOR_JS, {'src': sc[lang2], 'dir': d})
                        ok = r['svg'] and r['levels'] and not r['issues'] and r['rtl'] == (lang2 == 'he')
                        if not ok: fails += 1
                        print(f"[{'pass' if ok else 'FAIL'}] editor | {sc['name']} | {lang2} | {d}" + ('' if ok else f" – {r}"))
            if os.environ.get('FCC_SHOTS'):
                await pg.evaluate("() => View.fit()"); await pg.screenshot(path=os.path.join(os.environ['FCC_SHOTS'], f'bilingual_ui_{ui}.png'))
            real = [e for e in errs if 'favicon' not in e]
            if real: fails += 1; print('[FAIL] page errors:', real[:5])
            await ctx.close()
        await b.close()
    print(f"\nTOTAL {total} checks, {fails} failed")
    sys.exit(1 if fails else 0)

if __name__ == "__main__":
    if not URL: raise SystemExit(__doc__)
    asyncio.run(main())
