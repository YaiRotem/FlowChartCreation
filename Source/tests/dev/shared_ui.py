import sys, asyncio, json
from playwright.async_api import async_playwright
URL = 'http://127.0.0.1:8799/'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1400, 'height': 900})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(URL); await pg.wait_for_timeout(1200)
        async def setsrc(src):
            await pg.evaluate("(src) => { const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input')); }", src); await pg.wait_for_timeout(1400)
        await pg.evaluate("() => App.newDoc('simple')"); await pg.wait_for_timeout(300)
        await pg.evaluate("() => { S.doc.name = 'Parent'; App.saveNow(true); }")
        await pg.evaluate("() => Subs.createShared('Approval', 'Check request\\nSign form')")
        await setsrc("Start\nsub: @Approval\nend: Done\n")
        await pg.wait_for_timeout(800)
        st = await pg.evaluate("() => ({ issues: S.compiled.issues.map(i=>i.code), shared: S.subCheck && Object.keys(S.subCheck.shared||{}), links: S.doc.subLinks, blocks: S.compiledShown.blockMap, mismatch: S.checkMismatch })")
        print('1', json.dumps(st, ensure_ascii=False))
        await pg.evaluate("() => { Net.publish(); }"); await pg.wait_for_timeout(1500); await pg.click('.overlay [data-x]')
        pid = await pg.evaluate("() => S.doc.sharedId"); print('published', pid)
        sid = st['links']['approval'].get('sid')
        r = await pg.evaluate("(sid) => fetch('/api/diagrams/' + sid, {method:'DELETE', headers:{'Content-Type':'application/json'}}).then(r => r.status)", sid); print('delete in-use ->', r)
        ub = await pg.evaluate("(sid) => Net.api('GET', 'diagrams/' + sid + '/usedby')", sid); print('usedby', ub)
        # someone else changes the shared sub-flow
        cur = await pg.evaluate("(sid) => Net.api('GET', 'diagrams/' + sid)", sid)
        await pg.evaluate("([sid, rev]) => Net.put(sid, { name: 'Approval', src: 'Check request\\nAsk manager\\nSign form', code: 'flowchart TD\\n a', mode: 'simple', dir: 'TD', author: 'Dana', base_rev: rev })", [sid, cur['rev']])
        await pg.evaluate("() => { S.subCheck = null; Subs.scheduleServerCheck(); }"); await pg.wait_for_timeout(1500)
        print('pending', await pg.evaluate("() => Updates.pending.map(u => [u.name, u.seen, u.info.rev])"), 'bar', await pg.evaluate("() => $('subUpdate').innerText"))
        await pg.screenshot(path='s1_update.png')
        # keep previous as local
        await pg.click('#subUpdate [data-u=keep]'); await pg.wait_for_timeout(500)
        await pg.screenshot(path='s2_keepdlg.png')
        await pg.click('.overlay .mf .btn.primary'); await pg.wait_for_timeout(1500)
        print('after keep src:\n' + await pg.evaluate("() => S.doc.src"))
        print('log', await pg.evaluate("() => S.doc.subLog"))
        print('issues', await pg.evaluate("() => S.compiled.issues.map(i=>i.code)"))
        await pg.screenshot(path='s3_kept.png')
        # link the shared one again & open it by double click
        await setsrc("Start\nsub: @Approval\nsub: Approval (previous)\nend: Done\n\n== Approval (previous) ==\nCheck request\nSign form\n")
        await pg.evaluate("() => { S.subCheck = null; Subs.scheduleServerCheck(); }"); await pg.wait_for_timeout(1500)
        print('pending2', await pg.evaluate("() => Updates.pending.length"))
        await pg.click('#subUpdate [data-u=ok]') if await pg.evaluate("() => Updates.pending.length") else None
        await pg.wait_for_timeout(500)
        bm = await pg.evaluate("() => S.compiledShown.blockMap"); blk = [k for k, v in bm.items() if v['shared']][0]
        await pg.evaluate("(id) => Subs.open(id)", blk); await pg.wait_for_timeout(1800)
        print('opened', await pg.evaluate("() => ({ name: S.doc.name, stack: S.navStack.map(x=>x.name), bar: $('subBar').innerText })"))
        await pg.screenshot(path='s4_openshared.png')
        await pg.evaluate("() => Subs.back()"); await pg.wait_for_timeout(1200)
        print('back', await pg.evaluate("() => ({ name: S.doc.name, stack: S.navStack.length })"))
        print('errors', errs)
        await b.close()
asyncio.run(main())
