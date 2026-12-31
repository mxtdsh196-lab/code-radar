#!/usr/bin/env python3
"""Parallel corpus scoring (progress appended to progress.log)."""
import json, sys, time, concurrent.futures
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import collect  # noqa: E402
import code_radar  # noqa: E402

files = sorted((HERE / 'corpus').rglob('*.py'))
log = HERE / 'progress.log'
log.write_text('', encoding='utf-8')

def one(f):
    tier = int(f.parent.name.replace('tier', ''))
    cwd = f.parent
    raw = {'target': str(f)}
    jobs = [
        ('ailinter', collect.collect_ailinter),
        ('fixmyslop', collect.collect_fixmyslop),
        ('ai_slop_detector', collect.collect_ai_slop_detector),
        ('codelens', collect.collect_codelens),
        ('jscpd', collect.collect_jscpd),
        ('safe_anything', collect.collect_safe_anything),
        ('codemetrics', collect.collect_codemetrics),
    ]
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        futs = {pool.submit(fn, f, cwd): n for n, fn in jobs}
        for fut in concurrent.futures.as_completed(futs):
            n = futs[fut]
            try:
                raw[n] = fut.result()
            except Exception as e:
                raw[n] = {'available': False, 'reason': str(e)[:120]}
    v = code_radar.aggregate(raw, str(f))
    return {'file': str(f), 'tier': tier, 'verdict': v, 'raw': raw}

rows = []
t0 = time.time()
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    for i, r in enumerate(pool.map(one, files), 1):
        rows.append(r)
        with log.open('a', encoding='utf-8') as lp:
            lp.write(f"{i}/{len(files)} {Path(r['file']).name} tier={r['tier']} {r['verdict']['status']} {r['verdict']['score']}\n")

out = HERE / 'corpus_results.json'
out.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding='utf-8')
print(f'wrote {out} in {time.time()-t0:.1f}s')
