#!/usr/bin/env python3
"""Release gate: run before publishing. Non-zero exit on any failure."""
import json, hashlib, zipfile, subprocess, sys, re
from pathlib import Path
ROOT = Path('/storage/emulated/0/Download/Operit/projects/code-radar')
PKG = ROOT/'operit-pkg/code_radar'
ART = ROOT/'operit-pkg/artifacts/code_radar.toolpkg'
fails=[]
def check(name, cond, detail=''):
    print(('PASS ' if cond else 'FAIL ')+name+((('  | '+str(detail)[:200]) if detail else '')))
    if not cond: fails.append(name)

m=json.loads((PKG/'manifest.json').read_text(encoding='utf-8'))
ver=m['version']
rd=(ROOT/'README.md').read_text(encoding='utf-8')
cl=(ROOT/'CHANGELOG.md').read_text(encoding='utf-8')
mk=(ROOT/'docs/MARKET_RELEASE.md').read_text(encoding='utf-8')
check('manifest.version present', bool(ver), ver)
mtop=re.search(r'^##\s+(\d+\.\d+\.\d+)', cl, re.M)
check('CHANGELOG top entry == version', bool(mtop) and mtop.group(1)==ver, mtop.group(1) if mtop else None)
check('README carries version', ('v'+ver) in rd)
check('MARKET_RELEASE tag == version', ('Release：v'+ver) in mk)
check('artifact exists', ART.is_file())
sha=hashlib.sha256(ART.read_bytes()).hexdigest() if ART.is_file() else ''
check('docs sha == artifact sha', bool(sha) and sha in mk, sha[:16])
files=[m['main']]+[sp['entry'] for sp in m['subpackages']]+[r['path'] for r in m.get('resources',[])]
z=zipfile.ZipFile(ART); names=set(z.namelist())
for f in files: check('zip has '+f, f in names)
for r in m.get('resources',[]):
    local=(PKG/r['path'])
    if not local.is_file():
        local=PKG/r['path'].replace('dist/packages/','packages/',1)
    try: same=z.read(r['path'])==local.read_bytes()
    except Exception: same=False
    check('resource identical: '+r['key'], same)
for j in ['dist/main.js','packages/code_radar_score.js','packages/process_radar_score.js']:
    rc=subprocess.run(['node','--check',str(PKG/j)],capture_output=True)
    check('node --check '+j, rc.returncode==0, rc.stderr.decode()[:200])
for py in ['collect.py','code_radar.py','process_radar.py']:
    rc=subprocess.run(['python3','-m','py_compile',str(ROOT/py)],capture_output=True)
    check('py_compile '+py, rc.returncode==0, rc.stderr.decode()[:200])
rc=subprocess.run(['python3',str(ROOT/'code_radar.py'),'--self-test'],capture_output=True,text=True)
check('code_radar self-test 7/7', '7/7' in rc.stdout, (rc.stdout+rc.stderr)[:200])
rc=subprocess.run(['python3',str(ROOT/'process_radar.py'),'--self-test'],capture_output=True,text=True)
check('process_radar self-test', 'ok' in rc.stdout, (rc.stdout+rc.stderr)[:200])
src=(ROOT/'code_radar.py').read_text(encoding='utf-8')
check('gitleaks:allow marker present', '# gitleaks:allow' in src)
print('RELEASE CHECK ' + ('PASS' if not fails else 'FAILED: '+', '.join(fails)))
sys.exit(0 if not fails else 1)
