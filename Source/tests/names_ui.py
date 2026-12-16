"""Sub-flow blocks with their own name, used like a person would: click a block, Rename this block, go-to lines follow.
Usage: python tests/names_ui.py     (the built HTML opened as a file, app in English and Hebrew)"""
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
from playwright.async_api import async_playwright

T = C.Checks()
TXT = {
    'en': ('Receive order\nsub: Check stock\nPack\nNew?\n  Yes: sub: Check stock\n  No: Label it\nDamaged?\n  Yes: → Check stock\n  No: Ship\n\n== Check stock ==\nLook up item\nCount\n', 'First check', 'Second check', 'Check stock', 'Yes: → First check', 'Yes: sub: Second check = Check stock', 'sub: First check = Check stock'),
    'he': ('קבלת הזמנה\nתת-תהליך: בדיקת מלאי\nאריזה\nחדש?\n  כן: תת-תהליך: בדיקת מלאי\n  לא: תיוג\nפגום?\n  כן: חזור לבדיקת מלאי\n  לא: משלוח\n\n== בדיקת מלאי ==\nאיתור פריט\nספירה\n', 'בדיקה ראשונה', 'בדיקה שנייה', 'בדיקת מלאי', 'כן: חזור לבדיקה ראשונה', 'כן: תת-תהליך: בדיקה שנייה = בדיקת מלאי', 'תת-תהליך: בדיקה ראשונה = בדיקת מלאי'),
}


async def rename(pg, line, name):
    idx = await pg.evaluate("l=>Object.entries(S.compiledShown.blockMap).find(([k,b])=>b.line===l)[0]", line)
    await pg.locator(f'#diagramOutput g.node[id^="flowchart-{idx}-"]').click()
    await pg.locator('#subPop [data-a=ren]').click()
    await pg.fill('#dlgInput', name); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(900)


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for lang, (src, n1, n2, flow, goto1, second, first) in TXT.items():
            ctx = await b.new_context(viewport={'width': 1500, 'height': 950})
            await ctx.add_init_script("try{const k='fcc.v2.settings';const s=JSON.parse(localStorage.getItem(k)||'{}');s.lang=%s;localStorage.setItem(k,JSON.stringify(s))}catch(e){}" % json.dumps(lang))
            pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(C.APP.as_uri()); await pg.wait_for_function("typeof S!=='undefined' && S.doc && !!window.Subs"); await pg.wait_for_timeout(800)
            await pg.evaluate("s=>{S.doc.mode='simple';Subs.applyText(s)}", src); await pg.wait_for_timeout(1200)
            codes = await pg.evaluate("S.compiled.issues.map(i=>i.code).join()")
            T.ok(codes == 'jumpAmbiguous', f'{lang}: the unclear go-to is reported ({codes})')
            await rename(pg, 2, n1); v = await pg.input_value('#codeEditor')
            T.ok(first in v and goto1 in v, f'{lang}: renamed, and its go-to line follows')
            await rename(pg, 5, n1); v2 = await pg.input_value('#codeEditor')
            T.ok(v2 == v, f'{lang}: a name that is already taken is refused')
            await rename(pg, 5, n2); v = await pg.input_value('#codeEditor')
            T.ok(second in v and goto1 in v, f'{lang}: the block written as an answer is renamed, the other go-to stays')
            T.ok(not await pg.evaluate("S.compiled.issues.length"), f'{lang}: no problems left')
            txt = await pg.evaluate("[...document.querySelectorAll('#diagramOutput g.node')].map(g=>g.textContent).join('|')")
            T.ok(n1 in txt and n2 in txt, f'{lang}: both names are drawn')
            if os.environ.get('SHOT'): await pg.screenshot(path=f"{os.environ['SHOT']}_{lang}.png")
            idx = await pg.evaluate("Object.entries(S.compiledShown.blockMap).find(([k,b])=>b.line===5)[0]")
            await pg.evaluate("i=>Subs.toggleExpand(i)", idx); await pg.wait_for_timeout(900)
            fr = await pg.evaluate("[...document.querySelectorAll('#diagramOutput g.cluster-label')].map(g=>g.textContent).join('|')")
            T.ok(n2 in fr and flow not in fr, f'{lang}: the open frame is titled with the name of the block ({fr})')
            if os.environ.get('SHOT'): await pg.screenshot(path=f"{os.environ['SHOT']}_{lang}_open.png")
            await pg.evaluate("i=>{Subs.toggleExpand(i)}", idx); await pg.wait_for_timeout(700)
            await pg.evaluate("i=>Subs.open(i)", idx); await pg.wait_for_timeout(700)
            T.ok(await pg.evaluate("S.viewPath.join()") == flow, f'{lang}: opening a named block opens its sub-flow')
            await pg.evaluate("Subs.back()"); await pg.wait_for_timeout(700)
            await rename(pg, 2, ''); v = await pg.input_value('#codeEditor')
            T.ok(first not in v and second in v, f'{lang}: an empty name goes back to the name of the sub-flow')
            T.ok(not errs, f'{lang}: no script errors {errs[:1]}')
            await ctx.close()
        await b.close()


asyncio.run(main())
T.finish()
