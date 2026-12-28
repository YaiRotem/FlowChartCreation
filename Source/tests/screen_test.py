"""The main screen: few controls, everything else in menus that work with mouse, keyboard and touch, in English and Hebrew.
Usage: python tests/screen_test.py     (run build.py and package.py first)"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
from playwright.sync_api import sync_playwright
K = C.Checks()
READY = "window.__fccAppReady===true&&!!S.doc"
VISIBLE = "()=>[...document.querySelectorAll('header button,header input,main .bar button,main .bar select,main .bar input')].filter(e=>e.offsetParent&&e.getBoundingClientRect().width).length"
CUT = """()=>[...document.querySelectorAll('header button,header input,main .bar button')].filter(e=>e.offsetParent).map(e=>{const r=e.getBoundingClientRect(),b=e.closest('.bar,header').getBoundingClientRect();
 return r.left<b.left-1||r.right>b.right+1||(e.classList.contains('icon')&&r.width<29)?(e.id||e.textContent.trim())+' '+Math.round(r.left)+'-'+Math.round(r.right):''}).filter(Boolean)"""
TEXT = 'Receive order\nCheck stock?\n  Yes: sub: Pick\n  No: → Receive order\nend: Done\n\n== Pick ==\nPrint list\nCollect'
MENUS = ['newMenu', 'shareMenu', 'netMenu', 'moreMenu', 'blocksMenu', 'lookMenu', 'exportMenu']


def typ(g, s): g.evaluate("s=>{const e=ed();e.value=s;e.dispatchEvent(new Event('input'))}", s); g.wait_for_timeout(1300)


def screen(g, lang):
    w = lang + ': '
    g.evaluate('l=>{if(S.lang!==l)App.toggleLang()}', lang); g.wait_for_timeout(500)
    n = g.evaluate(VISIBLE); K.ok(n == 20, f'{w}20 controls on the main screen ({n})')
    for ok, tx in ((True, TEXT), (False, TEXT + '\n→ Nowhere')):
        typ(g, tx); bad = []
        for x in (1920, 1440, 1366, 1280, 1180, 1024, 900, 820, 768):
            g.set_viewport_size({'width': x, 'height': 860}); g.wait_for_timeout(60); c = g.evaluate(CUT)
            if c: bad.append((x, c))
        K.ok(not bad, f'{w}no button is cut off or squeezed, 768 to 1920 pixels, {"fine" if ok else "needs attention"} {bad}')
        K.ok(g.locator('#renderStatus').is_visible() != ok, f'{w}the chart status shows only a problem')
    g.set_viewport_size({'width': 1440, 'height': 860}); typ(g, TEXT)
    for m in MENUS:
        b = g.locator(f'[data-menu={m}]'); b.click(); r = g.locator('#' + m).bounding_box()
        K.ok(r['x'] >= 0 and r['x'] + r['width'] <= 1440 and r['y'] + r['height'] <= 860, f'{w}{m} opens inside the window')
        g.keyboard.press('Escape'); K.ok(g.locator('#' + m).is_hidden() and g.evaluate("()=>document.activeElement.dataset.menu") == m, f'{w}{m}: Escape closes it and returns to its button')
        g.keyboard.press('Enter'); g.wait_for_timeout(80); K.ok(g.evaluate("m=>$(m).contains(document.activeElement)", m), f'{w}{m}: opened with the keyboard, its first choice has the focus')
        a = g.evaluate('()=>UI.menuItems($(UI.menuBtn.dataset.menu)).indexOf(document.activeElement)'); g.keyboard.press('Tab'); z = g.evaluate('()=>[UI.menuItems($(UI.menuBtn.dataset.menu)).indexOf(document.activeElement),UI.menuItems($(UI.menuBtn.dataset.menu)).length]')
        K.ok(a == 0 and z[0] == 1 % z[1], f'{w}{m}: Tab moves to the next choice {a} {z}'); g.keyboard.press('Escape')
    # windows keep the focus
    g.locator('#moreBtn').click(); g.locator('#aboutBtn').click(); g.wait_for_selector('.overlay'); seen = []
    for _ in range(8): g.keyboard.press('Tab'); seen.append(g.evaluate("()=>!!document.activeElement.closest('.overlay')"))
    K.ok(all(seen), f'{w}Tab stays inside a window'); g.keyboard.press('Escape'); K.ok(g.evaluate("()=>document.activeElement.id") == 'moreBtn', f'{w}and the focus returns when it closes')
    K.ok(g.evaluate("()=>{const a=[...$('gutter').children].map(x=>x.getBoundingClientRect().height);return Math.abs(a.reduce((x,y)=>x+y,0)/a.length-parseFloat(getComputedStyle(ed()).lineHeight))<0.05}"), f'{w}line numbers are as high as the lines')
    g.locator('#blocksBtn').click(); K.ok(g.locator('#subDepthVal').inner_text() == '2/5' and g.evaluate("()=>getComputedStyle($('subDepthVal')).direction") == 'ltr', f'{w}the depth reads 2/5'); g.keyboard.press('Escape')


def work(g):
    g.evaluate("()=>{if(S.lang!=='en')App.toggleLang()}"); typ(g, TEXT); one = g.evaluate('()=>[S.doc.id,S.doc.src]')
    g.locator('#newBtn').click(); g.locator('[onclick*="simple"]').click(); g.locator('[data-tpl=wf_order_en]').click(); g.wait_for_selector('#newIn'); g.keyboard.press('Enter'); g.wait_for_timeout(700)
    K.ok(g.evaluate('()=>S.doc.id') != one[0] and g.evaluate('i=>Docs.load(i).src', one[0]) == one[1], 'a template opens as a new chart; the open chart is not touched')
    g.locator('#moreBtn').click(); g.locator('[data-fold=moreAdv]').click(); g.locator('[onclick*="mermaid"]').click(); g.locator('[data-tpl=state_en]').click(); g.wait_for_selector('#newIn'); g.keyboard.press('Enter'); g.wait_for_timeout(900)
    K.ok(g.evaluate("()=>S.doc.mode==='mermaid'&&S.lastRenderOk") and g.locator('#toolRow').is_hidden(), 'a Mermaid template as well'); g.locator('#guideToggle').click(); K.ok(g.locator('.overlay').count() == 1, 'Help works in Mermaid mode too'); g.keyboard.press('Escape')
    g.evaluate('i=>App.openById(i)', one[0]); g.wait_for_timeout(900)
    g.locator('#lookBtn').click(); g.locator('[data-look=light]').click(); K.ok(g.evaluate("()=>S.doc.bg==='light'&&S.doc.theme==='default'&&document.querySelector('[data-look=light]').classList.contains('on')") and g.locator('#lookMenu').is_visible(), 'White look: background and theme together, the menu stays open'); g.locator('[data-look=dark]').click()
    K.ok(g.evaluate("()=>S.doc.bg==='dark'&&S.doc.theme==='dark'"), 'and back to Dark'); g.locator('[data-notes="0"]').click(); K.ok(g.evaluate('()=>S.doc.showNotes===false'), 'notes off'); g.locator('[data-notes="1"]').click()
    g.select_option('#dirSelect', 'LR'); K.ok(g.evaluate("()=>S.doc.dir==='LR'"), 'flow direction'); g.select_option('#dirSelect', 'TD'); g.keyboard.press('Escape'); g.wait_for_timeout(500)
    g.evaluate("()=>{const e=ed();e.setSelectionRange(0,0)}"); g.locator('#blocksBtn').click(); g.locator('[onclick*="\'data\'"]').click(); K.ok('data:' in g.evaluate('()=>ed().value') and g.evaluate("()=>document.activeElement===ed()"), 'a block from More blocks goes into the text, and typing goes on there')
    g.locator('#moreBtn').click(); g.locator('#autoRenderToggle').click(); K.ok(g.locator('#renderBtn').is_visible(), 'Update button only when automatic update is off'); g.locator('#autoRenderToggle').click(); K.ok(g.locator('#renderBtn').is_hidden(), 'and gone again'); g.keyboard.press('Escape')
    g.locator('#moreBtn').click(); g.locator('[data-fold=moreAdv]').click() if g.locator('#moreAdv').is_hidden() else None; g.locator('#mmdToggle').click(); K.ok(g.locator('#mmdPanel').is_visible() and 'flowchart' in g.locator('#mmdOut').inner_text(), 'the Mermaid code can be reviewed')
    g.evaluate("()=>App.togglePanel('mmd')"); typ(g, TEXT); g.evaluate("()=>Subs.goPath?0:0"); b = g.evaluate("()=>Object.keys(S.compiledShown.blockMap)[0]"); K.ok(g.locator('#subBar').is_hidden(), 'no path bar on the main chart')
    g.evaluate('b=>Subs.open(b)', b); g.wait_for_timeout(900); K.ok(g.locator('#subBar').is_visible() and 'Pick' in g.locator('#subBar').inner_text(), 'the path is shown inside a sub-flow'); g.locator('#subBack').click(); g.wait_for_timeout(600); K.ok(g.locator('#subBar').is_hidden(), 'and gone on the way back')


def odd(b, base, d, g):
    """States that are easy to forget: review, a file deleted outside, the example of a first start, no server."""
    typ(g, TEXT); g.wait_for_timeout(900); cid = g.evaluate('()=>S.doc.id'); g.evaluate('i=>Owner.setShared(i,true)', cid); g.wait_for_timeout(700)
    r = b.new_page(); r.goto(base + '/?view=' + cid); r.wait_for_function('S.review&&S.review.data'); r.wait_for_timeout(700); n = g.evaluate('()=>Docs.index().length')
    r.locator('#moreBtn').click(); r.locator('#moreMenu .review-only').click(); K.ok(r.locator('.overlay [onclick*=useHelp]').count() == 0, 'review: the help offers no new charts'); r.evaluate("()=>{App.loadPreset('wf_order_en');App.newDoc()}"); r.wait_for_timeout(500)
    K.ok(r.evaluate("()=>S.doc.id==='review'") and g.evaluate('()=>Docs.index().length') == n, 'review: the chart cannot be replaced'); r.keyboard.press('Escape')
    r.locator('#moreBtn').click(); K.ok(r.locator('[onclick="App.copyCode()"]').is_visible() and r.locator('[onclick*=deleteOpen]').is_hidden(), 'review: copy the text yes, delete no'); r.locator('[data-fold=moreAdv]').click(); r.locator('#mmdToggle').click(); K.ok(r.locator('#mmdPanel').is_visible() and 'flowchart' in r.locator('#mmdOut').inner_text(), 'review: the Mermaid code can be seen'); r.close()
    g.locator('#newBtn').click(); g.keyboard.press('ArrowDown'); g.keyboard.press('ArrowDown'); g.keyboard.press('ArrowDown'); K.ok('openClick' in g.evaluate("()=>document.activeElement.getAttribute('onclick')"), 'Open file can be reached with the keyboard'); g.keyboard.press('Escape')
    import pathlib
    name = g.evaluate('()=>S.doc.name'); [f.unlink() for f in pathlib.Path(d, 'data').rglob(name + '.flowchart')]; g.wait_for_function('Owner.isOpen(Owner.orphan)', timeout=15000); g.evaluate("()=>{window._m=[];const k=UI.toast;UI.toast=(m,...a)=>{_m.push(m);return k.call(UI,m,...a)}}")
    g.locator('#moreBtn').click(); g.locator('[onclick*="OwnerLib.move"]').click(); K.ok(g.evaluate("()=>_m.some(m=>m.includes('deleted'))"), 'a file deleted outside: the ⋯ menu says so'); g.evaluate('()=>Owner.saveOrphan()'); g.wait_for_timeout(700)
    f = b.new_context().new_page(); f.goto(C.APP.as_uri()); f.wait_for_function(READY); f.evaluate("()=>{S.doc.colors={step:{fill:'#112233'}};S.doc.showNotes=false;S.doc.textDir='ltr';S.doc.depthLimit=7;App.saveNow()}")
    same = f.evaluate("()=>{const a=S.doc;App.current(i=>App.duplicateDoc(i,true));const b=S.doc;return a.id!==b.id&&['src','dir','textDir','showNotes','depthLimit'].every(k=>a[k]===b[k])&&JSON.stringify(a.colors)===JSON.stringify(b.colors)}"); K.ok(same, 'without the server: the copy keeps colours, notes, directions and limit')
    for _ in range(f.evaluate('()=>Docs.index().length')): last = f.evaluate('()=>S.doc.id'); f.evaluate('()=>{App.deleteOpen()}'); f.locator('.overlay .mf .danger').click(); f.wait_for_timeout(250)
    K.ok(f.evaluate('i=>Docs.index().length===1&&!Docs.load(i)', last), 'without the server: the only chart can be deleted'); f.close()


def main():
    d = C.temp_dir('screen'); _p, base = C.start_server(os.path.join(d, 'data'), os.path.join(d, 'server.log'))
    with sync_playwright() as p:
        b = p.chromium.launch(); g = b.new_page(viewport={'width': 1440, 'height': 860}); errs = []; g.on('pageerror', lambda e: errs.append(str(e)))
        g.goto(base + '/'); g.wait_for_function(READY); g.keyboard.press('Escape'); g.wait_for_timeout(200); g.locator('#moreBtn').click(); g.locator('[onclick*=deleteOpen]').click(); K.ok(g.evaluate('()=>!!Owner.draft') and g.locator('.overlay').count() == 0, 'the example is not a file: nothing to delete')
        g.locator('#newBtn').click(); g.locator('#newMenu .mi').first.click(); g.wait_for_selector('#newIn'); g.keyboard.press('Enter'); g.wait_for_timeout(500); K.ok(g.evaluate('()=>S.doc.id!==Owner.draft&&Docs.index().length===1'), 'first start: a blank chart')
        g.evaluate("()=>{if(S.settings.showGuide)App.togglePanel('guide')}")
        for lang in ('en', 'he'): screen(g, lang)
        work(g); g.wait_for_timeout(900); odd(b, base, d, g)
        # a tablet
        for lang in ('en', 'he'):
            C.set_language(base, lang)
            for w, h in ((1180, 820), (820, 1180), (768, 1024)):
                c = b.new_context(viewport={'width': w, 'height': h}, has_touch=True, is_mobile=True); t = c.new_page(); t.goto(base + '/'); t.wait_for_function(READY); t.wait_for_timeout(700)
                small = t.evaluate("()=>[...document.querySelectorAll('header button,main .bar button')].filter(e=>e.offsetParent&&e.getBoundingClientRect().height<43).map(e=>e.id||e.textContent)"); cut = t.evaluate(CUT)
                K.ok(not small and not cut and t.evaluate('()=>document.documentElement.scrollWidth<=innerWidth'), f'{lang}: tablet {w}×{h}: large targets, nothing cut off {small} {cut}')
                t.tap('#moreBtn'); t.wait_for_timeout(100); r = t.locator('#moreMenu').bounding_box(); K.ok(r['x'] >= 0 and r['x'] + r['width'] <= w and r['y'] + r['height'] <= h, f'{lang}: tablet {w}×{h}: the menu fits'); c.close()
        K.ok(not errs, f'no script errors {errs}'); b.close()
    K.finish()


main()
