"""Live editing exists twice: src/engine/live.js (browser) and server_src/server.py (server).
Random edits made at the same time by two people must give the same merged operations and the same text in both.
Usage: python3 parity/ot_parity.py [count]      exit 1 when they disagree (build.py stops)."""
import json, os, random, subprocess, sys, tempfile
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(here, '..', 'server_src'))
import server as srv  # noqa: E402

ALPHA = 'abcאבג \n😀'


def rand_op(units, rnd):
    n = len(units); b = srv.Builder(); i = 0
    while i < n:
        r = rnd.random(); k = rnd.randint(1, max(1, min(4, n - i)))
        if r < 0.5: b.retain(k); i += k
        elif r < 0.75: b.delete(k); i += k
        else: b.insert(''.join(rnd.choice('xyzשל😀') for _ in range(rnd.randint(1, 3))))
    if rnd.random() < 0.3: b.insert('Q')
    return b.ops


def main(count=4000):
    rnd = random.Random(2981)
    cases, py = [], []
    for _ in range(count):
        text = ''.join(rnd.choice(ALPHA) for _ in range(rnd.randint(0, 14)))
        u = srv.to_units(text)
        a, b = rand_op(u, rnd), rand_op(u, rnd)
        ap, bp = srv.transform(a, b)
        x = srv.from_units(srv.apply_op(srv.apply_op(u, a), bp)); y = srv.from_units(srv.apply_op(srv.apply_op(u, b), ap))
        cases.append({'text': text, 'a': a, 'b': b}); py.append({'ap': ap, 'bp': bp, 'x': x, 'y': y})
    with tempfile.TemporaryDirectory() as d:
        ci, co = os.path.join(d, 'in.json'), os.path.join(d, 'out.json')
        json.dump(cases, open(ci, 'w', encoding='utf-8'), ensure_ascii=False)
        subprocess.run(['node', os.path.join(here, 'ot_run.js'), ci, co], check=True)
        js = json.load(open(co, encoding='utf-8'))
    bad = 0
    for c, p, j in zip(cases, py, js):
        same = 'error' not in j and j['ap'] == p['ap'] and j['bp'] == p['bp'] and j['x'] == p['x'] and j['y'] == p['y'] and p['x'] == p['y']
        if not same:
            bad += 1
            if bad <= 2: print('MISMATCH', json.dumps(c, ensure_ascii=False), '\n  py:', p, '\n  js:', j)
    print(f'live editing: {count - bad}/{count} identical')
    return bad


if __name__ == '__main__':
    sys.exit(1 if main(int(sys.argv[1]) if len(sys.argv) > 1 else 4000) else 0)
