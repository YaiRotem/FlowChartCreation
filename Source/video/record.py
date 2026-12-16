#!/usr/bin/env python3
"""Records the FlowChartCreation tutorial as JPEG frames per scene (with durations) and encodes each scene to MP4."""
import asyncio, json, math, os, shutil, subprocess, sys
from pathlib import Path
from playwright.async_api import async_playwright

W, H, FPS = 1280, 720, 30
ROOT = Path(__file__).parent
OUT = ROOT / "scenes"
APP = "http://localhost:8765/"
AGENT_KEY = open("/tmp/vrec/agent.txt").read().split("fcc_")[1].split()[0]
ONLY = set(sys.argv[1:])  # optional: record only these scene names (test frames)

OVERLAY_JS = r"""
(() => {
  if (document.getElementById('vidCap')) return;
  const st = document.createElement('style');
  st.textContent = `
   #vidCap{position:fixed;left:71%;transform:translateX(-50%);z-index:100000;pointer-events:none;width:max-content;max-width:700px;
     background:rgba(15,23,42,.94);color:#f8fafc;border:1px solid #6366f1;border-radius:14px;padding:12px 22px;
     font:600 19px/1.35 Inter,"Segoe UI",Arial,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.55);text-align:center;direction:rtl}
   #toast{bottom:auto!important;top:62px!important}
   #vidCap small{display:block;font-weight:500;font-size:15px;color:#a5b4fc;margin-top:3px}
   #vidCap .stp{display:inline-block;background:#6366f1;color:#fff;border-radius:99px;font-size:13px;padding:2px 10px;margin-left:10px;vertical-align:3px}
   #vidRing{position:fixed;z-index:99998;pointer-events:none;border:3px solid #fbbf24;border-radius:10px;box-shadow:0 0 0 4000px rgba(2,6,23,.35),0 0 18px #fbbf24;display:none}
   #vidCur{position:fixed;z-index:100001;pointer-events:none;width:26px;height:26px;left:0;top:0;transform:translate(-3px,-2px)}
   #vidClick{position:fixed;z-index:100000;pointer-events:none;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #fbbf24;opacity:0}`;
  document.head.appendChild(st);
  const cap = document.createElement('div'); cap.id = 'vidCap'; cap.style.opacity = '0'; document.body.appendChild(cap);
  const ring = document.createElement('div'); ring.id = 'vidRing'; document.body.appendChild(ring);
  const clk = document.createElement('div'); clk.id = 'vidClick'; document.body.appendChild(clk);
  const cur = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); cur.id = 'vidCur'; cur.setAttribute('viewBox', '0 0 24 24');
  cur.innerHTML = '<path d="M3 2l16 9-7 2-3 7z" fill="#fff" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/>';
  document.body.appendChild(cur);
})();
"""


class Rec:
    def __init__(self, page):
        self.page = page
        self.items = []  # (path, seconds)
        self.n = 0
        self.dir = None
        self.cx, self.cy = W * 0.62, H * 0.55

    async def inject(self):
        await self.page.evaluate(OVERLAY_JS)
        await self.page.evaluate(f"(()=>{{const c=document.getElementById('vidCur');c.style.left='{self.cx}px';c.style.top='{self.cy}px'}})()")

    def begin(self, name):
        self.name = name
        self.dir = OUT / name
        shutil.rmtree(self.dir, ignore_errors=True)
        self.dir.mkdir(parents=True)
        self.items, self.n = [], 0

    async def snap(self, sec):
        p = self.dir / f"{self.n:05d}.jpg"
        self.n += 1
        await self.page.screenshot(path=str(p), type="jpeg", quality=92)
        self.items.append((p, sec))

    async def hold(self, sec):
        await self.snap(sec)

    async def caption(self, text, sub="", step="", pos="bottom"):
        return  # v2.6: the Hebrew subtitles carry the narration; no on-screen captions over the diagram
        y = await self.page.evaluate("(()=>{const r=document.getElementById('canvasViewport').getBoundingClientRect();return 'top:'+(r.top+14)+'px;left:'+(r.left+r.width/2)+'px'})()")
        html = (f'<span class="stp">{step}</span>' if step else "") + text + (f"<small>{sub}</small>" if sub else "")
        await self.page.evaluate("([h,y])=>{const c=document.getElementById('vidCap');c.style.top='';c.style.bottom='';c.style.cssText+=';'+y;c.innerHTML=h;c.style.opacity=h?'1':'0'}", [html, y])

    async def ring(self, selector=None, pad=6):
        if not selector:
            await self.page.evaluate("document.getElementById('vidRing').style.display='none'")
            return
        bb = await self.page.locator(selector).first.bounding_box()
        await self.page.evaluate("([x,y,w,h])=>{const r=document.getElementById('vidRing');Object.assign(r.style,{display:'block',left:x+'px',top:y+'px',width:w+'px',height:h+'px'})}",
                                 [bb["x"] - pad, bb["y"] - pad, bb["width"] + 2 * pad, bb["height"] + 2 * pad])

    async def move(self, x, y, dur=0.45):
        frames = max(4, int(dur * FPS / 2))
        x0, y0 = self.cx, self.cy
        for i in range(1, frames + 1):
            t = i / frames
            e = t * t * (3 - 2 * t)
            cx, cy = x0 + (x - x0) * e, y0 + (y - y0) * e
            await self.page.evaluate(f"(()=>{{const c=document.getElementById('vidCur');c.style.left='{cx}px';c.style.top='{cy}px'}})()")
            await self.page.mouse.move(cx, cy)
            await self.snap(dur / frames)
        self.cx, self.cy = x, y

    async def center(self, target):
        loc = self.page.locator(target).first if isinstance(target, str) else target
        bb = await loc.bounding_box()
        return bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2

    async def click_fx(self):
        for i, (o, s) in enumerate([(0.9, 0.6), (0.6, 1.0), (0.25, 1.4)]):
            await self.page.evaluate(f"(()=>{{const c=document.getElementById('vidClick');c.style.left='{self.cx}px';c.style.top='{self.cy}px';c.style.opacity='{o}';c.style.transform='scale({s})'}})()")
            await self.snap(1 / FPS * 2)
        await self.page.evaluate("document.getElementById('vidClick').style.opacity='0'")

    async def click(self, target, settle=0.35, real=True):
        x, y = await self.center(target)
        await self.move(x, y)
        await self.click_fx()
        if real:
            await self.page.mouse.click(x, y)
        await self.page.wait_for_timeout(int(settle * 1000))
        await self.snap(0.15)

    async def type(self, text, chunk=2, per=0.07):
        for i in range(0, len(text), chunk):
            await self.page.keyboard.type(text[i:i + chunk])
            await self.snap(per)

    async def key(self, k, settle=0.12):
        await self.page.keyboard.press(k)
        await self.page.wait_for_timeout(int(settle * 1000))
        await self.snap(0.12)

    async def wait_render(self, ms=700, hold=0.0):
        await self.page.wait_for_timeout(ms)
        if hold:
            await self.snap(hold)

    def encode(self, fade_in=0.0, fade_out=0.0):
        lst = self.dir / "list.ffconcat"
        lines = ["ffconcat version 1.0"]
        total = 0.0
        for p, d in self.items:
            lines += [f"file '{p.name}'", f"duration {d:.4f}"]
            total += d
        lines.append(f"file '{self.items[-1][0].name}'")
        lst.write_text("\n".join(lines) + "\n")
        vf = [f"fps={FPS}", f"scale={W}:{H}:flags=lanczos", "format=yuv420p"]
        if fade_in:
            vf.append(f"fade=t=in:st=0:d={fade_in}")
        if fade_out:
            vf.append(f"fade=t=out:st={max(0, total - fade_out):.3f}:d={fade_out}")
        tmp = OUT / f"{self.name}.tmp.mp4"
        final = OUT / f"{self.name}.mp4"
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(lst), "-vf", ",".join(vf),
               "-t", f"{total:.3f}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-tune", "stillimage",
               "-g", "60", "-pix_fmt", "yuv420p", "-r", str(FPS), "-an", str(tmp)]
        subprocess.run(cmd, check=True)
        tmp.rename(final)
        print(f"  {self.name}: {total:.1f}s, {len(self.items)} frames")
        return total


CARD = """<html><body style="margin:0;width:1280px;height:720px;background:radial-gradient(ellipse at 30% 20%,#1e1b4b,#0b1020 60%);
display:flex;align-items:center;justify-content:center;font-family:Inter,'Segoe UI',Arial,sans-serif;color:#f8fafc;direction:rtl">
<div style="text-align:center;max-width:1000px">
 <div style="display:inline-flex;align-items:center;gap:16px;margin-bottom:26px">
  <div style="width:64px;height:64px;border-radius:16px;background:#6366f1;display:grid;place-items:center;box-shadow:0 10px 40px rgba(99,102,241,.5)">
   <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="6" rx="1.5"/><rect x="14" y="15" width="7" height="6" rx="1.5"/><path d="M6.5 9v4a2 2 0 0 0 2 2H14"/><circle cx="17.5" cy="6" r="3"/></svg></div>
  <div style="font-size:40px;font-weight:700;letter-spacing:.3px">FlowChartCreation</div></div>
 <div style="font-size:{S1}px;font-weight:600;line-height:1.3">{T}</div>
 <div style="font-size:21px;color:#a5b4fc;margin-top:18px;line-height:1.6">{SUB}</div>
</div></body></html>"""


async def card(rec, name, title, sub, secs, size=34):
    rec.begin(name)
    await rec.page.set_content(CARD.replace("{S1}", str(size)).replace("{T}", title).replace("{SUB}", sub))
    await rec.page.wait_for_timeout(300)
    await rec.snap(secs)
    return rec.encode(fade_in=0.5, fade_out=0.5)



def want(name):
    return not ONLY or name in ONLY


def sel_text(page, needle, whole_line=False):
    return page.evaluate("""([n, w]) => { const e = document.getElementById('codeEditor'); let i = e.value.indexOf(n); if (i < 0) return false;
        let j = i + n.length; if (w) { i = e.value.lastIndexOf('\\n', i) + 1; j = e.value.indexOf('\\n', j); if (j < 0) j = e.value.length; }
        e.focus(); e.setSelectionRange(i, j); return true; }""", [needle, whole_line])


def caret_after(page, needle):
    return page.evaluate("""(n) => { const e = document.getElementById('codeEditor'); const i = e.value.indexOf(n) + n.length; e.focus(); e.setSelectionRange(i, i); }""", needle)


async def main():
    OUT.mkdir(exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--no-sandbox", "--hide-scrollbars"])
        ctx = await b.new_context(viewport={"width": W, "height": H}, accept_downloads=True, locale="he-IL")
        page = await ctx.new_page()
        rec = Rec(page)
        durations = {}

        if want("01_title"):
            durations["01_title"] = await card(rec, "01_title", "המדריך המלא – גרסה " + (ROOT.parent / "VERSION").read_text().strip(),
                                               "תרשימי זרימה מטקסט פשוט · עברית ואנגלית · בלי אינטרנט", 3.6, size=38)

        await page.goto(APP)
        await page.wait_for_timeout(1800)
        await page.evaluate("Files.noPicker = true")
        await page.evaluate("if (S.lang !== 'he') App.toggleLang()")
        await page.evaluate("App.setSetting('author', 'רותם'); App.setSetting('editorWidth', 40); document.getElementById('editorPanel').style.width='40%'")
        await page.evaluate("S.settings.showGuide && App.togglePanel('guide')")
        await page.evaluate("App.loadPreset('wf_order_he')")
        await page.wait_for_timeout(1200)
        await rec.inject()

        if want("02_overview"):
            rec.begin("02_overview")
            await rec.caption("פותחים את <b>FlowChartCreation.html</b>", step="1")
            await rec.hold(2.6)
            await rec.ring("#editorPanel .editor-wrap")
            await rec.caption("כאן כותבים את התהליך", step="1")
            await rec.hold(2.6)
            await rec.ring("#canvasViewport")
            await rec.caption("וכאן התרשים מצטייר מעצמו", step="1")
            await rec.hold(2.6)
            await rec.ring(None)
            durations["02_overview"] = rec.encode()

        if want("03_write"):
            rec.begin("03_write")
            await rec.caption("תהליך חדש: שלב בכל שורה", step="2")
            await rec.click("button[onclick='App.newDoc()']", settle=0.6)
            await page.evaluate("S.settings.showGuide && App.togglePanel('guide')")
            await rec.click("#codeEditor", settle=0.1)
            await page.keyboard.press("Control+A"); await page.keyboard.press("Delete")
            await rec.wait_render(400, 0.3)
            await rec.type("קבלת הזמנה"); await rec.key("Enter")
            await rec.wait_render(500, 0.6)
            await rec.caption("שורה שמסתיימת ב-<b>?</b> היא שאלה", step="2")
            await rec.type("יש במלאי?"); await rec.key("Enter")
            await rec.type("כן: שליחה ללקוח"); await rec.key("Enter")
            await rec.type("לא:"); await rec.key("Enter")
            await rec.type("הזמנת רכש")
            await rec.wait_render(700, 1.0)
            await rec.key("Enter"); await rec.key("Enter"); await rec.key("Enter")
            await rec.type("סוף: ההזמנה נסגרה")
            await rec.wait_render(800, 0.6)
            await rec.caption("עברית – מימין לשמאל, אוטומטית", step="2")
            await rec.ring("#textDirSelect", pad=3)
            await rec.hold(2.0)
            await rec.ring(None)
            durations["03_write"] = rec.encode()

        if want("04_branches"):
            rec.begin("04_branches")
            await rec.caption("חדש: ענפים בלי שאלה (עץ)", step="3")
            await page.evaluate("""(() => { const e = document.getElementById('codeEditor'); const i = e.value.indexOf('סוף:'); e.focus(); e.setSelectionRange(i, i); })()""")
            await rec.type("יידוע הלקוח\n", chunk=3)
            await caret_after(page, "יידוע הלקוח")
            await rec.wait_render(500, 0.3)
            await rec.click("button[onclick=\"Editor.insert('branch')\"]", settle=0.5)
            await rec.hold(0.8)
            await rec.type("מייל: שליחת אישור")
            await sel_text(page, "ענף ב")
            await rec.hold(0.3)
            await rec.type("SMS", chunk=1)
            await rec.wait_render(800, 1.2)
            await rec.caption("הענפים מתחברים בשורה הבאה", step="3")
            await caret_after(page, "SMS")
            await rec.key("Enter"); await rec.key("Enter")
            await rec.type("תיעוד הפנייה")
            await rec.wait_render(900, 2.0)
            durations["04_branches"] = rec.encode()

        if want("04n_notes"):
            rec.begin("04n_notes")
            await caret_after(page, "יידוע הלקוח")
            await rec.hold(0.4)
            await rec.click("button[onclick=\"Editor.insert('note')\"]", settle=0.5)
            await rec.hold(0.6)
            await rec.type("במייל או ב-SMS, לפי בחירת הלקוח")
            await rec.wait_render(900, 2.0)
            await rec.ring("#notesBtn", pad=4)
            await rec.hold(1.0)
            await rec.click("#notesBtn", settle=1.4)
            await rec.hold(1.6)
            await rec.click("#notesBtn", settle=1.4)
            await rec.ring(None)
            await rec.hold(1.2)
            durations["04n_notes"] = rec.encode()

        if want("05_loop"):
            rec.begin("05_loop")
            await rec.caption("״חזור ל…״ יוצר לולאה", step="4")
            await caret_after(page, "הזמנת רכש")
            await rec.click("button[onclick=\"Editor.insert('goto')\"]", settle=0.5)
            await rec.hold(0.8)
            await rec.click(".pick button:has-text('יש במלאי')", settle=0.9)
            await rec.hold(2.2)
            await rec.caption("טעויות מוסברות, עם הצעה לתיקון", step="4")
            await page.evaluate("""(()=>{const e=document.getElementById('codeEditor');e.focus();e.setSelectionRange(e.value.length,e.value.length)})()""")
            await rec.key("Enter")
            await rec.type("חזור לשליחה ללקוך")
            await rec.wait_render(900, 0.3)
            await rec.ring("#errorPanel", pad=3)
            await rec.hold(3.0)
            await rec.ring(None)
            for _ in range(len("חזור לשליחה ללקוך") + 1):
                await page.keyboard.press("Backspace")
            await rec.wait_render(800, 0.6)
            durations["05_loop"] = rec.encode()

        LEVELS_HE = "# שטח\nבמקביל:\n  חיישן א\n  חיישן ב\nקטע: קישור אתרנט\nשער\nאימות?\n  תקין:\n    שמירה\n    התראה\n  לא תקין:\n    ...\n    רישום שגיאה\nקטע: סוף\n# משרד\nסקירה\nסוף: הסתיים"
        ARROWS_HE = "בקר\nקריאת נתונים\nהנתונים תקינים?\n  כן: חישוב\n  לא:\n    רישום שגיאה\nשליחה למפעיל\nסוף: הסתיים\nיחידת חיישן"
        set_text = "(t) => { const e = document.getElementById('codeEditor'); e.value = t; e.dispatchEvent(new Event('input')); }"

        if want("05b_levels"):
            rec.begin("05b_levels")
            rec.mainId = await page.evaluate("S.doc.id")
            await rec.click("button[onclick='App.newDoc()']", settle=0.6)
            await page.evaluate("S.settings.showGuide && App.togglePanel('guide')")
            await page.evaluate(set_text, LEVELS_HE)
            await page.wait_for_timeout(1500); await page.evaluate("View.fit()"); await page.wait_for_timeout(400)
            await rec.hold(2.4)
            await rec.ring("#diagramOutput g.fc-lane >> nth=0", pad=2); await rec.hold(2.6)
            await rec.ring("#diagramOutput g.fc-band rect", pad=2); await rec.hold(2.6)
            await rec.ring(None); await rec.hold(2.0)
            durations["05b_levels"] = rec.encode()

        if want("05c_arrows"):
            rec.begin("05c_arrows")
            await page.evaluate(set_text, ARROWS_HE)
            await page.wait_for_timeout(1400); await page.evaluate("View.fit()"); await page.wait_for_timeout(400)
            await rec.hold(2.2)
            await caret_after(page, "רישום שגיאה")
            await rec.key("Enter")
            await rec.type("נסה שוב: -> קריאת נתונים")
            await rec.wait_render(900, 0.4); await page.evaluate("View.fit()"); await rec.wait_render(300, 2.0)
            await caret_after(page, "בקר")
            await rec.key("Enter")
            await rec.type("  אתרנט: הלוך ושוב ליחידת חיישן")
            await rec.wait_render(900, 0.4); await page.evaluate("View.fit()"); await rec.wait_render(300, 3.0)
            durations["05c_arrows"] = rec.encode()
            await page.evaluate("(id) => App.openDoc(Docs.load(id))", rec.mainId)
            await page.wait_for_timeout(1500); await page.evaluate("View.fit()"); await page.wait_for_timeout(300)

        if want("06_mouse"):
            rec.begin("06_mouse")
            await rec.caption("גלגלת = זום · גרירה = הזזה", step="5")
            x, y = await rec.center("#canvasViewport")
            await rec.move(x, y + 30)
            for _ in range(5):
                await page.mouse.wheel(0, -120); await page.wait_for_timeout(40); await rec.snap(0.1)
            await rec.hold(0.3)
            await page.mouse.down()
            for i in range(10):
                await rec.move(x + 10 * (i + 1), y + 30 - 8 * (i + 1), dur=0.06)
            await page.mouse.up()
            await rec.hold(0.4)
            await page.evaluate("App.fit ? App.fit() : null")
            await page.mouse.dblclick(rec.cx, rec.cy); await rec.click_fx()
            await page.wait_for_timeout(300); await rec.hold(0.6)
            await rec.caption("לחיצה על צורה מראה את השורה שלה", step="5")
            await rec.click("#diagramOutput g.node:has-text('שליחה ללקוח')", settle=0.3)
            await rec.ring("#codeEditor", pad=0)
            await rec.hold(2.0)
            await rec.ring(None)
            durations["06_mouse"] = rec.encode()

        if want("07_sub"):
            rec.begin("07_sub")
            await rec.caption("תת-תהליך: בלוק עם תהליך משלו", step="6")
            await sel_text(page, "יידוע הלקוח", True)
            await page.evaluate("""(() => { const e = document.getElementById('codeEditor'); const a = e.selectionStart, k = e.value.indexOf('תיעוד הפנייה'); e.setSelectionRange(a, k + 'תיעוד הפנייה'.length); })()""")
            await rec.hold(0.8)
            await rec.click("#subMenuBtn", settle=0.4)
            await rec.hold(0.6)
            await rec.click("#subMenu button[onclick*='extract']", settle=0.5)
            await page.keyboard.type("יידוע ותיעוד")
            await rec.hold(0.6)
            await rec.ring(".overlay input[name=subWhere] >> xpath=../..", pad=4)
            await rec.caption("בוחרים: מקומי או משותף", step="6")
            await rec.hold(2.2)
            await rec.ring(None)
            await rec.click(".overlay .mf .btn.primary", settle=1.2)
            await rec.hold(1.6)
            await rec.caption("לחיצה כפולה פותחת את הבלוק", step="6")
            blk = await page.evaluate("Object.keys(S.compiledShown.blockMap)[0]")
            g = f'#diagramOutput g.node[id^="flowchart-{blk}-"]'
            x, y = await rec.center(g); await rec.move(x, y); await rec.click_fx()
            await page.mouse.dblclick(x, y); await page.wait_for_timeout(1300)
            await rec.ring("#subBar", pad=2)
            await rec.hold(2.4)
            await rec.ring(None)
            await rec.click("#subBar .crumb >> nth=0", settle=1.2)
            await rec.hold(0.8)
            await rec.caption("״הרחבה במקום״ – מציג אותו בתוך התרשים", step="6")
            await rec.click(g, settle=0.5)
            await rec.hold(0.8)
            await rec.click("#subPop button >> nth=1", settle=1.4)
            await rec.hold(2.6)
            await page.evaluate("Subs.hidePop()")
            durations["07_sub"] = rec.encode()

        if want("07e_entries"):
            rec.begin("07e_entries")
            await page.evaluate("""(() => { const e = document.getElementById('codeEditor'); const i = e.value.lastIndexOf('תיעוד הפנייה'); e.focus(); e.setSelectionRange(i, i); })()""")
            await rec.hold(0.4)
            await rec.type("כניסה: תיעוד\n", chunk=2)
            await rec.wait_render(700, 0.8)
            await sel_text(page, "שליחה ללקוח")
            await rec.hold(0.5)
            await rec.type("עבור ליידוע ותיעוד: תיעוד")
            await rec.wait_render(1000, 0.6)
            await page.evaluate("""(() => { const bm = S.compiledShown.blockMap || {}; const id = Object.keys(bm).find(k => bm[k].name === 'יידוע ותיעוד'); if (id && !bm[id].expanded) Subs.toggleExpand(id); })()""")
            await page.wait_for_timeout(1500)
            await rec.hold(3.4)
            durations["07e_entries"] = rec.encode()

        if want("08_colors"):
            rec.begin("08_colors")
            await rec.caption("צבע לכל סוג בלוק", step="7")
            await rec.click("#colorsBtn", settle=0.5)
            await rec.hold(1.2)
            await rec.click("[data-preset=soft]", settle=1.2)
            await rec.hold(1.6)
            await page.evaluate("""(() => { const i = document.querySelector('input[data-t=decision][data-c=fill]'); i.value = '#fde68a'; i.dispatchEvent(new Event('input')); })()""")
            await page.wait_for_timeout(900); await rec.hold(1.0)
            await rec.ring("[name=colScope] >> xpath=../..", pad=4)
            await rec.caption("לתרשים הזה – או ברירת מחדל לכולם", step="7")
            await rec.hold(2.2)
            await rec.ring(None)
            await rec.click(".overlay .mf .btn.primary", settle=1.0)
            await rec.hold(1.4)
            durations["08_colors"] = rec.encode()

        if want("09_export"):
            rec.begin("09_export")
            await rec.caption("ייצוא: תמונה, PDF או SVG", step="8")
            await rec.ring("#saveStatus", pad=4)
            await rec.hold(1.4)
            await rec.ring(None)
            await rec.click("[data-menu=exportMenu]", settle=0.4)
            await rec.hold(1.2)
            await rec.ring("#optSubRow", pad=3)
            await rec.caption("כל תת-תהליך בעמוד PDF משלו", step="8")
            await page.select_option("#optSub", "pages"); await page.evaluate("App.setSetting('subExport','pages')")
            await rec.hold(2.0)
            await rec.ring(None)
            await rec.click("#exportMenu .mi >> nth=1", settle=0.6)
            await rec.hold(0.6)
            if await page.locator(".overlay .btn.primary").count():
                await rec.click(".overlay .btn.primary", settle=1.5)
            await rec.hold(1.4)
            durations["09_export"] = rec.encode()

        if want("10_share"):
            rec.begin("10_share")
            await rec.caption("שיתוף ברשת – ועריכה משותפת", step="9")
            await rec.click("#shareBtn", settle=0.5)
            if await page.locator(".overlay input").count() and not await page.locator(".overlay .linkrow").count():
                await rec.hold(0.4)
                await rec.click(".overlay .btn.primary", settle=1.2)
            await rec.ring(".overlay .linkrow >> nth=0", pad=4)
            await rec.hold(2.0)
            await rec.ring(None)
            sid = await page.evaluate("S.doc.sharedId")
            await rec.click(".overlay .mf .btn.primary", settle=1.6)
            await rec.hold(0.8)
            ctx2 = await b.new_context(viewport={"width": W, "height": H}, locale="he-IL")
            p2 = await ctx2.new_page()
            await p2.goto(APP); await p2.wait_for_timeout(1000)
            await p2.evaluate("App.setSetting('author', 'דנה'); if (S.lang !== 'he') App.toggleLang()")
            await p2.goto(APP + "?live=" + sid); await p2.wait_for_timeout(2500)
            await rec.hold(1.2)
            await rec.caption("דנה מקלידה – ורואים את זה מיד", step="9")
            await p2.evaluate("""(() => { const e = document.getElementById('codeEditor'); const i = e.value.indexOf('קבלת הזמנה') + 'קבלת הזמנה'.length; e.focus(); e.setSelectionRange(i, i); })()""")
            await p2.keyboard.press("Enter")
            for ch in "בדיקת פרטי הלקוח":
                await p2.keyboard.type(ch); await page.wait_for_timeout(60); await rec.snap(0.09)
            await page.wait_for_timeout(1500)
            await rec.hold(2.6)
            durations["10_share"] = rec.encode()
            rec.sid = sid; rec.p2 = p2

        if want("11_history"):
            if not getattr(rec, 'sid', None):   # recording only the last scenes: join the shared diagram that scene 10 made
                rec.sid = os.environ['SID']
                await page.goto(APP + "?live=" + rec.sid); await page.wait_for_timeout(2500)
                await page.evaluate("S.settings.showGuide && App.togglePanel('guide')")
                rec.cx, rec.cy = W * 0.3, H * 0.6
                await rec.inject()
            rec.begin("11_history")
            sid = rec.sid
            import subprocess as sp, urllib.request
            sp.run(["python3", "server.py", "agent", "grant", "מתכנן", sid], cwd="/tmp/vrec/FlowChartCreation", check=True, capture_output=True)
            def api(m, path, body=None):
                req = urllib.request.Request("http://localhost:8765" + path, data=json.dumps(body).encode() if body else None, method=m,
                                             headers={"Content-Type": "application/json", "Authorization": "Bearer fcc_" + AGENT_KEY})
                with urllib.request.urlopen(req) as r: return json.loads(r.read())
            await rec.caption("גם סוכן AI מקומי יכול לשנות – עם סיבה", step="10")
            await rec.hold(1.0)
            d = api("GET", f"/api/agent/diagrams/{sid}")
            text = d["text"].replace("תיעוד הפנייה", "תיעוד הפנייה\n  נתונים: עדכון מערכת CRM") if "תיעוד הפנייה" in d["text"] else d["text"].replace("סוף: ההזמנה נסגרה", "נתונים: עדכון מערכת CRM\nסוף: ההזמנה נסגרה")
            api("PUT", f"/api/agent/diagrams/{sid}", {"base_rev": d["rev"], "text": text, "reason": "צוות השירות ביקש לעדכן את ה-CRM בסוף כל פנייה"})
            await page.wait_for_timeout(2200)
            await rec.hold(2.4)
            await rec.caption("היסטוריה: מי, מתי, מה ולמה", step="10")
            await page.evaluate(f"() => {{ Audit.open('{sid}', S.doc.name); }}")
            await page.wait_for_timeout(1500)
            await rec.hold(2.4)
            if await page.locator(".overlay button:has-text('שחזור')").count():
                await rec.ring(".overlay button:has-text('שחזור') >> nth=0", pad=3)
                await rec.hold(2.0)
                await rec.ring(None)
            await rec.hold(1.0)
            await page.keyboard.press("Escape"); await page.wait_for_timeout(300)
            durations["11_history"] = rec.encode()

        if want("12_guides"):
            rec.begin("12_guides")
            await rec.caption("מדריכים בתוך האפליקציה – בשפה שלכם", step="11")
            await rec.click("#guidesBtn", settle=1.0)
            await rec.hold(1.6)
            await page.evaluate("(() => { const h = [...document.querySelectorAll('#guidesDoc h2')].find(x => /תתי-תהליכים/.test(x.textContent)); h && h.scrollIntoView(); })()")
            await page.wait_for_timeout(300); await rec.hold(2.0)
            await page.keyboard.press("Escape"); await page.wait_for_timeout(300)
            await rec.click("#aboutBtn", settle=0.8)
            await rec.hold(2.2)
            await page.keyboard.press("Escape"); await page.wait_for_timeout(300)
            await rec.hold(0.4)
            durations["12_guides"] = rec.encode()

        if want("13_end"):
            durations["13_end"] = await card(rec, "13_end", "זהו – בהצלחה עם התרשימים!",
                "<b>?</b> עזרה ומדריך &nbsp;·&nbsp; <b>📖</b> מדריכים &nbsp;·&nbsp; <b>בדיקה עצמית</b> בודקת את האפליקציה", 3.6, size=38)

        await b.close()
        old = json.loads((OUT / "durations.json").read_text()) if ONLY and (OUT / "durations.json").exists() else {}
        old.update(durations); durations = old
        (OUT / "durations.json").write_text(json.dumps(durations, indent=1))
        print("total", round(sum(durations.values()), 1), "s")

asyncio.run(main())
