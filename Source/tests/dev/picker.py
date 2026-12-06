import asyncio, json, sys
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8799/'
MOCK = """
window.__disk = {}; window.__downloads = [];
window.__mkHandle = (name, failWrites, failMode) => ({ name, _n: 0,
  async createWritable() { this._n++;
    if (this._n <= failWrites) { const e = new Error('The file is in use'); e.name = failMode || 'NoModificationAllowedError'; throw e; }
    const chunks = []; const h = this;
    return { async write(b) { chunks.push(b); }, async close() { window.__disk[h.name] = new Blob(chunks); }, async abort() {} }; },
  async getFile() { return window.__disk[this.name] || new Blob([]); },
  async remove() { delete window.__disk[this.name]; } });
window.__picker = { failWrites: 0, activation: true, n: 0 };
window.showSaveFilePicker = async (o) => { window.__picker.n++;
  if (!window.__picker.activation) { window.__picker.activation = true; const e = new Error('Must be handling a user gesture'); e.name = 'SecurityError'; throw e; }
  const name = 'out_' + window.__picker.n + '_' + o.suggestedName; window.__disk[name] = new Blob([]); // the picker creates the empty file
  return window.__mkHandle(name, window.__picker.failWrites); };
Files.download = (blob, name) => { window.__downloads.push([name, blob.size]); };
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1400, 'height': 900})
        await pg.goto(URL); await pg.wait_for_timeout(1200)
        await pg.evaluate("App.loadPreset('wf_order_he')"); await pg.wait_for_timeout(1200)
        await pg.evaluate("(() => {" + MOCK + "})()")
        async def run(kind, setup, click_ready=False):
            await pg.evaluate(f"window.__disk = {{}}; window.__downloads = []; Object.assign(window.__picker, {setup})")
            pr = asyncio.ensure_future(pg.evaluate(f"Export['{kind}']().then(r => r ? {{name: r.name, fallback: r.fallback || null}} : null)"))
            if click_ready:
                await pg.wait_for_selector('.overlay .mf .btn.primary', timeout=10000); await pg.click('.overlay .mf .btn.primary')
            r = await pr
            disk = await pg.evaluate("Object.fromEntries(Object.entries(window.__disk).map(([k, v]) => [k, v.size]))")
            dl = await pg.evaluate("window.__downloads")
            return r, disk, dl
        total = 0; bad = 0
        for kind in ['png', 'pdf', 'svg']:
            for label, setup, ready, expect in [
                ('normal', '{failWrites: 0, activation: true}', False, 'disk'),
                ('file busy twice, then free', '{failWrites: 2, activation: true}', False, 'disk'),
                ('state changed (antivirus)', '{failWrites: 1, activation: true}', False, 'disk'),
                ('folder always refuses', '{failWrites: 99, activation: true}', False, 'download'),
                ('build took too long (click again)', '{failWrites: 0, activation: false}', True, 'disk'),
            ]:
                r, disk, dl = await run(kind, setup, ready)
                sizes = list(disk.values())
                ok = (expect == 'disk' and r and not r['fallback'] and sizes and all(s > 0 for s in sizes)) or \
                     (expect == 'download' and r and r['fallback'] and dl and dl[0][1] > 0 and not any(s == 0 for s in sizes))
                total += 1; bad += 0 if ok else 1
                print(('PASS' if ok else 'FAIL'), kind, '–', label, '| disk:', disk, '| downloads:', dl)
        # 30 quick exports in a row per format
        await pg.evaluate("Object.assign(window.__picker, {failWrites: 0, activation: true})")
        rep = await pg.evaluate("""async () => { let ok = 0, fail = 0; for (let i = 0; i < 30; i++) for (const k of ['png','pdf','svg']) { window.__disk = {};
            const r = await Export[k](); const s = Object.values(window.__disk).map(b => b.size); (r && s.length && s.every(x => x > 0)) ? ok++ : fail++; } return {ok, fail}; }""")
        print('repeat 90 exports:', rep)
        # double click: second export while first runs
        dbl = await pg.evaluate("""async () => { window.__disk = {}; const a = Export.png(), b2 = Export.png(); const r = await Promise.all([a, b2]);
            return { results: r.map(x => !!x), files: Object.values(window.__disk).map(b => b.size) }; }""")
        print('double click:', dbl)
        print('TOTAL', total - bad, '/', total, 'scenarios passed')
        await b.close()
asyncio.run(main())
