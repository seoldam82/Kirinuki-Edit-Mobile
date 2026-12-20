import json, os, subprocess, sys, tempfile, urllib.request
from datetime import datetime, timedelta, timezone
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
UA = {"User-Agent": "Mozilla/5.0"}
RATE = 16000
KST = timezone(timedelta(hours=9))
CHZZK_MAX = 61200


def jget(url):
    return json.loads(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20).read())


def chzzk_detail(no):
    return jget(f"https://api.chzzk.naver.com/service/v2/videos/{no}")["content"]


def start_ms(platform, vod):
    if platform != "chzzk":
        return None
    d = chzzk_detail(vod)
    if not d.get("liveOpenDate"):
        return None
    t = datetime.strptime(d["liveOpenDate"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=KST).timestamp()
    pv = d.get("livePv")
    for k in ("prevVideo", "nextVideo"):
        o = d.get(k) or {}
        if pv and o.get("livePv") == pv and abs((o.get("duration") or 0) - CHZZK_MAX) <= 1:
            t += o["duration"]
    return int(t * 1000)


def vod_len(platform, vod):
    if platform == "chzzk":
        return chzzk_detail(vod).get("duration")
    out = subprocess.run(["yt-dlp", "-J", f"https://vod.sooplive.co.kr/player/{vod}"], capture_output=True, text=True)
    return json.loads(out.stdout).get("duration") if out.returncode == 0 else None


def media_url(platform, vod, height=360):
    if platform == "chzzk":
        import chzzk_clip
        r = chzzk_clip.renditions(vod)
        return next((x for x in r if x[0] >= height), r[-1])[1]
    out = subprocess.run(["yt-dlp", "-g", "-f", "worst", f"https://vod.sooplive.co.kr/player/{vod}"], capture_output=True, text=True, check=True)
    return out.stdout.split()[0]


_URL = {}


def audio(platform, vod, s, e, rate=RATE):
    key = (platform, vod)
    if key not in _URL:
        _URL[key] = media_url(platform, vod)
    s0 = max(0.0, s)
    if platform == "chzzk" and "live_rewind" in _URL[key]:
        import chzzk_clip, tempfile
        tf = tempfile.mktemp(suffix=".f32")
        chzzk_clip.hls_cut(vod, s0, max(s0 + 0.1, e), tf, 144, True)
        x = np.fromfile(tf, np.float32).astype(np.float64); os.remove(tf)
        pad = int(round((s0 - s) * rate))
        return np.concatenate([np.zeros(pad), x]) if pad > 0 else x
    r = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{s0:.3f}", "-i", _URL[key], "-t", f"{max(0.1, e - s0):.3f}", "-vn", "-ac", "1",
                        "-ar", str(rate), "-f", "f32le", "-"], capture_output=True, check=True)
    x = np.frombuffer(r.stdout, np.float32).astype(np.float64)
    pad = int(round((s0 - s) * rate))
    return np.concatenate([np.zeros(pad), x]) if pad > 0 else x


def xcorr(a, b, rate=RATE):
    a = a - a.mean(); b = b - b.mean()
    n = len(a) + len(b) - 1
    N = 1 << (n - 1).bit_length()
    c = np.fft.irfft(np.fft.rfft(b, N) * np.conj(np.fft.rfft(a, N)), N)
    lags = np.arange(len(b) - len(a) + 1)
    seg = c[lags]
    cs = np.concatenate([[0.0], np.cumsum(b * b)])
    win = np.sqrt(np.maximum(cs[len(a):] - cs[:len(b) - len(a) + 1], 0)) * np.sqrt((a * a).sum()) + 1e-12
    score = seg / win
    i = int(np.argmax(score))
    med = np.median(score); mad = np.median(np.abs(score - med)) + 1e-9
    xcorr.z = float((score[i] - med) / mad)
    return float(score[i]), i / rate


def find_offset(main, member, anchors, off0=None, win=20.0, span=15.0, wide=900.0):
    res = []
    for t in anchors:
        a = audio(main["platform"], main["vod"], t, t + win)
        if np.sqrt((a * a).mean()) < 1e-4:
            continue
        reach = span if off0 is not None else wide
        c = (off0 or 0.0) + t
        rate = RATE if off0 is not None else 4000
        if rate != RATE:
            k = RATE // rate
            a = a[:len(a) // k * k].reshape(-1, k).mean(1)
        b = audio(member["platform"], member["vod"], c - reach, c + reach + win, rate)
        sc, lag = xcorr(a, b, rate)
        res.append({"t": t, "off": round(c - reach + lag - t, 3), "score": round(sc, 3)})
        if off0 is None and sc >= 0.10:
            off0 = res[-1]["off"]
    good = [r for r in res if r["score"] >= 0.10]
    if len(good) < 3:
        return {"ok": False, "checks": res, "why": "같은 소리를 3곳 이상에서 찾지 못했습니다"}
    offs = sorted(r["off"] for r in good)
    med = offs[len(offs) // 2]
    near = [o for o in offs if abs(o - med) <= 0.3]
    if len(near) < 3:
        return {"ok": False, "checks": res, "why": "구간마다 맞는 위치가 달라 싱크를 정하지 못했습니다"}
    return {"ok": True, "offset": round(float(np.median(near)), 3), "checks": res}


def sync(main, member, anchors):
    a, b = start_ms(main["platform"], main["vod"]), start_ms(member["platform"], member["vod"])
    off0 = (a - b) / 1000 if a is not None and b is not None else None
    r = find_offset(main, member, anchors, off0)
    r["meta"] = off0
    if not r["ok"] and off0 is not None:
        r2 = find_offset(main, member, anchors, None)
        if r2["ok"]:
            r2["meta"] = off0
            return r2
    return r


_SPK = None


def spk_model():
    global _SPK
    if _SPK is None:
        import torch
        from transformers import AutoFeatureExtractor, WavLMForXVector
        d = os.path.expanduser("~/models/spk")
        if not os.path.exists(os.path.join(d, "pytorch_model.bin")):
            subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "get_models.py"), "spk"], check=True)
        torch.set_num_threads(max(1, os.cpu_count() or 1))
        _SPK = (AutoFeatureExtractor.from_pretrained(d), WavLMForXVector.from_pretrained(d).eval())
    return _SPK


def embed(chunks):
    import torch
    fe, m = spk_model()
    out = []
    for i in range(0, len(chunks), 16):
        x = fe([c.astype(np.float32) for c in chunks[i:i + 16]], sampling_rate=RATE, return_tensors="pt", padding=True)
        with torch.no_grad():
            e = m(**x).embeddings
        out.append(torch.nn.functional.normalize(e, dim=-1).numpy())
    return np.concatenate(out) if out else np.zeros((0, 512))


def speech_ok(C, top=0.5):
    if not C:
        return []
    db = np.array([10 * np.log10((c * c).mean() + 1e-12) for c in C])
    act = np.array([(np.abs(c) > 0.02).mean() for c in C])
    return list((db > np.percentile(db, 100 * (1 - top)) - 3) & (act > 0.2) & (db > -45))


def speech_chunks(x, sec=3.0, rate=RATE, top=0.5):
    n = int(sec * rate)
    C = [x[i:i + n] for i in range(0, len(x) - n + 1, n)]
    return [c for c, k in zip(C, speech_ok(C, top)) if k]


def dominant(E, thr=0.6):
    if len(E) == 0:
        return None, 0
    S = E @ E.T
    i = int(np.argmax((S > thr).sum(1)))
    grp = E[S[i] > thr]
    c = grp.mean(0)
    return c / np.linalg.norm(c), len(grp)


def solo_at(ch, others, t0, t1):
    for o in others:
        if o.get("offset") is None:
            continue
        a = audio(ch["platform"], ch["vod"], t0, t0 + 20)
        b = audio(o["platform"], o["vod"], t0 + o["offset"] - 5, t0 + o["offset"] + 25)
        if len(b) < len(a) or np.sqrt((b * b).mean()) < 1e-4:
            continue
        if xcorr(a, b)[0] >= 0.10:
            return False
    return True


def voiced(c, rate=RATE):
    f = int(0.025 * rate)
    e = np.sqrt((c[:len(c) // f * f].reshape(-1, f) ** 2).mean(1)) + 1e-9
    d = 20 * np.log10(e / e.max())
    return (d < -20).mean() > 0.12 and (d > -10).mean() > 0.25


def vod_link(ch):
    return f"https://chzzk.naver.com/video/{ch['vod']}" if ch["platform"] == "chzzk" else f"https://vod.sooplive.co.kr/player/{ch['vod']}"


def merge_spans(T, sec=3.0):
    out = []
    for t in sorted(T):
        if out and t - out[-1][1] < 0.01:
            out[-1][1] = t + sec
        else:
            out.append([t, t + sec])
    return [{"s": round(a, 2), "e": round(b, 2)} for a, b in out]


def voice_blocks(dur, step=60.0):
    if dur <= 0:
        return [("start", t) for t in np.arange(0, 1200, step)]
    start = [("start", float(t)) for t in np.arange(0, min(1200, dur - step), step)]
    end = [("end", float(t)) for t in np.arange(max(0, dur - 900), dur - step, step)][::-1]
    lo, hi = 1200, max(1200, dur - 900)
    mid = [("mid", float(t)) for t in np.linspace(lo, hi - step, 12)] if hi - lo > 6 * step else []
    seen, out = set(), []
    for w, t in start + end + mid:
        k = int(t // step)
        if k not in seen:
            seen.add(k)
            out.append((w, t))
    return out


def voice_spans(ch, others=(), need=60.0, step=60.0):
    dur = vod_len(ch["platform"], ch["vod"]) or 0
    rel = [{**o, "offset": o.get("offset_to_ch")} for o in others]
    C, T, used, busy = [], [], [], 0
    for w, t in voice_blocks(dur, step):
        if len(C) * 3 >= need:
            break
        e = min(t + step, dur) if dur else t + step
        x = audio(ch["platform"], ch["vod"], t, e)
        n = int(3.0 * RATE)
        ks = [(k, x[k:k + n]) for k in range(0, len(x) - n + 1, n)]
        ks = [(k, c) for (k, c), ok in zip(ks, speech_ok([c for _, c in ks], 1.0)) if ok and voiced(c)]
        if not ks:
            continue
        if rel and not solo_at(ch, rel, t + ks[0][0] / RATE, t + ks[0][0] / RATE + 20):
            busy += 1
            continue
        for k, c in ks:
            C.append(c)
            T.append(t + k / RATE)
        used.append(w)
    T, C = T[:int(need / 3)], C[:int(need / 3)]
    return C, merge_spans(T), sorted(set(used), key=["start", "end", "mid"].index), busy


def enroll(ch, others=(), need=60.0):
    C, spans, used, busy = voice_spans(ch, others, need)
    c, n = dominant(embed(C)) if C else (None, 0)
    if c is None or n < 8:
        return {"ok": False, "why": f"혼자 말하는 목소리를 충분히 찾지 못했습니다 ({len(C) * 3}초, 합방 중인 구간 {busy}개)"}
    return {"ok": True, "link": vod_link(ch), "spans": spans, "from": used, "n": n, "emb": [round(float(v), 5) for v in c]}


def embed_spans(ch, spans):
    C = []
    n = int(3.0 * RATE)
    for sp in spans:
        x = audio(ch["platform"], ch["vod"], sp["s"], sp["e"])
        C += [x[k:k + n] for k in range(0, len(x) - n + 1, n)]
    c, k = dominant(embed(C)) if C else (None, 0)
    return {"ok": c is not None, "n": k, "emb": [round(float(v), 5) for v in c] if c is not None else None}


def wav_of(path, rate=RATE):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"], capture_output=True, check=True)
    return np.frombuffer(r.stdout, np.float32).astype(np.float64)


def read_csv(p):
    import csv
    with open(p, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def cross_cut(ep, cfg, min_run=1.2):
    E = json.load(open(os.path.join(ep, "edit.json"), encoding="utf-8"))
    rows = read_csv(os.path.join(ep, E.get("captions", "captions.csv")))
    chans = cfg["channels"]
    voices = np.array([c["emb"] for c in chans], dtype=np.float64)
    voices /= np.linalg.norm(voices, axis=1, keepdims=True)
    main = wav_of(os.path.join(ep, E["source"]))
    own = [main] + [wav_of(os.path.join(ep, c["file"])) for c in chans[1:]]
    lines = []
    for r in rows:
        s, e = float(r["start"]), float(r["end"])
        a, b = int(max(0, s - 0.15) * RATE), int((e + 0.15) * RATE)
        if b - a < RATE * 0.6:
            c = (a + b) // 2; a, b = max(0, c - int(0.3 * RATE)), c + int(0.3 * RATE)
        lines.append((s, e, a, b, r))
    emb = embed([main[a:b] for _, _, a, b, _ in lines])
    base = [np.median([20 * np.log10(np.sqrt((w[a:b] ** 2).mean()) + 1e-9) for _, _, a, b, _ in lines]) for w in own]
    who = []
    for k, (s, e, a, b, r) in enumerate(lines):
        cos = voices @ emb[k]
        lv = np.array([20 * np.log10(np.sqrt((w[a:b] ** 2).mean()) + 1e-9) - base[j] if b <= len(w) else -99 for j, w in enumerate(own)])
        order, lo = np.argsort(-cos), np.argsort(-lv)
        j = int(order[0])
        if len(order) > 1 and (cos[order[0]] < 0.7 or cos[order[0]] - cos[order[1]] < 0.05):
            j = int(lo[0]) if lv[lo[0]] - lv[lo[1]] >= 3 else (who[-1]["ch"] if who else j)
        who.append({"s": s, "e": e, "ch": j, "cos": [round(float(v), 3) for v in cos], "lv": [round(float(v), 1) for v in lv]})
    runs = []
    for w in who:
        if runs and runs[-1]["ch"] == w["ch"]:
            runs[-1]["e"] = w["e"]; runs[-1]["n"] += 1
        else:
            runs.append({"s": w["s"], "e": w["e"], "ch": w["ch"], "n": 1})
    merged = []
    for r in runs:
        if merged and r["e"] - r["s"] < min_run:
            merged[-1]["e"] = r["e"]
            continue
        if merged and merged[-1]["ch"] == r["ch"]:
            merged[-1]["e"] = r["e"]
        else:
            merged.append(dict(r))
    edge = lambda p, q: (p["e"] + q["s"]) / 2 if q["s"] > p["e"] else q["s"] - 0.05
    cuts = []
    for i, r in enumerate(merged):
        s = edge(merged[i - 1], r) if i else 0.0
        e = edge(r, merged[i + 1]) if i + 1 < len(merged) else 1e9
        if r["ch"]:
            lim = len(own[r["ch"]]) / RATE - 0.05
            cuts.append({"s": round(max(0.0, s), 3), "e": round(min(e, lim), 3), "angle": chans[r["ch"]]["id"]})
    E["angles"] = {c["id"]: {"file": c["file"], "name": c["name"], **({"crop": c["crop"]} if c.get("crop") else {})} for c in chans[1:]}
    E["angleCuts"] = [c for c in cuts if c["e"] - c["s"] > 0.3]
    with open(os.path.join(ep, "edit.json"), "w", encoding="utf-8") as f:
        json.dump(E, f, ensure_ascii=False, indent=1)
    for w, (_, _, _, _, r) in zip(who, lines):
        if chans[w["ch"]].get("name"):
            r["speaker"] = chans[w["ch"]]["name"]
    import csv
    with open(os.path.join(ep, E.get("captions", "captions.csv")), "w", newline="", encoding="utf-8") as f:
        wr = csv.DictWriter(f, fieldnames=list(rows[0].keys()) if rows else ["start", "end", "speaker", "text", "kind", "tf"])
        wr.writeheader(); wr.writerows(rows)
    json.dump(who, open(os.path.join(ep, "collab_who.json"), "w"), ensure_ascii=False)
    mw = os.path.join(ep, "mobile_words.json")
    if os.path.exists(mw):
        W = json.load(open(mw, encoding="utf-8"))
        free = [r for r in rows]
        for L in W.get("capLines") or []:
            r = next((x for x in free if x.get("text") == L.get("text")), None)
            if r:
                free.remove(r)
                L["spk"] = r.get("speaker") or L.get("spk")
        W["mainSpeaker"] = chans[0].get("name") or W.get("mainSpeaker")
        json.dump(W, open(mw, "w", encoding="utf-8"), ensure_ascii=False)
    n = {c["name"]: sum(1 for w in who if chans[w["ch"]]["name"] == c["name"]) for c in chans}
    return {"ok": True, "lines": n, "cuts": len(E["angleCuts"])}


def find_member(platform, name, main, times, channel=None):
    import urllib.parse
    if platform != "chzzk":
        return {"ok": False, "why": "SOOP 채널은 아직 이름으로 찾지 못합니다 · 다시보기 링크로 넣어 주세요"}
    S = start_ms(main["platform"], main["vod"])
    if S is None:
        return {"ok": False, "why": "메인 다시보기의 방송 시각을 몰라 찾을 수 없습니다 · 링크로 넣어 주세요"}
    walls = [S / 1000 + t for t in times]
    if channel:
        chans = [{"channelId": channel, "channelName": name or channel}]
    else:
        chans = jget("https://api.chzzk.naver.com/service/v1/search/channels?keyword=" + urllib.parse.quote(name) + "&offset=0&size=5")["content"]["data"]
        norm = lambda x: x.replace(" ", "").lower()
        chans = sorted((c["channel"] for c in chans), key=lambda c: (norm(c["channelName"]) != norm(name), -(c.get("followerCount") or 0)))
    for ch in chans[:3]:
        vids = jget(f"https://api.chzzk.naver.com/service/v1/channels/{ch['channelId']}/videos?sortType=LATEST&pagingType=PAGE&page=0&size=30&videoType=REPLAY")["content"]["data"]
        best = None
        for v in vids:
            pub = datetime.strptime(v["publishDate"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=KST).timestamp()
            if pub < min(walls) - 3600 or pub - (v.get("duration") or 0) > max(walls) + 3600 * 24:
                continue
            st = start_ms("chzzk", v["videoNo"])
            if st is None:
                continue
            a, b = st / 1000, st / 1000 + (v.get("duration") or 0)
            hit = sum(a <= w <= b for w in walls)
            if hit and (best is None or hit > best[0]):
                best = (hit, v, a)
        if best:
            if str(best[1]["videoNo"]) == str(main["vod"]):
                continue
            return {"ok": True, "vod": str(best[1]["videoNo"]), "name": ch["channelName"], "title": best[1].get("videoTitle"), "covers": best[0], "of": len(walls)}
    if not chans:
        return {"ok": False, "why": f"'{name}' 채널을 찾지 못했습니다"}
    return {"ok": False, "why": f"{chans[0]['channelName']} 채널에서 이 시간대 다시보기를 찾지 못했습니다"}


def cut_member(m, s, e, out, height=1080):
    if m["platform"] == "chzzk":
        import chzzk_clip
        try:
            chzzk_clip.hls_cut(m["vod"], s + m["offset"], e + m["offset"], out, height)
        except Exception:
            chzzk_clip.cut(m["vod"], s + m["offset"], e + m["offset"], out, height, copy=False)
    else:
        subprocess.run(["yt-dlp", "-q", "-f", f"bv*[height<={height}]+ba/b", "--download-sections", f"*{s + m['offset']:.2f}-{e + m['offset']:.2f}",
                        "--force-keyframes-at-cuts", "-o", out, f"https://vod.sooplive.co.kr/player/{m['vod']}"], check=True)
    return {"ok": True, "file": out}


if __name__ == "__main__":
    cmd, arg = sys.argv[1], json.loads(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2].startswith("{") else None
    if cmd == "start":
        print(json.dumps({"start": start_ms(sys.argv[2], sys.argv[3])}))
    elif cmd == "sync":
        print(json.dumps(sync(arg["main"], arg["member"], arg["anchors"]), ensure_ascii=False))
    elif cmd == "enroll":
        print(json.dumps(enroll(arg["ch"], arg.get("others", [])), ensure_ascii=False))
    elif cmd == "voice":
        print(json.dumps(embed_spans(arg["ch"], arg["spans"]), ensure_ascii=False))
    elif cmd == "find":
        print(json.dumps(find_member(arg["platform"], arg.get("name", ""), arg["main"], arg["times"], arg.get("channel")), ensure_ascii=False))
    elif cmd == "member":
        print(json.dumps(cut_member(arg["member"], arg["s"], arg["e"], arg["out"], arg.get("height", 1080))))
    elif cmd == "cut":
        print(json.dumps(cross_cut(sys.argv[2], json.load(open(sys.argv[3], encoding="utf-8"))), ensure_ascii=False))
