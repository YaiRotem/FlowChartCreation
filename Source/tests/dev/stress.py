import asyncio, json, sys
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8799/'
N = int(sys.argv[2]) if len(sys.argv) > 2 else 60
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1400, 'height': 900})
        await pg.goto(URL); await pg.wait_for_timeout(1200)
        res = await pg.evaluate("""async (N) => {
          const out = { png: {ok:0, err:{}}, pdf: {ok:0, err:{}}, svg: {ok:0, err:{}} };
          const presets = ['wf_order_en','wf_order_he'];
          for (let i = 0; i < N; i++) {
            if (i % 10 === 0) { App.loadPreset(presets[(i/10) % 2]); await new Promise(r => setTimeout(r, 900)); }
            for (const k of ['png','pdf','svg']) {
              try {
                const svg = Export.currentSvg();
                let blob;
                if (k === 'png') { const r = await Export.rasterize(svg, { scale: S.settings.exportScale, bgKey: S.doc.bg, title: Export.titleInfo() }); blob = await Export.canvasBlob ? null : null; }
                else if (k === 'pdf') blob = (await Export.buildPdf(svg, S.settings.pdfMode, S.settings.exportScale, S.doc.bg, null)).blob;
                else blob = new Blob([Export.buildSvg(svg, S.doc.bg).xml]);
                out[k].ok++;
              } catch (e) { const m = String(e && e.message || e); out[k].err[m] = (out[k].err[m] || 0) + 1; }
            }
          }
          return out; }""", N)
        print(json.dumps(res, ensure_ascii=False))
        await b.close()
asyncio.run(main())
