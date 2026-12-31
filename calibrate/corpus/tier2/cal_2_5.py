"""cal_2_5: helpers."""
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


CONST_5 = 5
