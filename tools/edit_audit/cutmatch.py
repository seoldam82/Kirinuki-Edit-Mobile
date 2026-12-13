# -*- coding: utf-8 -*-
import subprocess, numpy as np, json

W = H = 64
FPS = 50
CROP = json.load(open('edit.json', encoding='utf-8'))['crop']
SRC = json.load(open('edit.json', encoding='utf-8'))['source']

def frames():
    cmd = ['ffmpeg', '-v', 'error', '-i', SRC, '-vf',
           'crop=%d:%d:%d:%d,fps=%d,scale=%d:%d,format=gray' % (CROP['w'], CROP['h'], CROP['x'], CROP['y'], FPS, W, H),
           '-f', 'rawvideo', '-']
    buf = subprocess.run(cmd, capture_output=True).stdout
    n = len(buf) // (W * H)
    return np.frombuffer(buf[:n*W*H], np.uint8).reshape(n, H, W).astype(np.int16)

F = frames() if __name__ != '_' else None

def diff(a, b):
    A = F[int(round(a*FPS))].reshape(8, 8, 8, 8).mean((1, 3))
    B = F[int(round(b*FPS))].reshape(8, 8, 8, 8).mean((1, 3))
    return float(np.abs(A - B).max())

def best(out_lo, out_hi, remove, step=0.02):
    cand = []
    t = out_lo
    while t <= out_hi:
        cand.append((diff(t, t + remove), round(t, 2)))
        t += step
    cand.sort()
    return cand[0], cand[-1]

if __name__ == '__main__':
    print('프레임 %d장 (%.1ffps, %dx%d, 크롭 적용)' % (len(F), FPS, W, H))
