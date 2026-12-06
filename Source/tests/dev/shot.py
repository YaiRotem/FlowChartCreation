import asyncio
from playwright.async_api import async_playwright
SRC = open('src1.txt').read()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1360, 'height': 820}, device_scale_factor=1)
        await pg.goto('http://127.0.0.1:8799/'); await pg.wait_for_timeout(1000)
        await pg.evaluate("() => { if (S.lang !== 'en') App.toggleLang(); App.newDoc('simple'); S.doc.name = 'Order handling'; $('docName').value = 'Order handling'; }"); await pg.wait_for_timeout(300)
        await pg.evaluate("() => Subs.createShared('Approval', 'Check request\\nSign form')")
        await pg.evaluate("(src) => { const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input')); }", SRC); await pg.wait_for_timeout(1800)
        await pg.evaluate("() => { const g = document.querySelector('#guidePanel .x, #guideClose'); }")
        blk = await pg.evaluate("() => Object.entries(S.compiledShown.blockMap).find(([k, v]) => v.name === 'Reorder')[0]")
        await pg.evaluate("(id) => Subs.toggleExpand(id)", blk); await pg.wait_for_timeout(1500)
        await pg.screenshot(path='/home/claude/build/server_src/docs/05_subflows.png')
        await b.close()
asyncio.run(main())
