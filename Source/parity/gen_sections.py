"""Parity cases for sections along branches (3.3): a section inside a branch covers that branch only, "section all:",
"section: no Name" (with a section in its place), same-name sections as one. Appends to cases.json (re-run replaces them)."""
import json, random
random.seed(33)
W = ['Check cart', 'Charge card', 'Call office', 'Approve', 'Redirect', 'Take details', 'Save order', 'אריזה', 'שליחה', 'בדיקה', 'Done']
SEC = ['Web', 'Office', 'web', 'Finance', 'כספים', 'אתר', 'No signal', 'Webb']


def line(d):
    ind = '  ' * d; r = random.random()
    if r < 0.28: return ind + random.choice(W)
    if r < 0.52: return ind + random.choice([
        'section: ' + random.choice(SEC), 'קטע: ' + random.choice(SEC), 'section all: ' + random.choice(SEC), 'קטע לרוחב: ' + random.choice(SEC),
        'Section ALL: ' + random.choice(SEC), 'section: no ' + random.choice(SEC), 'קטע: ללא ' + random.choice(SEC), 'section: no', 'קטע: ללא',
        'section: No ' + random.choice(SEC), 'section: end', 'קטע: סוף', 'section: end ' + random.choice(SEC), 'section all: end', 'section: nothing',
        'section allowance: x', 'section: no  Web '])
    if r < 0.64: return ind + random.choice(W) + '?'
    if r < 0.80: return ind + random.choice(['Card:', 'Voucher:', 'PayPal:', 'Online:', 'Phone:', 'כן:', 'לא:']) + random.choice(['', '', ' ' + random.choice(W)])
    if r < 0.85: return ind + random.choice(['→ ', 'go to ', 'Back: → ']) + random.choice(W)
    if r < 0.89: return ind + random.choice(['parallel:', '...', 'note: x', 'in: Side'])
    if r < 0.93: return random.choice(['# Field', '# Office', '#'])
    return ind + 'end: ' + random.choice(W)


cases = json.load(open('cases.json', encoding='utf-8'))
cases = [c for c in cases if not c.get('v33')]
# hand-written cases from the 3.3 rules first
FIXED = [
    "Start\nOrder type?\n  Online:\n    section: Web\n    Check cart\n    Charge card\n    section: end\n    Send e-mail\n  Phone:\n    Take details\nPack order\nend: Done",
    "Start\nOrder type?\n  Online:\n    section: Web\n    Check cart\n    Payment?\n      Card:\n        Charge card\n      Voucher:\n        section: no Web\n        section: Office\n        Call office\n        Approve\n      PayPal:\n        Redirect\n    Save order\n    section: end\n  Phone:\n    Take details\nend: Done",
    "Start\nOrder type?\n  Online:\n    section: Web\n    Check cart\n    section: end\n  Phone:\n    section: Web\n    Take details\n    section: end\nend: Done",
    "Start\nsection: Web\nCheck\nsection: end\nMiddle\nsection: Web\nLast\nsection: end\nend: Done",
    "התחלה\nסוג?\n  אתר:\n    קטע: אתר\n    בדיקה\n    תשלום?\n      כרטיס:\n        חיוב\n      שובר:\n        קטע: ללא אתר\n        קטע: משרד\n        התקשרות\n    שמירה\n    קטע: סוף\n  טלפון:\n    פרטים\nסוף: הסתיים",
    "Start\nsection: no Web\nA\nsection: no\nB\nsection: Web\nC\nsection: no Wbe\nD\nsection: end",
    "Start\nX?\n  A:\n    section all: Wide\n    A1\n    section: end\n  B:\n    B1\nend: Done",
    "Start\nsection: Outer\nX?\n  A:\n    section: Inner\n    A1\n  B:\n    section: Other\n    B1\n    section: end\nY\nsection: end\nend: Done",
    # 3.3 review: an old section called "No ..." / "ללא ..." stays a section; only an open section in a running branch counts
    "התחלה\nקטע: רשת\nחיבור\nקטע: סוף\nקטע: ללא רשת\nעבודה מקומית\nקטע: סוף\nסיום",
    "Start\nsection: Signal\nConnect\nsection: end\nsection: No signal\nWork offline\nsection: end\nend: Done",
    "התחלה\nקטע: חיבור לרשת\nחיבור\nקטע: ללא חיבור\nעבודה\nקטע: סוף\nקטע: סוף\nסיום",
    "Start\nOK?\n  Yes:\n    section: Web\n    A\n  No:\n    section: no\n    B\nC\nend: Done",
    "Start\nOK?\n  Yes:\n    section: Web\n    A\n  No:\n    section: no Web\n    B\n    section: end\nC\nend: Done",
    # a section opened in a branch runs to its end (or the end of the chart), never into the other branches of that question
    "Start\nOK?\n  Yes:\n    section: Web\n    A\n  No:\n    B\nC\nsection: end\nend: Done",
    "Start\nX?\n  A:\n    Y?\n      B:\n        section: S\n        b1\n      C:\n        c1\n    afterY\n  D:\n    d1\nZ\nsection: end\nend: Done",
    "Start\nOK?\n  Yes:\n    section: Web\n    A\n  No:\n    B\nsection: no\nC\nend: Done",
    "Start\nOK?\n  Yes:\n    section: Web\n    A\n  No:\n    B\n    section: Fin\n    B2\n    section: end\nC\nsection: end\nend: Done",
    "Start\nparallel:\n  P1\n    section: Par\n    P1b\n  P2\n    P2b\nJoin\nend: Done",
    "Start\nNotify\n  Email:\n    section: Mail\n    Send\n  SMS\nLog\nsection: end\nend: Done",
]
for src in FIXED:
    for d in ['TD', 'LR', 'RL', 'BT']:
        cases.append({'src': src, 'dir': d, 'rtl': src.startswith('התחלה'), 'v33': True, 'notes': None, 'shared': {}, 'depthLimit': None, 'selfName': None})
for k in range(1400):
    d = 0; ls = []
    for _ in range(random.randint(3, 26)):
        d = max(0, min(4, d + random.choice([-1, 0, 0, 1]))); ls.append(line(d))
    cases.append({'src': '\n'.join(ls), 'dir': random.choice(['TD', 'LR', 'RL', 'BT']), 'rtl': random.random() < 0.3, 'v33': True, 'notes': None,
                  'shared': {}, 'depthLimit': None, 'selfName': None})
json.dump(cases, open('cases.json', 'w', encoding='utf-8'), ensure_ascii=False)
print(len(cases))
