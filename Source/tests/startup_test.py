"""Start-up pieces: fcc_names (mDNS responder, real sockets), fcc_tray (mocked Windows API), start_server.bat/.sh (static review).
Prints only FAIL lines and a TOTAL line. Runs on any system; the network part is skipped (and said so) when multicast is impossible."""
import ctypes, os, queue, random, socket, struct, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
SRV = os.path.join(os.path.dirname(HERE), 'server_src')
sys.path.insert(0, SRV)
import fcc_names as N
import fcc_tray as T

n_checks, fails, notes = 0, [], []


def check(ok, what):
    global n_checks
    n_checks += 1
    if not ok:
        fails.append(what); print('FAIL', what, flush=True)


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('192.0.2.1', 9)); ip = s.getsockname()[0]
    except OSError:
        return None
    finally:
        s.close()
    return None if ip.startswith('127.') or ip == '0.0.0.0' else ip


def query(name, qtype=1, qu=False, pid=0, answers=b'', an=0):
    return struct.pack('!6H', pid, 0, 1, an, 0, 0) + N.encode_name(name) + struct.pack('!HH', qtype, 1 | (0x8000 if qu else 0)) + answers


# ------------------------------------------------------------------ fcc_names
def test_names():
    ip = lan_ip()
    check(N.parse_packet(b'') is None and N.parse_packet(b'\0' * 11) is None, 'names: short packet ignored')
    loop = struct.pack('!6H', 0, 0, 1, 0, 0, 0) + b'\xc0\x0c' + struct.pack('!HH', 1, 1)       # pointer to itself
    check(N.parse_packet(loop) is None, 'names: compression loop ignored')
    fwd = struct.pack('!6H', 0, 0, 1, 0, 0, 0) + b'\xc0\x20' + b'\0' * 40
    check(N.parse_packet(fwd) is None, 'names: forward pointer ignored')
    ok = query('Flowchartonlineviewer.LOCAL')
    check(N.parse_packet(ok)['questions'][0][0] == 'flowchartonlineviewer.local', 'names: name parsed, case folded')
    check(N.parse_packet(ok[:-2]) is None, 'names: truncated question ignored')
    check(N.parse_packet(struct.pack('!6H', 0, 0, 60000, 0, 0, 0)) is None, 'names: absurd counts ignored')
    rnd = random.Random(7)
    try:
        for _ in range(3000):
            b = bytearray(ok)
            for _ in range(rnd.randint(1, 6)): b[rnd.randrange(len(b))] = rnd.randrange(256)
            N.parse_packet(bytes(b[:rnd.randint(0, len(b))])); N.parse_packet(bytes(rnd.randrange(256) for _ in range(rnd.randint(0, 80))))
        check(True, '')
    except Exception as e:
        check(False, 'names: parser raised %r on junk' % e)
    check(len(N.build_response('x.local', '1.2.3.4')) > 12 and N.parse_packet(N.build_response('x.local', '1.2.3.4'))['answers'][0][4] == bytes([1, 2, 3, 4]), 'names: response round trip')

    if not ip:
        notes.append('names: no LAN address here, network checks skipped'); return
    port = 20000 + os.getpid() % 20000
    sent = []
    r = N.Responder(addresses=lambda: [ip], port=port)
    full = r.start()
    if not full:
        notes.append('names: multicast impossible here, network checks skipped'); return
    try:
        check(full == 'flowchartonlineviewer.local', 'names: free name used, got %r' % full)
        r._send = lambda data, iface, dest: sent.append((data, iface, dest))
        peer = (ip, 5353)
        def ask(*a, src=peer, **k):
            sent.clear(); r._handle(query(*a, **k), src); return list(sent)
        out = ask(full)
        pk = N.parse_packet(out[0][0]) if out else None
        check(len(out) == 1 and out[0][2] == (N.MDNS_GROUP, port), 'names: QM question answered by multicast')
        check(pk and pk['id'] == 0 and pk['flags'] & 0x8000 and pk['answers'][0][4] == socket.inet_aton(ip) and pk['answers'][0][3] == N.TTL, 'names: answer has the interface address, ttl, id 0')
        out = ask(full, qu=True)
        check(len(out) == 1 and out[0][2] == peer, 'names: QU question answered by unicast')
        out = ask(full.upper(), qtype=255)
        check(len(out) == 1, 'names: ANY and upper case answered')
        out = ask(full, src=(ip, 40000), pid=0x4321)
        pk = N.parse_packet(out[0][0]) if out else None
        check(out and out[0][2] == (ip, 40000) and pk['id'] == 0x4321 and pk['questions'] and pk['answers'][0][3] <= 10 and not N.parse_packet(out[0][0]) is None, 'names: legacy unicast: same id, question copied, ttl <= 10, to the sender port')
        check(not ask('other.local'), 'names: other name not answered')
        check(not ask(full, qtype=28), 'names: AAAA question not answered by an A record')
        known = N.a_record(full, ip)
        check(not ask(full, answers=known, an=1), 'names: known answer suppresses the reply')
        # only the address of the interface asked
        r._joined = {ip, '10.77.77.77'}
        out = ask(full)
        pk = N.parse_packet(out[0][0]) if out else None
        check(out and len(pk['answers']) == 1 and pk['answers'][0][4] == socket.inet_aton(ip), 'names: only the address of the asked interface is given')
        r._joined = {'10.77.77.77'}
        check(not ask(full), 'names: peer not reachable through a LAN address of ours gets no answer')
        r._joined = {ip}
        r._handle(b'\xff' * 5, peer); r._handle(loop, peer); r._handle(ok[:20], peer)
        check(True, '')
    finally:
        r.stop()
    check(r.full is None and r._sock is None, 'names: stopped cleanly')

    # real packets: legacy client, announce + goodbye seen by a listener
    port2 = port + 1
    lis = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    lis.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    if hasattr(socket, 'SO_REUSEPORT'): lis.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
    lis.bind(('', port2)); lis.settimeout(0.3)
    lis.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, socket.inet_aton(N.MDNS_GROUP) + socket.inet_aton(ip))
    seen = []
    stop = threading.Event()
    def listen():
        while not stop.is_set():
            try: d, s = lis.recvfrom(9000)
            except socket.timeout: continue
            except OSError: return
            p = N.parse_packet(d)
            if p: seen.append(p)
    th = threading.Thread(target=listen, daemon=True); th.start()
    r = N.Responder(addresses=lambda: [ip], port=port2)
    full = r.start()
    time.sleep(0.3)
    c = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); c.bind((ip, 0)); c.settimeout(2); c.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(ip))
    c.sendto(query(full, pid=77), (N.MDNS_GROUP, port2))
    try:
        d, _ = c.recvfrom(2000); p = N.parse_packet(d)
        check(p and p['id'] == 77 and p['answers'][0][4] == socket.inet_aton(ip), 'names: real legacy unicast client got the answer')
    except socket.timeout:
        check(False, 'names: real legacy unicast client got no answer')
    c.close()
    r.stop(); time.sleep(0.4); stop.set(); th.join(1); lis.close()
    probes = [p for p in seen if not p['flags'] & 0x8000 and p['authority']]
    ann = [p for p in seen if p['flags'] & 0x8000 and p['answers'] and p['answers'][0][3] == N.TTL]
    bye = [p for p in seen if p['flags'] & 0x8000 and p['answers'] and p['answers'][0][3] == 0]
    check(len(probes) >= 3, 'names: three probes sent first (%d)' % len(probes))
    check(len(ann) >= 1 and len(bye) >= 1, 'names: announced and said goodbye (%d/%d)' % (len(ann), len(bye)))
    check(bool(probes) and bool(ann) and seen.index(probes[0]) < seen.index(ann[0]), 'names: probe comes before announce')

    # name taken by somebody else -> -2
    port3 = port + 2
    owner = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    owner.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    if hasattr(socket, 'SO_REUSEPORT'): owner.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
    owner.bind(('', port3)); owner.settimeout(0.2)
    owner.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, socket.inet_aton(N.MDNS_GROUP) + socket.inet_aton(ip))
    owner.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(ip))
    stop2 = threading.Event()
    def own():
        while not stop2.is_set():
            try: d, s = owner.recvfrom(9000)
            except socket.timeout: continue
            except OSError: return
            p = N.parse_packet(d)
            if p and not p['flags'] & 0x8000 and any(q[0] == 'flowchartonlineviewer.local' for q in p['questions']):
                try: owner.sendto(N.build_response('flowchartonlineviewer.local', '10.9.9.9'), (N.MDNS_GROUP, port3))
                except OSError: pass
    th2 = threading.Thread(target=own, daemon=True); th2.start()
    r = N.Responder(addresses=lambda: [ip], port=port3)
    full = r.start()
    check(full == 'flowchartonlineviewer-2.local', 'names: taken name gives -2, got %r' % full)
    r.stop(); stop2.set(); th2.join(1); owner.close()
    # no usable address -> None, and a busy port is no crash
    check(N.Responder(addresses=lambda: [], port=port + 3).start() is None, 'names: no address gives None')
    check(N.Responder(addresses=lambda: 1 / 0, port=port + 3).start() is None, 'names: broken address callback gives None')


# ------------------------------------------------------------------ fcc_tray (mocked Windows)
class FakeFn:
    def __init__(self, name, log, handler=None):
        self.name, self.log, self.handler, self.argtypes, self.restype = name, log, handler, None, None
    def __call__(self, *a):
        self.log.append((self.name, a))
        return self.handler(*a) if self.handler else 1


def test_tray():
    check(not T.available() or sys.platform == 'win32', 'tray: available() is False off Windows')
    check(ctypes.sizeof(ctypes.c_void_p) != 8 or ctypes.sizeof(T.NOTIFYICONDATAW) == 976, 'tray: NOTIFYICONDATAW is 976 bytes on 64-bit')
    if ctypes.sizeof(ctypes.c_void_p) == 8:
        check(ctypes.sizeof(T.MSG) == 48 and ctypes.sizeof(T.POINT) == 8 and ctypes.sizeof(T.ICONINFO) == 32, 'tray: MSG/POINT/ICONINFO sizes on 64-bit')
    px = T.icon_pixels((46, 160, 67))
    check(len(px) == 32 * 32 * 4 and px[:4] == b'\0\0\0\0' and px[(16 * 32 + 3) * 4 + 3] == 255, 'tray: icon pixels (transparent corner, opaque body)')
    check(T.icon_pixels((46, 160, 67)) != T.icon_pixels((240, 140, 20)), 'tray: green and orange icons differ')
    tx = T.TEXTS['en']
    check('This computer only' in T.tooltip_text({'network': False, 'own_url': 'http://127.0.0.1:8765'}, tx) and '127.0.0.1:8765' in T.tooltip_text({'network': False, 'own_url': 'http://127.0.0.1:8765'}, tx), 'tray: tooltip local')
    tp = T.tooltip_text({'network': True, 'lan_urls': ['http://192.168.1.5:8765'], 'name_url': None}, tx)
    check('Open to the network' in tp and '192.168.1.5' in tp and len(T.tooltip_text({'network': True, 'lan_urls': ['x' * 300]}, tx)) <= 127, 'tray: tooltip network, address, max 127 chars')
    check(set(T.TEXTS['en']) == set(T.TEXTS['he']) and all(any(ord(ch) > 0x590 for ch in v) for k, v in T.TEXTS['he'].items()), 'tray: Hebrew texts complete')

    # run the real code against a fake Windows
    for lang_id, expect in ((0x0409, 'en'), (0x040D, 'he')):
        run_fake_tray(lang_id, expect)


def run_fake_tray(lang_id, lang):
    log, posted, state = [], queue.Queue(), {'quit': False, 'menu_choice': 0, 'items': [], 'tray': None, 'hicon': 100, 'nim': []}
    def handler_for(name):
        def post(h, m, w, l): posted.put((h, m, w, l)); return 1
        def getmsg(pm, *rest):
            m = pm._obj
            while True:
                try: h, mm, w, l = posted.get(timeout=0.05)
                except queue.Empty:
                    if state['quit']: return 0
                    continue
                m.hwnd, m.message, m.wParam, m.lParam = h, mm, w, l
                return 1
        def dispatch(pm):
            m = pm._obj; return state['tray']._proc(m.hwnd, m.message, m.wParam, m.lParam)
        def notify(code, pn):
            n = pn._obj
            tip = ''.join(chr(c) for c in n.szTip if c)
            state['nim'].append((code, n.cbSize, n.hWnd, n.uFlags, n.uCallbackMessage, n.hIcon, tip)); return 1
        def icon(ii): state['hicon'] += 1; return state['hicon']
        def append(m, fl, id_, text): state['items'].append((id_, text)); return 1
        def track(*a): return state['menu_choice']
        def destroy(h): state['tray']._proc(h, T.WM_DESTROY, 0, 0); return 1
        def quitm(c): state['quit'] = True
        return {'PostMessageW': post, 'GetMessageW': getmsg, 'DispatchMessageW': dispatch, 'Shell_NotifyIconW': notify,
                'CreateIconIndirect': icon, 'AppendMenuW': append, 'TrackPopupMenu': track, 'DestroyWindow': destroy,
                'PostQuitMessage': quitm, 'CreateWindowExW': lambda *a: 4321, 'RegisterWindowMessageW': lambda s: 0xC123,
                'GetUserDefaultUILanguage': lambda: lang_id, 'CreatePopupMenu': lambda: 77, 'CreateBitmap': lambda *a: 55,
                'DefWindowProcW': lambda *a: 99, 'GetModuleHandleW': lambda s: 1, 'RegisterClassW': lambda c: 1}.get(name)
    class Lib:
        def __getattr__(self, name):
            f = FakeFn(name, log, handler_for(name)); setattr(self, name, f); return f
    fake = type('W', (), {})(); fake.user32, fake.gdi32, fake.kernel32, fake.shell32 = Lib(), Lib(), Lib(), Lib()
    saved = (sys.platform, getattr(ctypes, 'windll', None), getattr(ctypes, 'WINFUNCTYPE', None))
    sys.platform, ctypes.windll, ctypes.WINFUNCTYPE = 'win32', fake, ctypes.CFUNCTYPE
    pre = 'tray(%s): ' % lang
    st = {'network': False, 'port': 8765, 'own_url': 'http://127.0.0.1:8765', 'name_url': None, 'lan_urls': [], 'tray': True, 'can_quit': True}
    calls = []
    t = T.Tray(lambda: dict(st), lambda: calls.append('open'), lambda: calls.append('stop'), lambda: calls.append('quit'))
    try:
        check(T.available(), pre + 'available() true with Windows API')
        check(t.start() is True, pre + 'start() returns True')
        state['tray'] = t
        add = [x for x in state['nim'] if x[0] == T.NIM_ADD]
        check(len(add) == 1 and add[0][1] == ctypes.sizeof(T.NOTIFYICONDATAW) and add[0][2] == 4321 and add[0][4] == T.WM_TRAY, pre + 'icon added once with cbSize, hWnd, callback message')
        check(add and add[0][3] == (T.NIF_MESSAGE | T.NIF_ICON | T.NIF_TIP) and 'This computer only' in add[0][6].replace('המחשב הזה בלבד', 'This computer only'), pre + 'flags and local tooltip')
        local_icon = add[0][5]
        for fn in ('PostMessageW', 'GetMessageW', 'CreateWindowExW', 'TrackPopupMenu', 'DefWindowProcW', 'CreateIconIndirect'):
            f = getattr(fake.user32, fn)
            check(f.argtypes and f.restype is not None or fn in ('GetMessageW',) and f.argtypes, pre + 'signature set for ' + fn)
        check(fake.user32.PostMessageW.argtypes == [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t], pre + 'PostMessageW takes 64-bit WPARAM/LPARAM')
        check(fake.user32.DefWindowProcW.restype is ctypes.c_ssize_t, pre + 'DefWindowProcW returns LRESULT (64-bit)')
        check(fake.shell32.Shell_NotifyIconW.argtypes[0] is ctypes.c_uint32, pre + 'Shell_NotifyIconW signature')
        # status change
        st.update(network=True, lan_urls=['http://192.168.1.5:8765'])
        t.update(); time.sleep(0.3)
        mod = [x for x in state['nim'] if x[0] == T.NIM_MODIFY]
        check(mod and mod[-1][5] != local_icon and '192.168.1.5' in mod[-1][6], pre + 'update switches to the orange icon and shows the address')
        # left click
        posted.put((4321, T.WM_TRAY, 1, T.WM_LBUTTONUP)); time.sleep(0.3)
        check(calls == ['open'], pre + 'left click opens the app')
        # right click, menu with network open
        state['items'].clear(); state['menu_choice'] = T.ID_STOP
        posted.put((4321, T.WM_TRAY, 1, T.WM_RBUTTONUP)); time.sleep(0.3)
        ids = [i for i, _ in state['items']]
        check(ids == [T.ID_OPEN, T.ID_STOP, 0, T.ID_QUIT] and calls[-1] == 'stop', pre + 'menu with network open has Stop sharing; choosing it works')
        check(all(x is None or isinstance(x, str) for _, x in state['items']) and (lang == 'en') == (state['items'][0][1] == 'Open FlowChartCreation'), pre + 'menu language follows Windows')
        # menu with network closed
        st.update(network=False, lan_urls=[]); state['items'].clear(); state['menu_choice'] = T.ID_QUIT
        posted.put((4321, T.WM_TRAY, 1, T.WM_RBUTTONUP)); time.sleep(0.3)
        ids = [i for i, _ in state['items']]
        check(ids == [T.ID_OPEN, 0, T.ID_QUIT] and calls[-1] == 'quit', pre + 'no Stop sharing while closed; Quit works')
        state['menu_choice'] = 0; posted.put((4321, T.WM_TRAY, 1, T.WM_RBUTTONUP)); time.sleep(0.2)
        check(calls[-1] == 'quit' and len(calls) == 3, pre + 'closing the menu does nothing')
        # Explorer restart
        n_add = len([x for x in state['nim'] if x[0] == T.NIM_ADD])
        posted.put((4321, 0xC123, 0, 0)); time.sleep(0.3)
        check(len([x for x in state['nim'] if x[0] == T.NIM_ADD]) == n_add + 1, pre + 'icon re-added when Explorer restarts (TaskbarCreated)')
        # failing callback and failing status do not kill the loop
        t.on_open = lambda: 1 / 0; t.get_status = lambda: 1 / 0
        posted.put((4321, T.WM_TRAY, 1, T.WM_LBUTTONUP)); t.update(); time.sleep(0.3)
        check(t._thread.is_alive(), pre + 'errors in callbacks do not stop the tray')
        t.stop()
        check(not t._thread.is_alive(), pre + 'stop() ends the thread')
        check(state['nim'][-1][0] == T.NIM_DELETE, pre + 'icon removed on stop')
        check(any(c[0] == 'DestroyIcon' for c in log) and any(c[0] == 'UnregisterClassW' for c in log), pre + 'icons and window class released')
        check(t._proc is not None, pre + 'WNDPROC reference kept')
    finally:
        state['quit'] = True
        sys.platform = saved[0]
        if saved[1] is None:
            try: del ctypes.windll
            except AttributeError: pass
        else: ctypes.windll = saved[1]
        if saved[2] is None:
            try: del ctypes.WINFUNCTYPE
            except AttributeError: pass
        else: ctypes.WINFUNCTYPE = saved[2]


# ------------------------------------------------------------------ start_server.bat / .sh
def test_scripts():
    raw = open(os.path.join(SRV, 'start_server.bat'), 'rb').read()
    check(all(b < 128 for b in raw), 'bat: plain ASCII')
    check(raw.count(b'\r\n') == raw.count(b'\n') and b'\r' not in raw.replace(b'\r\n', b''), 'bat: CRLF line endings only')
    t = raw.decode('ascii'); lines = t.split('\r\n')
    low = t.lower()
    check('%errorlevel%' not in low, 'bat: no %errorlevel% (use if errorlevel)')
    check('disabledelayedexpansion' in low and '!' not in t, 'bat: delayed expansion off and no exclamation marks')
    for need in ('--open --tray', '/passive', 'InstallAllUsers=0', 'PrependPath=1', 'https://www.python.org/downloads/windows/', 'Get-AuthenticodeSignature',
                 'Python Software Foundation', '/api/health', 'server.log', 'python-3*.exe', 'pythonw.exe', '%*', 'pushd'):
        check(need in t, 'bat: contains ' + need)
    check('runas' not in low and 'allusers=1' not in low, 'bat: never asks for administrator')
    labels = {l[1:].strip().lower() for l in lines if l.startswith(':') and not l.startswith('::')}
    import re
    for g in re.findall(r'goto\s+:?(\w+)', t, re.I):
        check(g.lower() in labels or g.lower() == 'eof', 'bat: goto target exists: ' + g)
    for c in re.findall(r'call\s+:(\w+)', t, re.I):
        check(c.lower() in labels, 'bat: call target exists: ' + c)
    # parentheses blocks: no ( or ) inside echo text, and blocks balanced
    depth, bad = 0, []
    for l in lines:
        s = l.strip()
        if s.lower().startswith('rem '): continue
        nq = re.sub(r'"[^"]*"', '', s)
        if depth and s.lower().startswith('echo') and re.search(r'[()]', s): bad.append(s)
        if re.match(r'^(if|for)\b.*\(\s*$', nq, re.I) or nq.endswith(') else ('): depth += 1 if not nq.startswith(') else') else 0
        elif nq.startswith(')'):
            depth -= 1
            if nq.endswith('('): depth += 1
    check(depth == 0, 'bat: parenthesis blocks balanced')
    check(not bad, 'bat: no parentheses in echo lines inside blocks: %s' % bad)
    check(all(len(l) < 8000 for l in lines), 'bat: line length')
    # unquoted expansion of path variables
    for l in lines:
        if re.search(r'(?<!")%(HERE|INST|PYEXE|PYW)%(?!")', l) and not l.strip().lower().startswith(('rem', 'echo')):
            check(False, 'bat: unquoted path variable in: ' + l.strip())
    for l in lines:
        if re.search(r'\becho\b.*%(INST|PYEXE|HERE|PYW)%', l, re.I): check(False, 'bat: echo of a path variable (& breaks it): ' + l.strip())
    sh = open(os.path.join(SRV, 'start_server.sh'), 'rb').read()
    check(b'\r' not in sh, 'sh: LF line endings')
    check(subprocess.run(['sh', '-n', os.path.join(SRV, 'start_server.sh')]).returncode == 0, 'sh: syntax')
    check(b'3, 8' in sh and b'python.org' in sh, 'sh: version check and clear message')
    pk = open(os.path.join(os.path.dirname(HERE), 'package.py'), encoding='utf-8').read()
    for f in ('fcc_tray.py', 'fcc_names.py', 'start_server.bat', 'start_server.sh'):
        check('"%s"' % f in pk, 'package.py lists ' + f)
    # sh with no python found
    d = os.path.join(os.environ.get('TMPDIR', '/tmp'), 'fcc_nopy_%d' % os.getpid()); os.makedirs(d, exist_ok=True)
    try:
        import shutil
        shutil.copy(os.path.join(SRV, 'start_server.sh'), d)
        r = subprocess.run(['/bin/sh', os.path.join(d, 'start_server.sh')], env={'PATH': d}, capture_output=True, text=True)
        check(r.returncode == 1 and 'Python 3.8' in r.stdout, 'sh: clear message and exit 1 without Python')
    finally:
        shutil.rmtree(d, ignore_errors=True)


for fn in (test_names, test_tray, test_scripts):
    try: fn()
    except Exception as e:
        import traceback; check(False, '%s crashed: %r %s' % (fn.__name__, e, traceback.format_exc().splitlines()[-3:]))
for n in notes: print('NOTE', n)
print('TOTAL %d checks, %d failed' % (n_checks, len(fails)))
sys.exit(1 if fails else 0)
