import asyncio, json, sys
from playwright.async_api import async_playwright
SRC = """Receive request
  note: From the portal or by email
Urgent?
  note: Same-day deadline
  Yes: → Approval: Urgent
  No: Log it
sub: Approval
end: Done

== Approval ==
Check request
  note: Budget and owner
in: Urgent
Manager signs
  note: Signs in the portal
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1400, 'height': 900})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://127.0.0.1:8799/'); await pg.wait_for_timeout(1000)
        await pg.evaluate("() => App.newDoc('simple')"); await pg.wait_for_timeout(300)
        await pg.evaluate("(src) => { const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input')); }", SRC); await pg.wait_for_timeout(1500)
        print('issues', await pg.evaluate("() => S.compiled.issues.map(i => i.code + ':' + i.line)"))
        print(await pg.evaluate("""() => [...document.querySelectorAll('#diagramOutput g.node text')].slice(0,2).map(t => t.outerHTML.slice(0,600))"""))
        await pg.screenshot(path='n1.png')
        blk = await pg.evaluate("() => Object.keys(S.compiledShown.blockMap)[0]")
        await pg.evaluate("(id) => Subs.toggleExpand(id)", blk); await pg.wait_for_timeout(1500)
        await pg.screenshot(path='n2_expanded.png')
        await pg.click('#notesBtn'); await pg.wait_for_timeout(1500)
        print('notes off', await pg.evaluate("() => [S.doc.showNotes, $('notesBtn').getAttribute('aria-pressed')]"))
        await pg.screenshot(path='n3_off.png')
        print('errors', errs); await b.close()
asyncio.run(main())
