import asyncio, json, sys
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8799/'
def big():
    L = ['Receive order', '  note: from the portal']
    for i in range(60):
        L += [f'Step {i}', f'Check {i}?', f'  Yes: Approve {i}', f'  No:', f'    Fix {i}', f'    → Check {i}?']
        if i % 6 == 0: L.append(f'sub: Part {i//6}')
    L.append('end: Done')
    for k in range(10):
        L += ['', f'== Part {k} ==', f'Begin {k}', f'Work {k}?', f'  Yes: Ship {k}', f'  No: Hold {k}', f'Close {k}']
    return '\n'.join(L)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1400, 'height': 900})
        await pg.goto(URL); await pg.wait_for_timeout(1200)
        await pg.evaluate("() => App.newDoc('simple')"); await pg.wait_for_timeout(300)
        await pg.evaluate("(src) => { const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input')); }", big()); await pg.wait_for_timeout(4000)
        r = await pg.evaluate("""async () => {
          const cnt = { compile: 0, compileDoc: 0, view: 0, render: 0, toSvg: 0 }, tm = { compile: 0, compileDoc: 0, view: 0, toSvg: 0 };
          const wrap = (obj, k, key) => { const f = obj[k]; obj[k] = function (...a) { cnt[key]++; const t0 = performance.now(); const r = f.apply(this, a);
            if (r && r.then) return r.then(v => { tm[key] += performance.now() - t0; return v; }); tm[key] += performance.now() - t0; return r; }; return f; };
          const o1 = wrap(Simple, 'compile', 'compile'), o2 = wrap(Simple, 'compileDoc', 'compileDoc'), o3 = wrap(Simple, 'view', 'view'), o4 = wrap(Render, 'toSvg', 'toSvg');
          const e = $('codeEditor'); e.focus(); e.setSelectionRange(e.value.length, e.value.length);
          let sync = 0; const N = 20;
          for (let i = 0; i < N; i++) { e.setRangeText('x', e.selectionStart, e.selectionStart, 'end'); const t0 = performance.now(); e.dispatchEvent(new Event('input')); sync += performance.now() - t0; await new Promise(r => setTimeout(r, 60)); }
          await new Promise(r => setTimeout(r, 2500));
          Simple.compile = o1; Simple.compileDoc = o2; Simple.view = o3; Render.toSvg = o4;
          return { keystrokes: N, syncMsPerKey: +(sync / N).toFixed(1), cnt, tm: Object.fromEntries(Object.entries(tm).map(([k, v]) => [k, +v.toFixed(0)])) }; }""")
        print(json.dumps(r))
        # full render timing
        t = await pg.evaluate("""async () => { const t0 = performance.now(); S.fitOnNextRender = true; await Render.run(); return +(performance.now() - t0).toFixed(0); }""")
        print('one full render ms:', t)
        await b.close()
asyncio.run(main())
