# -*- coding: utf-8 -*-
import argparse, json, subprocess, sys
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("src")
ap.add_argument("--window", nargs=4, type=int, default=[0, 420, 1080, 1080])
ap.add_argument("--caption-band", nargs=2, type=int, default=[1360, 1510])
ap.add_argument("--title-band", nargs=2, type=int, default=[200, 415])
ap.add_argument("--fps", type=float, default=30)
ap.add_argument("--json")
a = ap.parse_args()

W, H = 1080, 1920
SC = 2
def grab(fps, y0, y1, x0=0, x1=1080):
    ww, hh = (x1 - x0) // SC, (y1 - y0) // SC
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", a.src, "-vf", f"fps={fps},crop={x1-x0}:{y1-y0}:{x0}:{y0},scale={ww}:{hh}",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, hh, ww, 3).astype(np.int16)
cb = grab(a.fps, *a.caption_band); n = len(cb); dt = 1 / a.fps
med = np.median(cb[:: max(1, n // 300)], 0)
ink = np.abs(cb - med).sum(3) > 90
area = ink.reshape(n, -1).sum(1)
on = area > max(150, 0.15 * np.median(area))
caps = []; cur = None
for i in range(n):
    if on[i]:
        new = cur is None
        if not new:
            prev = ink[i - 1]; inter = (prev & ink[i]).sum(); uni = (prev | ink[i]).sum()
            new = bool(uni) and inter / uni < 0.6
        if new:
            if cur: cur["e"] = i * dt; caps.append(cur)
            cur = {"s": i * dt, "i0": i}
    elif cur:
        cur["e"] = i * dt; caps.append(cur); cur = None
if cur: cur["e"] = n * dt; caps.append(cur)
caps = [c for c in caps if c["e"] - c["s"] >= 0.15]
for c in caps:
    i0 = c["i0"]; k = min(n - 1, i0 + int(0.4 * a.fps))
    def box(i):
        ys, xs = np.where(ink[i]); return (xs.max() - xs.min() + 1) if len(xs) else 0
    A, B = area[k], box(k)
    c["fadeFrames"] = next((j for j in range(0, k - i0 + 1) if area[i0 + j] >= 0.9 * A), None)
    c["firstBoxRatio"] = round(box(i0) / B, 2) if B else None
    ys, xs = np.where(ink[k]); c["x"] = [int(xs.min() * SC), int(xs.max() * SC)] if len(xs) else None
    c["s"] = round(c["s"], 3); c["e"] = round(c["e"], 3); del c["i0"]

tb = grab(2, *a.title_band)
tink = (tb.min(3) > 230).reshape(len(tb), -1).sum(1)
title_on = tink > 50
title = {"framesWithTitle": round(title_on.mean(), 3)}

x0, y0, ww, wh = a.window
win = grab(10, y0, y0 + wh, x0, x0 + ww)
d = np.abs(np.diff(win, axis=0)).mean((1, 2, 3))
thr = max(18, np.percentile(d, 99) * 0.6) if len(d) else 18
cuts = [round((i + 1) / 10, 3) for i in np.where(d > thr)[0]]
cuts = [c for j, c in enumerate(cuts) if j == 0 or c - cuts[j - 1] > 0.2]

pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", a.src, "-af", "highpass=f=200,lowpass=f=3500", "-ac", "1", "-ar", "16000",
                      "-f", "s16le", "-"], capture_output=True, check=True).stdout
x = np.frombuffer(pcm, np.int16) / 32768.0
hop = 160; m = len(x) // hop
db = 20 * np.log10(np.sqrt((x[:m * hop].reshape(m, hop) ** 2).mean(1)) + 1e-9)
fl = np.array([np.percentile(db[max(0, i - 150):i + 150], 10) for i in range(0, m, 10)]).repeat(10)[:m]
rel = db - fl
runs = []; o = False
for i, v in enumerate(rel):
    if not o and v > 10: o = True; s0 = i
    elif o and v < 6: o = False; runs.append([s0 * 0.01, i * 0.01])
if o: runs.append([s0 * 0.01, m * 0.01])
mr = []
for r in runs:
    if mr and r[0] - mr[-1][1] < 0.30: mr[-1][1] = r[1]
    else: mr.append(r)
mr = [[round(s, 2), round(e, 2)] for s, e in mr if e - s >= 0.06]
on_c = [round(i * 0.01, 2) for i in range(5, m) if db[i] - db[i - 5:i].max() > 18 and db[i] > -40]
on_c = [t for j, t in enumerate(on_c) if j == 0 or t - on_c[j - 1] > 0.3]

def nearest_run(t, key):
    return min(mr, key=lambda r: abs(r[key] - t)) if mr else None
lead = [round(c["s"] - nearest_run(c["s"], 0)[0], 3) for c in caps if mr]
tail = [round(c["e"] - nearest_run(c["e"], 1)[1], 3) for c in caps if mr]
gaps = [round(caps[i + 1]["s"] - caps[i]["e"], 3) for i in range(len(caps) - 1)]
speech_total = sum(e - s for s, e in mr)
covered = 0.0
for s, e in mr:
    for c in caps:
        covered += max(0, min(e, c["e"]) - max(s, c["s"]))
uncap = [r for r in mr if not any(min(r[1], c["e"]) - max(r[0], c["s"]) > 0.1 for c in caps)]

dur = n * dt
I = subprocess.run(["ffmpeg", "-hide_banner", "-i", a.src, "-af", "ebur128", "-f", "null", "-"], capture_output=True,
                   text=True).stderr
lufs = next((float(l.split("I:")[1].split("LUFS")[0]) for l in reversed(I.splitlines()) if " I:" in l), None)

q = lambda v: [round(float(np.percentile(v, p)), 3) for p in (10, 50, 90)] if len(v) else None
out = {
    "durationSec": round(dur, 2), "integratedLufs": lufs,
    "captions": {"count": len(caps), "perMin": round(len(caps) / dur * 60, 1),
                 "durSec_p10_50_90": q([c["e"] - c["s"] for c in caps]),
                 "gapSec_p10_50_90": q(gaps), "backToBackShare": round(np.mean([g < 0.05 for g in gaps]), 2) if gaps else None,
                 "leadSec_p10_50_90 (caption start - speech start)": q(lead),
                 "tailSec_p10_50_90 (caption end - speech end)": q(tail),
                 "speechCoveredShare": round(covered / speech_total, 2) if speech_total else None,
                 "speechRunsWithoutCaption": uncap,
                 "fadeFrames_median_at_fps": float(np.median([c["fadeFrames"] for c in caps if c["fadeFrames"] is not None])) if caps else None,
                 "firstFrameBoxRatio_median": float(np.median([c["firstBoxRatio"] for c in caps if c["firstBoxRatio"]])) if caps else None,
                 "list": caps},
    "title": title,
    "cuts": {"count": len(cuts), "times": cuts, "avgClipSec": round(dur / (len(cuts) + 1), 2)},
    "speech": {"runs": len(mr), "totalSec": round(speech_total, 2), "list": mr},
    "onsetCandidates": on_c,
    "fps": a.fps,
}
if a.json:
    json.dump(out, open(a.json, "w"), ensure_ascii=False, indent=1)
c = out["captions"]
print(f"{dur:.1f}s  {lufs} LUFS  captions {c['count']} ({c['perMin']}/min)  dur {c['durSec_p10_50_90']}  gap {c['gapSec_p10_50_90']}  back-to-back {c['backToBackShare']}")
print(f"lead {c['leadSec_p10_50_90 (caption start - speech start)']}  tail {c['tailSec_p10_50_90 (caption end - speech end)']}  speech covered {c['speechCoveredShare']}  uncaptioned runs {len(c['speechRunsWithoutCaption'])}")
print(f"entrance: 90% ink after {c['fadeFrames_median_at_fps']} frames @{a.fps}fps, first-frame box {c['firstFrameBoxRatio_median']}")
print(f"title on {title['framesWithTitle']*100:.0f}% of frames  cuts {len(cuts)} (avg clip {out['cuts']['avgClipSec']}s)  speech runs {len(mr)} ({speech_total:.1f}s)  onsets {len(on_c)}")
