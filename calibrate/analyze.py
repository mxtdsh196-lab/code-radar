#!/usr/bin/env python3
"""Which dimension actually tracks planted defect tier?"""
import json
from pathlib import Path
from itertools import combinations

HERE = Path(__file__).resolve().parent
rows = json.loads((HERE / 'corpus_results.json').read_text(encoding='utf-8'))

DIMS = ['ailinter', 'fixmyslop', 'ai_slop_detector', 'codelens', 'jscpd']


def spearman(xs, ys):
    def rank(v):
        s = sorted(range(len(v)), key=lambda i: v[i])
        r = [0.0] * len(v)
        i = 0
        while i < len(s):
            j = i
            while j + 1 < len(s) and v[s[j + 1]] == v[s[i]]:
                j += 1
            avg = (i + j) / 2.0 + 1
            for k in range(i, j + 1):
                r[s[k]] = avg
            i = j + 1
        return r
    rx, ry = rank(xs), rank(ys)
    n = len(xs)
    mx, my = sum(rx) / n, sum(ry) / n
    num = sum((rx[i] - mx) * (ry[i] - my) for i in range(n))
    den = (sum((rx[i] - mx) ** 2 for i in range(n)) * sum((ry[i] - my) ** 2 for i in range(n))) ** 0.5
    return num / den if den else 0.0


tiers = [r['tier'] for r in rows]
print('n =', len(rows))
print('\n== Spearman correlation with tier (negative = higher health => lower tier) ==')
corr = {}
for d in DIMS:
    vals, keep = [], []
    for r in rows:
        h = (r['verdict']['dimensions'].get(d) or {}).get('health')
        if isinstance(h, (int, float)):
            vals.append(h)
            keep.append(r['tier'])
    c = spearman(vals, keep) if len(vals) >= 3 else None
    corr[d] = c
    rng = (round(min(vals), 1), round(max(vals), 1)) if vals else None
    print(f'  {d:18} n={len(vals):2}  rho={c if c is None else round(c, 3)}  range={rng}')

# mean health per tier, per dimension
print('\n== mean health by tier ==')
print(f"{'tier':>4} " + ' '.join(f'{d[:12]:>12}' for d in DIMS))
for t in range(4):
    cells = []
    for d in DIMS:
        vs = [(r['verdict']['dimensions'].get(d) or {}).get('health') for r in rows if r['tier'] == t]
        vs = [v for v in vs if isinstance(v, (int, float))]
        cells.append(f'{sum(vs)/len(vs):12.1f}' if vs else f"{'n/a':>12}")
    print(f'{t:>4} ' + ' '.join(cells))

# separation: does the 4-tier mean ordering come out monotone with a given weight set?
print('\n== tier separation under candidate weight sets ==')

def tier_means(weights):
    means = []
    for t in range(4):
        vs = []
        for r in rows:
            if r['tier'] != t:
                continue
            num = den = 0.0
            for d, w in weights.items():
                h = (r['verdict']['dimensions'].get(d) or {}).get('health')
                if isinstance(h, (int, float)) and w > 0:
                    num += h * w
                    den += w
            if den:
                vs.append(num / den)
        means.append(sum(vs) / len(vs) if vs else float('nan'))
    return means

cands = {
    'current 0.40/0.35/0.25 (revhive dead)': {'ailinter': .40, 'revhive': .35, 'fixmyslop': .25},
    'ailinter+fixmyslop only (same as above after renorm)': {'ailinter': .40, 'fixmyslop': .25},
    'equal ailinter/fixmyslop': {'ailinter': .5, 'fixmyslop': .5},
    'with ai_slop_detector 0.30/0.20/0.50': {'ailinter': .30, 'fixmyslop': .20, 'ai_slop_detector': .50},
    'with ai_slop_detector 0.25/0.15/0.60': {'ailinter': .25, 'fixmyslop': .15, 'ai_slop_detector': .60},
    'ai_slop_detector only': {'ai_slop_detector': 1.0},
}
for name, w in cands.items():
    m = tier_means(w)
    mono = all(m[i] > m[i + 1] for i in range(3))
    gap = m[0] - m[3]
    print(f'  {name:<55} means={[round(x,1) for x in m]} mono={mono} gap0-3={gap:.1f}')
