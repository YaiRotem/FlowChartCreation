"""The in-app self-tests (the same ones as the Self-test button), run in a real browser.
Usage: python tests/st.py [URL | file] [en|he]
  URL   the app served by server.py (all tests run), or 'file' / nothing for the built HTML opened as a file
        (the tests that need the server are skipped)
  en|he the app language during the run
Exit code 1 when a test fails."""
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
from playwright.async_api import async_playwright

url = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] != 'file' else C.APP.as_uri()
LANG = sys.argv[2] if len(sys.argv) > 2 else None


async def main():
    if LANG and url.startswith('http'): C.set_language(url, LANG)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 1500, 'height': 900}, accept_downloads=True)
        if LANG:
            await ctx.add_init_script("try{const k='fcc.v2.settings';const s=JSON.parse(localStorage.getItem(k)||'{}');s.lang=%s;localStorage.setItem(k,JSON.stringify(s))}catch(e){}" % json.dumps(LANG))
        pg = await ctx.new_page()
        logs = []; pg.on('console', lambda m: logs.append(m.type + ': ' + m.text)); pg.on('pageerror', lambda e: logs.append('PAGEERR ' + str(e)))
        await pg.goto(url + ('&' if '?' in url else '?') + 'selftest=1')
        await pg.wait_for_function('window.__selftest', timeout=120000)
        res = await pg.evaluate('window.__selftest')
        shown = await pg.evaluate('S.lang'); print('UI language:', shown)
        if LANG and shown != LANG: logs.append('PAGEERR the app is not in ' + LANG)
        for r in res: print(f"[{r['st']}] {r['name']} – {r['detail']} ({r['ms']}ms)")
        errs = [l for l in logs if 'PAGEERR' in l]
        if errs: print('\n'.join(errs)[:3000])
        await b.close()
        bad = [r for r in res if r['st'] not in ('pass', 'skip')]
        print(f"\nTOTAL {len(res)} self-tests: {sum(r['st'] == 'pass' for r in res)} pass, {sum(r['st'] == 'skip' for r in res)} skipped, {len(bad)} failed")
        return 1 if bad or errs else 0


sys.exit(asyncio.run(main()))
