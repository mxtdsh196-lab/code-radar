#!/usr/bin/env python3
"""build dist/ JS from src/core.js + entry templates (single source of truth)."""
import pathlib, sys
ROOT = pathlib.Path('/storage/emulated/0/Download/Operit/projects/code-radar')
SRC = ROOT/'operit-pkg/code_radar/src'
DIST = ROOT/'operit-pkg/code_radar/dist'

core = (SRC/'core.js').read_text(encoding='utf-8')
# main.js 的头两行注释保留
core_header = "// generated from src/core.js -- do not edit dist directly\n"

main_tpl = (SRC/'main.template.js').read_text(encoding='utf-8')
main_js = main_tpl.replace('/*__CORE__*/', core)
(DIST/'main.js').write_text(main_js, encoding='utf-8')

pk = ROOT/'operit-pkg/code_radar/packages'
for name in ('code_radar_score.js','process_radar_score.js'):
    t = (SRC/(name+'.template')).read_text(encoding='utf-8')
    (pk/name).write_text(t.replace('/*__CORE__*/', core), encoding='utf-8')
print('built dist/main.js + packages/*.js')
