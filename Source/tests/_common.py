"""Shared helpers for the tests: paths relative to the project, a free port, temporary data folders (removed at exit),
a packaged server started for one test, and PASS / FAIL counting with a proper exit code.
Every test works from any folder on any machine (Windows, macOS, Linux) once the app is built and packaged."""
import atexit, json, os, re, shutil, socket, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'dist' / 'FlowChartCreation'
APP = DIST / 'FlowChartCreation.html'
PY = sys.executable


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def temp_dir(name):
    d = tempfile.mkdtemp(prefix=f'fcc-{name}-')
    atexit.register(shutil.rmtree, d, True)
    return d


def cli(data, *args):
    """server.py agent … (add / revoke / disable …) on a data folder."""
    return subprocess.run([PY, 'server.py', 'agent', '--data', data, *args], cwd=DIST, capture_output=True, text=True).stdout


def agent_key(data, name, *flags):
    m = re.search(r'fcc_\S+', cli(data, 'add', name, *flags))
    if not m: raise SystemExit(f'could not create the test agent {name}')
    return m.group(0)


def start_server(data, log, port=None):
    """Start the packaged server on a free port; returns (process, base_url). Stopped automatically at exit."""
    port = port or free_port()
    if not APP.exists(): raise SystemExit('The app is not built: run  python build.py  and  python package.py  first.')
    p = subprocess.Popen([PY, 'server.py', '--port', str(port), '--data', data], cwd=DIST, stdout=open(log, 'w'), stderr=subprocess.STDOUT)
    atexit.register(lambda: p.poll() is None and p.terminate())
    base = f'http://127.0.0.1:{port}'
    for _ in range(100):
        try: urllib.request.urlopen(base + '/', timeout=0.5); return p, base
        except Exception: time.sleep(0.1)
    raise SystemExit('the test server did not start (see ' + log + ')')


def set_language(base, lang):
    """The app on this computer keeps its settings on the server, so a test chooses the language there."""
    base = base.split('?')[0].rstrip('/')
    with urllib.request.urlopen(base + '/api/library', timeout=10) as r: st = json.loads(r.read())['settings']
    q = urllib.request.Request(base + '/api/library/settings', method='PUT', data=json.dumps({'settings': {**st, 'lang': lang}}).encode(), headers={'Content-Type': 'application/json', 'Origin': base})
    urllib.request.urlopen(q, timeout=10).close()


class Checks:
    def __init__(self): self.n = 0; self.fails = []

    def ok(self, cond, msg):
        self.n += 1; print(('PASS ' if cond else 'FAIL ') + msg)
        if not cond: self.fails.append(msg)

    def finish(self):
        print(f'\nTOTAL {self.n} checks, {len(self.fails)} failed')
        sys.exit(1 if self.fails else 0)
