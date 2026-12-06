import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page()
        await pg.goto('http://127.0.0.1:8799/'); await pg.wait_for_timeout(1200)
        r = await pg.evaluate("""async () => {
          const proj = JSON.stringify({ app: 'FlowChartCreation', format: 2, doc: { name: 'Opened chart', mode: 'simple', src: 'A\\nB\\nC', dir: 'TD', code: 'flowchart TD\\n a' } });
          const fh = { name: 'Opened chart.flowchart', kind: 'file', async getFile() { return new File([proj], 'Opened chart.flowchart'); } };
          window.showOpenFilePicker = async (o) => [fh];
          const starts = [];
          window.showSaveFilePicker = async (o) => { starts.push(typeof o.startIn === 'string' ? o.startIn : o.startIn.name); return { name: 'x.svg', _d: new Blob([]), async createWritable() { const me = this; return { async write(b) { me._d = b; }, async close() {}, async abort() {} }; }, async getFile() { return this._d; } }; };
          Files.noPicker = false;
          const lab = document.querySelector('label[onclick*=openClick]'); lab.click();
          await new Promise(r => setTimeout(r, 1500));
          await Export.svg();
          return { doc: S.doc.name, starts }; }""")
        print(r)
        await b.close()
asyncio.run(main())
