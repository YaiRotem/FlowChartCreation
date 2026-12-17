"""Guide screenshots for README / README_HE. Starts the packaged server itself.
Usage: python tests/docs_shots.py [out-dir]     (default server_src/docs; run build.py and package.py first)"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
from playwright.async_api import async_playwright
OUT = sys.argv[1] if len(sys.argv) > 1 else 'server_src/docs'
MAIN = """Receive order
Check stock?
  Yes: Pick items
  No:
    Order from supplier
    Wait for delivery
    → Check stock?
Ship to customer
Payment received?
  No: → Receive order
  Yes:
end: Done"""
SUBS = """Receive order
sub: Check stock
  Yes: Ship order
  No: sub: Reorder
sub: @Approval
end: Done

== Check stock ==
Look up item
Available?
  Yes: end: Yes
  No: end: No

== Reorder ==
Create purchase order
sub: Check stock
  Yes: Continue
  No: Escalate
Wait for supplier"""
COLOURS = """Receive complaint
Serious?
  Yes: sub: Escalate
  No:
    Notify customer
      Email: Send email
      Phone: Call customer
data: Log the case

== Escalate ==
Manager review
end: Done"""
NOTES = """Receive request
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
  note: Signs in the portal"""
LEVELS = """# Field
parallel:
  Sensor A reads
    Filter A
  Sensor B reads
    Filter B
# Control
section: Ethernet between levels from here
Fuse data
Data valid?
  Yes:
    Check range
    Store result
  No:
    ...
    Log fault
    → Filter A
section: end
# Actuation
Send to actuator
end: Done"""
ARROWS = """Controller
  Ethernet: <-> Sensor unit
Read inputs
Inputs OK?
  Yes: Compute
  No:
    Log error
    Retry: → Read inputs
Send to actuator
end: Done
Sensor unit"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 1360, 'height': 820}, device_scale_factor=1)
        T = C.temp_dir('shots'); _srv, B = C.start_server(os.path.join(T, 'data'), os.path.join(T, 'server.log')); await pg.goto(B + '/'); await pg.wait_for_timeout(1200)
        await pg.evaluate("() => { if (S.lang !== 'en') App.toggleLang(); document.querySelectorAll('.overlay').forEach(o => o.remove()); if (S.settings.showGuide) App.togglePanel('guide'); }")
        async def chart(name, src, shot, expand=None, colours=False, fit=True):
            await pg.evaluate("(n) => { App.newDoc(); const e = $('docName'); e.value = n; e.dispatchEvent(new Event('change')); setTimeout(() => e.blur(), 120); }", name); await pg.wait_for_timeout(400)
            await pg.evaluate("(src) => { const e = $('codeEditor'); e.value = src; e.dispatchEvent(new Event('input')); }", src); await pg.wait_for_timeout(1800)
            if expand:
                ids = await pg.evaluate("(n) => Object.entries(S.compiledShown.blockMap).filter(([k, v]) => v.name === n).map(x => x[0])", expand)
                await pg.evaluate("(id) => Subs.toggleExpand(id)", ids[0]); await pg.wait_for_timeout(1500)
            if fit: await pg.evaluate("() => View.fit()"); await pg.wait_for_timeout(400)
            if colours:
                await pg.evaluate("() => { const c = { step: { fill: '#e0e7ff', stroke: '#6366f1' }, start: { fill: '#d1fae5', stroke: '#10b981' }, decision: { fill: '#fde68a', stroke: '#d97706' }, data: { fill: '#cffafe', stroke: '#0891b2' }, sub: { fill: '#ede9fe', stroke: '#7c3aed' } }; S.doc.colors = Colors.clean(c) || S.doc.colors; Model.sync(); Render.run(); }")
                await pg.wait_for_timeout(1500); await pg.evaluate("() => View.fit()"); await pg.wait_for_timeout(300)
                await pg.evaluate("() => Colors.open()"); await pg.wait_for_timeout(600)
            await pg.evaluate("() => { document.activeElement && document.activeElement.blur(); $('toast').className = ''; }"); await pg.wait_for_timeout(350)
            await pg.screenshot(path=os.path.join(OUT, shot))
            await pg.evaluate("() => document.querySelectorAll('.overlay').forEach(o => o.remove())")
        await pg.evaluate("() => Subs.createShared('Approval', 'Check request\\nSign form')"); await pg.wait_for_timeout(800)
        await chart('Order handling', MAIN, '01_main.png')
        await chart('Order handling', SUBS, '05_subflows.png', expand='Reorder')
        await chart('Complaints', COLOURS, '06_colours.png', colours=True)
        await chart('Requests', NOTES, '07_notes_entries.png', expand='Approval')
        await chart('Sensor chain', LEVELS, '08_levels.png')
        await chart('Controller links', ARROWS, '09_arrows.png')
        # the Share menu, editing together and the history, on the first chart
        async def net(on):
            r = await pg.request.post(B + '/api/network', data={'on': on}, headers={'Origin': B}); assert r.ok, await r.text()
        await chart('Order handling', MAIN, '01_main.png'); await pg.wait_for_timeout(1200)
        await pg.click('#shareBtn'); await pg.click('#shareMenu [data-share="1"]'); await net(True); await pg.keyboard.press('Escape'); await pg.evaluate("() => Owner.status()"); await pg.wait_for_timeout(7000)
        await pg.click('#shareBtn'); await pg.wait_for_selector('[data-sh=links]'); await pg.wait_for_timeout(300); await pg.screenshot(path=os.path.join(OUT, '02_share.png')); await pg.keyboard.press('Escape')
        await pg.evaluate("() => App.setSetting('author', 'Noa')"); await pg.click('#shareBtn'); await pg.click('[data-sh=live]')
        await pg.wait_for_timeout(600)
        if await pg.locator('#dlgInput').count(): await pg.keyboard.press('Enter')
        await pg.wait_for_function('Live.on && Live.client'); cid = await pg.evaluate('() => Live.id')
        await pg.evaluate("() => App.setSetting('author', 'Dana')"); await pg.wait_for_timeout(900)
        two = await (await b.new_context()).new_page(); await two.goto(B + '/'); await two.wait_for_timeout(300)
        await two.goto(B + '/?live=' + cid); await two.wait_for_timeout(1500)
        if await two.locator('#dlgInput').count(): await two.fill('#dlgInput', 'Dana'); await two.keyboard.press('Enter')
        await two.wait_for_function('Live.on && Live.client'); await two.evaluate("() => { const e = ed(); e.focus(); Editor.jumpToLine(5); document.execCommand('insertText', false, '    Order from the second supplier'); }"); await two.wait_for_timeout(2500)
        await pg.evaluate('() => View.fit()'); await pg.wait_for_timeout(600); await pg.screenshot(path=os.path.join(OUT, '03_live.png'))
        await pg.evaluate("() => { Audit.open(Live.id, S.doc.name); }"); await pg.wait_for_timeout(900); await pg.screenshot(path=os.path.join(OUT, '04_history.png'))
        await b.close()
asyncio.run(main())
