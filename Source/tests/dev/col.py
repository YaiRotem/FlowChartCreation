import asyncio, json
from playwright.async_api import async_playwright
SRC = """Receive complaint
Serious?
  Yes: sub: Escalate
  No:
    Notify customer
      Email: Send email
      Phone: Call customer
      SMS
data: Log the case
input: Customer reply
end: Closed

== Escalate ==
Manager review
Fix issue
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1400, 'height': 900})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://127.0.0.1:8799/'); await pg.wait_for_timeout(1000)
        await pg.evaluate("() => App.newDoc('simple')"); await pg.wait_for_timeout(300)
        await pg.evaluate("(src) => { const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input')); }", SRC); await pg.wait_for_timeout(1500)
        print(await pg.evaluate("() => S.compiled.issues.map(i => i.code)"))
        await pg.screenshot(path='c0.png')
        await pg.click('#colorsBtn'); await pg.wait_for_timeout(400)
        await pg.click('[data-preset=bold]'); await pg.wait_for_timeout(1500)
        await pg.screenshot(path='c1_dialog.png')
        await pg.click('.overlay .mf .btn.primary'); await pg.wait_for_timeout(1200)
        print(await pg.evaluate("() => ({ chart: S.doc.colors, app: S.settings.blockColors })"))
        st = await pg.evaluate("""() => { const g = [...document.querySelectorAll('#diagramOutput g.node')].map(n => { const sh = n.querySelector('rect,polygon,path,circle'); const tx = n.querySelector('text, tspan'); return [n.id.split('-')[1], sh && getComputedStyle(sh).fill, tx && getComputedStyle(tx).fill]; }); return g; }""")
        print(st)
        await pg.screenshot(path='c2_bold.png')
        print('errors', errs); await b.close()
asyncio.run(main())
