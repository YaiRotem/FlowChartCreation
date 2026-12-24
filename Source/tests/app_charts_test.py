"""The app on the computer that runs the server (owner mode), what a colleague sees, the readable chart file and Save as.
Prints only FAIL lines and the total.   python tests/app_charts_test.py [--shots FOLDER]   (pictures of the new windows)"""
import json, os, pathlib, re, sys, time, urllib.error, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
from playwright.sync_api import sync_playwright

SHOTS = sys.argv[sys.argv.index('--shots') + 1] if '--shots' in sys.argv else None
READY = "window.__fccAppReady && S.owner && S.doc"
GUEST = {'X-Forwarded-For': '10.0.0.9'}


class T(C.Checks):
    def ok(self, cond, msg):
        self.n += 1
        if not cond: self.fails.append(msg); print('FAIL ' + msg, flush=True)


K = T()


class Server:
    def __init__(self, name):
        self.tmp = C.temp_dir(name); self.data = os.path.join(self.tmp, 'data'); self.log = os.path.join(self.tmp, 'server.log')
        self.port = C.free_port(); self.p = None; self.start()

    def start(self):
        self.p, self.base = C.start_server(self.data, self.log, self.port)

    def stop(self):
        self.p.terminate(); self.p.wait(10)

    def api(self, method, path, body=None, guest=False):
        h = {'Content-Type': 'application/json', 'Origin': self.base, **(GUEST if guest else {})}
        q = urllib.request.Request(self.base + '/api/' + path, method=method, headers=h, data=None if body is None else json.dumps(body).encode())
        try:
            with urllib.request.urlopen(q, timeout=10) as r: return r.status, json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')

    def lib(self): return self.api('GET', 'library')[1]

    def chart(self, name): return next((c for c in self.lib()['charts'] if c['name'] == name), None)

    @property
    def root(self): return pathlib.Path(self.lib()['root'])

    def files(self): return sorted(str(p.relative_to(self.root)).replace('\\', '/') for p in self.root.rglob('*.flowchart') if not any(x.startswith('_') for x in p.relative_to(self.root).parts))


def until(fn, ms=9000):
    end = time.time() + ms / 1000
    while time.time() < end:
        try:
            v = fn()
            if v: return v
        except Exception: pass
        time.sleep(0.1)
    return False


class App:
    """One browser profile; page() opens a window in it."""
    def __init__(self, browser, srv, lang='en', guest=False, **kw):
        self.ctx = browser.new_context(viewport={'width': 1400, 'height': 900}, accept_downloads=True, locale='he-IL' if lang == 'he' else 'en-GB', extra_http_headers=GUEST if guest else {}, **kw)
        self.srv = srv; self.errors = []

    def page(self, path='/', ready=READY):
        g = self.ctx.new_page(); g.on('pageerror', lambda e: self.errors.append(str(e)))
        g.goto(self.srv.base + path); g.wait_for_function(ready, timeout=20000); return g


def typ(g, text):
    """Type like a person: the whole text replaced, through the editor."""
    g.evaluate("t=>{const e=ed();e.focus();e.value=t;e.dispatchEvent(new Event('input',{bubbles:true}))}", text)


def toasts(g): g.evaluate("()=>{window._t=[];const k=UI.toast;UI.toast=function(m,c,d){_t.push([c||'ok',m.replace(/[\\u2066-\\u2069]/g,'')]);return k.call(UI,m,c,d)}}")


def said(g, rx): return any(re.search(rx, m) for _, m in g.evaluate('window._t'))


def close(g):
    while g.locator('.overlay, .menu:not(.hidden)').count(): g.keyboard.press('Escape'); g.wait_for_timeout(60)


def settle(g): return until(lambda: g.evaluate("()=>S.saveState==='saved'&&!Owner.out.size"))


def library(g): close(g); g.locator('#libBtn').click(); g.wait_for_selector('#libTree .olf')


def more(g, label):
    """A choice of the ⋯ menu (works on the open chart)."""
    close(g); g.locator('#moreBtn').click(); g.locator(f'#moreMenu [onclick*="{label}"]').click(); g.wait_for_timeout(150)


def open_row(g, name): library(g); g.locator('[data-view=all]').click(); row(g, name).locator('[data-act=open]').click(); g.wait_for_timeout(250)


def share_menu(g):
    close(g)
    if g.locator('#shareMenu').is_hidden(): g.locator('#shareBtn').click()
    g.wait_for_selector('#shareMenu [data-share]')


def row(g, name): return g.locator('#libMain .row', has=g.get_by_text(name, exact=True))


def shot(g, name):
    if SHOTS: g.wait_for_timeout(500); g.screenshot(path=os.path.join(SHOTS, name + '.png'))


def empty_library(b, s):
    a = App(b, s); g = a.page()
    K.ok(g.locator('.overlay').count() == 1 and all(x in g.locator('.modal').inner_text() for x in ('Start with an example', 'Blank chart')), 'an empty library starts with an example, a blank chart or older charts')
    g.locator('[data-w=old]').click(); K.ok(until(lambda: 'Backup all' in g.locator('.modal').last.inner_text()), 'and says how to bring charts from the old version')
    shot(g, 'import_en')
    K.ok(s.lib()['charts'] == [], 'the example is not a file before it is edited')
    close(g); toasts(g)
    typ(g, 'First step\nend: Done'); K.ok(until(lambda: len(s.files()) == 1), 'editing the example makes a file')
    settle(g)
    g.evaluate("()=>{$('docName').value='Order handling';$('docName').dispatchEvent(new Event('change'))}")
    K.ok(until(lambda: s.files() == ['Order handling.flowchart']), f'renaming renames the file {s.files()}')
    f = s.root / 'Order handling.flowchart'
    K.ok('First step\nend: Done\n' in f.read_text('utf-8') and f.read_text('utf-8').startswith('name:'), 'the file is readable and holds the text')
    K.ok('Saved' in g.locator('#saveStatus').inner_text() and g.evaluate("()=>{const x=$('saveStatus').querySelector('.lbl');return x.scrollWidth<=x.clientWidth}"), 'the header says saved, in full')
    g.reload(); g.wait_for_function(READY)
    K.ok(g.evaluate("()=>[S.doc.name,S.doc.src,Docs.index().length].join('|')") == 'Order handling|First step\nend: Done|1', 'reload: the same chart, from the server')
    K.ok(g.evaluate("()=>Object.keys(localStorage).filter(k=>/doc\\.|index|outbox/.test(k)).length") == 0, 'nothing of it is kept in the browser')
    # the last keystrokes just before a reload
    typ(g, 'First step\nSecond step\nend: Done'); g.reload(); g.wait_for_function(READY)
    K.ok(g.evaluate('()=>S.doc.src').count('Second') == 1 and until(lambda: 'Second step' in f.read_text('utf-8')), 'a reload right after typing loses nothing')
    settle(g); K.ok(len(s.files()) == 1, f'and makes no copy {s.files()}')
    g.close(); return a


def two_windows(b, s, a):
    g1, g2 = a.page(), a.page(); toasts(g1); toasts(g2)
    g2.evaluate("()=>{ed().focus();ed().setSelectionRange(5,5);S.zoomBefore=S.zoom}")
    typ(g1, 'Zero\nFirst step\nSecond step\nend: Done')
    K.ok(until(lambda: g2.evaluate('()=>ed().value').startswith('Zero')), 'window 2 shows what window 1 typed')
    K.ok(g2.evaluate('()=>[ed().selectionStart,S.zoom===S.zoomBefore].join()') == '10,true', f"its caret and zoom stay in place {g2.evaluate('()=>[ed().selectionStart,S.zoom,S.zoomBefore]')}")
    settle(g1)
    # both at once: text against text → both kept
    g2.evaluate("()=>{Owner.paused=true}")
    typ(g1, 'From window one\nend: Done'); settle(g1); n0 = len(s.files())
    g2.evaluate("()=>{Owner.paused=false}"); typ(g2, 'From window two\nend: Done')
    K.ok(until(lambda: len(s.files()) == n0 + 1) and settle(g2), f'two different texts: both are kept {s.files()}')
    txt = sorted(c['src'].split('\n')[0] for c in s.lib()['charts'])
    K.ok(txt == ['From window one', 'From window two'], f'with their own texts {txt}')
    K.ok(g2.evaluate('()=>S.doc.name').startswith('Order handling (other copy') and g2.evaluate('()=>ed().value').startswith('From window two') and said(g2, 'Both versions are kept'), f"window 2 goes on with its own copy and says so {g2.evaluate('()=>S.doc.name')}")
    # different parts (direction / text) → joined
    g2.evaluate("id=>App.openById(id)", s.chart('Order handling')['id']); settle(g2)
    g2.evaluate("()=>{Owner.paused=true}"); typ(g1, 'Joined text\nend: Done'); settle(g1)
    g2.evaluate("()=>{Owner.paused=false;App.setDir('LR')}"); settle(g2)
    c = s.chart('Order handling')
    K.ok(until(lambda: s.chart('Order handling')['dir'] == 'LR') and s.chart('Order handling')['src'].startswith('Joined') and len(s.files()) == n0 + 1, 'a change of direction and a change of text are joined, no copy')
    s.api('DELETE', 'library/charts/' + next(x['id'] for x in s.lib()['charts'] if 'other copy' in x['name']))
    K.ok(until(lambda: g1.evaluate('()=>Docs.index().length') == len(s.files())), 'a chart deleted elsewhere leaves the list')
    g2.close(); return g1


def outside(s, g):
    settle(g); f = s.root / 'Order handling.flowchart'; toasts(g)
    f.write_text(f.read_text('utf-8').replace('Joined text', 'Edited in Notepad'), 'utf-8')
    K.ok(until(lambda: 'Edited in Notepad' in g.evaluate('()=>ed().value'), 12000) and said(g, 'changed elsewhere'), 'the open chart follows an edit made in Notepad')
    K.ok(until(lambda: g.evaluate("()=>$('diagramOutput').textContent.includes('Notepad')")), 'and is drawn again')


def offline(s, g):
    settle(g); s.stop()
    typ(g, 'Typed while the server was away\nend: Done')
    K.ok(until(lambda: 'kept here' in g.locator('#saveStatus').inner_text() and 'not answering' in g.locator('#netBtn').inner_text()), 'the header says that the server does not answer')
    shot(g, 'offline_en'); K.ok(g.evaluate('()=>document.documentElement.scrollWidth<=innerWidth&&$("aboutBtn").getBoundingClientRect().right<=innerWidth'), 'the header fits with the long message')
    K.ok(g.evaluate("()=>Object.keys(localStorage).some(k=>k.includes('outbox')&&localStorage[k].includes('was away'))"), 'the change waits in the browser')
    s.start(); n = len(s.files())
    K.ok(until(lambda: 'was away' in s.chart('Order handling')['src'], 12000), 'it reaches the file when the server is back')
    K.ok(until(lambda: 'Saved' in g.locator('#saveStatus').inner_text()) and len(s.files()) == n, 'saved again, no copy')
    # closed window while the server is away
    ctx = g.context; s.stop(); typ(g, 'Window closed while away\nend: Done'); g.wait_for_timeout(1200); g.close(run_before_unload=False); s.start()
    g = ctx.new_page(); g.goto(s.base + '/'); g.wait_for_function(READY)
    K.ok(until(lambda: 'Window closed' in s.chart('Order handling')['src']) and g.evaluate('()=>ed().value').startswith('Window closed'), 'a closed window: sent at the next start')
    return g


def folders(b, s, g):
    toasts(g); close(g); g.locator('#newBtn').click(); g.locator('#newMenu .mi').first.click(); g.wait_for_selector('#newIn'); K.ok(g.input_value('#newIn') == '', 'a new chart: the folder of the open chart is suggested (top folder)'); g.keyboard.press('Enter'); g.wait_for_timeout(300); nm = g.evaluate('()=>S.doc.name'); settle(g)
    def new_folder(name):
        g.locator('.overlay .mf .btn', has_text='New folder').click(); g.wait_for_selector('#dlgInput'); g.fill('#dlgInput', name); g.keyboard.press('Enter'); g.wait_for_selector('#mvTo')
    def move_now(): g.locator('.overlay').last.locator('.mf .primary').click()
    more(g, 'OwnerLib.move'); new_folder('Sales')
    K.ok(until(lambda: s.lib()['folders'] == ['Sales']) and g.input_value('#mvTo') == 'Sales', 'new folder, from the Move window'); move_now()
    K.ok(until(lambda: s.chart(nm)['folder'] == 'Sales' and f'Sales/{nm}.flowchart' in s.files()), f'a new chart in a folder {s.files()}')
    settle(g); library(g); g.locator('[data-view=all]').click()
    K.ok(g.evaluate("()=>[...document.querySelectorAll('#libMain .row')].every(r=>[...r.querySelectorAll('button')].map(b=>b.textContent).join()==='Local,Shared,Open')"), 'a chart in the library offers Local / Shared and Open, nothing else')
    open_row(g, 'Order handling'); more(g, 'OwnerLib.move'); g.select_option('#mvTo', 'Sales'); move_now()
    K.ok(until(lambda: 'Sales/Order handling.flowchart' in s.files()), 'move a chart')
    more(g, 'OwnerLib.move'); new_folder('2026'); K.ok(until(lambda: 'Sales/2026' in s.lib()['folders']), 'a folder in a folder'); library(g)
    close(g); n = len(s.files())
    def new_chart(pick='[onclick*="App.create"]'): close(g); g.locator('#newBtn').click(); g.locator('#newMenu ' + pick).click()
    new_chart(); K.ok(g.input_value('#newIn') == 'Sales', 'a new chart: the folder of the open chart is suggested'); g.keyboard.press('Escape'); g.wait_for_timeout(300); K.ok(len(s.files()) == n, 'Cancel creates nothing')
    new_chart(); g.fill('#dlgInput', 'a/b'); g.keyboard.press('Enter'); g.wait_for_timeout(200); K.ok(g.input_value('#dlgInput') == 'a/b' and len(s.files()) == n, 'a name that cannot be used is asked for again')
    g.fill('#dlgInput', 'Offer'); g.select_option('#newIn', 'Sales/2026'); g.locator('.overlay .mf .btn', has_text='New folder').click(); g.wait_for_function("()=>!document.querySelector('#newIn')"); g.fill('#dlgInput', 'Q1'); g.keyboard.press('Enter'); g.wait_for_selector('#newIn')
    K.ok(g.input_value('#newIn') == 'Sales/2026/Q1' and g.input_value('#dlgInput') == 'Offer', 'a new folder on the way: selected, and the name is kept'); g.locator('.overlay .mf .primary').click()
    K.ok(until(lambda: 'Sales/2026/Q1/Offer.flowchart' in s.files()) and g.evaluate("()=>S.doc.name==='Offer'") and until(lambda: g.evaluate('()=>document.activeElement===ed()')), 'the chart is saved in the chosen folder, ready for typing')
    new_chart('[onclick*="simple"]'); g.locator('[data-tpl=wf_order_en]').click(); g.wait_for_selector('#newIn'); K.ok(g.input_value('#newIn') == 'Sales/2026/Q1', 'a template asks for the folder too'); g.select_option('#newIn', 'Sales'); g.fill('#dlgInput', 'Tpl'); g.keyboard.press('Enter'); K.ok(until(lambda: 'Sales/Tpl.flowchart' in s.files()), 'and is saved there')
    for x in ('Tpl', 'Offer'): s.api('DELETE', 'library/charts/' + s.chart(x)['id'])
    s.api('POST', 'library/folders/delete', {'path': 'Sales/2026/Q1'}); until(lambda: g.evaluate("()=>!Owner.folders.includes('Sales/2026/Q1')&&Docs.index().every(d=>!['Tpl','Offer'].includes(d.name))"))
    library(g); g.locator('[data-view="f:Sales"]').click(); row(g, 'Order handling').drag_to(g.locator('[data-view="f:Sales/2026"]'))
    K.ok(until(lambda: 'Sales/2026/Order handling.flowchart' in s.files()), f'drag a chart onto a folder {s.files()}')
    g.locator('[data-view="f:Sales"]').click(); g.locator('[data-act=rndir]').click(); g.fill('#dlgInput', 'מכירות'); g.keyboard.press('Enter')
    K.ok(until(lambda: 'מכירות/2026/Order handling.flowchart' in s.files()), 'rename a folder (to a Hebrew name)')
    open_row(g, nm); g.fill('#docName', 'Invoice'); g.keyboard.press('Enter')
    K.ok(until(lambda: 'מכירות/Invoice.flowchart' in s.files()), 'rename a chart'); library(g)
    g.fill('#libSearch', 'closed while'); K.ok(g.locator('#libMain .row').count() == 1, 'search finds text inside charts, in all folders'); g.fill('#libSearch', '')
    more(g, 'duplicateDoc'); K.ok(until(lambda: 'מכירות/Invoice (copy).flowchart' in s.files()) and g.evaluate('()=>S.doc.name') == 'Invoice (copy)', 'duplicate, and the copy is open')
    more(g, 'deleteOpen'); g.locator('.overlay').last.locator('.danger').last.click()
    K.ok(until(lambda: 'מכירות/Invoice (copy).flowchart' not in s.files()) and any('Invoice (copy)' in p.name for p in (s.root / '_deleted').rglob('*')), 'delete a chart: the file moves to _deleted')
    s.api('POST', 'library/folders', {'path': 'Old'}); s.api('PUT', 'library/charts/d-old1', {'base_rev': None, 'name': 'Old one', 'folder': 'Old', 'mode': 'simple', 'src': 'A\nend: B'})
    library(g); g.locator('[data-view="f:Old"]').click(timeout=8000); g.locator('[data-act=rmdir]').click(); g.locator('.overlay').last.locator('.danger').last.click()
    K.ok(until(lambda: 'Old' not in s.lib()['folders'] and not s.chart('Old one')), 'delete a folder with its chart')
    close(g)


def versions(s, g):
    c = s.chart('Order handling'); g.evaluate('id=>App.openById(id)', c['id'])
    g.evaluate("()=>Docs.snapshot(S.doc,true)"); typ(g, 'A new text\nend: Done'); settle(g)
    g.evaluate('()=>{UI.openHistory(S.doc.id)}'); g.wait_for_selector('[data-back]')
    g.locator('[data-see]').last.click(); g.wait_for_timeout(300); K.ok(g.locator('[data-pre]:not(.hidden)').inner_text().strip() != '', 'a version can be looked at')
    r = g.locator('.row', has=g.locator('[data-back]')); i = g.evaluate("()=>Docs.history(S.doc.id).findIndex(v=>v.src.startsWith('Window closed'))")
    K.ok(i >= 0, 'the state before the change is in the history'); g.locator('.row', has_text='kept in this window').nth(i).locator('[data-back]').click()
    K.ok(until(lambda: s.chart('Order handling')['src'].startswith('Window closed')), 'restoring a version reaches the file'); settle(g)


def sharing(b, s, g):
    toasts(g); close(g); s.api('PUT', 'library/charts/d-sub1', {'base_rev': None, 'name': 'Approval', 'mode': 'simple', 'src': 'Check\nend: Approved'})
    until(lambda: g.evaluate("()=>!!Docs.load('d-sub1')")); typ(g, 'Receive\nsub: @Approval\nend: Done'); settle(g); g.wait_for_timeout(900)
    K.ok(g.evaluate('()=>S.lastRenderOk&&!S.checkMismatch&&S.compiled.ok'), 'a Local chart with a Local sub-flow is drawn without problems'); cid = s.chart('Order handling')['id']
    K.ok(s.api('GET', 'diagrams', guest=True)[1].get('items') == [], 'a guest sees nothing of Local charts'); K.ok(s.api('GET', 'diagrams/' + cid, guest=True)[0] == 404, 'nor by its id')
    share_menu(g); K.ok(s.chart('Order handling')['shared'] is False, 'opening the Share menu shares nothing'); g.locator('#shareMenu [data-share="1"]').click()
    K.ok(until(lambda: s.chart('Order handling')['shared'] and s.chart('Approval')['shared']), 'Shared from the Share menu, with its sub-flow'); K.ok(until(lambda: said(g, 'sub-flows are Shared too: .*Approval')), 'the app says that the sub-flow is shared too')
    K.ok('yes' in next(s.root.rglob('Order handling.flowchart')).read_text('utf-8').split('\n')[1], 'the file says shared: yes')
    # the guest's app
    ga = App(b, s, guest=True); v = ga.page('/', 'window.__fccAppReady&&S.server&&S.doc')
    K.ok(v.evaluate("()=>!S.owner&&!document.body.classList.contains('owner')&&getComputedStyle($('netBtn')).display==='none'&&!document.querySelector('#shareMenu [data-share]')"), 'a guest has no owner controls')
    v.evaluate("()=>{UI.libTab='net';UI.openLibrary()}"); v.wait_for_selector('#libBody .row')
    K.ok(sorted(v.locator('#libBody .row b').all_inner_texts()) == ['Approval', 'Order handling'], 'a guest sees the Shared charts')
    r = ga.page('/?view=' + cid, "S.review&&S.review.data"); K.ok(r.evaluate('()=>S.doc.name') == 'Order handling', 'the review link works for a guest')
    typ(g, 'Receive\nCheck stock\nsub: @Approval\nend: Done'); K.ok(until(lambda: 'Check stock' in r.evaluate('()=>S.doc.src')), 'the guest sees a saved change, nothing to publish')
    # a sub-flow of a Shared chart cannot become Local
    library(g); g.locator('[data-view=shared]').click(); K.ok(g.locator('#libMain .row').count() == 2, 'the list of Shared charts')
    row(g, 'Approval').locator('[data-share="0"]').click(); K.ok(until(lambda: 'Order handling' in g.locator('.overlay').last.inner_text() and g.locator('.overlay').count() == 2) and s.chart('Approval')['shared'], 'a sub-flow in use stays Shared, with the reason'); close(g)
    # editing together
    lv = ga.page('/', 'window.__fccAppReady&&S.server'); lv.evaluate("()=>App.setSetting('author','Dana')"); lv.goto(s.base + '/?live=' + cid); lv.wait_for_function('Live.on&&Live.client', timeout=15000)
    K.ok(until(lambda: g.evaluate('()=>Live.on'), 12000), 'the owner joins when a colleague edits the open chart')
    typ(g, 'Receive\nCheck stock\nBoth\nsub: @Approval\nend: Done'); K.ok(until(lambda: 'Both' in lv.evaluate('()=>ed().value')), 'the colleague sees the owner typing')
    n = len(s.files()); lv.evaluate('()=>Live.leave(true)'); lv.close(); g.evaluate('()=>Live.leave()'); g.wait_for_function('!window.Live||!Live.on'); g.wait_for_function(READY)
    K.ok(until(lambda: 'Both' in s.chart('Order handling')['src'], 12000) and until(lambda: 'Both' in g.evaluate('()=>ed().value')) and len(s.files()) == n, f'after editing together the file has it, no copies {s.files()}')
    toasts(g); until(lambda: not s.chart('Order handling')['live'])
    share_menu(g); g.locator('#shareMenu [data-share="0"]').click(); K.ok(until(lambda: s.chart('Order handling')['shared'] is False) and s.api('GET', 'diagrams/' + cid, guest=True)[0] == 404, 'Local again: the guest gets nothing')
    K.ok(not ga.errors, f'no script errors for the guest {ga.errors}'); ga.ctx.close()


def network(s, g):
    close(g); toasts(g); K.ok('Server on · Only me' in g.locator('#netBtn').inner_text(), 'the network starts closed')
    g.locator('#netBtn').click(); shot(g, 'netmenu_closed_en'); g.keyboard.press('Escape')
    share_menu(g); g.locator('#shareMenu [data-share="1"]').click(); K.ok(until(lambda: s.chart('Order handling')['shared']) and until(lambda: 'Share: Shared' in g.locator('#shareBtn').inner_text()), 'Shared, and the button says so'); g.wait_for_selector('[data-sh=net]'); shot(g, 'share_closed_en')
    g.locator('[data-sh=net]').click(); K.ok(until(lambda: s.api('GET', 'status')[1]['network']), 'the Share menu opens the network')
    st = s.api('GET', 'status')[1]
    if st.get('lan_urls'):
        g.locator('[data-sh=links]').click()
        K.ok(until(lambda: any('/?view=' in x for x in g.evaluate("()=>[...document.querySelectorAll('#ownShare input')].map(x=>x.value)"))), 'and shows the links'); shot(g, 'share_open_en')
    close(g); K.ok(until(lambda: 'Server on · Network open' in g.locator('#netBtn').inner_text()), 'the header says that the network is open')
    g.locator('#netBtn').click(); shot(g, 'netmenu_open_en'); g.locator('#netToggle').click(); K.ok(until(lambda: not s.api('GET', 'status')[1]['network']), 'and closes it from the menu'); g.keyboard.press('Escape')


def backup(b, s):
    s2 = Server('charts-import'); a = App(b, s2)
    docs = [{'id': 'd-a1', 'name': 'One', 'mode': 'simple', 'src': 'A\nend: B', 'dir': 'TD', 'folder': 'In/Deep'}, {'id': 'd-a2', 'name': 'Two', 'mode': 'mermaid', 'code': 'flowchart LR\n A-->B'}]
    f = os.path.join(s2.tmp, 'backup.json'); json.dump({'app': 'FlowChartCreation', 'format': 2, 'kind': 'library', 'docs': docs}, open(f, 'w'))
    a.ctx.add_init_script("if(!localStorage.getItem('fcc.v2.index')){localStorage.setItem('fcc.v2.doc.d-a3',JSON.stringify({id:'d-a3',name:'Old browser chart',mode:'simple',src:'X\\nend: Y',code:'flowchart TD'}));localStorage.setItem('fcc.v2.index','[{\"id\":\"d-a3\",\"name\":\"Old browser chart\"}]')}")
    g = a.page(); toasts(g); g.set_input_files('#impFile', f)
    K.ok(until(lambda: s2.files() == ['In/Deep/One.flowchart', 'Two.flowchart']), f'a backup is imported, folders included {s2.files()}')
    K.ok(until(lambda: g.evaluate('()=>S.doc.name') in ('One', 'Two')), 'an imported chart is opened instead of the example'); K.ok(not s2.chart('One')['shared'], 'imported charts are Local')
    more(g, 'importClick'); K.ok('this browser: 1' in re.sub('[⁦-⁩]', '', g.locator('.overlay').last.inner_text()), 'charts of an earlier version in this browser are offered')
    g.locator('#impOld').click(); K.ok(until(lambda: s2.chart('Old browser chart')), 'and imported')
    docs[0]['src'] = 'A\nC\nend: B'; json.dump({'app': 'FlowChartCreation', 'format': 2, 'kind': 'library', 'docs': docs}, open(f, 'w')); g.wait_for_timeout(400)
    more(g, 'importClick'); g.set_input_files('#impFile', f); K.ok(until(lambda: len(s2.files()) == 4), f'again: the changed one is added as a copy, nothing overwritten {s2.files()}'); K.ok(s2.api('GET', 'library')[1] and sum(c['src'] == 'A\nend: B' for c in s2.lib()['charts'] if c['src']) == 1, 'the first one is unchanged')
    K.ok(until(lambda: said(g, r'Imported: 1\. Already here: 1')), f"the numbers are told {g.evaluate('()=>_t')}"); close(g)
    with g.expect_download() as d: g.evaluate("()=>{Files.noPicker=true;Files.backupAll().then(()=>{});setTimeout(()=>document.querySelector('.overlay .mf .primary').click(),300)}")
    o = json.load(open(d.value.path(), encoding='utf-8')); K.ok(len(o['docs']) == 4 and any(x['folder'] == 'In/Deep' for x in o['docs']) and all('shared' in x for x in o['docs']), 'Backup all holds every chart with folder and shared')
    (s2.root / 'zero.flowchart').write_bytes(b''); library(g); K.ok(until(lambda: 'zero.flowchart' in g.locator('#libMain').inner_text()), 'a file that cannot be read is listed')
    K.ok(not a.errors, f'no script errors {a.errors}')
    g.evaluate('()=>Tests.run()'); g.wait_for_timeout(2500); K.ok(len(s2.files()) == 5 and g.evaluate('()=>Docs.index().length') == 4, f'the self-tests leave the library alone {s2.files()}')
    close(g); g.locator('#netBtn').click()
    if g.locator('#netQuit').count():
        g.locator('#netQuit').click(); g.locator('.overlay .mf .danger').click(); K.ok(until(lambda: s2.p.poll() is not None) and g.locator('#quitDone').count() == 1, 'Quit stops the server and the window says so')
    a.ctx.close()


HANDLE = """(kind)=>{window._h={data:null,removed:0,writes:0};window._dl=[];toasts0&&toasts0();Files.noPicker=false;Files.download=(b,n)=>_dl.push(n);
 window.showSaveFilePicker=async o=>{_h.suggested=o.suggestedName;_h.data=new Blob([]);return {name:kind==='rename'?'Chosen name.flowchart':o.suggestedName,
  async createWritable(){if(kind==='fail')throw new DOMException('blocked by the disk','NotAllowedError');const ch=[];return {async write(b){_h.writes++;if(kind==='hang')await new Promise(()=>{});ch.push(b)},async close(){_h.data=new Blob(kind==='damaged'?[new Uint8Array(ch[0].size)]:ch)},async abort(){}}},
  async getFile(){return _h.data},async remove(){_h.removed++;_h.data=null}}}}"""


def save_fix(b, s, url, owner):
    who = 'server: ' if owner else 'double-click: '
    ctx = b.new_context(viewport={'width': 1400, 'height': 900}); g = ctx.new_page(); g.goto(url); g.wait_for_function('window.__fccAppReady&&S.doc&&S.lastRenderOk!==undefined'); g.wait_for_timeout(500); close(g); toasts(g)
    g.evaluate("()=>{window.toasts0=()=>{_t.length=0};Files.WRITE_MS=1500;Object.defineProperty(window,'isSecureContext',{value:true})}"); typ(g, 'Alpha\nend: Omega'); g.wait_for_timeout(900)
    g.evaluate("()=>{const d=S.doc;d.name='Saved chart';$('docName').value=d.name;App.saveNow()}")
    g.evaluate(HANDLE, 'ok'); g.evaluate('()=>Files.saveProject()'); txt = g.evaluate('()=>_h.data.text()')
    K.ok(txt.startswith('name:      Saved chart\n') and txt.endswith('-' * 40 + '\nAlpha\nend: Omega\n') and said(g, 'Saved and verified'), who + 'Save as writes the readable format')
    g.evaluate(HANDLE, 'rename'); g.evaluate('()=>Files.saveProject()'); K.ok(g.evaluate('()=>_h.data.text()').startswith('name:      Chosen name\n') and g.evaluate('()=>S.doc.name') != 'Chosen name' and g.input_value('#docName') != 'Chosen name', who + 'the copy gets the chosen name, the chart keeps its own')
    for kind in ['fail', 'hang', 'damaged']:
        g.evaluate(HANDLE, kind); g.evaluate('()=>{window._r=undefined;Files.saveProject().then(r=>window._r=r)}')
        K.ok(until(lambda: g.locator('.overlay .mf .primary').count() == 1, 12000) and 'not saved' in g.locator('.modal').inner_text(), f'{who}{kind}: a clear error')
        K.ok(g.evaluate("()=>_h.removed===1" if kind != 'damaged' else '()=>true'), f'{who}{kind}: the empty file is removed')
        K.ok(not g.evaluate('()=>_dl.length'), f'{who}{kind}: nothing is downloaded without asking'); g.locator('.overlay .mf .primary').click(); g.wait_for_timeout(200)
        K.ok(g.evaluate('()=>_dl.length') == 1 and not said(g, 'verified') and said(g, 'Downloaded'), f'{who}{kind}: the download is offered, never "verified"')
    g.evaluate(HANDLE, 'ok'); g.evaluate("()=>{const k=ChartFile.build;ChartFile.build=()=>{throw new Error('broken')};return Files.saveProject().then(()=>ChartFile.build=k)}"); K.ok(g.evaluate('()=>_h.data===null') and said(g, 'broken'), who + 'a failed build creates no file')
    g.evaluate("()=>{window._long=S.doc.src;S.doc.src='x'.repeat(200001);ed().value=S.doc.src;Files.saveProject()}"); K.ok(until(lambda: '200,000' in g.locator('.modal').inner_text()) and g.evaluate('()=>_h.data===null'), who + 'a too long text has its own message')
    g.evaluate("()=>{ed().value=_long;S.doc.src=_long}"); close(g); ctx.close()


def formats(b):
    sys.path.insert(0, str(C.DIST)); import chart_store as P
    g = b.new_context().new_page(); g.goto(C.APP.as_uri()); g.wait_for_function('window.__fccAppReady&&S.doc')
    base = {'id': 'd-x1', 'name': 'Order handling', 'mode': 'simple', 'src': 'Receive order\nend: Done', 'code': '', 'dir': 'TD', 'textDir': 'auto', 'theme': 'dark', 'bg': 'dark', 'colors': None, 'showNotes': True, 'sectionText': 'inside', 'depthLimit': None, 'author': ''}
    when = int(time.time())
    cases = [{}, {'name': 'טיפול בהזמנה – א׳', 'src': 'קבלת הזמנה\nסוף: נשלח', 'dir': 'RL', 'textDir': 'rtl'}, {'src': ''}, {'src': 'a\n\n'}, {'src': '\n\n  a: b\n-----------\nname: x\n'}, {'src': '{"a":1}'}, {'mode': 'mermaid', 'src': None, 'code': 'flowchart LR\n A-->B\n', 'dir': 'LR'},
             {'theme': 'forest', 'bg': 'light', 'showNotes': False, 'sectionText': 'left', 'depthLimit': 7, 'author': 'Dana – QA', 'dir': 'BT', 'colors': {'step': {'fill': '#ffffff', 'stroke': '#111827'}, 'end': {'fill': '#00ff00'}}},
             {'src': 'a\tb\n x\u0085y 😀 ‏'}, {'src': 'one\n' + '=' * 20 + ' sub-flow ' + '=' * 20 + '\ntwo'}]
    for i, x in enumerate(cases):
        d = {**base, **x}; py = P.to_file(d, False, [], when).decode('utf-8'); js = g.evaluate('d=>ChartFile.build(d)', {**d, 'updated': when * 1000})
        if i < len(cases) - 1: K.ok(js == py, f'format case {i}: the app writes exactly what the server writes\n  {js!r}\n  {py!r}')
        else: K.ok(js.startswith('{') and py.startswith('{'), 'a text with the separator line is written as JSON by both')
        rd = "t=>{const v=Valid.projectText(t,'f.flowchart');return v.ok?v.docs.map(d=>[d.id,d.name,d.mode,Model.editorText(d),d.dir,d.textDir,d.theme,d.bg,d.colors||null,d.showNotes,d.sectionText,d.depthLimit||null,d.author||'']):v.msg}"
        pr = lambda data: [[q['doc'][k] if k != 'text' else P.text_of(q['doc']) for k in ('id', 'name', 'mode', 'text', 'dir', 'textDir', 'theme', 'bg', 'colors', 'showNotes', 'sectionText', 'depthLimit', 'author')] for q in P.parse_file(data, 'f')]
        for kind, data in [('server file', py), ('app file', js), ('Windows line ends and BOM', '﻿' + py.replace('\n', '\r\n'))]:
            a, p = g.evaluate(rd, data), pr(data.encode('utf-8')); K.ok(a == p and a[0][3] == (d['src'] if d['mode'] == 'simple' else d['code']), f'format case {i}, {kind}: both read the same\n  {a}\n  {p}')
    hand = 'Shared: YES\nMy key: 7\nDIRECTION: lr\n\n----------\nA\nend: B'
    K.ok(g.evaluate(rd, hand) == pr(hand.encode()), 'a file written by hand: same reading'); K.ok(g.evaluate("t=>ChartFile.one({...Valid.projectText(t,'x').docs[0],id:'d-1'})", hand).count('\nMy key: 7\n') == 1, 'an unknown line is kept')
    sub = {**base, 'id': 'd-x2', 'name': 'Sub', 'src': 'S\nend: T'}; js = g.evaluate('([a,b])=>ChartFile.build(a,[b])', [{**base, 'src': 'A\nsub: @Sub'}, sub]); K.ok([x['doc']['name'] for x in P.parse_file(js.encode())] == ['Order handling', 'Sub'] and [x[1] for x in g.evaluate(rd, js)] == ['Order handling', 'Sub'], 'bundled sub-flows: both read them')
    K.ok('empty (0 KB)' in g.evaluate(rd, '') and g.evaluate(rd, '{"app":"FlowChartCreation","format":2,"doc":{"name":"Old","mode":"simple","src":"A\\nend: B","dir":"TD"}}')[0][1] == 'Old', 'an empty file is named as such; the old format opens')


def live_end(g): g.evaluate("()=>{const e=ed();e.focus();e.setSelectionRange(e.value.length,e.value.length)}")


def add(g, text): live_end(g); g.keyboard.type(text, delay=3)


def live_safety(b):
    """Text typed while editing together is never lost: server killed, reload, crash, Leave, made Local."""
    s = Server('charts-live'); put = lambda i, **k: s.api('PUT', 'library/charts/d-' + i, {'base_rev': None, 'name': 'C ' + i, 'mode': 'simple', 'src': 'Start\nA\nEnd', **k})
    s.api('PUT', 'library/settings', {'settings': {'lang': 'en', 'author': 'Own'}})
    for i in ['one', 'two', 'three', 'four', 'five']: put(i); s.api('POST', f'library/charts/d-{i}/shared', {'shared': True})
    src = lambda i: s.chart('C ' + i)['src']
    def kill(): s.p.kill(); s.p.wait(10)
    def live(g, i): g.evaluate('i=>{App.openById(i)}', 'd-' + i); g.evaluate('i=>Live.start(i)', 'd-' + i); g.wait_for_function('Live.on&&Live.cid')
    a = App(b, s); g1, g2 = a.page(), a.page(); ga = App(b, s, guest=True); v = ga.page('/', 'window.__fccAppReady&&S.server'); v.evaluate("()=>App.setSetting('author','Gal')"); v.goto(s.base + '/?live=d-one'); v.wait_for_function('Live.on&&Live.cid')
    live(g1, 'one'); live(g2, 'one'); add(g1, '\nFirst'); K.ok(until(lambda: 'First' in v.evaluate('()=>ed().value')), 'live: three windows')
    add(g1, '\nJUST-ACKED'); g1.evaluate('()=>Live.settle()'); kill()      # confirmed, perhaps not yet in the file
    add(g1, '\nOFF-ONE'); add(g2, '\nOFF-TWO'); add(v, '\nOFF-GUEST'); K.ok(until(lambda: 'kept here' in g1.locator('#saveStatus').inner_text()), 'live, server gone: the header says that the changes are kept here, not "Saved"')
    s.start(); K.ok(until(lambda: all(x in src('one') for x in ['JUST-ACKED', 'OFF-ONE', 'OFF-TWO', 'OFF-GUEST']), 25000), f"live, server killed: the text of all three is in the file {src('one')!r}")
    K.ok(until(lambda: g1.evaluate('()=>ed().value') == g2.evaluate('()=>ed().value') == v.evaluate('()=>ed().value')) and sorted(src('one').split('\n')) == sorted(set(src('one').split('\n'))), f"everybody sees the same, every line once {src('one')!r}")
    g2.close(); v.close()
    kill(); add(g1, '\nRELOADED'); g1.wait_for_timeout(300); g1.close(run_before_unload=False); s.start(); g1 = a.page()
    K.ok(until(lambda: 'RELOADED' in src('one'), 15000), 'live, window closed while the server is away: brought in at the next start')
    live(g1, 'two'); kill(); add(g1, '\nLEFT-DOWN'); g1.evaluate('()=>{Live.leave()}'); K.ok(until(lambda: not g1.evaluate('()=>Live.on')), 'Leave works while the server is away'); s.start(); K.ok(until(lambda: 'LEFT-DOWN' in src('two'), 20000), 'Leave while the server is away: the text arrives later')
    K.ok(until(lambda: 'LEFT-DOWN' in g1.evaluate('()=>ed().value') and 'Saved' in g1.locator('#saveStatus').inner_text(), 15000), 'and the open chart shows it, saved')
    live(g1, 'three'); g1.route('**/live/*/op', lambda r: (time.sleep(0.5), r.continue_())); add(g1, '\nFAST-LEAVE'); g1.evaluate('()=>{Live.leave()}'); K.ok(until(lambda: (g1.wait_for_timeout(50), src('three').endswith('FAST-LEAVE'))[1], 12000), f"type and Leave at once: complete {src('three')!r}"); g1.unroute('**/live/*/op'); g1.wait_for_function(READY)
    live(g1, 'four'); add(g1, '\nFAST-LOCAL'); g1.evaluate("()=>{Owner.setShared('d-four',false)}"); K.ok(until(lambda: src('four').endswith('FAST-LOCAL') and not s.chart('C four')['shared'], 12000), 'type and Make it Local at once: complete')
    v = ga.page('/?live=d-five', 'Live.on&&Live.cid'); v.route('**/live/*/op', lambda r: r.abort()); add(v, '\nGUEST-LAST'); s.api('POST', 'library/charts/d-five/shared', {'shared': False})
    K.ok(until(lambda: v.evaluate("()=>Docs.index().some(x=>/other copy/.test(x.name)&&Docs.load(x.id).src.includes('GUEST-LAST'))"), 25000), 'a guest whose chart was made Local keeps the text in a copy in the own browser'); v.close()
    # the server cannot write the file
    live(g1, 'one'); g1.route('**/live/*/poll*', lambda r: (lambda x: r.fulfill(response=x, json={**x.json(), 'save_error': 'disk_full'}) if x.ok else r.fulfill(response=x))(r.fetch())); add(g1, '\nX')
    K.ok(until(lambda: 'Not saved' in g1.locator('#saveStatus').inner_text() and 'disk is full' in g1.locator('#liveState').inner_text(), 15000), 'the file cannot be written: header and banner say so'); g1.unroute_all(behavior='ignoreErrors'); g1.evaluate('()=>{Live.leave()}'); g1.wait_for_timeout(1500); g1.wait_for_function(READY)
    bad = g1.evaluate("""()=>{let bad=[],seed=7;const R=n=>(seed=(seed*1103515245+12345)%2147483648)%n;for(let k=0;k<400;k++){const base=[...Array(R(8))].map((_,i)=>'b'+R(5));const mod=(p)=>{const l=base.slice(),add=[];for(let i=0;i<1+R(4);i++){if(l.length&&R(3)===0){const d=l.splice(R(l.length),1)[0];if(add.includes(d))add.splice(add.indexOf(d),1)}else{const w=p+k+'_'+i;add.push(w);l.splice(R(l.length+1),0,w)}}return [l.join('\\n'),add]};const [m,am]=mod('m'),[t,at]=mod('t'),r=LiveKeep.merge([{text:base.join('\\n')}],m,t).split('\\n');for(const w of [...am,...at])if(r.filter(x=>x===w).length!==1)bad.push([base,m,t,r])}return bad.slice(0,2)}""")
    K.ok(bad == [], f'joining two texts keeps every new line of both, once {bad}')
    K.ok(not a.errors and not ga.errors, f'live: no script errors {a.errors} {ga.errors}'); a.ctx.close(); ga.ctx.close(); s.stop()


def fixes(b):
    s = Server('charts-fix'); s.api('PUT', 'library/settings', {'settings': {'lang': 'en', 'author': 'Own'}}); put = lambda i, n, t: s.api('PUT', 'library/charts/' + i, {'base_rev': None, 'name': n, 'mode': 'simple', 'src': t})
    put('d-m', 'Conv', 'Start\nnote: precious remark\nend: Done'); a = App(b, s); g = a.page()
    g.evaluate('()=>{App.toAdvanced()}'); g.locator('.overlay .mf .primary').click(); K.ok(until(lambda: s.chart('Conv')['mode'] == 'mermaid'), 'edit as Mermaid'); settle(g); g.reload(); g.wait_for_function(READY)
    g.evaluate('()=>{App.toSimple()}'); g.wait_for_timeout(300)
    if g.locator('.overlay .mf .primary').count(): g.locator('.overlay .mf .primary').click()
    K.ok(until(lambda: 'precious remark' in s.chart('Conv')['src'] and s.chart('Conv')['mode'] == 'simple'), 'back to the simple text works after a reload')
    # a Shared chart with a Local sub-flow
    put('d-loc', 'Inner', 'In\nend: Out'); put('d-sh', 'Outer', 'Start\nend: Z'); s.api('POST', 'library/charts/d-sh/shared', {'shared': True}); until(lambda: g.evaluate("()=>!!Docs.load('d-sh')&&!!Docs.load('d-loc')")); g.evaluate("()=>App.openById('d-sh')")
    K.ok(g.locator('#ownWarn').is_hidden(), 'no warning without reason'); typ(g, 'Start\nsub: @Inner\nend: Z'); K.ok(until(lambda: g.locator('#ownWarn').is_visible() and 'Inner' in g.locator('#ownWarn').inner_text()), 'a Shared chart that uses a Local sub-flow: a warning on the chart'); shot(g, 'warn_local_subflow_en')
    g.locator('#ownWarn button').click(); K.ok(until(lambda: s.chart('Inner')['shared'] and g.locator('#ownWarn').is_hidden()), 'one click shares it too')
    put('d-l2', 'Deep', 'In\nend: Out'); until(lambda: g.evaluate("()=>!!Docs.load('d-l2')")); typ(g, 'Start\nsub: @Inner\nsub: @Deep\nend: Z'); settle(g); share_menu(g); g.locator('#shareMenu [data-share="1"]').click(); K.ok(until(lambda: s.chart('Deep')['shared']), 'Shared again on a Shared chart shares it as well'); close(g)
    # dates of an import
    t0, t1 = 1700000000000, 1710000000000; f = os.path.join(s.tmp, 'b.json'); json.dump({'app': 'FlowChartCreation', 'format': 2, 'kind': 'library', 'docs': [{'id': 'd-date', 'name': 'Dated', 'mode': 'simple', 'src': 'A\nend: B', 'created': t0, 'updated': t1}]}, open(f, 'w'))
    more(g, 'importClick'); g.set_input_files('#impFile', f); K.ok(until(lambda: s.chart('Dated')) and (s.chart('Dated')['created'], s.chart('Dated')['updated']) == (t0, t1), f"an import keeps created and updated {s.chart('Dated')}"); close(g)
    # the header is never cut off
    bad = []
    for lang in ['en', 'he']:
        g.evaluate('l=>{if(S.lang!==l)App.toggleLang()}', lang)
        for w in (768, 820, 840, 900, 960, 1024, 1100, 1120, 1180, 1181, 1280, 1340, 1341, 1400, 1480, 1481, 1920):
            g.set_viewport_size({'width': w, 'height': 900})
            for k in ['ownOfflineKept', 'ownDraft', 'notSaved', 'unsaved', 'ownSaving', '']:
                if not g.evaluate("""k=>{const x=$('saveStatus').querySelector('.lbl');x.textContent=k?t(k):t('savedAt',{t:'16.12.26, 18:33'});return x.scrollWidth<=x.clientWidth&&document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('header .btn')].filter(q=>q.offsetWidth).every(q=>{const r=q.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})}""", k): bad.append((lang, w, k))
    K.ok(not bad, f'the header status is never cut off from 768 pixels up {bad}'); g.set_viewport_size({'width': 1400, 'height': 900})
    # server messages by code
    head = (C.DIST / 'server.py').read_text('utf-8').split('APP = "FlowChartCreation"', 1)[1].split('VERSION =', 1)[0]; he = g.evaluate('()=>Object.keys(I18N.he)'); miss = []
    for ln in head.splitlines():
        m = re.match(r'#   (\S+)?\s+(.*)', ln)
        if m and m[1] != 'agents': kind = m[1] or kind; miss += [c for c in re.findall(r'\b[a-z]+(?:_[a-z]+)+\b|\bbusy\b', re.sub(r'\([^)]*\)|"[^"]*"', '', m[2])) if kind != 'agents' and ('prob_' if kind == 'problems' else 'err_') + c not in he]
        elif m: kind = 'agents'
    K.ok(len(head.splitlines()) > 10 and not miss, f'every server message has a Hebrew text {miss}')
    g.evaluate("()=>{if(S.lang!=='he')App.toggleLang()}"); toasts(g); g.evaluate("()=>Owner.op('POST','library/folders',{path:'CON/../x'})"); msg = g.evaluate('()=>_t.map(x=>x[1]).join()'); K.ok(re.search('[א-ת]', msg) and not re.search('[a-z]{4}', msg), f'a refused folder is explained in Hebrew {msg}')
    K.ok(g.evaluate("()=>codeText('no_such_code','Plain words')") == 'Plain words', 'an unknown code: the words of the server'); g.evaluate('()=>App.toggleLang()')
    # the file of the open chart is damaged, emptied, deleted outside
    g.evaluate("()=>App.openById('d-m')"); settle(g); fp = s.root / 'Conv.flowchart'; good = fp.read_bytes()
    for what, do in [('emptied', lambda: fp.write_bytes(b'')), ('damaged', lambda: fp.write_bytes(b'\xff\xfa\x00garbage')), ('deleted', lambda: fp.unlink())]:
        do(); K.ok(until(lambda: g.locator('#ownWarn').is_visible(), 15000) and g.evaluate('()=>S.doc.id') == 'd-m' and 'precious' in g.evaluate('()=>ed().value') and 'Not saved' in g.locator('#saveStatus').inner_text(), f'file {what} outside: the app stays on the chart and says so')
        if what == 'emptied': shot(g, 'warn_file_damaged_en'); fp.write_bytes(good); K.ok(until(lambda: g.locator('#ownWarn').is_hidden(), 15000), 'repaired outside: the warning goes away'); continue
        g.evaluate('()=>UI.openLibrary()'); close(g); K.ok(not s.chart('Conv'), f'file {what}: no new file without being asked')
        g.locator('#ownWarn button').click(); K.ok(until(lambda: 'precious' in s.chart('Conv')['src'], 12000) and until(lambda: 'Saved' in g.locator('#saveStatus').inner_text()), f'file {what}: saved again as a new file')
        fp = next(p for p in (s.root / x for x in s.files()) if 'precious' in p.read_text('utf-8', 'replace'))
    K.ok(not a.errors, f'no script errors {a.errors}'); a.ctx.close(); s.stop()


def hebrew(b, s):
    g = b.new_context(viewport={'width': 1400, 'height': 900}, locale='he-IL'); a = g
    st = s.lib()['settings']; s.api('PUT', 'library/settings', {'settings': {**st, 'lang': 'he'}})
    g = a.new_page(); g.goto(s.base + '/'); g.wait_for_function(READY)
    K.ok(g.evaluate("()=>document.documentElement.dir") == 'rtl' and 'השרת פועל · רק אני' in g.locator('#netBtn').inner_text(), 'Hebrew: the header')
    library(g); tx = g.locator('.modal').inner_text(); K.ok('כל התרשימים' in tx and 'משותף' in tx and not re.search(r'\b(Folders|Shared|Local|All charts)\b', tx), 'Hebrew: the library'); g.locator('[data-view="f:מכירות/2026"]').click(); shot(g, 'library_he')
    tr, mn = g.locator('#libTree').bounding_box(), g.locator('#libMain').bounding_box(); K.ok(tr['x'] > mn['x'], 'Hebrew: the folders are on the right')
    close(g); g.locator('#netBtn').click(); shot(g, 'netmenu_he'); bx = g.locator('#netMenu').bounding_box(); K.ok(bx['x'] >= 0 and bx['x'] + bx['width'] <= 1400, 'Hebrew: the network menu is inside the window'); g.keyboard.press('Escape')
    share_menu(g); g.locator('#shareMenu [data-share="1"]').click(); g.wait_for_selector('[data-sh=net]'); shot(g, 'share_he'); K.ok('מי יכול לראות' in g.locator('#shareMenu').inner_text(), 'Hebrew: the Share menu'); g.locator('[data-sh=net]').click(); g.wait_for_selector('[data-sh=links]'); g.locator('[data-sh=links]').click(); g.wait_for_selector('#ownShare input, #ownShare .note'); shot(g, 'share_open_he'); close(g); s.api('POST', 'network', {'on': False})
    K.ok(g.evaluate("()=>{const a=Object.keys(I18N.en),b=I18N.he;return a.filter(k=>/^(own|lib|imp|net|folder|quit|share|save|link|move)/.test(k)&&!b[k]).join()}") == '', 'every new text exists in Hebrew')
    s.api('PUT', 'library/settings', {'settings': {**st, 'lang': 'en'}}); a.close()


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(); s = Server('charts'); g = None; a = None
        steps = [('formats', lambda: formats(b)), ('save, opened as a file', lambda: save_fix(b, None, C.APP.as_uri(), False))]
        for name, fn in steps: guard(name, fn)
        a = guard('empty library', lambda: empty_library(b, s)); g = guard('two windows', lambda: two_windows(b, s, a))
        guard('outside', lambda: outside(s, g)); g = guard('offline', lambda: offline(s, g)) or g
        for name, fn in [('folders', lambda: folders(b, s, g)), ('versions', lambda: versions(s, g)), ('sharing', lambda: sharing(b, s, g)), ('network', lambda: network(s, g)),
                         ('library picture', lambda: (library(g), g.locator('[data-view=all]').click(), shot(g, 'library_en'), close(g))), ('hebrew', lambda: hebrew(b, s)), ('import', lambda: backup(b, s)), ('editing together', lambda: live_safety(b)), ('fixes', lambda: fixes(b)), ('save, owner', lambda: save_fix(b, s, s.base + '/', True))]: guard(name, fn)
        K.ok(a is not None and not a.errors, f'no script errors in the owner windows {a and a.errors}'); b.close()
    K.finish()


def guard(name, fn):
    try: return fn()
    except (Exception, SystemExit) as e: K.ok(False, f'{name}: stopped – {type(e).__name__} {str(e)[:400]}')


if __name__ == '__main__': main()
