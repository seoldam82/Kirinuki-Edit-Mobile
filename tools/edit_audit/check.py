# -*- coding: utf-8 -*-
import csv, json, sys, wave, numpy as np

W = wave.open("fin_audio.wav", "rb")
sr = W.getframerate()
x = np.frombuffer(W.readframes(W.getnframes()), dtype="<i2").astype(np.float32) / 32768
H = int(0.01 * sr)
n = len(x) // H
rms = np.sqrt(np.maximum(1e-12, (x[: n * H] ** 2).reshape(n, H).mean(1)))
db = 20 * np.log10(rms)
def d(t):
    i = int(round(t / 0.01))
    return float(db[min(max(i, 0), n - 1)])
SPEED = json.load(open("edit.json", encoding="utf-8")).get("speed", 1.0)
KEEP = json.load(open("edit.json", encoding="utf-8"))["keep"]

pct = np.percentile(db, [5, 30, 50, 70, 95])
print("레벨 분포 5/30/50/70/95%%: %s" % " ".join("%.1f" % v for v in pct))
VOICE = float((pct[0] + pct[4]) / 2)
SIL = float(pct[0] + 6)
print("말 문턱 %.1f dB · 조용 문턱 %.1f dB" % (VOICE, SIL))

def onset(t0, t1):
    i0, i1 = int(t0 / 0.01), int(t1 / 0.01)
    for i in range(max(0, i0), min(n - 3, i1)):
        if db[i] > VOICE and db[i + 1] > VOICE and db[i + 2] > VOICE:
            return i * 0.01
    return None

rows = list(csv.DictReader(open("captions.csv", encoding="utf-8-sig")))
lines = [r for r in rows if r["speaker"] != "제목"]
hms = lambda s: sum(f * float(v) for f, v in zip((3600, 60, 1), s.split(":")))
bad = []
print("")
print("[자막] 줄 시각(완성본) · 뜬 뒤 0.35초 최대 · 가까운 골")
for r in lines:
    t = hms(r["start"]) / SPEED
    after = max(db[int(t / 0.01) : int((t + 0.35) / 0.01)])
    w0, w1 = max(0, int((t - 0.15) / 0.01)), int((t + 0.15) / 0.01)
    loc = db[w0:w1]
    dip = (w0 + int(np.argmin(loc))) * 0.01
    before = min(db[int((t - 0.30) / 0.01) : int(t / 0.01)]) if t > 0.3 else -99
    flag = ""
    if after < VOICE:
        flag = "  <== 빈 자리 (뜬 뒤 0.35초 말 없음)"
    elif before > VOICE and d(dip) > float(np.mean(loc)) - 6:
        flag = "  <== 낱말 가운데 (앞뒤로 골이 없다)"
    if flag:
        bad.append((t, r["text"], None, flag.strip()))
    print("  %6.2f  %-24s 뒤 %5.1f  골 %+.2f(%.0f)%s" % (t, r["text"], after, dip - t, d(dip), flag))

print("\n[이음매] 컷 자리 앞뒤 0.05초 최대 레벨 (말 문턱 %.1f 넘으면 낱말을 물었을 수 있다)" % VOICE)
PAD = 0.05
acc = 0.0
joins = []
for k in KEEP[:-1]:
    acc += k["e"] - k["s"]
    joins.append(acc / SPEED)
for j in joins:
    a = max(db[max(0, int((j - PAD) / 0.01)) : int(j / 0.01)]) if j > PAD else -99
    b = max(db[int(j / 0.01) : int((j + PAD) / 0.01)])
    f = "  <== " + ("앞뒤 다" if a > VOICE and b > VOICE else "앞" if a > VOICE else "뒤") + " 말 중" if (a > VOICE or b > VOICE) else ""
    if f:
        bad.append((j, "이음매", None, f.strip()))
    print("  %6.2f  앞 %.1f  뒤 %.1f%s" % (j, a, b, f))

print("\n문제 %d건" % len(bad))
for t, txt, gap, f in bad:
    print("  %6.2f  %-24s %s" % (t, txt, f))
