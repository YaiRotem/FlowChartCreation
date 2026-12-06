import asyncio
from playwright.async_api import async_playwright
SRC = "קבלת הזמנה\nתת-תהליך: יידוע ותיעוד\nסוף: נסגר\n\n== יידוע ותיעוד ==\nיידוע הלקוח\n  מייל: שליחת אישור\n  SMS\nתיעוד הפנייה\n"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1280, 'height': 720})
        await pg.goto('http://127.0.0.1:8799/'); await pg.wait_for_timeout(900)
        await pg.evaluate("() => { if (S.lang !== 'he') App.toggleLang(); App.newDoc('simple'); }")
        await pg.evaluate("(src) => { const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input')); }", SRC); await pg.wait_for_timeout(1500)
        blk = await pg.evaluate("() => Object.keys(S.compiledShown.blockMap)[0]")
        g = pg.locator(f'g.node[id^="flowchart-{blk}-"]')
        await g.screenshot(path='blk.png')
        await g.click(); await pg.wait_for_timeout(400)
        await pg.click('#subPop button >> nth=1'); await pg.wait_for_timeout(1500)
        print('expanded', await pg.evaluate("() => S.expanded"))
        await b.close()
asyncio.run(main())
