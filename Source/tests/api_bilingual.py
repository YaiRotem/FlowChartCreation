"""Server, agent API and sub-flows - the same checks in English and in Hebrew.
Usage: python tests/api_bilingual.py   (starts its own server)"""
import json, urllib.request, re, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
T = C.temp_dir('bi'); D = os.path.join(T, 'data')
K = C.agent_key(D, 'Planner', '--extended', 'all')
srv, B = C.start_server(D, os.path.join(T, 'server.log'))
def req(m, path, body=None, key=None):
    h = {'Content-Type': 'application/json'}
    if key: h['Authorization'] = 'Bearer ' + key
    else: h['Origin'] = B
    r = urllib.request.Request(B + path, data=json.dumps(body).encode() if body is not None else None, method=m, headers=h)
    try:
        with urllib.request.urlopen(r) as x: return x.status, json.loads(x.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read())
def pub(i, name, src, rev=None, links=None, extra=None):
    body = {'name': name, 'code': 'flowchart TD\n a-->b', 'src': src, 'mode': 'simple', 'author': 'Dana', 'base_rev': rev, 'subLinks': links or {}}
    body.update(extra or {}); return req('PUT', '/api/diagrams/' + i, body)
FAILS = []; N = [0]
def ok(c, m):
    N[0] += 1; print(('PASS ' if c else 'FAIL ') + m)
    if not c: FAILS.append(m)

import bilingual as BL   # the scenario pairs
L = {'en': {}, 'he': {}}

# 1. every layout scenario: check, publish, read back, agent create (both languages); same issue codes
for sc in BL.S:
    codes = {}
    for lg in ['en', 'he']:
        src = sc[lg]; slug = re.sub(r'[^a-z0-9]+', '-', sc['name'])[:30] + '-' + lg
        s, c = req('POST', '/api/check', {'src': src, 'dir': 'TD'}); codes[lg] = sorted(i['code'] for i in c.get('issues', []))
        ok(s == 200 and c['ok'] and not c['issues'], f"check | {sc['name']} | {lg}" + ('' if c.get('ok') else ' ' + json.dumps(c.get('issues'), ensure_ascii=False)[:200]))
        s, j = pub(slug, sc['name'] + ' ' + lg, src, extra={'sectionText': 'right' if lg == 'he' else 'left'})
        ok(s == 200, f"publish | {sc['name']} | {lg}")
        s, d = req('GET', '/api/diagrams/' + slug)
        ok(s == 200 and d.get('src') == src and d.get('sectionText') == ('right' if lg == 'he' else 'left'), f"read back text + section-text place | {sc['name']} | {lg}")
        s, j = req('POST', '/api/agent/diagrams', {'name': sc['name'] + ' (agent ' + lg + ')', 'text': src, 'reason': 'bilingual test'}, key=K)
        ok(s == 200 and j.get('id'), f"agent create | {sc['name']} | {lg}" + ('' if s == 200 else ' ' + json.dumps(j, ensure_ascii=False)[:200]))
        L[lg][sc['name']] = j.get('id')
    ok(codes['en'] == codes['he'], f"same result EN/HE | {sc['name']}")

# 2. two-way arrows reported in the agent summary, both languages
for lg, src0, add in [('en', BL.S[6]['en'], '\nPing: <-> Start'), ('he', BL.S[6]['he'], '\nפינג: הלוך ושוב להתחלה')]:
    A = L[lg]['two-way arrows']; s, g = req('GET', '/api/agent/diagrams/' + A, key=K)
    s, j = req('PUT', '/api/agent/diagrams/' + A, {'text': g['text'] + add, 'reason': 'add a two-way arrow', 'base_rev': g['rev']}, key=K)
    lab = 'Ping' if lg == 'en' else 'פינג'
    arr = [a for a in (j.get('understood') or {}).get('arrows', []) if a.get('both_ways')]
    ok(s == 200 and any(a['label'] == lab for a in arr) and len(arr) == 3, f"agent update understood the new two-way arrow | {lg}: " + json.dumps(arr, ensure_ascii=False)[:200])

# 3. the same mistakes give the same problem in both languages (and a readable message)
bad = [
    ('two-way to a missing step', 'Start\nController\n  Link: <-> Nowhere\nend: Done', 'התחלה\nבקר\n  קישור: הלוך ושוב לשום מקום\nסוף: הסתיים', 'bidiNotFound'),
    ('two-way to a question', 'Start\nOK?\n  Ask: <-> Sensor\n  Yes: Run\n  No: Hold\nend: Done\nSensor', 'התחלה\nתקין?\n  שאל: הלוך ושוב לחיישן\n  כן: הפעלה\n  לא: המתנה\nסוף: הסתיים\nחיישן', 'bidiNotAllowed'),
    ('two-way to an end', 'Start\nController\n  Link: <-> Done\nend: Done', 'התחלה\nבקר\n  קישור: הלוך ושוב להסתיים\nסוף: הסתיים', 'bidiNotAllowed'),
    ('two-way with no step before it', '<-> Start\nStart\nend: Done', 'הלוך ושוב להתחלה\nהתחלה\nסוף: הסתיים', 'bidiNoSource'),
    ('go-to a missing step', 'Start\nOK?\n  Yes: Go\n  No: → Strat', 'התחלה\nתקין?\n  כן: המשך\n  לא: חזור להתחלא', None),
    ('empty parallel', 'parallel:\nStart\nend: Done', 'במקביל:\nהתחלה\nסוף: הסתיים', 'parallelEmpty'),
    ('empty section', 'Start\nsection: Link\nsection: end\nend: Done', 'התחלה\nקטע: קישור\nקטע: סוף\nסוף: הסתיים', 'sectionEmpty'),
    ('"section: no" with no open section', 'Start\nsection: no\nCheck\nend: Done', 'התחלה\nקטע: ללא\nבדיקה\nסוף: הסתיים', 'sectionNoOpen'),
    ('"section: no" after its branch ended', 'Start\nOK?\n  Yes:\n    section: Web\n    A\n  No:\n    section: no\n    B\nC\nend: Done',
     'התחלה\nתקין?\n  כן:\n    קטע: אתר\n    א\n  לא:\n    קטע: ללא\n    ב\nג\nסוף: הסתיים', 'sectionNoOpen'),
    ('"section: no" in another branch', 'Start\nOK?\n  Yes:\n    section: Web\n    A\n  No:\n    section: no Web\n    B\nC\nsection: end\nend: Done',
     'התחלה\nתקין?\n  כן:\n    קטע: אתר\n    א\n  לא:\n    קטע: ללא אתר\n    ב\nג\nקטע: סוף\nסוף: הסתיים', 'sectionNoOpen'),
    ('"section: no" with a misspelt name', 'Start\nsection: Web\nType?\n  A:\n    section: no Webb\n    Check\nsection: end\nend: Done',
     'התחלה\nקטע: אתר\nסוג?\n  א:\n    קטע: ללא אתרר\n    בדיקה\nקטע: סוף\nסוף: הסתיים', 'sectionNoNotFound'),
]
for name, en, he, code in bad:
    got = {}
    for lg, src in [('en', en), ('he', he)]:
        s, c = req('POST', '/api/check', {'src': src, 'dir': 'TD'}); got[lg] = sorted(set(i['code'] for i in c['issues']))
        s, a = req('POST', '/api/agent/check', {'text': src}, key=K)
        msg = (a.get('problems') or [{}])[0].get('message', '')
        ok(s == 200 and len(msg) > 10 and a['ok'] == (code in ('parallelEmpty', 'sectionEmpty', 'bidiNoSource', 'sectionNoOpen', 'sectionNoNotFound')), f"agent check explains | {name} | {lg}: {msg[:110]}")
    ok(got['en'] == got['he'] and got['en'] and (code is None or code in got['en']), f"same problem EN/HE | {name}: {got['en']} / {got['he']}")

# 4. sub-flows with Hebrew names (mirror of the English sub-flow tests)
for lg, cr, crname, ordr, sub, yes, no, ship, canc in [
        ('en', 'Get report\nScore ok?\n  Yes: end: Approved\n  No: end: Rejected', 'Credit check', 'Receive order\nsub: @Credit check\n  Approved: Ship\n  Rejected: end: Cancelled', 'sub: @Credit check', 'Approved', 'Rejected', 'Ship', 'Cancelled'),
        ('he', 'קבלת דוח\nציון תקין?\n  כן: סוף: אושר\n  לא: סוף: נדחה', 'בדיקת אשראי', 'קבלת הזמנה\nתת-תהליך: @בדיקת אשראי\n  אושר: משלוח\n  נדחה: סוף: בוטל', 'תת-תהליך: @בדיקת אשראי', 'אושר', 'נדחה', 'משלוח', 'בוטל')]:
    cid, oid = 'credit-' + lg, 'order-' + lg
    s, j = pub(cid, crname, cr); ok(s == 200, f'shared sub-flow published | {lg}')
    s, j = pub(oid, 'Order ' + lg, ordr); ok(s == 200, f'parent published | {lg}')
    s, d = req('GET', '/api/diagrams/' + oid); links = d.get('subLinks', {})
    ok(any(v.get('id') == cid for v in links.values()), f'subLinks filled by server | {lg}: ' + json.dumps(links, ensure_ascii=False)[:120])
    s, c = req('POST', '/api/check', {'src': ordr.split('\n')[0] + '\n' + sub + '\n' + ship, 'selfId': oid})
    ok(any(i['code'] == 'subNeedsAnswers' for i in c['issues']), f'missing answers reported | {lg}')
    ok(c['shared'][crname]['exits'] == [yes, no], f'shared exits | {lg}: ' + json.dumps(c['shared'][crname]['exits'], ensure_ascii=False))
    s, j = pub(cid, crname, cr.split('\n')[0] + '\n' + sub.replace(crname, 'Order ' + lg) + '\n' + '\n'.join(cr.split('\n')[1:]), rev=1)
    ok(s == 422 and ('uses itself' in json.dumps(j) or 'cycle' in json.dumps(j).lower()), f'sub-flow loop refused | {lg}')
    s, j = req('DELETE', '/api/diagrams/' + cid); ok(s == 409, f'delete of used sub-flow refused | {lg}')
    s, j = req('POST', '/api/agent/check', {'text': 'a\n' + ('sub: Revew' if lg == 'en' else 'תת-תהליך: סקירא') + '\n== ' + ('Review' if lg == 'en' else 'סקירה') + ' ==\nb'}, key=K)
    m = (j.get('problems') or [{}])[0].get('message', '')
    ok(('Review' if lg == 'en' else 'סקירה') in m, f'"did you mean" suggestion | {lg}: {m[:100]}')

# 5. the same sub-flow used twice: blocks with their own names
for lg, src, shared, ambig in [
        ('en', 'Start\nsub: First = Review\nPack\nsub: Second = Review\nOK?\n  No: → Second\n  Yes: end: Done\n== Review ==\nRead', 'Start\nsub: One = @Credit check\n  Approved: Ship\n  Rejected: → One', 'Start\nsub: Review\nPack\nsub: Review\n→ Review\n== Review ==\nRead'),
        ('he', 'התחלה\nתת-תהליך: ראשונה = סקירה\nאריזה\nתת-תהליך: שנייה = סקירה\nתקין?\n  לא: חזור לשנייה\n  כן: סוף: הסתיים\n== סקירה ==\nקריאה', 'התחלה\nתת-תהליך: אחת = @בדיקת אשראי\n  אושר: משלוח\n  נדחה: חזור לאחת', 'התחלה\nתת-תהליך: סקירה\nאריזה\nתת-תהליך: סקירה\nחזור לסקירה\n== סקירה ==\nקריאה')]:
    s, a = req('POST', '/api/agent/check', {'text': src}, key=K)
    ok(s == 200 and a['ok'] and not a.get('problems'), f'own names accepted | {lg}: ' + json.dumps(a.get('problems'), ensure_ascii=False)[:150])
    s, c = req('POST', '/api/check', {'src': src, 'dir': 'TD'}); ok(s == 200 and not c['issues'], f'server check of own names | {lg}')
    s, c = req('POST', '/api/check', {'src': shared, 'dir': 'TD'}); ok(s == 200 and not c['issues'] and len(c['shared']) == 1, f'own name for a shared sub-flow | {lg}: ' + json.dumps(c['issues'], ensure_ascii=False)[:150])
    s, j = pub('names-' + lg, 'Names ' + lg, shared); s2, d = req('GET', '/api/diagrams/names-' + lg)
    ok(s == 200 and any(v.get('id') == 'credit-' + lg for v in d.get('subLinks', {}).values()), f'named shared block is linked when saved | {lg}')
    s, a = req('POST', '/api/agent/check', {'text': ambig}, key=K); m = (a.get('problems') or [{}])[0].get('message', '')
    ok(a['ok'] and 'more than one block' in m and 'line 2' in m, f'ambiguous go-to explained | {lg}: {m[:140]}')

srv.terminate()
print(f'\nTOTAL {N[0]} checks, {len(FAILS)} failed'); sys.exit(1 if FAILS else 0)
