#!/usr/bin/env python3
"""Build a labelled calibration corpus: 4 tiers x N variants of Python files.

Tier = planted defect load. 0 clean .. 3 severe. The label is the intended
quality, not a claim about real bug counts.
"""
import random, shutil
from pathlib import Path

OUT = Path(__file__).resolve().parent / 'corpus'

CLEAN = '''"""{mod}: small, typed helpers."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Record:
    key: str
    value: int


def total(records: list[Record]) -> int:
    """Sum record values."""
    return sum(r.value for r in records)


def by_key(records: list[Record], key: str) -> list[Record]:
    """Filter records whose key matches."""
    return [r for r in records if r.key == key]


def clamp01(x: float) -> float:
    """Clamp a float into [0, 1]."""
    if x < 0.0:
        return 0.0
    if x > 1.0:
        return 1.0
    return x
'''

MILD = '''"""{mod}: helpers (a few rough edges)."""
import os
import sys

def total(records):
    # sum it
    s = 0
    for r in records:
        s = s + r
    return s

def by_key(records, key):
    out = []
    for r in records:
        if r[0] == key:
            out.append(r)
    return out

def clamp01(x):
    if x < 0:
        return 0
    if x > 1:
        return 1
    return x
'''

MODERATE = '''"""{mod}: helpers."""
import os, sys, json

def total(records):
    s = 0
    for r in records:
        for k in r:
            if k == 'v':
                if r[k] > 0:
                    s += r[k]
                else:
                    s += 0
    return s

def by_key(records, key):
    try:
        out = []
        for r in records:
            if r.get('k') == key:
                out.append(r)
        return out
    except Exception:
        pass

def clamp01(x):
    if x < 0:
        return 0
    elif x > 1:
        return 1
    else:
        return x

def placeholder():
    return None
'''

SEVERE = '''"""{mod}: helpers."""
import os, sys, json, re, math

API_KEY = "sk-1234567890abcdef1234567890abcdef"

def total(records):
    s = 0
    for r in records:
        for k in r:
            for kk in r:
                for kkk in r:
                    if kkk == 'v':
                        if r[kkk] is not None:
                            if r[kkk] > 0:
                                s += r[kkk]
                            else:
                                s += 0
    return s

def by_key(records, key):
    try:
        out = []
        for r in records:
            if r.get('k') == key:
                out.append(r)
        return out
    except Exception:
        pass

def unimplemented(a, b):
    raise NotImplementedError

def dup_one(records):
    s = 0
    for r in records:
        for k in r:
            for kk in r:
                for kkk in r:
                    if kkk == 'v':
                        if r[kkk] is not None:
                            if r[kkk] > 0:
                                s += r[kkk]
                            else:
                                s += 0
    return s

def dup_two(records):
    s = 0
    for r in records:
        for k in r:
            for kk in r:
                for kkk in r:
                    if kkk == 'v':
                        if r[kkk] is not None:
                            if r[kkk] > 0:
                                s += r[kkk]
                            else:
                                s += 0
    return s
'''

TEMPLATES = {0: CLEAN, 1: MILD, 2: MODERATE, 3: SEVERE}


def main() -> int:
    shutil.rmtree(OUT, ignore_errors=True)
    n = 0
    for tier, tpl in TEMPLATES.items():
        d = OUT / f'tier{tier}'
        d.mkdir(parents=True, exist_ok=True)
        for i in range(6):
            name = f'cal_{tier}_{i}'
            body = tpl.format(mod=name)
            # small deterministic variation so files are not byte-identical
            body += f'\n\nCONST_{i} = {i}\n'
            (d / f'{name}.py').write_text(body, encoding='utf-8')
            n += 1
    print(f'wrote {n} files to {OUT}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
