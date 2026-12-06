import asyncio
from playwright.async_api import async_playwright
SRC = """קבלת הזמנה
תת-תהליך: בדיקת מלאי
  כן: שליחה ללקוח
  לא: הזמנת רכש
סוף: הסתיים

== בדיקת מלאי ==
חיפוש פריט
יש במלאי?
  כן: סוף: כן
  לא: סוף: לא
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1400, 'height': 900})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://127.0.0.1:8799/'); await pg.wait_for_timeout(1000)
        await pg.evaluate("() => { if (S.lang !== 'he') App.toggleLang(); App.newDoc('simple'); }"); await pg.wait_for_timeout(300)
        await pg.evaluate("(src) => { const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input')); }", SRC); await pg.wait_for_timeout(1800)
        print(await pg.evaluate("() => S.compiled.issues.map(i => i.code)"))
        blk = await pg.evaluate("() => Object.keys(S.compiledShown.blockMap)[0]")
        await pg.evaluate("(id) => Subs.toggleExpand(id)", blk); await pg.wait_for_timeout(1500)
        await pg.screenshot(path='he_expanded.png')
        await pg.click('#subMenuBtn'); await pg.wait_for_timeout(300); await pg.screenshot(path='he_menu.png', clip={'x':0,'y':0,'width':1400,'height':300})
        print(errs); await b.close()
asyncio.run(main())
