"""Prove that two builds of FlowChartCreation.html behave the same.

Compares, part by part:
  scripts   syntax trees (acorn) - layout, comments and quote style do not count, any code change does
  styles    minified with csso    - layout does not count, any rule change does
  markup    page HTML outside scripts and styles, whitespace collapsed
  guides    the embedded guides (JSON)
The version number and the build date are ignored. Prints each differing part.
Usage: python3 tests/prove_same.py OLD.html NEW.html [--allow NAME ...]   exit 0 = same (except allowed parts)
"""
import hashlib, json, os, re, subprocess, sys, tempfile
here = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(here)
NAMES = ['About block', 'boot watchdog', 'Mermaid', 'checker (simple.js)', 'arrows (arrows.js)', 'layout (levels.js)',
         'live editing (live.js)', 'guides', 'jsPDF', 'application (src/app)']


def parts(path):
    html = open(path, encoding='utf-8').read()
    v = re.search(r"APP_VERSION = '([^']+)'", html).group(1); d = re.search(r"BUILD_DATE = '([^']+)'", html).group(1)
    html = html.replace("'" + v + "'", "'VER'").replace("'" + d + "'", "'DATE'").replace('FlowChartCreation v' + v, 'FlowChartCreation vVER')
    scripts = re.findall(r'<script([^>]*)>(.*?)</script>', html, flags=re.S)
    styles = re.findall(r'<style>(.*?)</style>', html, flags=re.S)
    markup = re.sub(r'<script[^>]*>.*?</script>', '<script/>', html, flags=re.S)
    markup = re.sub(r'<style>.*?</style>', '<style/>', markup, flags=re.S)
    return scripts, styles, re.sub(r'\s+', ' ', markup).strip()


def node(script, *args):
    return subprocess.run(['node', os.path.join(here, script), *args], check=True, cwd=ROOT)


def asts(scripts):
    with tempfile.TemporaryDirectory() as d:
        i, o = os.path.join(d, 'i.json'), os.path.join(d, 'o.json')
        json.dump(scripts, open(i, 'w', encoding='utf-8'))
        node('ast_dump.js', i, o)
        return json.load(open(o, encoding='utf-8'))


def css_min(css):
    with tempfile.TemporaryDirectory() as d:
        i = os.path.join(d, 'a.css'); open(i, 'w', encoding='utf-8').write(css)
        r = subprocess.run(['node', '-e', "const c=require('csso');const fs=require('fs');process.stdout.write(c.minify(fs.readFileSync(process.argv[1],'utf8'),{restructure:false}).css)", i],
                           capture_output=True, text=True, check=True, cwd=ROOT)
        # spellings with the same meaning: spaces after commas, 0.5 / .5, and the quote character (custom property
        # values are kept as written by csso, so these are evened out here - nothing else is)
        out = re.sub(r'\s*,\s*', ',', r.stdout)
        out = re.sub(r'(?<![\d.])0\.(\d)', r'.\1', out)
        return out.replace("'", '"')


def main(old, new, allow):
    so, sto, mo = parts(old); sn, stn, mn = parts(new)
    report, diff = [], []
    def res(name, same):
        report.append(('same      ' if same else ('ALLOWED   ' if name in allow else 'DIFFERENT ')) + name)
        if not same and name not in allow: diff.append(name)
    res('markup', mo == mn)
    res('styles', len(sto) == len(stn) and all(css_min(a) == css_min(b) for a, b in zip(sto, stn)))
    if len(so) != len(sn):
        print('different number of scripts:', len(so), len(sn)); return 1
    js_idx = [k for k, (attr, _) in enumerate(so) if 'json' not in attr]
    big = {k for k in js_idx if NAMES[k] in ('Mermaid', 'jsPDF')}
    ta = asts([so[k][1] for k in js_idx if k not in big]); tb = asts([sn[k][1] for k in js_idx if k not in big])
    t = iter(zip(ta, tb))
    for k, ((attr, a), (_, b)) in enumerate(zip(so, sn)):
        name = NAMES[k] if k < len(NAMES) else f'script {k}'
        if 'json' in attr: res(name, json.loads(a.replace('<\\/', '</')) == json.loads(b.replace('<\\/', '</'))); continue
        if k in big: res(name, hashlib.sha256(a.encode()).digest() == hashlib.sha256(b.encode()).digest()); continue
        x, y = next(t)
        if x.startswith('PARSE ERROR') or y.startswith('PARSE ERROR'): res(name + ' (' + (x if x.startswith('PARSE') else y)[:80] + ')', False); continue
        res(name, x == y)
    print('\n'.join(report))
    print('\nRESULT:', 'SAME' if not diff else 'DIFFERENT: ' + ', '.join(diff))
    return 1 if diff else 0


if __name__ == '__main__':
    a = sys.argv[1:]; allow = a[a.index('--allow') + 1:] if '--allow' in a else []
    sys.exit(main(a[0], a[1], allow))
