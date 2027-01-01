#!/usr/bin/env python3
"""打包 toolpkg（唯一打包入口）。用法：python3 tools/pack_toolpkg.py [version]
自动：同步 resources、跑 build_pack、升版本（如传参）、打包、同步 docs 版本/sha/size、复制到导入目录。
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PKG = ROOT / 'operit-pkg' / 'code_radar'
ART_DIR = ROOT / 'operit-pkg' / 'artifacts'
ART = ART_DIR / 'code_radar.toolpkg'
IMPORT_DIR = Path('/data/user/0/app.operit/files/runtime/identities/identity-1797774990985-5441b395/extensions/device/plugins/data/projects/code-radar/operit-pkg/artifacts')

def main():
    ver = sys.argv[1] if len(sys.argv) > 1 else None
    # 1) resources 同步
    for name in ('collect.py', 'code_radar.py', 'process_radar.py'):
        shutil.copy2(ROOT / name, PKG / 'resources' / name)
    # 2) build JS
    subprocess.run([sys.executable, str(ROOT / 'tools' / 'build_pack.py')], check=True)
    # 3) version
    mp = PKG / 'manifest.json'
    m = json.loads(mp.read_text(encoding='utf-8'))
    if ver:
        m['version'] = ver
    ver = m['version']
    mp.write_text(json.dumps(m, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    # 4) zip
    files = ['manifest.json', m['main'], 'dist/ui/index.ui.js']
    files += [sp['entry'] for sp in m['subpackages']]
    files += [r['path'] for r in m.get('resources', [])]
    files = list(dict.fromkeys(files))
    def local(f):
        return f.replace('dist/packages/', 'packages/', 1) if not (PKG / f).is_file() else f
    with zipfile.ZipFile(ART, 'w', zipfile.ZIP_DEFLATED) as z:
        for f in files:
            lp = local(f)
            if not (PKG / lp).is_file():
                raise SystemExit('missing file for zip: ' + f)
            z.write(PKG / lp, f)
    data = ART.read_bytes()
    sha = hashlib.sha256(data).hexdigest()
    size = len(data)
    # 5) docs 同步
    rd = ROOT / 'README.md'
    r = rd.read_text(encoding='utf-8')
    r = re.sub(r'> \*\*v\d+\.\d+\.\d+\*\*', '> **v' + ver + '**', r)
    r = re.sub(r'（版本 \d+\.\d+\.\d+）', '（版本 ' + ver + '）', r)
    rd.write_text(r, encoding='utf-8')

    mkp = ROOT / 'docs' / 'MARKET_RELEASE.md'
    m2 = mkp.read_text(encoding='utf-8')
    m2 = re.sub(r'大小：\d+ 字节', '大小：' + str(size) + ' 字节', m2)
    m2 = re.sub(r'sha256：[0-9a-f]{64}', 'sha256：' + sha, m2)
    m2 = re.sub(r'Release：v[\d.]+ —', 'Release：v' + ver + ' —', m2)
    m2 = re.sub(r'releases/tag/v[\d.]+', 'releases/tag/v' + ver, m2)
    m2 = re.sub(r'releases/download/v[\d.]+/', 'releases/download/v' + ver + '/', m2)
    m2 = re.sub(r'(\n  v)[\d.]+( \\\n  code_radar.toolpkg)', lambda x: x.group(1) + ver + x.group(2), m2)
    m2 = re.sub(r'(\n  )\d+\.\d+\.\d+( \\\n  toolpkg_v2)', lambda x: x.group(1) + ver + x.group(2), m2)
    mkp.write_text(m2, encoding='utf-8')
    clp = ROOT / 'CHANGELOG.md'
    lines = clp.read_text(encoding='utf-8').splitlines(True)
    for i, ln in enumerate(lines):
        if ln.startswith('## '):
            parts = ln.strip().split(' ')
            if len(parts) > 1 and parts[1] != ver:
                parts[1] = ver
                lines[i] = ' '.join(parts) + '\n'
            break
    clp.write_text(''.join(lines), encoding='utf-8')
    # 6) 复制到导入目录
    IMPORT_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ART, IMPORT_DIR / ART.name)
    assert (IMPORT_DIR / ART.name).read_bytes() == data
    print(f'PACKED version={ver} size={size} sha256={sha}')

if __name__ == '__main__':
    main()
