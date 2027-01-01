# -*- coding: utf-8 -*-
import io, json, os, re, sys, wave

FROM = sys.argv[sys.argv.index("--from") + 1] if "--from" in sys.argv else None
if not FROM and os.environ.get("ALLOW_AI") != "1":
    sys.exit("재전사는 막혀 있다 (CLAUDE.md: 재전사 기본 0회). 사용자 허락을 받은 뒤 ALLOW_AI=1 을 붙인다.")

import numpy as np

work = os.path.abspath(sys.argv[1])
ALIGN = "--align" in sys.argv
TOOLS = os.path.dirname(os.path.abspath(__file__))
rest = [a for a in sys.argv[2:] if a != "--from" and a != FROM and a != "--align"]
wav = rest[0] if rest else "src_loud.wav"
os.chdir(work)
os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS", "1")


def speech_chunks():
    if os.path.exists("speech_map.json"):
        return [tuple(x) for x in json.load(io.open("speech_map.json", encoding="utf-8"))], "speech_map.json"
    src = "src_audio.wav" if os.path.exists("src_audio.wav") else wav
    w = wave.open(src); sr = w.getframerate(); ch = w.getnchannels()
    x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(float) / 32768
    if ch > 1:
        x = x.reshape(-1, ch).mean(1)
    H = int(0.02 * sr); n = len(x) // H
    L = 20 * np.log10(np.sqrt((x[:n * H] ** 2).reshape(n, H).mean(1)) + 1e-9)
    floor = float(np.percentile(L, 10))
    WEAK, STRONG = max(-60.0, floor + 7), max(-52.0, floor + 14)
    on, runs, i = L > WEAK, [], 0
    while i < n:
        if on[i]:
            j = i
            while j + 1 < n and on[j + 1]:
                j += 1
            if L[i:j + 1].max() > STRONG:
                runs.append([i * 0.02, (j + 1) * 0.02])
            i = j + 1
        else:
            i += 1
    out = []
    for a, b in runs:
        if out and a - out[-1][1] < 0.30:
            out[-1][1] = b
        else:
            out.append([a, b])
    return [(round(a, 2), round(b, 2)) for a, b in out if b - a >= 0.10], "%s %.0f/%.0f (바닥 %.0f)" % (src, STRONG, WEAK, floor)


if FROM:
    out = json.load(io.open(FROM, encoding="utf-8"))
else:
    from faster_whisper import WhisperModel
    mp = os.environ.get("WHISPER_MODEL") or next((p for p in [os.path.expanduser("~/models/large-v3"), "/home/user/models/large-v3"] if os.path.exists(p + "/model.bin")), "large-v3")
    m = WhisperModel(mp, device="cpu", compute_type="int8")
    _w = wave.open(wav); assert _w.getframerate() == 16000 and _w.getnchannels() == 1, "need 16 kHz mono wav"
    audio = np.frombuffer(_w.readframes(_w.getnframes()), np.int16).astype(np.float32) / 32768
    segments, _ = m.transcribe(audio, language="ko", word_timestamps=True, vad_filter=False,
                               beam_size=5, condition_on_previous_text=False)
    out = []
    for s in segments:
        out.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip(),
                    "words": [{"start": round(w.start, 2), "end": round(w.end, 2), "word": w.word} for w in (s.words or [])]})

CH, basis = speech_chunks()

def envelope(path, hop=0.01):
    w = wave.open(path); sr = w.getframerate(); ch = w.getnchannels()
    x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(float) / 32768
    if ch > 1:
        x = x.reshape(-1, ch).mean(1)
    H = int(hop * sr); n = len(x) // H
    e = 20 * np.log10(np.sqrt((x[:n * H] ** 2).reshape(n, H).mean(1)) + 1e-9)
    k = np.array([1, 2, 3, 2, 1], float); k /= k.sum()
    return np.convolve(e, k, "same")


HOP = 0.01
if os.environ.get("MUSIC_BED") == "1":
    import subprocess
    _p = subprocess.run(["ffmpeg", "-v", "error", "-i", wav, "-af", "highpass=f=200,lowpass=f=3500", "-ac", "1", "-ar", "16000",
                         "-f", "s16le", "-"], capture_output=True, check=True).stdout
    _x = np.frombuffer(_p, np.int16) / 32768.0; _m = len(_x) // 160
    _db = 20 * np.log10(np.sqrt((_x[:_m * 160].reshape(_m, 160) ** 2).mean(1)) + 1e-9)
    _db = np.convolve(_db, np.array([1, 2, 3, 2, 1], float) / 9, "same")
    _fl = np.array([np.percentile(_db[max(0, i - 150):i + 150], 10) for i in range(0, _m, 10)]).repeat(10)[:_m]
    S = _db - _fl; THR = 8.0
else:
    S = envelope("src_audio.wav" if os.path.exists("src_audio.wav") else wav)
    THR = float(np.percentile(S, 20)) + 9
GAP, MINLEN = 0.11, 0.08
syl = lambda t: max(1, len(re.findall(u"[가-힣]", t)))


def subs(a, b):
    i0, i1 = int(a / HOP), min(len(S), int(b / HOP))
    on = S[i0:i1] > THR
    res, i = [], 0
    while i < len(on):
        if on[i]:
            j = i
            while j + 1 < len(on) and on[j + 1]:
                j += 1
            x, y = (i0 + i) * HOP, (i0 + j + 1) * HOP
            if res and x - res[-1][1] < GAP:
                res[-1][1] = y
            else:
                res.append([x, y])
            i = j + 1
        else:
            i += 1
    return [(x, y) for x, y in res if y - x >= MINLEN]


def split(chunks, N):
    C = len(chunks)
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
                if p < INF:
                    v = p + (dur[c - 1] - k / rate) ** 2
                    if v < best[c][n]:
                        best[c][n], back[c][n] = v, k
    take, n = [], N
    for c in range(C, 0, -1):
        k = back[c][n]; take.append(k); n -= k
    return list(reversed(take))


moved, total = 0, 0.0
for s in out:
    ws = s["words"]
    if not ws:
        continue
    a, b = ws[0]["start"], ws[-1]["end"]
    hit = [(x, y) for x, y in CH if y > a and x < b]
    if not hit:
        continue
    a2, b2 = max(a, hit[0][0]), min(b, hit[-1][1])
    if b2 - a2 < 0.1:
        continue
    ch = subs(a2, b2) or [(a2, b2)]
    counts = [syl(w["word"]) for w in ws]
    N = sum(counts)
    while len(ch) > N:
        g = min(range(len(ch) - 1), key=lambda q: ch[q + 1][0] - ch[q][1])
        ch[g:g + 2] = [(ch[g][0], ch[g + 1][1])]
    take = split(ch, N)
    sy = []
    for (x, y), k in zip(ch, take):
        for q in range(k):
            sy.append((x + (y - x) * q / k, x + (y - x) * (q + 1) / k))
    off = 0
    for w, k in zip(ws, counts):
        na, nb = round(sy[off][0], 2), round(sy[off + k - 1][1], 2)
        off += k
        d = abs(na - w["start"]) + abs(nb - w["end"])
        if d > 0.02:
            moved += 1; total += d
        w["whisper"] = [w["start"], w["end"]]
        w["start"], w["end"] = na, nb
    s["start"], s["end"] = ws[0]["start"], ws[-1]["end"]

json.dump(out, io.open("word_level_words.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
io.open("transcript_words.txt", "w", encoding="utf-8").write("\n".join(
    "%7.2f - %7.2f  %s" % (w["start"], w["end"], w["word"].strip()) for s in out for w in s["words"]))
nw = sum(len(s["words"]) for s in out)
print("segments %d · words %d · 시각을 옮긴 낱말 %d (옮긴 합 %.2f초) · 말 덩이 %s · 토막 문턱 %.1fdB" % (len(out), nw, moved, total, basis, THR))

if ALIGN:
    import subprocess, time
    if not os.path.exists("src_16k.wav"):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-ac", "1", "-ar", "16000", "src_16k.wav"], check=True)
    for cmd in ([os.path.join(TOOLS, "force_align.py"), work], [os.path.join(TOOLS, "speech_snap.py"), work, "--words"]):
        t0 = time.time()
        r = subprocess.run([sys.executable] + cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
        tail = (r.stdout or "").strip().splitlines()[-3:]
        print("%s %.0fs rc=%d · %s" % (os.path.basename(cmd[0]), time.time() - t0, r.returncode, " | ".join(tail)))
        if r.returncode:
            print((r.stderr or "").strip()[-600:])
            sys.exit(r.returncode)
