# -*- coding: utf-8 -*-
import json, numpy as np, wave

def env(path, hop=0.02):
    w = wave.open(path); sr = w.getframerate()
    x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(float) / 32768
    H = int(hop * sr); n = len(x) // H
    return 20 * np.log10(np.sqrt((x[:n*H] ** 2).reshape(n, H).mean(1)) + 1e-9)

H = 0.02
E = json.load(open('edit.json', encoding='utf-8'))
SP = E.get('speed', 1.0)
K = [(k['s'], k['e'], k.get('gainDb', 0)) for k in E['keep']]
RUNS = [tuple(r) for r in json.load(open('speech_map.json'))]
GAIN = 7.6
STRONG, WEAK, GAP, MINLEN = -52 + GAIN, -60 + GAIN, 0.16, 0.10

exp, acc, cut = [], 0.0, []
for s, e, gdb in K:
    for r0, r1 in RUNS:
        a, b = max(r0, s), min(r1, e)
        if b - a > 0.08:
            exp.append(((acc + a - s) / SP, (acc + b - s) / SP, r0, r1, a > r0 + 0.02 or b < r1 - 0.02, gdb))
    acc += e - s
D = env('fin_audio.wav')
SRC = env('src_audio.wav')
SRCB = env('src_level.wav')
SRCM = SRC

def talk(arr, a, b, thr):
    return float((arr[int(a/H):int(b/H)] > thr).sum()) * H

print('원본 덩이            -> 완성본 자리        말 시간(원본/완성본, 배속 보정)')
bad = 0
for a, b, r0, r1, trimmed, gdb in exp:
    want = talk(SRCM, max(r0, 0), r1, -52)
    if trimmed:
        pass
    got_s = talk(D, a - 0.05, b + 0.05, -52 + GAIN + gdb)
    src_s = talk(SRCM, max(r0 if not trimmed else 0, 0), r1, -52) if not trimmed else None
    if trimmed:
        src_s = None
        f = '  [덩이 일부만 씀 - 건너뜀]'
    else:
        d = got_s * SP - src_s
        tol = max(0.10, 0.025 * (r1 - r0))
        f = '' if abs(d) <= tol else '  <== 말이 %.2f초 %s' % (abs(d), '모자람' if d < 0 else '더 남')
        if f: bad += 1
    print('  %5.2f-%5.2f -> %5.2f-%5.2f   %s / %.2f%s'
          % (r0, r1, a, b, ('%.2f' % src_s) if src_s is not None else '   -', got_s * SP, f))
print('')
print('말이 깎인 덩이 %d개' % bad)
