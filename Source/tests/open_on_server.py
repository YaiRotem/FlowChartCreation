"""Charts saved by the local HTML must open through the server: a .flowchart file, a backup, a chart that uses a
shared sub-flow (sub: @Name) from the library, and a backup larger than 5 MB.   python tests/open_on_server.py"""
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
from playwright.async_api import async_playwright

T = C.Checks()
MAIN = {'id': 'd-main1', 'name': 'Orders', 'mode': 'simple', 'src': 'Receive order\nsub: @Approval\nend: Sent', 'dir': 'TD'}
SUB = {'id': 'd-sub1', 'name': 'Approval', 'mode': 'simple', 'src': 'Check request\nend: Approved', 'dir': 'TD'}
HEAD = {'app': 'FlowChartCreation', 'format': 2}
ONE = json.dumps({**HEAD, 'doc': MAIN, 'subflows': [SUB]})
LIB = json.dumps({**HEAD, 'kind': 'library', 'docs': [MAIN, SUB]})
BIG = json.dumps({**HEAD, 'kind': 'library', 'docs': [{'id': f'd-big{i}', 'name': f'Big {i}', 'mode': 'mermaid', 'code': 'flowchart TD\n' + 'A-->B\n' * 30} for i in range(3)], 'note': 'x' * 6_000_000})
OPEN = "async t=>{const o=[],k=UI.toast;UI.toast=(m,c)=>{o.push([c||'ok',m]);k.call(UI,m,c)};await Files.openFile(new File([t],'x.flowchart'));await Util.sleep(1800);UI.toast=k;return o}"
STATE = "()=>({name:S.doc.name,ok:S.lastRenderOk,issues:((S.compiled||{}).issues||[]).map(i=>i.code)})"


async def main():
    tmp = C.temp_dir('openserver')
    srv, base = C.start_server(os.path.join(tmp, 'data'), os.path.join(tmp, 'server.log'))
    async with async_playwright() as p:
        b = await p.chromium.launch()

        async def page():
            g = await (await b.new_context()).new_page(); g.warn = []
            g.on('console', lambda m: g.warn.append(m.text) if 'disagree' in m.text else None)
            await g.goto(base + '/'); await g.wait_for_function('window.__fccAppReady && S.server'); return g
        g = await page()
        toasts = await g.evaluate(OPEN, ONE); st = await g.evaluate(STATE)
        T.ok(not any(c == 'err' for c, _ in toasts) and st == {'name': 'Orders', 'ok': True, 'issues': []}, f'a saved chart with a shared sub-flow opens and draws on the server {st}')
        T.ok(not g.warn, 'no false "checkers disagree" warning')
        shared = await g.evaluate("async()=>{const m=[];UI.toast=x=>m.push(x);UI.dialog=async()=>null;UI.prompt=async()=>'Test';await Net.shareCurrent();await Util.sleep(1500);return {m,names:(await Net.list()).items.map(x=>x.name).sort(),ok:S.lastRenderOk}}")
        T.ok(shared['names'] == ['Approval', 'Orders'] and shared['ok'], f'it can be shared, together with its sub-flow {shared}')
        g = await page()
        await g.evaluate(OPEN, LIB); await g.evaluate("async()=>{App.openById('d-main1');await Util.sleep(1800)}"); st = await g.evaluate(STATE)
        T.ok(st == {'name': 'Orders', 'ok': True, 'issues': []}, f'the same chart from a restored backup {st}')
        await g.evaluate("async()=>{Editor.set('Receive order\\nsub: @Nothing\\nend: Sent');App.onCodeChanged();await Util.sleep(1800)}"); st = await g.evaluate(STATE)
        T.ok('subMissingShared' in st['issues'], 'a sub-flow that exists nowhere is still reported')
        g = await page()
        toasts = await g.evaluate(OPEN, BIG)
        T.ok(not any(c == 'err' for c, _ in toasts), f'a 6 MB backup opens {toasts}')
        await b.close()
    srv.terminate()

asyncio.run(main()); T.finish()
