"""Run every test with one command, on any machine:   python tests/run_all.py [--no-build] [--compare OLD.html]

 1. build (stops if the browser and Python twins disagree: 8482 checker cases, 4000 live-editing cases) and package
 2. file check: every packaged file against CHECKSUMS.sha256
 3. in-app self-tests, app language English and Hebrew, served by server.py and opened as a file
 4. bilingual layout test: every layout feature in English and Hebrew, 4 directions, both app languages
 5. server tests: charts folder, owner and guests, network; English/Hebrew API and sub-flows, sub-flow rules, agents and permissions, the MCP connector
    start-up test: tray icon (mocked Windows API), mDNS responder (real sockets), start_server.bat/.sh review
 6. optional: --compare OLD.html proves the new build behaves like an older one (tests/prove_same.py)

Needs: Python 3.10+, Node.js, `npm install` in this folder, and  pip install playwright mcp  +  python -m playwright install chromium
Servers run on free ports with temporary data folders; nothing is written into the project except dist/.
"""
import hashlib, os, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C

HERE = os.path.dirname(os.path.abspath(__file__)); PY = C.PY
results = []


def step(name, cmd, cwd=None, tail=3):
    t = time.time()
    r = subprocess.run(cmd, cwd=cwd or str(C.ROOT), capture_output=True, text=True, encoding='utf-8', errors='replace')
    out = (r.stdout + r.stderr).strip().splitlines()
    total = next((l for l in reversed(out) if l.startswith(('TOTAL', 'parity:', 'live editing:', 'RESULT', 'built'))), out[-1] if out else '')
    ok = r.returncode == 0
    results.append((name, ok, total, time.time() - t))
    print(f"{'PASS' if ok else 'FAIL'}  {name:58s} {total}  ({time.time() - t:.0f}s)", flush=True)
    if not ok:
        for l in [l for l in out if l.startswith(('FAIL', '[fail]', '[FAIL]', 'BUILD STOPPED', 'Traceback', 'MISMATCH', '  '))][:15] or out[-tail:]:
            print('      ' + l)
    return ok


def verify_files():
    lines = (C.DIST / 'CHECKSUMS.sha256').read_text(encoding='utf-8').splitlines()
    bad = [n for h, n in (l.split('  ', 1) for l in lines if l.strip()) if hashlib.sha256((C.DIST / n).read_bytes()).hexdigest() != h]
    results.append(('file check (CHECKSUMS.sha256)', not bad, f'{len(lines) - len(bad)}/{len(lines)} files OK', 0))
    print(f"{'PASS' if not bad else 'FAIL'}  {'file check (CHECKSUMS.sha256)':58s} {len(lines) - len(bad)}/{len(lines)} files OK")


def preflight():
    missing = []
    try: subprocess.run(['node', '--version'], capture_output=True, check=True)
    except Exception: missing.append('Node.js (https://nodejs.org)')
    for mod, how in [('playwright', 'pip install playwright  +  python -m playwright install chromium'), ('mcp', 'pip install mcp')]:
        try: __import__(mod)
        except ImportError: missing.append(how)
    if not (C.ROOT / 'node_modules' / 'mermaid').exists(): missing.append('npm install   (in ' + str(C.ROOT) + ')')
    if missing: raise SystemExit('Missing:\n  ' + '\n  '.join(missing))


def main():
    args = sys.argv[1:]
    preflight()
    t0 = time.time()
    if '--no-build' not in args:
        if not step('build (+ checker and live-editing twins agree)', [PY, 'build.py']): return finish(t0)
        if not step('package', [PY, 'package.py']): return finish(t0)
    verify_files()
    T = C.temp_dir('runall')
    srv, B = C.start_server(os.path.join(T, 'data'), os.path.join(T, 'server.log'))
    for lang in ['en', 'he']:
        step(f'self-tests, app in {"English" if lang == "en" else "Hebrew"}, served', [PY, os.path.join(HERE, 'st.py'), B + '/', lang])
        step(f'self-tests, app in {"English" if lang == "en" else "Hebrew"}, opened as a file', [PY, os.path.join(HERE, 'st.py'), 'file', lang])
    step('bilingual layout (EN/HE, 4 directions, both app languages)', [PY, os.path.join(HERE, 'bilingual.py'), B + '/'])
    srv.terminate()
    step('saved charts and backups open through the server', [PY, os.path.join(HERE, 'open_on_server.py')])
    step('names for sub-flow blocks (clicked in the app, EN/HE)', [PY, os.path.join(HERE, 'names_ui.py')])
    step('server, agent API and sub-flows in English and Hebrew', [PY, os.path.join(HERE, 'api_bilingual.py')])
    step('sub-flow rules on the server', [PY, os.path.join(HERE, 'sub_api.py')])
    step('charts folder, owner and guests, network', [PY, os.path.join(HERE, 'storage_test.py')])
    step('agents and permissions', [PY, os.path.join(HERE, 'api_test.py')])
    step('the owner\'s app: library, folders, sharing, saving', [PY, os.path.join(HERE, 'app_charts_test.py')])
    step('the main screen: menus, keyboard, widths, tablets (EN/HE)', [PY, os.path.join(HERE, 'screen_test.py')])
    step('MCP connector', [PY, os.path.join(HERE, 'mcp_test.py')])
    step('start-up: tray (mocked Windows), mDNS name, start scripts', [PY, os.path.join(HERE, 'startup_test.py')])
    if '--compare' in args:
        old = args[args.index('--compare') + 1]
        step('same behaviour as ' + os.path.basename(old) + ' (except allowed parts)', [PY, os.path.join(HERE, 'prove_same.py'), old, str(C.APP)] + args[args.index('--compare') + 2:])
    return finish(t0)


def finish(t0):
    bad = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(bad)}/{len(results)} test sets passed in {time.time() - t0:.0f}s" + (' – FAILED: ' + ', '.join(r[0] for r in bad) if bad else ' – all good'))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
