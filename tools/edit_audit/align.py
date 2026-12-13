# -*- coding: utf-8 -*-
import numpy as np, re
from syllables import S, HOP, syl

THR, GAP, MINLEN = -55, 0.11, 0.08

def subs(a, b):
    i0, i1 = int(a / HOP), int(b / HOP)
    on = S[i0:i1] > THR
    out, i = [], 0
    while i < len(on):
        if on[i]:
            j = i
            while j + 1 < len(on) and on[j + 1]: j += 1
            s, e = (i0 + i) * HOP, (i0 + j + 1) * HOP
            if out and s - out[-1][1] < GAP: out[-1][1] = e
            else: out.append([s, e])
            i = j + 1
        else: i += 1
    return [(round(x, 2), round(y, 2)) for x, y in out if y - x >= MINLEN]

def split(chunks, counts):
    N = sum(counts) if isinstance(counts, list) else counts
    C = len(chunks)
    if C == 0 or N < C: return None
    dur = [e - s for s, e in chunks]
    rate = N / sum(dur)
    INF = 1e18
    best = [[INF] * (N + 1) for _ in range(C + 1)]
    back = [[0] * (N + 1) for _ in range(C + 1)]
    best[0][0] = 0
    for c in range(1, C + 1):
        for n in range(c, N - (C - c) + 1):
            for k in range(1, n - (c - 1) + 1):
                p = best[c - 1][n - k]
                if p >= INF: continue
                v = p + (dur[c - 1] - k / rate) ** 2
                if v < best[c][n]: best[c][n], back[c][n] = v, k
    if best[C][N] >= INF: return None
    take, n = [], N
    for c in range(C, 0, -1):
        k = back[c][n]; take.append(k); n -= k
    return list(reversed(take)), rate

def line_times(run, lines):
    ch = subs(run[0] - 0.08, run[1] + 0.08)
    counts = [syl(t) for t in lines]
    N = sum(counts)
    r = split(ch, N)
    if not r: return None, ch, None
    take, rate = r
    edges = []
    n = 0
    for (s, e), k in zip(ch, take):
        for i in range(k):
            edges.append((n + i, s + (e - s) * i / k))
        n += k
    edges.append((N, ch[-1][1]))
    pos, out = 0, []
    for c in counts:
        out.append(round(edges[pos][1], 2)); pos += c
    return out, ch, take
