import asyncio, json, base64
from playwright.async_api import async_playwright
SRC = open('/home/claude/v25test/src1.txt').read()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1400, 'height': 900})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://127.0.0.1:8799/'); await pg.wait_for_timeout(1200)
        await pg.evaluate("() => App.newDoc('simple')"); await pg.wait_for_timeout(300)
        await pg.evaluate("() => Subs.createShared('Approval', 'Check request\\nSign form')")
        await pg.evaluate("(src) => { const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input')); }", SRC); await pg.wait_for_timeout(2000)
        print(await pg.evaluate("() => S.compiled.issues.map(i => i.code)"))
        r = await pg.evaluate("""async () => { const pages = await Export.pages(); return pages.map(p => [p.crumb, p.usedIn || null]); }""")
        print(json.dumps(r, ensure_ascii=False))
        r = await pg.evaluate("""async () => { const o = await Export.multiPdf('light', 2); return [o.pages, o.blob.size]; }""")
        print('pdf', r)
        el = await pg.evaluate("""async () => { const s = await Export.exportSvg.call({ ...Export, subMode: () => 'expanded' }, null); const { xml } = Export.buildSvg(s, 'dark'); return xml; }""")
        open('expanded.svg', 'w').write(el)
        b64p = await pg.evaluate("""async () => { const s = await Export.exportSvg.call({ ...Export, subMode: () => 'expanded' }, null); const r = await Export.rasterize(s, { scale: 1, bgKey: 'dark' }); return r.canvas.toDataURL('image/png').split(',')[1]; }""")
        open('expanded.png', 'wb').write(base64.b64decode(b64p))
        b64 = await pg.evaluate("""async () => { const o = await Export.multiPdf('light', 2); const buf = new Uint8Array(await o.blob.arrayBuffer()); let s = ''; for (const c of buf) s += String.fromCharCode(c); return btoa(s); }""")
        open('pages.pdf', 'wb').write(base64.b64decode(b64))
        print('errors', errs); await b.close()
asyncio.run(main())
