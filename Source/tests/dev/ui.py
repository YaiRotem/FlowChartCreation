import sys, asyncio
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8799/'
SRC = """Receive order
sub: Check stock
  Yes: Ship order
  No: sub: Reorder
end: Done

== Check stock ==
Look up item
Available?
  Yes: end: Yes
  No: end: No

== Reorder ==
Create purchase order
Wait for supplier
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1400, 'height': 900})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
        await pg.goto(URL); await pg.wait_for_timeout(1200)
        await pg.evaluate("""() => { const d = Docs.blank ? Docs.blank() : null; }""")
        await pg.evaluate("""(src) => { App.newDoc && App.newDoc('simple'); }""", SRC)
        await pg.wait_for_timeout(400)
        mode = await pg.evaluate("() => S.doc.mode")
        print('mode', mode)
        await pg.evaluate("""(src) => { const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input')); }""", SRC)
        await pg.wait_for_timeout(1500)
        info = await pg.evaluate("""() => ({ ok: S.compiled.ok, issues: S.compiled.issues.map(i => i.code + ':' + i.line), blocks: Object.keys(S.compiledShown.blockMap || {}), bar: !$('subBar').classList.contains('hidden'), barText: $('subBar').innerText, depth: S.compiled.doc.depth })""")
        print(info)
        await pg.screenshot(path='1_top.png')
        blk = info['blocks'][0] if info['blocks'] else None
        if blk:
            await pg.evaluate("(id) => Subs.open(id)", blk); await pg.wait_for_timeout(1200)
            print('after open', await pg.evaluate("() => ({ path: S.viewPath, bar: $('subBar').innerText, nodes: S.compiledShown.nodes.length })"))
            await pg.screenshot(path='2_inner.png')
            await pg.evaluate("() => Subs.goLevel(0)"); await pg.wait_for_timeout(1000)
            await pg.evaluate("(id) => Subs.toggleExpand(id)", blk); await pg.wait_for_timeout(1500)
            print('expanded', await pg.evaluate("() => S.expanded"))
            await pg.screenshot(path='3_expanded.png')
            # dblclick on a block
            await pg.evaluate("(id) => Subs.toggleExpand(id)", blk); await pg.wait_for_timeout(1200)
            g = await pg.query_selector(f'g.node[id^="flowchart-{blk}-"]')
            if g:
                await g.dblclick(); await pg.wait_for_timeout(1200)
                print('dblclick path', await pg.evaluate("() => S.viewPath"))
                await pg.evaluate("() => Subs.back()"); await pg.wait_for_timeout(800)
                await g.click() if False else None
            g = await pg.query_selector(f'g.node[id^="flowchart-{blk}-"]')
            await g.click(); await pg.wait_for_timeout(500)
            print('pop', await pg.evaluate("() => !$('subPop').classList.contains('hidden') && $('subPop').innerText"))
            await pg.screenshot(path='4_pop.png')
        await pg.evaluate("() => { S.lang = 'he'; UI.applyLang && UI.applyLang(); }")
        print('errors', errs[:8])
        await b.close()
asyncio.run(main())
