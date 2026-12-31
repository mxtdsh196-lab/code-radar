"""cal_1_4: helpers (a few rough edges)."""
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


CONST_4 = 4
