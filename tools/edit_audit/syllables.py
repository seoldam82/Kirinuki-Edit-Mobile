# -*- coding: utf-8 -*-
import numpy as np, wave, re

def env(path='src_audio.wav', hop=0.01):
    w = wave.open(path); sr = w.getframerate()
    x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(float) / 32768
    H = int(hop * sr); n = len(x) // H
    return 20 * np.log10(np.sqrt((x[:n*H] ** 2).reshape(n, H).mean(1)) + 1e-9), hop

DB, HOP = env()
BAND, _ = env('src_level.wav')
E = np.maximum(DB, BAND - 6)
K = np.array([1, 2, 3, 2, 1], float); K /= K.sum()
S = np.convolve(E, K, 'same')
n = len(S)
syl = lambda t: len(re.findall(r'[가-힣]', t))

def peaks(a, b, want):
    i0, i1 = int(a / HOP), min(n, int(b / HOP))
    seg = S[i0:i1]
    cand = []
    for i in range(1, len(seg) - 1):
        if seg[i] >= seg[i-1] and seg[i] > seg[i+1]:
            l = seg[:i].min() if i else seg[i]
            r = seg[i+1:].min() if i + 1 < len(seg) else seg[i]
            j = i
            while j > 0 and seg[j-1] < seg[j]: j -= 1
            k = i
            while k < len(seg) - 1 and seg[k+1] < seg[k]: k += 1
            prom = seg[i] - max(seg[j], seg[k])
            cand.append((prom, i))
    cand.sort(reverse=True)
    out = []
    for prom, i in cand:
        if all(abs(i - j) >= 6 for _, j in out):
            out.append((prom, i))
        if len(out) == want: break
    return sorted((i0 + i) * HOP for _, i in out), len(cand)

def valley_before(t, back=0.16):
    i = int(t / HOP); j = max(0, int((t - back) / HOP))
    if j >= i: return t
    return (j + int(np.argmin(S[j:i]))) * HOP
