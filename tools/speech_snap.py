import csv, json, os, shutil, subprocess, sys
import numpy as np

HOP = 0.01
PRE, POST = 0.12, 0.18
REACH = 0.45
EXT_MAX = 1.2
JOIN = 0.2
BACK_MAX = 0.5
CAP_POST = 0.25
WORD_EXT, WORD_BACK = 0.6, 0.3
FILL_GAP, FILL_VOICE = 1.5, 0.2


def voice_map(wav):
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", wav, "-af", "highpass=f=200,lowpass=f=3500", "-ac", "1", "-ar", "16000",
                          "-f", "s16le", "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(pcm, np.int16) / 32768.0
    h = int(16000 * HOP); m = len(x) // h
    db = 20 * np.log10(np.sqrt((x[:m * h].reshape(m, h) ** 2).mean(1)) + 1e-9)
    fl = np.array([np.percentile(db[max(0, i - 150):i + 150], 10) for i in range(0, m, 10)]).repeat(10)[:m]
    sp = np.percentile(db, 90)
    on_t = np.maximum(fl + 10, sp - 26)
    off_t = np.maximum(fl + 6, sp - 30)
    v = np.zeros(m, bool); o = False
    for i in range(m):
        if not o and db[i] > on_t[i]: o = True
        elif o and db[i] < off_t[i]: o = False
        v[i] = o
    return db, v


def runs_of(v, gap=0.06, minlen=0.04):
    r, i, n = [], 0, len(v)
    while i < n:
        if v[i]:
            j = i
            while j < n and v[j]: j += 1
            r.append([i * HOP, j * HOP]); i = j
        else: i += 1
    out = []
    for a, b in r:
        if out and a - out[-1][1] < gap: out[-1][1] = b
        else: out.append([a, b])
    return [x for x in out if x[1] - x[0] >= minlen]


def quietest(db, a, b):
    i0, i1 = int(round(a / HOP)), int(round(b / HOP))
    if i1 <= i0: return (a + b) / 2
    return (i0 + int(np.argmin(db[i0:i1]))) * HOP


def gap_point(db, R, a, b, pad_after_a, pad_before_b):
    if b - a >= pad_after_a + pad_before_b: return None
    return quietest(db, a, b)


def snap_start(t, R, db, lo):
    cur = [r for r in R if r[0] < t < r[1]]
    if cur:
        r = cur[0]
        if t - r[0] > REACH: return max(quietest(db, max(t - 0.3, lo), t + 0.1), lo)
        r0 = r[0]
    else:
        nx = [r for r in R if t <= r[0] < t + REACH]
        if not nx: return t
        r0 = nx[0][0]
        touch = [x for x in R if t - JOIN <= x[1] <= t and x[0] >= lo]
        if r0 - t >= 0.06 and not touch: return t
    first = r0
    while True:
        bk = [x for x in R if first - JOIN <= x[1] <= first and x[0] < first and x[0] >= lo]
        if not bk or t - bk[-1][0] > BACK_MAX: break
        first = bk[-1][0]
    r0 = first
    pv = [x for x in R if x[1] <= r0 and x[1] > lo]
    pe = max(pv[-1][1] if pv else lo, lo)
    if r0 - pe >= PRE + 0.04: return round(r0 - PRE, 2)
    return max(quietest(db, pe, r0), lo)


def snap_end(t, R, db, hi, ext=EXT_MAX):
    cur = [r for r in R if r[0] < t < r[1]]
    if cur:
        r = cur[-1]
        if r[1] - t > ext: return min(quietest(db, t - 0.1, min(t + 0.3, hi)), hi)
        r1 = r[1]
    else:
        pv = [r for r in R if t - REACH < r[1] <= t]
        if not pv: return t
        r1 = pv[-1][1]
        touch = [x for x in R if t <= x[0] <= t + JOIN and x[1] <= hi]
        if t - r1 >= 0.08 and not touch: return t
    while True:
        fw = [x for x in R if r1 <= x[0] <= r1 + JOIN and x[1] > r1 and x[1] <= hi]
        if not fw or fw[0][1] - t > ext: break
        r1 = fw[0][1]
    nx = [x for x in R if x[0] >= r1 and x[0] < hi]
    ns = min(nx[0][0] if nx else hi, hi)
    if ns - r1 >= POST + 0.04: return round(r1 + POST, 2)
    return min(quietest(db, r1, ns), hi)


def inside(t, R, margin=0.03):
    return [r for r in R if r[0] + margin < t < r[1] - margin]


def snap_words(ep, R):
    src = sys.argv[sys.argv.index("--words") + 1] if len(sys.argv) > sys.argv.index("--words") + 1 and not sys.argv[sys.argv.index("--words") + 1].startswith("-") else "word_level_aligned.json"
    W = json.load(open(f"{ep}/{src}"))
    flat = [w for seg in W for w in seg["words"] if w["word"].strip()]
    ne = ns = 0
    for i, w in enumerate(flat):
        s0, e0 = w.get("al", [w["start"], w["end"]])
        pe = flat[i - 1].get("al", [0, flat[i - 1]["end"]])[1] if i else 0.0
        nx = flat[i + 1].get("al", [flat[i + 1]["start"]])[0] if i + 1 < len(flat) else 9e9
        s1, e1 = s0, e0
        hit = [r for r in R if r[0] <= e0 + 0.02 and r[1] > e0]
        if hit: e1 = max(e0, min(hit[-1][1], nx - 0.02, e0 + WORD_EXT))
        hs = [r for r in R if r[0] < s0 + 0.02 and r[1] > s0 and r[0] >= s0 - WORD_BACK and r[0] > pe]
        if hs: s1 = hs[0][0]
        w["al"] = [s0, e0]
        if e1 - e0 >= 0.02: ne += 1
        if s0 - s1 >= 0.02: ns += 1
        w["start"], w["end"] = round(s1, 3), round(e1, 3)
    json.dump(W, open(f"{ep}/{src}", "w"), ensure_ascii=False, indent=1)
    print(f"words {len(flat)} · ends extended {ne} · starts moved to onset {ns} -> {src} (aligned times kept in 'al')")


def load_words(ep):
    if os.path.exists(f"{ep}/mobile_words.json"):
        M = json.load(open(f"{ep}/mobile_words.json"))
        if M.get("words"): return [(w["s"], w["e"], w.get("k")) for w in M["words"]]
    for n in ("word_level_aligned.json", "word_level_words.json"):
        if os.path.exists(f"{ep}/{n}"):
            return [(w["start"], w["end"], None) for seg in json.load(open(f"{ep}/{n}")) for w in seg["words"] if w["word"].strip()]
    return []


def voiced(R, a, b):
    return sum(max(0.0, min(b, y) - max(a, x)) for x, y in R)


def main():
    ep = sys.argv[1]; check = "--check" in sys.argv
    wav = next(p for p in (f"{ep}/src_16k.wav", f"{ep}/src_audio.wav") if os.path.exists(p))
    db, v = voice_map(wav); R = runs_of(v); T = len(db) * HOP
    if "--words" in sys.argv: return snap_words(ep, R)
    E = json.load(open(f"{ep}/edit.json"))
    K = E["keep"]
    real = [k for k in K if "gap" not in k]
    kept = lambda t: any(k["s"] <= t < k["e"] for k in real)
    WS = load_words(ep)
    keepw = [(a, b) for a, b, k in WS if (k == 1 if k is not None else kept((a + b) / 2))]
    gone = [(a, b) for a, b, k in WS if (k == 0 if k is not None else not kept((a + b) / 2)) and b - a >= 0.1]
    grown = 0
    for a, b in keepw:
        pc = [k for k in real if k["s"] - 0.3 <= (a + b) / 2 < k["e"] + 0.3]
        if not pc: continue
        k = pc[0]
        if b > k["e"] and not any(x < b and y > k["e"] for x, y in gone):
            if not check: k["e"] = round(b, 2)
            grown += 1
        if a < k["s"] and not any(x < k["s"] and y > a for x, y in gone):
            if not check: k["s"] = round(a, 2)
            grown += 1
    filled = []
    for i in range(len(real) - 1):
        a, b = real[i]["e"], real[i + 1]["s"]
        if K.index(real[i + 1]) != K.index(real[i]) + 1 or not (0.01 < b - a <= FILL_GAP): continue
        if any(x < b and y > a for x, y in gone) or voiced(R, a, b) < FILL_VOICE: continue
        filled.append((a, b))
        if not check: real[i]["e"] = b
    edges = []
    for i, k in enumerate(real):
        ps = real[i - 1]["e"] if i else 0.0
        ns = real[i + 1]["s"] if i + 1 < len(real) else T
        if i == 0 or k["s"] - ps > 0.01: edges.append((i, "s", ps))
        if i + 1 == len(real) or ns - k["e"] > 0.01: edges.append((i, "e", ns))
    bad, moved = [], []
    for i, side, other in edges:
        k = real[i]; t = k[side]
        if side == "s":
            lo = max([other, 0.0] + [y + 0.05 for x, y in gone if y <= t + 0.05])
            n = round(snap_start(t, R, db, min(lo, t)), 2)
        else:
            hi = min([other, T] + [x - 0.05 for x, y in gone if x >= t - 0.05])
            n = round(snap_end(t, R, db, max(hi, t), 2.0 if i + 1 == len(real) else EXT_MAX), 2)
        if abs(n - t) >= 0.02: moved.append((side, t, n))
        if not check: k[side] = n
        left = inside(k[side] if not check else t, R)
        if left: bad.append((side, k[side] if not check else t, left[0]))
    for i in range(len(real) - 1):
        if real[i]["e"] > real[i + 1]["s"]: real[i]["e"] = real[i + 1]["s"]
    caps = None
    if E.get("captions") and E.get("captionClock") == "source" and os.path.exists(f"{ep}/{E['captions']}"):
        rows = list(csv.DictReader(open(f"{ep}/{E['captions']}", encoding="utf-8")))
        fields = list(rows[0].keys()) if rows else []
        spans = [(k["s"], k["e"]) for k in real]
        cm = 0
        for j, r in enumerate(rows):
            s0, e0 = float(r["start"]), float(r["end"])
            pc = [p for p in spans if p[0] - 0.25 <= s0 < p[1]]
            if not pc: continue
            ps, pe = pc[0]
            nxt = float(rows[j + 1]["start"]) if j + 1 < len(rows) else None
            ns, ne = max(s0, ps), e0
            he = [x for x in R if x[0] < e0 and x[1] > e0 - 0.05]
            if he: ne = max(ne, min(he[-1][1] + CAP_POST, pe - 0.01))
            if ne > pe - 0.01: ne = pe - 0.01
            if nxt is not None: ne = min(ne, nxt)
            if abs(ns - s0) >= 0.02 or abs(ne - e0) >= 0.02: cm += 1
            r["start"], r["end"] = f"{ns:.2f}", f"{max(ne, ns + 0.3):.2f}"
        caps = (rows, fields, cm, [])
    print(f"voice runs {len(R)} · cut edges {len(edges)} · moved {len(moved)}" + (" (check only)" if check else ""))
    print(f"piece edges grown to cover kept words: {grown}")
    print(f"voiced gaps kept (no dropped word in them): {len(filled)}")
    for a, b in filled: print(f"  {a:.2f}-{b:.2f} voice {voiced(R, a, b):.2f}s")
    for side, t, n in moved: print(f"  {'start' if side == 's' else 'end  '} {t:.2f} -> {n:.2f}")
    if caps: print(f"captions adjusted {caps[2]}")
    print(f"cuts still inside voice: {len(bad)}")
    for side, t, r in bad: print(f"  {side} {t:.2f} inside {r[0]:.2f}-{r[1]:.2f}")
    if check: return
    shutil.copy(f"{ep}/edit.json", f"{ep}/edit.json.snapbak")
    json.dump(E, open(f"{ep}/edit.json", "w"), ensure_ascii=False, indent=1)
    if caps:
        shutil.copy(f"{ep}/{E['captions']}", f"{ep}/{E['captions']}.snapbak")
        with open(f"{ep}/{E['captions']}", "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=caps[1]); w.writeheader(); w.writerows(caps[0])
    mw = f"{ep}/mobile_words.json"
    if os.path.exists(mw):
        M = json.load(open(mw))
        if "keep" in M: M["keep"] = [[k["s"], k["e"]] for k in real]; json.dump(M, open(mw, "w"), ensure_ascii=False)
    json.dump(R, open(f"{ep}/voice_runs.json", "w"))


if __name__ == "__main__":
    main()
