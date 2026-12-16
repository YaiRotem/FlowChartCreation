"""The charts folder and the owner's library: file format, changes made outside the app, safe names and paths, migration,
owner and guests, network on and off, conflicts, crashes.   python tests/storage_test.py   (starts its own servers)
Prints the failed checks and the total only."""
import http.client, json, os, shutil, subprocess, sys, threading, time
from pathlib import Path
from urllib.parse import quote
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
sys.path.insert(0, str(C.DIST)); sys.dont_write_bytecode = True
import chart_store as cs

CK = C.Checks()


def ok(cond, msg):
    CK.n += 1
    if not cond:
        print('FAIL ' + str(msg)[:1500]); CK.fails.append(msg)


class Api:
    prog = None

    def __init__(self, name, data=None, *flags, port=None):
        self.T = Path(C.temp_dir(name)) if data is None else Path(data).parent
        self.D = self.T / 'data' if data is None else Path(data)
        self.start(*flags, port=port)

    def start(self, *flags, port=None):
        self.port = port or C.free_port()
        self.log = str(self.T / f'server-{self.port}.log')
        self.p = subprocess.Popen([C.PY, *(self.prog or ['server.py']), '--port', str(self.port), '--data', str(self.D), *flags], cwd=C.DIST, stdout=open(self.log, 'w'), stderr=subprocess.STDOUT)
        C.atexit.register(lambda p=self.p: p.poll() is None and p.kill())
        for _ in range(100):
            try: self.req('GET', '/api/health'); return
            except OSError: time.sleep(0.1)
        raise SystemExit('server did not start: ' + open(self.log).read()[-2000:])

    def req(self, m, path, body=None, guest=False, host=None, headers=None, ip='127.0.0.1', raw=False):
        h = {'Host': host or f'localhost:{self.port}', 'Content-Type': 'application/json'}
        h['Origin'] = 'http://' + h['Host']
        if guest: h['X-Forwarded-For'] = '10.1.2.3'
        h.update(headers or {}); h = {k: v for k, v in h.items() if v is not None}
        c = http.client.HTTPConnection(ip, self.port, timeout=30)
        c.request(m, path, json.dumps(body).encode() if body is not None else None, h)
        r = c.getresponse(); b = r.read(); c.close()
        return r.status, (b if raw else json.loads(b) if b else None)

    def put(self, i, src='a\nb', rev=None, **kw):
        return self.req('PUT', f'/api/library/charts/{i}', {'base_rev': rev, 'mode': 'simple', 'src': src, **kw})

    def lib(self): return self.req('GET', '/api/library')[1]
    def charts(self): return {c['id']: c for c in self.lib()['charts']}
    def stop(self):
        self.req('POST', '/api/quit', {}); self.p.wait(15)

    def wait(self, fn, sec=4):
        end = time.time() + sec; r = None
        while time.time() < end:
            r = fn()
            if r: return r
            time.sleep(0.15)
        return r


def doc(**k):
    return {**cs.clean_doc({'mode': 'simple', 'src': 'a'}), 'id': 'd-1', 'name': 'N', **k}


def round_trip():
    texts = ['', '\n', '\n\n', 'a', 'a\n', '\na\n\n', 'קבלת הזמנה\nאושר?\n  כן: שלח\n  לא: סוף', ' lead', '-' * 40, 'x\n' + '-' * 12 + '\ny', 'name: x\nshared: yes\n' + '-' * 10, '{"a":1}', 'tab\t \u2028 \x0b\x0c\x85 z', '😀\u200f\u202bא', '=' * 12 + ' sub-flow', '\ufeffx']
    for t in texts:
        for extra in ([], ['team: גביש', 'just a line']):
            d = doc(src=t); p = cs.parse_file(cs.to_file(d, True, extra))
            ok(len(p) == 1 and p[0]['doc']['src'] == t and p[0]['shared'] is True and p[0]['extra'] == extra and p[0]['doc']['id'] == 'd-1', f'round trip {t!r} {p}')
            ok(cs.to_file(d, True, extra).startswith(b'name:'), f'readable format used for {t!r}')
    full = doc(name='הזמנות: "2026" / א', src='x', dir='RL', textDir='rtl', theme='forest', bg='light', showNotes=False, sectionText='left', depthLimit=9, author='דנה',
               colors={'step': {'fill': '#aabbcc'}})
    b = cs.to_file(full, False); p = cs.parse_file(b)[0]
    ok(cs.same_content(p['doc'], full) and not p['shared'] and b.startswith(b'name:'), f'all fields {b.decode()}')
    for k in ('direction: right to left', 'text direction: rtl', 'theme:     forest', 'background: light', 'show notes: no', 'section text: left', 'depth limit: 9', 'shared:    no'):
        ok(k in b.decode(), f'header line {k}')
    for k in ('type', 'theme', 'background', 'show notes', 'section text', 'depth limit', 'author', 'colors', 'text direction'):
        ok('\n' + k + ':' not in cs.to_file(doc(), False).decode(), f'default {k} is not written')
    m = doc(mode='mermaid', src=None, code='flowchart LR\n A-->B\n'); p = cs.parse_file(cs.to_file(m, False))[0]
    ok(p['doc']['mode'] == 'mermaid' and p['doc']['code'] == m['code'] and p['doc']['src'] is None, 'Mermaid chart')
    s = doc(src='a\n' + cs.SUB_LINE + '\nb'); b = cs.to_file(s, True)
    ok(b.startswith(b'{') and cs.parse_file(b)[0]['doc']['src'] == s['src'] and cs.parse_file(b)[0]['shared'], 'text with a sub-flow line → old JSON format')
    base = cs.to_file(doc(src='א\nב\n'), True)
    for name, v in {'CRLF': base.replace(b'\n', b'\r\n'), 'BOM': b'\xef\xbb\xbf' + base, 'both': b'\xef\xbb\xbf' + base.replace(b'\n', b'\r\n'), 'UTF-16': base.decode().encode('utf-16')}.items():
        p = cs.parse_file(v)[0]; ok(p['doc']['src'] == 'א\nב\n' and p['doc']['name'] == 'N' and p['shared'], f'reader accepts {name}')
    p = cs.parse_file('SHARED : YES\nColour: x\n Name:  abc \nDIRECTION: LR\n------------\nt'.encode(), 'stem')[0]
    ok(p['doc']['name'] == 'abc' and p['shared'] and p['doc']['dir'] == 'LR' and p['extra'] == ['Colour: x'] and p['doc']['src'] == 't' and p['doc']['id'] is None, 'any case, any order, unknown key kept')
    ok(cs.parse_file(b'shared: yes\nshared: no\n----------\nt', 's')[0]['shared'] is False and cs.parse_file(b'shared: maybe\n----------\nt', 's')[0]['shared'] is False, 'doubt about shared → Local')
    ok(cs.parse_file(b'----------\nt', 'My file')[0]['doc']['name'] == 'My file', 'missing name → file name')
    two = (base.decode() + cs.SUB_LINE + '\n' + cs.to_file(doc(id='d-2', name='Sub', src='s1\n'), False).decode() + '=' * 10 + 'Sub-Flow' + '=' * 14 + '\n' + cs.to_file(doc(id='d-3', name='S3', src=''), False).decode()).encode()
    for v in (two, two.replace(b'\n', b'\r\n')):
        p = cs.parse_file(v); ok([(x['doc']['id'], x['doc']['src']) for x in p] == [('d-1', 'א\nב\n'), ('d-2', 's1\n'), ('d-3', '')], f'bundled sub-flows {p}')
    old = json.dumps({'app': 'FlowChartCreation', 'format': 2, 'doc': {'id': 'd-9', 'name': 'ישן', 'mode': 'simple', 'src': 'x', 'code': 'flowchart TD'}, 'subflows': [{'id': 'd-8', 'name': 'B', 'mode': 'mermaid', 'code': 'graph TD'}]}).encode()
    p = cs.parse_file(old); ok([x['doc']['id'] for x in p] == ['d-9', 'd-8'] and not p[0]['shared'] and p[0]['doc']['name'] == 'ישן', 'old JSON with sub-flows')
    ok(cs.parse_file(b'{"version":1,"name":"v1","code":"graph TD"}')[0]['doc']['code'] == 'graph TD', 'old v1 JSON')
    for v, code in ((b'', 'empty'), (b' \r\n', 'empty'), (b'\x00' * 50, 'empty'), ('שלום'.encode('cp1255') + b'\n----------\nx', 'encoding'), (b'just text', 'format'), (b'hello\n----------\nx', 'format'), (b'{"a":', 'format'),
                    (b'{"kind":"library","docs":[]}', 'backup'), (b'[1]', 'format'), (b'{"doc":{"name":"x"}}', 'format')):
        try: cs.parse_file(v); ok(False, f'{v[:20]} must be refused')
        except cs.FormatError as e: ok(e.code == code and (code != 'empty' or str(e) == 'This file is empty (0 KB) – nothing was saved in it'), f'{v[:20]} → {e.code} {e}')


def names():
    for bad, good in {'a<b>:"c/d\\e|f?*': 'a-b---c-d-e-f--', 'CON': 'CON_', 'nul.txt': 'nul_.txt', 'LPT1': 'LPT1_', 'x. . ': 'x', '  ..': 'Untitled', '_app': 'app', '.hidden': 'hidden', 'a\nb': 'a b', '\u202egnp.exe': 'gnp.exe', '': 'Untitled'}.items():
        ok(cs.safe_name(bad) == good, f'safe name {bad!r} → {cs.safe_name(bad)!r}')
    ok(len(cs.safe_name('א' * 300)) == 80 and len(cs.safe_name('😀' * 80).encode()) <= 200, 'long names are cut')
    A = Api('names')
    for i, n in enumerate(['Same', 'same', 'SAME', 'CON', '_app', '..', 'a/b', '../../evil', 'x' * 200, 'נ' * 80, 'end.']):
        s, c = A.put(f'n-{i}', f'text {i}', name=n); ok(s == 200 and c['src'] == f'text {i}', f'chart called {n!r}: {s}')
    files = sorted(p.name for p in A.D.glob('*.flowchart'))
    ok(len(files) == 11 and len({f.lower() for f in files}) == 11 and 'same (2).flowchart' in files and 'SAME (3).flowchart' in files, f'unique file names {files}')
    ok(A.charts()['n-7']['name'] == '../../evil', 'the header keeps the real name')
    ok(not list(A.T.glob('*evil*')) and not list(A.T.parent.glob('*evil*')), 'nothing written outside')
    for f in ['..', '../x', 'a/../../x', '/etc', 'C:/x', 'C:\\x', '\\\\srv\\x', 'a\\b', 'a//b', '.', 'a/./b', 'a/ /b', '1/2/3/4/5/6/7', 5, 'a\x00b']:
        s1, _ = A.put('n-f', 'x', name='F', folder=f) if isinstance(f, str) else (400, 0)
        s2, _ = A.req('POST', '/api/library/folders', {'path': f}); s3, _ = A.req('POST', '/api/library/charts/n-0/move', {'folder': f})
        s4, _ = A.req('POST', '/api/library/folders/delete', {'path': f}); s5, _ = A.req('POST', '/api/library/folders/rename', {'from': f, 'to': 'x'})
        ok((s1, s2, s3, s4, s5) == (400,) * 5, f'folder {f!r} refused {(s1, s2, s3, s4, s5)}')
    for i in ['..', '..%2f..%2fx', 'A', 'a.b', 'a%00']:
        ok(A.req('PUT', '/api/library/charts/' + i, {'base_rev': None, 'src': 'x'})[0] in (400, 404), f'id {i} refused')
    s, j = A.req('POST', '/api/library/folders', {'path': '_app/_deleted/CON'}); ok(s == 200 and j['path'] == 'app/deleted/CON_', f'reserved folder names changed {j}')
    ok('n-f' not in A.charts(), 'a refused folder stores nothing')
    if hasattr(os, 'symlink') and os.name != 'nt':
        out = A.T / 'outside'; out.mkdir(); (out / 'secret.flowchart').write_bytes(cs.to_file(doc(id='d-secret', src='secret'), True))
        os.symlink(out, A.D / 'link'); os.symlink(out / 'secret.flowchart', A.D / 'l.flowchart')
        A.wait(lambda: len(A.lib()['problems']) >= 2)
        ok('d-secret' not in A.charts() and 'link' not in A.lib()['folders'], 'links are not followed')
        ok(A.put('n-g', 'x', name='G', folder='link')[0] == 400 and len(list(out.iterdir())) == 1, 'nothing is written through a link')
    ok(A.req('POST', '/api/library/folders/delete', {'path': 'APP'})[0] == 200 and not (A.D / 'app').exists(), 'folder found ignoring case')
    A.stop()


def library():
    A = Api('lib')
    s, c = A.put('d-1', 'Start\nOK?\n  Yes: → Nowhere', name='Broken', folder='א/B', author='Dana'); ok(s == 200 and c['rev'] == 1 and c['folder'] == 'א/B' and not c['shared'], 'a text with mistakes is stored')
    ok((A.D / 'א' / 'B' / 'Broken.flowchart').is_file(), 'the file is in its folder')
    s, c = A.put('d-1', 'new', 1, author='Dana'); ok(s == 200 and c['rev'] == 2 and c['name'] == 'Broken' and c['folder'] == 'א/B', 'save; missing fields stay')
    s, c = A.put('d-1', 'new', 2); ok(c['rev'] == 2, 'nothing new → same rev')
    for r in (1, None, 99):
        s, j = A.put('d-1', 'other', r); ok(s == 409 and j['current']['src'] == 'new' and j['current']['rev'] == 2, f'old base_rev {r} → conflict')
    s, j = A.put('d-1', 'x' * 200_001, 2); ok(s == 413, 'too long has its own answer')
    s, c = A.put('d-big', 'ש' * 200_000, None, name='Big', code='y' * 300_000); ok(s == 200, f'200,000 Hebrew letters {s}')
    s, c = A.put('d-sur', 'a\ud83d b\r\nc\rd', None, name='S\u0007ur'); ok(s == 200 and c['src'] == 'a\ufffd b\nc\nd' and c['name'] == 'S ur', f'half an emoji and other line ends {c}')
    s, c = A.put('d-1', 'new', 2, name='Renamed'); ok(s == 200 and (A.D / 'א/B/Renamed.flowchart').is_file() and not (A.D / 'א/B/Broken.flowchart').exists(), 'rename renames the file')
    seq = A.lib()['seq']; j = A.req('GET', f'/api/library/changes?since={seq}')[1]; ok(j['changed'] == [] and j['removed'] == [] and 'full' not in j, 'no changes')
    s, c = A.req('POST', '/api/library/charts/d-1/move', {'folder': 'New/Deep'}); ok(s == 200 and c['folder'] == 'New/Deep' and c['rev'] == 3, 'move')
    s, c = A.put('d-1', 'late save', 3, folder='א/B'); ok(s == 200 and c['folder'] == 'New/Deep', 'a save under way does not move it back')
    j = A.req('GET', f'/api/library/changes?since={seq}')[1]; ok([x['id'] for x in j['changed']] == ['d-1'], 'changes since')
    s, j = A.req('POST', '/api/library/folders/rename', {'from': 'New', 'to': 'Old/New'}); ok(s == 200 and A.charts()['d-1']['folder'] == 'Old/New/Deep', f'folder renamed and moved {j}')
    ok(A.req('POST', '/api/library/folders/rename', {'from': 'Old', 'to': 'Old/x'})[0] == 400, 'not into itself')
    ok(A.req('POST', '/api/library/folders/rename', {'from': 'Old', 'to': 'א'})[0] == 400, 'not over another folder')
    ok(A.req('POST', '/api/library/folders/rename', {'from': 'Old', 'to': 'OLD'})[0] == 200 and 'OLD/New/Deep' in A.lib()['folders'], 'only the case changed')
    A.put('p', 'Start\nsub: @Kid', None, name='Parent'); A.put('k', 'x', None, name='Kid', folder='Kids')
    A.put('p', 'Start\nsub: @Kid\nend: z', 1)
    s, j = A.req('DELETE', '/api/library/charts/k'); ok(s == 409 and j['used_by'] == [{'id': 'p', 'name': 'Parent'}], 'a used sub-flow is not deleted')
    (A.D / 'Kids' / 'notes.txt').write_text('mine')
    s, j = A.req('POST', '/api/library/folders/delete', {'path': 'Kids'}); ok(s == 409 and (A.D / 'Kids/Kid.flowchart').exists(), 'nor with its folder')
    s, j = A.req('POST', '/api/library/charts/p/shared', {'shared': True}); ok({c['id'] for c in j['changed']} == {'p', 'k'} and all(c['shared'] for c in j['changed']), 'sharing shares the sub-flows')
    s, j = A.req('POST', '/api/library/charts/k/shared', {'shared': False}); ok(s == 409 and 'Parent' in j['error'], 'Local refused while a shared chart uses it')
    ok(A.req('POST', '/api/library/charts/p/shared', {'shared': False})[0] == 200 and A.req('DELETE', '/api/library/charts/p')[0] == 200, 'make Local, delete')
    s, j = A.req('POST', '/api/library/folders/delete', {'path': 'Kids'}); ok(s == 200 and j['removed'] == ['k'] and (A.D / '_deleted/Kids/notes.txt').read_text() == 'mine' and (A.D / '_deleted/Kids/Kid.flowchart').exists(), 'folder to _deleted with everything in it')
    for i in range(3):
        A.put(f'r{i}', f'v{i}', None, name='Again', folder='Z'); A.req('DELETE', f'/api/library/charts/r{i}')
    ok(len(list((A.D / '_deleted/Z').glob('Again*.flowchart'))) == 3, 'deleted charts never replace each other')
    ok(A.req('PUT', '/api/library/settings', {'settings': {'א': [1]}})[0] == 200 and A.lib()['settings'] == {'א': [1]}, 'settings')
    # versions: one for the same person's work
    A.put('v', 't0', None, name='V', author='Dana')
    for i in range(1, 6): A.put('v', f't{i}', i, author='Dana')
    it = A.req('GET', '/api/library/charts/v/versions')[1]['items']; ok([x['rev'] for x in it] == [6] and it[0]['by'] == 'Dana', f'autosaves are one version {it}')
    A.put('v', 'by Eli', 6, author='Eli'); it = A.req('GET', '/api/library/charts/v/versions')[1]['items']; ok([x['rev'] for x in it] == [7, 6], 'another person → new version')
    s, v = A.req('GET', '/api/library/charts/v/versions/6'); ok(v['src'] == 't5', 'read a version')
    A.put('v', v['src'], 7, author='Eli'); it = A.req('GET', '/api/library/charts/v/versions')[1]['items']; ok([x['rev'] for x in it] == [8, 7, 6], 'the state before a restore is kept')
    au = [json.loads(x) for x in (A.D / '_history/audit/v.jsonl').read_text(encoding='utf-8').splitlines()]; ok([a['rev'] for a in au] == [6, 7, 8] and au[0]['action'] == 'create', f'audit goes along {[(a["rev"], a["action"]) for a in au]}')
    # import
    lib = [{'id': 'i1', 'name': 'One', 'mode': 'simple', 'src': 'one', 'folder': 'Imp', 'shared': True}, {'id': 'v', 'name': 'V', 'mode': 'simple', 'src': 'different'}, {'id': 'd-big', 'name': 'Big', 'mode': 'simple', 'src': 'ש' * 200_000},
           {'id': 'i2', 'name': 'Uses V', 'mode': 'simple', 'src': 'sub: @V', 'subLinks': {'v': {'id': 'v', 'rev': 1}}}, {'name': 'No id', 'code': 'graph TD'}, 'junk', {'id': 'i3', 'folder': '../x', 'src': 'q', 'mode': 'simple'}]
    s, j = A.req('POST', '/api/library/import', {'docs': lib}); ok(s == 200 and (j['added'], j['skipped'], len(j['failed'])) == (5, 1, 1), f'import {j}')
    ch = A.charts(); copy = next(c for c in ch.values() if c['src'] == 'different')
    ok(ch['v']['src'] == 't5' and copy['id'] != 'v' and copy['name'] == 'V (copy)' and ch['i1']['shared'] and ch['i1']['folder'] == 'Imp' and not copy['shared'] and ch['i3']['folder'] == '', 'nothing is overwritten; same id → copy')
    ok(ch['i2']['subLinks']['v']['id'] == copy['id'], 'links follow the copy')
    s, j = A.req('POST', '/api/library/import', {'docs': lib}); ok((j['added'], j['skipped']) == (0, 6), f'the same backup again adds nothing {j}')
    # restart
    before = A.charts(); seq = A.lib()['seq']; A.stop(); ok(A.p.returncode == 0, 'quit')
    A.start(); after = A.charts(); ok(after == before, f'the same after a restart {[k for k in before if before[k] != after.get(k)]}')
    j = A.req('GET', f'/api/library/changes?since={seq}')[1]; ok(j.get('full') and len(j['changed']) == len(before), 'changes after a restart: everything')
    it2 = A.req('GET', '/api/library/charts/v/versions')[1]['items']; ok(len(it2) == 3, 'no new versions by a restart')
    A.stop(); shutil.rmtree(A.D / '_app'); A.start(); again = A.charts()
    ok({k: (c['src'], c['name'], c['rev'], c['folder'], c['shared'], c['subLinks']) for k, c in again.items()} == {k: (c['src'], c['name'], c['rev'], c['folder'], c['shared'], c['subLinks']) for k, c in before.items()}, f'without _app every chart is rebuilt {[(c, again.get(k)) for k, c in before.items() if len(c["src"] or "") < 99 and any(c[x] != again.get(k, {}).get(x) for x in ("src", "name", "rev", "folder", "shared", "subLinks"))]}')
    A.stop(); shutil.rmtree(A.D / '_app'); shutil.rmtree(A.D / '_history'); A.start(); again = A.charts()
    ok({k: (c['src'], c['name']) for k, c in again.items()} == {k: (c['src'], c['name']) for k, c in before.items()} and all(c['code'] for c in again.values() if c['src']), 'nor without _history')
    A.stop()


def outside():
    A = Api('outside'); D = A.D; A.put('a', 'one', None, name='A', folder='F'); A.put('b', 'two', None, name='B')
    fa = D / 'F/A.flowchart'; raw = fa.read_text(encoding='utf-8')
    fa.write_bytes(b'\xef\xbb\xbf' + raw.replace('one', 'one\nשתיים').replace('\n', '\r\n').encode()); t = time.time()
    c = A.wait(lambda: (x := A.charts()['a'])['src'] != 'one' and x); ok(c and c['src'] == 'one\nשתיים' and c['rev'] == 2 and 'שתיים' in c['code'] and time.time() - t < 2.5, f'edit in Notepad (BOM, CRLF) after {time.time() - t:.1f} s')
    au = (D / '_history/audit/a.jsonl').read_text(encoding='utf-8'); ok('edited outside the app' in au, 'audit: edited outside the app')
    s, j = A.put('a', 'mine', 1); ok(s == 409 and j['current']['src'] == 'one\nשתיים', 'a save over an outside edit is a conflict')
    fa.write_text(fa.read_text(encoding='utf-8-sig').replace('שתיים', 'three'), encoding='utf-8'); s, j = A.put('a', 'mine', 2); ok(s == 409 and 'three' in j['current']['src'], 'also right after the edit')
    (D / 'G').mkdir(); os.rename(fa, D / 'G/A.flowchart'); c = A.wait(lambda: (x := A.charts()).get('a', {}).get('folder') == 'G' and x['a']); ok(c and c['rev'] == 3 and len(A.charts()) == 2, 'moved in Explorer → same chart')
    s, c = A.put('a', 'after move', 3); ok(s == 200 and (D / 'G/A.flowchart').exists() and not fa.exists(), 'saved at the new place')
    os.rename(D / 'G/A.flowchart', D / 'G/חדש.flowchart'); s, j = A.put('a', 'quick', 4); ok(s in (200, 409) and len(list(D.rglob('*.flowchart'))) == 2, f'saved right after a rename: no second file {s}')
    c = A.wait(lambda: (x := A.charts()).get('a', {}).get('name') == 'חדש' and x['a']); ok(c and 'חדש' in (D / 'G/חדש.flowchart').read_text(encoding='utf-8'), f'renamed file → new name {A.charts().get("a")}')
    shutil.copy2(D / 'B.flowchart', D / 'B - Copy.flowchart'); ch = A.wait(lambda: len(x := A.charts()) == 3 and x); cp = next((x for x in (ch or {}).values() if x['name'] == 'B - Copy'), None)
    ok(cp and cp['id'] != 'b' and ch['b']['name'] == 'B' and cp['src'] == 'two' and ('id:        ' + cp['id']) in (D / 'B - Copy.flowchart').read_text(encoding='utf-8'), f'copied → a chart of its own {ch}')
    os.unlink(D / 'B - Copy.flowchart'); seq = A.lib()['seq']; ok(A.wait(lambda: len(A.charts()) == 2), 'deleted outside → gone')
    ok(cp and cp['id'] in A.req('GET', f'/api/library/changes?since={seq - 2}')[1]['removed'], 'and listed as removed')
    # two files swapped
    fb, fg = D / 'B.flowchart', D / 'G/חדש.flowchart'; b1, b2 = fb.read_bytes(), fg.read_bytes(); fb.write_bytes(b2); fg.write_bytes(b1)
    ok(A.wait(lambda: A.charts()['b']['folder'] == 'G' and A.charts()['a']['folder'] == ''), 'two files swapped → the charts are swapped'); ok({c['src'] for c in A.charts().values()} == {'two', cs.parse_file(b2)[0]['doc']['src']}, 'both texts still there')
    # new by hand
    (D / 'H').mkdir(); (D / 'H/By hand.flowchart').write_text('direction: left to right\nowner of this: me\n----------\nשלב א\nשלב ב\n', encoding='utf-8')
    c = A.wait(lambda: next((x for x in A.charts().values() if x['name'] == 'By hand'), None)); ok(c and c['dir'] == 'LR' and c['src'] == 'שלב א\nשלב ב' and c['code'] and not c['shared'], f'a file made by hand {c}')
    txt = (D / 'H/By hand.flowchart').read_text(encoding='utf-8'); ok(c and c['id'] in txt and 'owner of this: me' in txt, 'got an id; unknown line kept')
    # damaged, empty, half-written
    for name, data in (('empty', b''), ('ansi', 'שלום'.encode('cp1255') + b'\n----------\nx'), ('junk', b'{"doc":')): (D / f'{name}.flowchart').write_bytes(data)
    pr = A.wait(lambda: len(p := A.lib()['problems']) == 3 and p, 6); ok(pr and {p['path']: p['code'] for p in pr} == {'empty.flowchart': 'empty', 'ansi.flowchart': 'encoding', 'junk.flowchart': 'format'}, f'problems reported {pr}')
    ok((D / 'junk.flowchart').read_bytes() == b'{"doc":' and (D / 'empty.flowchart').read_bytes() == b'', 'and the files are not touched')
    cur = A.charts()['b']; p = D / 'G/חדש.flowchart'; good = p.read_bytes(); p.write_bytes(b''); time.sleep(0.4); ok('b' in A.charts(), 'a half-written file is not damaged yet')
    p.write_bytes(good.replace(b'two', b'two2')); ok(A.wait(lambda: A.charts().get('b', {}).get('src') == 'two2'), 'then it is complete')
    p.write_bytes(b'ruined'); A.wait(lambda: 'b' not in A.charts(), 6); s, c = A.put('b', 'still typing', A.charts().get('b', cur)['rev'] + 1, name='B')
    ok(s == 200 and p.read_bytes() == b'ruined' and c['src'] == 'still typing' and c['rev'] > cur['rev'], f'a file that cannot be read is never overwritten: the chart goes on in a new file {s}')
    p.write_bytes(good); ch = A.wait(lambda: len([x for x in A.charts().values() if x['src'] == 'two']) == 1 and A.charts()); ok(ch and ch['b']['src'] == 'still typing', 'the repaired file comes back as a copy')
    p = D / 'B.flowchart'; a0 = A.charts()['a']; p.write_bytes(b'\x00' * 10); s, j = A.put('a', 'now', a0['rev']); ok(p.read_bytes() == b'\x00' * 10 and (s == 409 or j.get('src') == 'now'), f'nor when the save comes at the same moment {s}')
    # a bundled file and the old format
    two = cs.to_file(doc(id='m-1', name='Main', src='x\nsub: @Part'), False) + (cs.SUB_LINE + '\n').encode() + cs.to_file(doc(id='m-2', name='Part', src='p1'), False)
    (D / 'H/Main.flowchart').write_bytes(two); ch = A.wait(lambda: 'm-2' in (x := A.charts()) and 'm-1' in x and x)
    ok(ch and ch['m-2']['src'] == 'p1' and ch['m-1']['src'] == 'x\nsub: @Part' and (D / 'H/Part.flowchart').is_file() and ch['m-1']['subLinks']['part']['id'] == 'm-2', 'bundled sub-flows become charts')
    ok(b'sub-flow ==' not in (D / 'H/Main.flowchart').read_bytes(), 'and leave the file')
    (D / 'old.flowchart').write_text(json.dumps({'format': 2, 'doc': {'id': 'o-1', 'name': 'ישן', 'mode': 'simple', 'src': 'x', 'dir': 'TD'}}), encoding='utf-8'); ok(A.wait(lambda: A.charts().get('o-1', {}).get('code')), 'old JSON file'); s, c = A.put('o-1', 'y', 1); ok(s == 200 and any(f.read_bytes().startswith(b'name:') and 'id:        o-1' in f.read_text(encoding='utf-8') for f in D.glob('*.flowchart')), 'is written in the new format')
    # while the server is off
    n = len(A.charts()); A.stop(); f = next(x for x in D.rglob('Main.flowchart')); f.write_text(f.read_text(encoding='utf-8').replace('x\nsub', 'off\nsub'), encoding='utf-8'); os.rename(f, D / 'Main.flowchart'); (D / 'H/Part.flowchart').unlink()
    A.start(); ch = A.charts(); ok(len(ch) == n - 1 and ch['m-1']['src'].startswith('off') and ch['m-1']['rev'] == 2 and ch['m-1']['folder'] == '' and 'm-2' not in ch, f'changes while the server was off {ch.get("m-1")}')
    shutil.move(str(D), str(D) + '-away'); time.sleep(2.2); r = A.req('GET', '/api/library')[1]; ok(len(r['charts']) == n - 1 and r['problems'], 'the folder is away for a moment: nothing is deleted')
    shutil.move(str(D) + '-away', str(D)); ok(A.wait(lambda: not any(p['path'] == '' for p in A.lib()['problems'])) and len(A.charts()) == n - 1, 'and back')
    # outside edit of a shared chart during a live session
    A.put('live', 'one\ntwo', None, name='Live'); A.req('POST', '/api/library/charts/live/shared', {'shared': True}); s, j = A.req('POST', '/api/live/live/join', {'name': 'G'}, guest=True); cid = j['cid']
    A.req('POST', '/api/live/live/op', {'cid': cid, 'rev': 0, 'op': [7, '!'], 'seq': 1}, guest=True); f = D / 'Live.flowchart'; f.write_text(f.read_text(encoding='utf-8').replace('one', 'zero\none'), encoding='utf-8')
    ok(A.wait(lambda: A.charts()['live']['src'] == 'zero\none\ntwo!', 5), f'outside edit and live typing both kept {A.charts()["live"]["src"]!r}')
    A.stop()


def migration():
    T = Path(C.temp_dir('mig')); S = T / 'shared_diagrams'; (S / '_versions/h-1').mkdir(parents=True); (S / '_audit').mkdir(); (S / '_deleted').mkdir()
    def old(i, **k): return {'id': i, 'name': 'קליטה', 'code': 'flowchart TD\n a-->b', 'src': 'a\nb', 'mode': 'simple', 'dir': 'RL', 'theme': 'dark', 'bg': 'dark', 'author': 'Dana', 'owner': 'human:Dana', 'rev': 4, 'created': 1.7e9, 'updated': 1.75e9, 'subLinks': {}, **k}
    (S / 'h-1.json').write_text(json.dumps(old('h-1')), encoding='utf-8'); (S / 'a-1.json').write_text(json.dumps(old('a-1', owner='agent:Bot', subLinks={'x': {'id': 'h-1', 'rev': 2}})), encoding='utf-8')
    (S / 'bad.json').write_text('{"id":"bad"', encoding='utf-8'); (S / 'bad2.json').write_text('', encoding='utf-8'); (S / 'bad2.json.bak').write_text(json.dumps(old('bad2', name='From bak')), encoding='utf-8'); (S / 'h-1.json.bak').write_text('{}')
    (S / '_versions/h-1/4.json').write_text(json.dumps(old('h-1'))); (S / '_versions/h-1/3.json').write_text(json.dumps(old('h-1', rev=3, src='older'))); (S / '_audit/h-1.jsonl').write_text(json.dumps({'time': 1, 'rev': 4, 'actor': {'type': 'agent', 'name': 'Bot'}, 'action': 'update'}) + '\n')
    (S / '_agents.json').write_text(json.dumps({'agents': {'Bot': {'key_sha256': 'x', 'extended': ['h-1']}}})); snap = {p: p.read_bytes() for p in S.rglob('*') if p.is_file()}
    ok('Bot' in C.cli(str(T / 'data'), 'list'), 'agents come along (command line first)'); ok('may now change' in C.cli(str(T / 'data'), 'grant', 'Bot', 'a-1'), 'grant before the first start')
    A = Api('mig', T / 'data'); ch = A.charts(); ok(set(ch) == {'h-1', 'a-1', 'bad2'} and all(c['shared'] for c in ch.values()) and ch['h-1']['rev'] == 4 and ch['h-1']['updated'] == 1.75e12 and ch['h-1']['created'] == 1.7e12, f'migrated {ch}')
    ok({p['path'] for p in A.lib()['problems']} == {'shared_diagrams/bad.json', 'shared_diagrams/bad2.json'}, f'damaged ones reported {A.lib()["problems"]}')
    ok([v['rev'] for v in A.req('GET', '/api/library/charts/h-1/versions')[1]['items']] == [4, 3] and A.req('GET', '/api/diagrams/h-1/versions/3', guest=True)[1]['src'] == 'older', 'versions'); ok(len(A.req('GET', '/api/audit?agent=Bot')[1]['entries']) == 1, 'audit')
    ok(ch['a-1']['subLinks'] == {'x': {'id': 'h-1', 'rev': 2}} and A.req('GET', '/api/diagrams/a-1')[1]['owner'] == 'agent:Bot', 'owner and links')
    ok(len({p.name for p in A.D.glob('*.flowchart')}) == 3, 'same names get their own files'); A.put('h-1', 'changed', 4); A.req('DELETE', '/api/library/charts/a-1'); C.cli(str(A.D), 'remove', 'Bot'); A.stop()
    A.start(); ch = A.charts(); ok(set(ch) == {'h-1', 'bad2'} and ch['h-1']['src'] == 'changed', 'only once: deleted stays deleted, changes stay'); ok('Bot' not in C.cli(str(A.D), 'list'), 'a removed agent stays removed'); A.stop()
    shutil.rmtree(A.D / '_app'); A.start(); ok(set(A.charts()) == {'h-1', 'bad2'}, 'also without _app'); A.stop()
    ok({p: p.read_bytes() for p in S.rglob('*') if p.is_file()} == snap, 'the old folder is untouched')
    A = Api('mig2', S); ok(set(A.charts()) == {'h-1', 'a-1', 'bad2'} and all(p.read_bytes() == b for p, b in snap.items() if p.suffix == '.json' and p.parent == S), '--data on the old folder itself'); A.stop()


def guests():
    A = Api('guest'); D = A.D; K = C.agent_key(str(D), 'Bot', '--extended', 'all'); SEC = 'TopSecret'
    A.put('loc', f'{SEC} text\nsub: @Open', None, name=SEC + ' plan', folder=SEC + ' folder', author='Dana'); A.put('open', 'o1', None, name='Open', folder=SEC + ' folder')
    A.put('loc', f'{SEC} text\nsub: @Open\nx', 1, author='Dana')
    A.put('was', SEC + ' draft', None, name='Was', author='Dana'); A.req('GET', '/api/library/charts/was/versions/1'); A.put('was', 'clean', 1, author='Dana')
    for i in ('open', 'was'): ok(A.req('POST', f'/api/library/charts/{i}/shared', {'shared': True})[0] == 200, 'share ' + i)
    A.put('was', 'clean 2', 2, author='Dana'); A.put('now', 'public', None, name='Now'); A.req('POST', '/api/library/charts/now/shared', {'shared': True}); s, j = A.req('GET', '/api/diagrams/now', guest=True); ok(s == 200, 'guest reads a shared chart')
    A.put('now', 'public\nsub: @' + 'TopS', 1); A.req('POST', '/api/library/charts/now/shared', {'shared': False}); A.put('now', SEC + ' later', 2)
    # owner or guest?
    for kw, who in (({}, True), ({'host': f'127.0.0.1:{A.port}'}, True), ({'host': f'flowchartonlineviewer.localhost:{A.port}'}, True), ({'host': f'flowchartonlineviewer.local:{A.port}'}, False), ({'host': f'192.168.1.5:{A.port}'}, False),
                    *[({'headers': {h: 'x'}}, False) for h in ('X-Forwarded-For', 'Forwarded', 'X-Real-IP', 'Via', 'X-Forwarded-Host')]):
        s, j = A.req('GET', '/api/health', **kw); ok(s == 200 and j['owner'] is who and ('instance' in j) == who, f'owner {kw} → {j.get("owner")}'); ok(A.req('GET', '/api/library', **kw)[0] == (200 if who else 403), f'library {kw}')
    ok(A.req('GET', '/api/library', host='evil.com')[0] == 421, 'look-alike domain refused'); ok(A.req('PUT', '/api/library/settings', {'settings': {}}, headers={'Origin': 'http://evil.com'})[0] == 403 and A.req('POST', '/api/quit', {}, headers={'Origin': None})[0] == 403, 'writes need the right Origin')
    own = [('GET', '/api/library'), ('GET', '/api/library/changes?since=0'), ('GET', '/api/library/charts/loc/versions'), ('GET', '/api/library/charts/loc/versions/1'), ('GET', '/api/library/nothing'), ('GET', '/api/status'), ('PUT', '/api/library/charts/loc'), ('PUT', '/api/library/charts/zzz'),
           ('DELETE', '/api/library/charts/loc'), ('DELETE', '/api/library/charts/zzz'), ('POST', '/api/library/charts/loc/shared'), ('POST', '/api/library/charts/loc/move'), ('POST', '/api/library/folders'), ('POST', '/api/library/folders/rename'), ('POST', '/api/library/folders/delete'),
           ('PUT', '/api/library/settings'), ('POST', '/api/library/import'), ('POST', '/api/network'), ('POST', '/api/quit')]
    answers = {json.dumps(A.req(m, p, None if m in ('GET', 'DELETE') else {'on': True, 'shared': True}, guest=True)) for m, p in own}; ok(len(answers) == 1 and '403' in answers.pop(), 'owner-only: always the same 403')
    # a Local id must answer like an id that never existed
    init = {'name': 'G', 'init': {'text': 'evil', 'meta': {'name': 'X'}, 'code': 'graph TD'}}; pub = {'name': 'G', 'code': 'graph TD', 'src': 'evil', 'mode': 'simple', 'author': 'G', 'base_rev': None}; ag = {'Authorization': 'Bearer ' + K}
    probes = [('GET', '/api/diagrams/{}', None), ('GET', '/api/diagrams/{}/usedby', None), ('GET', '/api/diagrams/{}/audit', None), ('GET', '/api/diagrams/{}/versions/1', None), ('GET', '/api/diagrams/{}/versions/2', None), ('POST', '/api/diagrams/{}/restore', {'rev': 1, 'author': 'G'}), ('DELETE', '/api/diagrams/{}', None),
              ('POST', '/api/live/{}/join', {'name': 'G'}), ('GET', '/api/live/{}/poll?cid=x', None), ('POST', '/api/live/{}/op', {'cid': 'x'}), ('GET', '/api/agent/diagrams/{}', None), ('GET', '/api/agent/diagrams/{}/history', None), ('PUT', '/api/agent/diagrams/{}', {'base_rev': 1, 'text': 'x', 'reason': 'r'})]
    for m, p, b in probes:
        r = [A.req(m, p.format(i), b, guest=True, headers=ag if 'agent' in p else {}) for i in ('loc', 'now', 'never-1')]; ok(r[0] == r[1] == r[2], f'guest {m} {p}: {r}')
    s, j = A.req('DELETE', '/api/library/charts/open'); ok(s == 409, 'in use by a Local chart (owner)')
    A.put('del', 'x', None, name='Del'); A.req('DELETE', '/api/library/charts/del')
    r = [A.req(m, p, b, guest=True) for i in ('loc', 'now', 'del') for m, p, b in (('PUT', f'/api/diagrams/{i}', pub), ('PUT', f'/api/diagrams/{i}', {**pub, 'force': True}), ('POST', f'/api/live/{i}/join', init))]
    ok(r[0:3] == r[3:6] == r[6:9] and all(x[0] in (404, 409) for x in r), f'publish under a used id: Local and deleted answer alike {r[:3]}'); ch = A.charts(); ok(ch['loc']['src'].startswith(SEC) and ch['now']['src'] == SEC + ' later', 'Local charts unchanged')
    chk = [A.req('POST', '/api/check', {'src': f'a\nsub: @{n}', 'selfId': i}, guest=True)[1] for n, i in ((SEC + ' plan', 'loc'), ('No such', 'never-1'))]; ok(chk[0]['shared'] == chk[1]['shared'] == {} and [x['code'] for x in chk[0]['issues']] == [x['code'] for x in chk[1]['issues']] and chk[0]['usedBy'] == [], f'/api/check {chk}')
    ok(A.req('POST', '/api/check', {'src': f'a\nsub: @{SEC} plan'})[1]['shared'], '/api/check of the owner sees Local charts')
    s, j = A.req('POST', '/api/check', {'src': 'a\nsub: @Open', 'subLinks': {'open': {'id': 'loc', 'rev': 1}}}, guest=True); ok(j['shared']['Open']['id'] == 'open', 'a guessed link is not followed')
    seen = json.dumps([A.req('GET', p, guest=True, headers=ag if 'agent' in p else {}) for p in ('/api/health', '/api/diagrams', '/api/audit', '/api/audit?agent=Bot', '/api/diagrams/open', '/api/diagrams/was', '/api/diagrams/was/audit', '/api/diagrams/was/versions/1', '/api/diagrams/was/versions/2', '/api/diagrams/open/usedby', '/api/diagrams/open/audit', '/api/agent/diagrams', '/api/agent/diagrams/was/history', '/api/agent/whoami')])
    ok(SEC not in seen and 'loc"' not in seen and str(A.T) not in seen and '"now"' not in seen and 'folder' not in seen, f'nothing about Local charts or folders in {seen}'); ok(A.req('GET', '/api/diagrams/was/versions/1', guest=True)[0] == 404 and A.req('POST', '/api/diagrams/was/restore', {'rev': 1}, guest=True)[0] == 404 and A.req('GET', '/api/diagrams/was/versions/2', guest=True)[1]['src'] == 'clean', 'versions from the time it was Local stay private')
    # what guests and agents publish
    s, j = A.req('PUT', '/api/diagrams/g-1', pub, guest=True); c = A.charts().get('g-1'); ok(s == 200 and c['folder'] == 'From colleagues' and c['shared'] and A.req('GET', '/api/library/charts/g-1/versions')[0] == 200, 'From colleagues')
    s, j = A.req('POST', '/api/agent/diagrams', {'name': 'Bot chart', 'text': 'a\nb', 'reason': 'r'}, headers=ag, guest=True); ok(s == 200 and A.charts()[j['id']]['folder'] == 'From agents' and A.charts()[j['id']]['shared'], 'From agents')
    s, j = A.req('POST', '/api/live/g-2/join', init, guest=True); ok(s == 200 and A.wait(lambda: A.charts().get('g-2', {}).get('folder') == 'From colleagues'), 'live chart of a guest'); s, j = A.put('g-2', 'x', 1); ok(s == 409 and j['live'] is True and A.charts()['g-2']['live'] == 1, 'the owner cannot save over people who are editing')
    cid = A.req('POST', '/api/live/g-2/join', {'name': 'H'}, guest=True)[1]['cid']; A.req('POST', '/api/live/g-2/op', {'cid': cid, 'rev': 0, 'op': [4, ' typed'], 'seq': 1}, guest=True)
    s, j = A.req('POST', '/api/library/charts/g-2/shared', {'shared': False}); ok(s == 200 and j['changed'][0]['src'] == 'evil typed' and not j['changed'][0]['shared'], f'make Local: typing is kept {j}'); r = [A.req(*x, guest=True)[0] for x in (('GET', '/api/diagrams/g-2'), ('POST', '/api/live/g-2/op', {'cid': cid, 'rev': 1, 'op': [1]}), ('POST', '/api/live/g-2/join', {'name': 'H'}))]; ok(r == [404, 410, 404], f'guests are out at once {r}')
    A.put('use', 'sub: @Open\nz', None, name='Use'); s, j = A.req('DELETE', '/api/diagrams/open', guest=True); ok(s == 200 and A.req('GET', '/api/diagrams/open', guest=True)[0] == 404 and A.charts()['open']['shared'] is False, 'a guest deletes a chart that Local charts use: gone for guests, kept as Local'); ok('Use' not in json.dumps(j), 'and no word about it')
    # a shared chart that names a Local one
    A.put('mix', f'a\nsub: @{SEC} plan', None, name='Mix'); e = A.charts()['mix']; ok(e['subLinks'], 'link filled'); f = D / 'Mix.flowchart'; f.write_text(f.read_text(encoding='utf-8').replace('shared:    no', 'shared:    yes'), encoding='utf-8'); A.wait(lambda: A.charts()['mix']['shared'])
    s, j = A.req('GET', '/api/diagrams/mix', guest=True); ok(s == 200 and j['subLinks'] == {}, f'the hidden link is left out {j.get("subLinks")}'); s, j = A.req('PUT', '/api/diagrams/mix', {**pub, 'name': 'Mix', 'src': j['src'] + '\nb', 'base_rev': j['rev']}, guest=True); ok(s == 200 and A.charts()['mix']['subLinks'] == e['subLinks'], 'and put back when a guest saves')
    f.write_text(f.read_text(encoding='utf-8').replace('shared:    yes', 'shared:    no'), encoding='utf-8'); ok(A.wait(lambda: A.req('GET', '/api/diagrams/mix', guest=True)[0] == 404), 'shared: no in Notepad works')
    A.stop(); A.start('--read-only'); ok(A.put('open', 'x', 1)[0] == 403 and A.req('GET', '/api/library')[0] == 200, 'read-only'); A.stop()


def network():
    A = Api('net'); s, st = A.req('GET', '/api/status'); ok(st['network'] is False and st['lan_urls'] == [] and st['name_url'] is None and st['can_quit'] and st['own_url'] == f'http://flowchartonlineviewer.localhost:{A.port}', f'closed at the start {st}')
    A.put('s', 'x', None, name='S'); A.req('POST', '/api/library/charts/s/shared', {'shared': True}); A.put('l', 'x', None, name='L')
    s, st = A.req('POST', '/api/network', {'on': True}); ips = [u.split('//')[1].split(':')[0] for u in st['lan_urls']]; ok(st['network'], 'open')
    if not ips: print('  (no network address here: part of the test is left out)')
    for ip in ips[:1]:
        g = dict(ip=ip, host=f'{ip}:{A.port}'); ok(A.req('GET', '/api/health', **g)[1]['owner'] is False and A.req('GET', '/api/library', **g)[0] == 403 and A.req('GET', '/api/library', ip=ip)[0] == 403, 'the network address is never the owner, whatever Host says')
        ok([x['id'] for x in A.req('GET', '/api/diagrams', **g)[1]['items']] == ['s'], 'guests see shared charts'); cid = A.req('POST', '/api/live/s/join', {'name': 'G'}, **g)[1]; res = {}
        def poll():
            t = time.time()
            try: res['r'] = A.req('GET', f'/api/live/s/poll?cid={cid["cid"]}&rev=0&mrev=0&prev={cid["prev"]}', **g)
            except Exception as e: res['r'] = type(e).__name__
            res['t'] = time.time() - t
        A.req('POST', '/api/live/s/op', {'cid': cid['cid'], 'rev': 0, 'op': [1, 'yz'], 'seq': 1}, **g); cid['prev'] += 0; th = threading.Thread(target=poll); th.start(); th.join(5)
        c2 = A.req('GET', f'/api/live/s/poll?cid={cid["cid"]}&rev=0&mrev=-1&prev=-1', **g)[1]; cid['prev'] = c2['prev']
        def poll2():
            t = time.time()
            try: res['r2'] = A.req('GET', f'/api/live/s/poll?cid={cid["cid"]}&rev=1&mrev={c2["mrev"]}&prev={c2["prev"]}', **g)
            except Exception as e: res['r2'] = type(e).__name__
            res['t2'] = time.time() - t
        th = threading.Thread(target=poll2); th.start(); time.sleep(0.5); s, st = A.req('POST', '/api/network', {'on': False}); th.join(8); ok(not th.is_alive() and res.get('t2', 99) < 5 and st['lan_urls'] == [], f'off: a waiting guest is dropped {res}')
        try: A.req('GET', '/api/health', **g); ok(False, 'the network address must be closed')
        except OSError: ok(True, 'closed')
        ok(A.charts()['s']['src'] == 'xyz' and A.charts()['s']['live'] == 0, 'what the guest typed is kept'); A.req('POST', '/api/network', {'on': True}); ok(A.req('GET', '/api/health', **g)[0] == 200, 'open again')
    r = subprocess.run([C.PY, 'server.py', '--data', str(A.D)], cwd=C.DIST, capture_output=True, text=True, timeout=40, encoding='utf-8'); ok(r.returncode == 0 and f':{A.port}' in r.stdout and 'Already running' in r.stdout, f'started twice → points to the first {r.stdout[-300:]}{r.stderr[-300:]}')
    q = subprocess.Popen([C.PY, 'server.py', '--port', str(A.port), '--data', str(A.T / 'other')], cwd=C.DIST, stdout=subprocess.PIPE, text=True, encoding='utf-8'); line = next((x for x in iter(q.stdout.readline, '') if 'busy' in x or 'ERROR' in x), ''); ok('busy' in line, f'busy port → the next free one {line}'); next((x for x in iter(q.stdout.readline, '') if 'Press Ctrl' in x), None); time.sleep(0.5); q.terminate(); ok(q.wait(10) == 0, 'SIGTERM ends it properly') if os.name != 'nt' else q.wait(10)
    A.stop(); A.start(); ok(A.req('GET', '/api/status')[1]['network'] is False, 'closed again after a restart'); A.stop(); A.start('--network'); ok(A.req('GET', '/api/status')[1]['network'] is True, '--network'); A.stop()


def crash():
    T = Path(C.temp_dir('crash')); D = T / 'data'; D.mkdir(); st = cs.ChartStore(D, threading.RLock()); st.load(); st.save(doc(src='old', rev=1, created=1, updated=1), shared=False, folder='F'); f = D / 'F/N.flowchart'; before = f.read_bytes()
    code = "import sys,os,threading;sys.path.insert(0,sys.argv[1]);import chart_store as cs\nfrom pathlib import Path\nst=cs.ChartStore(Path(sys.argv[2]),threading.RLock());st.load();w=sys.argv[3]\n" \
           "def boom(*a,**k): os._exit(9)\nif w=='fsync': os.fsync=boom\nif w=='replace': os.replace=boom\nif w=='link': os.link=os.rename=boom\ne=st.entries['d-1'];st.save({**e.doc,'src':'new','rev':2,'name':sys.argv[4]})\nprint('saved')"
    for w, n in (('fsync', 'N'), ('replace', 'N'), ('link', 'Other')):
        r = subprocess.run([C.PY, '-c', code, str(C.DIST), str(D), w, n], capture_output=True, text=True); texts = [cs.parse_file(p.read_bytes())[0]['doc']['src'] for p in (D / 'F').glob('[!.]*.flowchart')]
        ok(r.returncode == 9 and (texts == ['old'] and f.read_bytes() == before if w != 'link' else texts == ['new']), f'crash at {w}: {r.returncode} {texts} {r.stderr[-200:]}')
        s2 = cs.ChartStore(D, threading.RLock()); s2.load(); ok(list(s2.entries) == ['d-1'] and s2.entries['d-1'].doc['src'] == ('new' if w == 'link' else 'old'), f'after the crash at {w}: one whole chart')
    e = s2.entries['d-1']; p = s2.path(e.rel); p.write_bytes(p.read_bytes() + b'more\n')
    try: s2._replace(e, b'x'); ok(False, 'changed file must not be replaced')
    except cs.ChangedOnDisk: ok(p.read_bytes().endswith(b'more\n'), 'a file that changed on disk is not replaced')
    real = cs.os.replace; calls = []
    def full(*a): calls.append(a); raise OSError(28, 'No space left on device')
    s2.scan(first=True); tmps = len(list((D / 'F').glob('.tmp-*'))); cs.os.replace = full
    try: s2.save({**s2.entries['d-1'].doc, 'src': 'z'}); ok(False, 'must fail')
    except OSError: ok(p.read_bytes().endswith(b'more\n') and len(list((D / 'F').glob('.tmp-*'))) == tmps and s2.entries['d-1'].doc['src'] != 'z', 'disk full: old content stays, memory too')
    finally: cs.os.replace = real
    A = Api('kill'); done = {}
    def work(i):
        rev = None
        for k in range(1, 400):
            try: s, j = A.put(f'k{i}', f'{k} ' + 'שורה\n' * 300, rev, name=f'K{i}')
            except (OSError, http.client.HTTPException): return
            if s != 200: done[i] = ('bad', s, j); return
            rev = j['rev']; done[i] = k
    th = [threading.Thread(target=work, args=(i,)) for i in range(4)]; [t.start() for t in th]; time.sleep(1.5); A.p.kill(); A.p.wait(); [t.join() for t in th]
    A.start(); ch = A.charts(); ok(len(ch) == 4 and all(isinstance(done.get(i), int) and int(ch[f'k{i}']['src'].split()[0]) >= done[i] and ch[f'k{i}']['src'].endswith('שורה\n') for i in range(4)), f'killed while saving: every confirmed save is there {done} {[c["src"][:6] for c in ch.values()]}'); ok(not A.lib()['problems'], 'no damaged file'); A.stop()


# the server with a disk that is full as long as the file <data>/../full exists
FULL = """import os, sys, errno
sys.path.insert(0, os.getcwd()); flag = os.path.join(os.path.dirname(sys.argv[sys.argv.index('--data') + 1]), 'full'); real = os.fsync
def fsync(fd):
    if os.path.exists(flag): raise OSError(errno.ENOSPC, 'No space left on device')
    real(fd)
os.fsync = fsync; import server; server.__dict__['HTML_FILE']; sys.exit(server.main())
"""


def fixes():
    Api.prog = ['-c', FULL]; A = Api('fix'); D = A.D; full = A.T / 'full'
    def join(i, **k): return A.req('POST', f'/api/live/{i}/join', {'name': 'G', **k}, guest=True)[1]
    def op(i, j, o, rev, seq): return A.req('POST', f'/api/live/{i}/op', {'cid': j['cid'], 'rev': rev, 'op': o, 'seq': seq}, guest=True)[1]
    def share(i, on=True): return A.req('POST', f'/api/library/charts/{i}/shared', {'shared': on})
    def src(i): return A.charts()[i]['src']
    # S1
    A.put('s1', 'x', None, name='S1'); share('s1'); j = join('s1'); t0 = time.time(); n = 1; first = None
    while time.time() - t0 < 5:
        op('s1', j, [n, 'y'], n - 1, n); n += 1
        if first is None and src('s1') != 'x': first = time.time() - t0
        time.sleep(0.2)
    ok(first and first <= 3.3, f'S1 saved while typing goes on, after {first} s'); ok(len(A.req('GET', '/api/library/charts/s1/versions')[1]['items']) == 2, 'S1 one session is one version')
    # S2
    A.put('s2', 'a', None, name='S2'); share('s2'); j = join('s2'); full.touch(); r = op('s2', j, [1, ' typed'], 0, 1); ok(r['save_error'] is None, 'S2 save_error in every answer')
    r = A.wait(lambda: (x := A.req('GET', f"/api/live/s2/poll?cid={j['cid']}&rev=1&mrev=0&prev={j['prev']}", guest=True)[1])['save_error'] and x); ok(r and r['save_error'] == 'disk_full', f'S2 poll says so {r}')
    c = A.req('GET', '/api/library/changes?since=0')[1]; ok(c['save_error'] == 'disk_full' and c['save_errors'].get('s2') == 'disk_full', 'S2 changes says so')
    A.req('POST', '/api/live/s2/leave', {'cid': j['cid']}, guest=True)
    for what, (s, x) in {'owner save': A.put('s2', 'mine', A.charts()['s2']['rev']), 'make Local': share('s2', False), 'publish': A.req('PUT', '/api/diagrams/s2', {'name': 'S2', 'code': 'x', 'force': True}, guest=True)}.items():
        ok(s == 500 and x['code'] == 'disk_full', f'S2 {what} refused while the typing is not stored {s} {x}')
    time.sleep(4.5); full.unlink(); ok(A.wait(lambda: src('s2') == 'a typed', 8), 'S2 after Leave the text is stored as soon as there is space'); ok(A.req('GET', '/api/library/changes?since=0')[1]['save_error'] is None, 'S2 error gone')
    A.put('s2b', 'a', None, name='S2b'); share('s2b'); j = join('s2b'); op('s2b', j, [1, ' unseen'], 0, 1); s, x = A.req('PUT', '/api/diagrams/s2b', {'name': 'S2b', 'code': 'x', 'src': 'z', 'mode': 'simple', 'base_rev': 1}, guest=True); ok(s == 409 and src('s2b') == 'a unseen', 'S2 publishing does not throw live typing away')
    A.put('s2c', 'a', None, name='S2c'); share('s2c'); j = join('s2c'); op('s2c', j, [1, ' at the end'], 0, 1); (D / 'S2c.flowchart').unlink(); time.sleep(3.5); f = list((D / '_history/recovered').glob('*.flowchart')); ok(A.charts().get('s2c', {}).get('src') == 'a at the end' or len(f) == 1 and cs.parse_file(f[0].read_bytes())[0]['doc']['src'] == 'a at the end', 'S2 chart deleted outside during live typing: the text is kept')
    # S3
    A.put('s3', 'first\nprecious', None, name='S3'); s, c = A.put('s3', 'first\nprecious', 1, mode='mermaid', code='flowchart TD\n a-->b'); ok(c['mode'] == 'mermaid' and c['src'] == 'first\nprecious', 'S3 Mermaid keeps the simple text'); s, c = A.req('PUT', '/api/library/charts/s3', {'base_rev': 2, 'src': None, 'code': 'flowchart TD\n a-->c'}); ok(c['src'] == 'first\nprecious', 'S3 also when it is not sent')
    ok([v['rev'] for v in A.req('GET', '/api/library/charts/s3/versions')[1]['items']] == [3, 1], 'S3 the change of type has its own version'); share('s3'); ok('precious' not in json.dumps(A.req('GET', '/api/diagrams/s3', guest=True)[1]), 'S3 the old text is not shown to guests')
    s, x = A.req('PUT', '/api/diagrams/s3', {'name': 'S3', 'code': 'graph TD', 'mode': 'mermaid', 'base_rev': 3}, guest=True); ok(s == 200 and src('s3') == 'first\nprecious', 'S3 kept when a guest saves')
    f = D / 'S3.flowchart'; f.write_text(f.read_text(encoding='utf-8').replace('graph TD', 'graph LR'), encoding='utf-8'); ok(A.wait(lambda: A.charts()['s3']['code'] == 'graph LR') and src('s3') == 'first\nprecious', 'S3 kept after an outside edit')
    # S4
    if not (D / 's3.flowchart').exists():      # names that differ in case only can exist here
        A.put('s4', 'ONE', None, name='Case'); (D / 'case.flowchart').write_text('name: case\nid: s4b\n----------\nTWO\n'); A.wait(lambda: 's4b' in A.charts()); A.put('s4b', 'TWO', 1, name='Case'); ok(len([p for p in D.iterdir() if p.name.lower().startswith('case')]) == 2 and src('s4') == 'ONE', 'S4 rename does not replace a file that differs in case')
        (D / 'fold').mkdir(); (D / 'FOLD').mkdir(); ok(A.req('POST', '/api/library/folders/rename', {'from': 'fold', 'to': 'FOLD'})[0] == 400 and (D / 'fold').exists() and (D / 'FOLD').exists(), 'S4 nor a folder')
    A.put('s4c', 'x', None, name='low'); A.put('s4c', 'x', 1, name='LOW'); ok('LOW.flowchart' in os.listdir(D) and 'low.flowchart' not in os.listdir(D), 'S4 only the case of a name changed')
    # S5
    for i in ('s5-local', 's5-gone'): A.put(i, 'x', None, name='S5'); share(i)
    share('s5-local', False); A.req('DELETE', '/api/library/charts/s5-gone'); pub = {'name': 'g', 'code': 'x', 'base_rev': None}; K = {'Authorization': 'Bearer ' + C.agent_key(str(D), 'S5bot', '--extended', 'all')}
    for m, p, b in (('GET', '/api/diagrams/{}/audit', None), ('GET', '/api/diagrams/{}', None), ('GET', '/api/diagrams/{}/versions/1', None), ('GET', '/api/agent/diagrams/{}/history', None), ('GET', '/api/agent/diagrams/{}', None), ('DELETE', '/api/diagrams/{}', None), ('POST', '/api/live/{}/join', {'name': 'g'}), ('PUT', '/api/diagrams/{}', pub), ('POST', '/api/live/{}/join', {'name': 'g', 'init': {'text': 'x', 'code': 'x'}})):
        r = [A.req(m, p.format(i), b, guest=True, headers=K) for i in ('s5-local', 's5-gone', 's5-never')]; ok(r[0] == r[1] and (r[1] == r[2] or b and ('code' in b or 'init' in b)), f'S5 {m} {p} {r}')
    ok('s5-' not in json.dumps([e for e in A.req('GET', '/api/audit', guest=True)[1]['entries'] if e['diagram'] != 's5-never']) and 's5-gone' in json.dumps(A.req('GET', '/api/audit')[1]), 'S5 /api/audit')
    # S6
    text = (C.DIST / 'server.py').read_text(encoding='utf-8'); table = text[text.index('# Error codes'):text.index('VERSION =')]; import re
    used = set(re.findall(r'_err\(\d+, "([a-z_]+)"', text)) | set(re.findall(r'"code": "([a-z_]+)"', text + (C.DIST / 'chart_store.py').read_text(encoding='utf-8'))) | set(re.findall(r'PathError\([^\n]*?, "([a-z_]+)"\)', (C.DIST / 'chart_store.py').read_text(encoding='utf-8')))
    ok(len(used) > 30 and not [x for x in used if not re.search(rf'\b{x}\b', table)], f'S6 every code is in the list: {len(used)} {[x for x in used if not re.search(rf"{x}", table)]}'); ok(len(re.findall(r'_err\(\d', text)) == len(re.findall(r'_err\(\d+, (?:"[a-z_]+"|disk_code|code|e\.code)', text)), 'S6 no answer without a code')
    for r, code in ((A.put('s3', 'x', 1), 'conflict'), (A.put('q', 'x' * 200_001), 'too_long'), (A.req('GET', '/api/library/charts/nope/versions'), 'chart_not_found'), (A.req('POST', '/api/library/folders', {'path': '../x'}), 'folder_bad'), (A.req('POST', '/api/library/folders', {'path': '1/2/3/4/5/6/7'}), 'folder_deep'), (A.req('GET', '/api/library', guest=True), 'owner_only')): ok(r[1].get('code') == code, f'S6 {code} {r}')
    # S7
    A.put('s7s', 'in', None, name='S7sub'); A.put('s7', 'a', None, name='S7'); share('s7'); A.put('s7', 'a\nsub: @S7sub', 1); s, x = share('s7'); ok(s == 200 and [c['id'] for c in x['changed']] == ['s7s'] and A.req('GET', '/api/diagrams/s7s', guest=True)[0] == 200 and 's7sub' in A.req('GET', '/api/diagrams/s7', guest=True)[1]['subLinks'], f'S7 Share again shares the new sub-flow {x}')
    # S8
    A.put('s8', 'keep me', None, name='S8'); (D / 'S8.flowchart').write_bytes(b''); A.wait(lambda: 's8' not in A.charts(), 6); s, x = A.req('GET', '/api/library/charts/s8/versions'); ok(s == 200 and x['items'], 'S8 versions of a chart whose file was emptied'); s, v = A.req('GET', f"/api/library/charts/s8/versions/{x['items'][0]['rev']}"); ok(v['src'] == 'keep me', 'S8 and their text')
    s, c = A.put('s8', v['src'], v['rev'], name=v['name']); ok(s == 200 and src('s8') == 'keep me' and (D / 'S8.flowchart').read_bytes() == b'', 'S8 restored in a new file'); ok(A.req('GET', '/api/library/charts/s8/versions', guest=True)[0] == 403, 'S8 owner only')
    # S2 quit, S3 without _app
    j = join('s1'); full.touch(); n = len(j['text']); op('s1', j, [n, ' QUIT'], j['rev'], 1); A.stop(); full.unlink(); import tempfile; log = open(A.log, encoding='utf-8').read(); got = [p for p in [*(D / '_history/recovered').glob('*'), *(Path(tempfile.gettempdir()) / 'FlowChartCreation_recovered').glob('*')] if b' QUIT' in p.read_bytes()]; ok('LIVE TEXT' in log and ' QUIT' in log + ''.join(p.read_text(encoding='utf-8') for p in got), 'S2 quit with a full disk: the text is kept, and server.log says where')
    [p.unlink() for p in got]; A.start(); ok(src('s3') == 'first\nprecious', 'S3 after a restart'); A.stop(); shutil.rmtree(D / '_app'); A.start(); ok(src('s3') == 'first\nprecious', 'S3 without _app'); A.stop(); Api.prog = None


only = sys.argv[1:]
for part in (round_trip, names, library, outside, migration, guests, network, crash, fixes):
    if only and part.__name__ not in only: continue
    try: part()
    except Exception as e:
        import traceback; ok(False, f'{part.__name__} stopped: {traceback.format_exc()[-900:]}')
CK.finish()
