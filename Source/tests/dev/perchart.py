import asyncio
from playwright.async_api import async_playwright
MOCK = """(() => { window.__log = []; window.__n = 0;
  const mk = (n) => ({ name: n, kind: 'file', _d: new Blob(['{}']), async createWritable() { const me = this, ch = []; return { async write(b) { ch.push(b); }, async close() { me._d = new Blob(ch); }, async abort() {} }; }, async getFile() { return this._d; } });
  window.__next = (folder) => { window.__folder = folder; };
  window.showSaveFilePicker = async (o) => { const st = o.startIn; window.__log.push('save@' + (typeof st === 'string' ? st : st.name)); return mk(window.__folder + '/file' + (++window.__n)); };
  Files.noPicker = false; })()"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page()
        await pg.goto('http://127.0.0.1:8799/'); await pg.wait_for_timeout(1200); await pg.evaluate(MOCK)
        await pg.evaluate("App.loadPreset('wf_order_en')"); await pg.wait_for_timeout(800)
        a = await pg.evaluate("S.doc.id")
        await pg.evaluate("__next('Work'); Export.png()"); await pg.wait_for_timeout(200)
        await pg.evaluate("__next('Work'); Export.pdf()"); await pg.wait_for_timeout(200)
        await pg.evaluate("App.newDoc('simple')"); await pg.wait_for_timeout(300)
        await pg.evaluate("(() => { const e = $('codeEditor'); e.value = 'Start\\nWork\\nDone'; e.dispatchEvent(new Event('input')); })()"); await pg.wait_for_timeout(1200)
        await pg.evaluate("__next('Home'); Export.svg()"); await pg.wait_for_timeout(200)
        await pg.evaluate(f"App.openById('{a}')"); await pg.wait_for_timeout(1200)
        await pg.evaluate("__next('Other'); Export.png()"); await pg.wait_for_timeout(200)   # chart A, saved somewhere else
        await pg.evaluate("__next('Other'); Export.svg()"); await pg.wait_for_timeout(200)
        print(await pg.evaluate("window.__log"))
        await b.close()
asyncio.run(main())
