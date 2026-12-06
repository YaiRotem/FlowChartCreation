import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1300,'height':820})
        errs=[]; pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:8802/'); await pg.wait_for_function('window.__fccAppReady')
        await pg.click('#guidesBtn'); await pg.wait_for_timeout(800); await pg.screenshot(path='g_en_readme.png')
        await pg.evaluate("document.querySelector('#guidesDoc').scrollTop=1100"); await pg.wait_for_timeout(300); await pg.screenshot(path='g_en_readme2.png')
        await pg.evaluate("App.toggleLang()"); await pg.wait_for_timeout(600); await pg.screenshot(path='g_he_readme.png')
        await pg.click('[data-g=agents]'); await pg.wait_for_timeout(500); await pg.screenshot(path='g_he_agents.png')
        await pg.evaluate("document.querySelector('#guidesDoc').scrollTop=600"); await pg.wait_for_timeout(300); await pg.screenshot(path='g_he_agents2.png')
        info=await pg.evaluate("""()=>{const b=document.querySelector('#guidesDoc'); return {dir:b.dir, h1:(b.querySelector('h1')||{}).textContent, start:b.innerHTML.slice(0,120), imgs:b.querySelectorAll('img').length, tables:b.querySelectorAll('table').length, scripts:b.querySelectorAll('script,iframe').length}}""")
        print(info, errs)
        # also check from file:// (images via relative path)
        await b.close()
asyncio.run(main())
