# -*- coding: utf-8 -*-
import json, os, subprocess, sys
import numpy as np
ep = sys.argv[1]; wav = os.path.join(ep, sys.argv[2] if len(sys.argv) > 2 else "src_16k.wav")
pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", wav, "-af", "highpass=f=200,lowpass=f=3500", "-ac", "1", "-ar", "16000",
                      "-f", "s16le", "-"], capture_output=True, check=True).stdout
x = np.frombuffer(pcm, np.int16) / 32768.0; hop = 160; m = len(x) // hop
db = 20 * np.log10(np.sqrt((x[:m * hop].reshape(m, hop) ** 2).mean(1)) + 1e-9)
fl = np.array([np.percentile(db[max(0, i - 150):i + 150], 10) for i in range(0, m, 10)]).repeat(10)[:m]
rel = db - fl
r, o = [], False
for i, v in enumerate(rel):
    if not o and v > 10: o = True; s0 = i
    elif o and v < 6: o = False; r.append([s0 * 0.01, i * 0.01])
if o: r.append([s0 * 0.01, m * 0.01])
mr = []
for a, b in r:
    if mr and a - mr[-1][1] < 0.30: mr[-1][1] = b
    else: mr.append([a, b])
mr = [[round(a, 2), round(b, 2)] for a, b in mr if b - a >= 0.08]
json.dump(mr, open(os.path.join(ep, "speech_map.json"), "w"))
print(f"{len(mr)} runs, {sum(b - a for a, b in mr):.1f} s of speech")
