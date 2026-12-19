#!/usr/bin/env python3
import json, os, re, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kedb import call

MAX = 900_000
EYE = ["layout", "group", "captionMain", "captionOther", "names", "narr", "contextLabel", "titleCard", "endCard",
       "persistentLabel", "soundWord", "emphasis", "chatEnlarged", "donationEnlarged", "chatBubbles", "stickers",
       "images", "faceIcons", "pip", "music", "notes"]


def ok(x):
    return re.fullmatch(r"[\w-]{1,64}", x or "") is not None


def run(*a):
    p = subprocess.run(a, capture_output=True, text=True)
    return p.stdout + p.stderr


def meta(src):
    j = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration,bit_rate:stream=codec_type,codec_name,width,height,r_frame_rate,channels,sample_rate",
                                   "-of", "json", src], capture_output=True, text=True).stdout)
    v = next((s for s in j["streams"] if s["codec_type"] == "video"), {})
    a = next((s for s in j["streams"] if s["codec_type"] == "audio"), {})
    n, d = (v.get("r_frame_rate") or "0/1").split("/")
    return {"sec": round(float(j["format"].get("duration", 0)), 2), "w": v.get("width"), "h": v.get("height"),
            "fps": round(int(n) / max(1, int(d)), 2), "vcodec": v.get("codec_name"),
            "kbps": round(int(j["format"].get("bit_rate") or 0) / 1000),
            "audio": {"codec": a.get("codec_name"), "ch": a.get("channels"), "rate": int(a.get("sample_rate") or 0)} if a else None}


def audio(src, sec):
    t = run("ffmpeg", "-hide_banner", "-nostats", "-i", src, "-vn", "-af", "ebur128=peak=true,silencedetect=n=-45dB:d=0.4", "-f", "null", "-")
    g = lambda k: (re.findall(k + r":\s+(-?[\d.]+)", t) or [None])[-1]
    sil = sum(float(x) for x in re.findall(r"silence_duration: ([\d.]+)", t))
    return {"lufs": float(g("I")) if g("I") else None, "lra": float(g("LRA")) if g("LRA") else None,
            "tp": float(g("Peak")) if g("Peak") else None, "silenceShare": round(sil / max(sec, 1), 3)}


def sheets(src, sec, every, tmp):
    n = max(1, int(sec // every)); per = 30; out = []
    for p in range(0, n, per):
        d = tempfile.mkdtemp(dir=tmp)
        for k in range(p, min(n, p + per)):
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{0.5 + k * every:.2f}", "-i", src, "-frames:v", "1", "-vf",
                            "scale=384:216:force_original_aspect_ratio=decrease,pad=384:216:(ow-iw)/2:(oh-ih)/2,"
                            f"drawtext=text='{int(0.5 + k * every)}s':fontcolor=yellow:fontsize=16:x=4:y=4:box=1:boxcolor=black@0.6",
                            os.path.join(d, f"{k - p:03d}.png")])
        jpg = os.path.join(tmp, f"sheet{p // per}.jpg")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", "1", "-i", os.path.join(d, "%03d.png"), "-vf", "tile=6x5",
                        "-frames:v", "1", "-q:v", "4", jpg])
        r = json.loads(subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "kedb.py"), "upload",
                                       "--kind", "etc", jpg], capture_output=True, text=True).stdout or "{}")
        if r.get("id"):
            out.append({"id": r["id"], "from": round(0.5 + p * every, 1), "every": every, "n": min(n, p + per) - p})
    return out


def auto(src, motion, out, every=3.0):
    m = meta(src)
    mo = json.load(open(motion)) if motion and os.path.exists(motion) else {}
    mo.pop("_f", None)
    with tempfile.TemporaryDirectory() as tmp:
        sh = sheets(src, m["sec"], every, tmp)
    doc = {"v": 1, "meta": m, "audio": audio(src, m["sec"]), "motion": mo, "sheets": sh, "look": {}, "at": int(time.time() * 1000)}
    json.dump(doc, open(out, "w"), ensure_ascii=False)
    print(json.dumps({"out": out, "sec": m["sec"], "sheets": len(sh), "lines": len(mo.get("lines") or [])}))


def grab(src, t, path, w=960):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{max(0, t):.3f}", "-i", src, "-frames:v", "1", "-vf", f"scale={w}:-2", path])
    return os.path.exists(path)


def ocr(src, path, every=3.0):
    import easyocr, cv2, torch
    torch.set_num_threads(int(os.environ.get("OCR_THREADS", "1")))
    rd = easyocr.Reader(["ko", "en"], gpu=False, verbose=False)
    d = json.load(open(path)); m = d["meta"]; mo = d.get("motion") or {}
    read = lambda img, cs: [(r[1], float(r[2]), r[0]) for r in rd.readtext(img, canvas_size=cs, mag_ratio=1.0) if float(r[2]) > 0.25 and r[1].strip()]
    same = lambda a, b: b is not None and a.shape == b.shape and float(cv2.absdiff(a, b).mean()) < 2.5
    b0, b1 = (mo.get("band") or [0.62, 0.98])
    with tempfile.TemporaryDirectory() as tmp:
        f = os.path.join(tmp, "f.png"); prev, last = None, ""
        for l in mo.get("lines") or []:
            if not grab(src, l["t"] + min(0.3, (l.get("sec") or 0.6) / 2), f, 960):
                continue
            img = cv2.imread(f); H = img.shape[0]; crop = img[int(b0 * H):int(b1 * H)]
            if not same(crop, prev):
                last = " ".join(t for t, c, b in sorted(read(crop, 960), key=lambda r: (round(r[2][0][1] / 40), r[2][0][0])))
            l["text"] = last; prev = crop; os.remove(f)
        texts, prev, k = [], None, 0.5
        while k < m["sec"]:
            if grab(src, k, f, 640):
                img = cv2.imread(f); H, W = img.shape[:2]
                if same(img, prev):
                    texts += [{**x, "t": round(k, 1)} for x in texts if x["t"] == round(k - every, 1)]
                else:
                    for t, c, b in read(img, 640):
                        xs, ys = [p[0] for p in b], [p[1] for p in b]
                        texts.append({"t": round(k, 1), "text": t, "x": round(min(xs) / W, 3), "y": round(min(ys) / H, 3),
                                      "w": round((max(xs) - min(xs)) / W, 3), "h": round((max(ys) - min(ys)) / H, 3), "c": round(c, 2)})
                prev = img; os.remove(f)
            k += every
    d["texts"] = texts; d["ocrAt"] = int(time.time() * 1000)
    json.dump(d, open(path, "w"), ensure_ascii=False)
    print(json.dumps({"lines": sum(1 for l in mo.get("lines") or [] if l.get("text")), "of": len(mo.get("lines") or []), "texts": len(texts)}))


def md(docs):
    o = ["# Reference record (A)", ""]
    for k in sorted(docs):
        d = docs[k] or {}
        if d.get("dupOf"):
            o.append(f"## {k} - copy of {d['dupOf']}"); o.append(""); continue
        m, a, mo, lk = d.get("meta") or {}, d.get("audio") or {}, d.get("motion") or {}, d.get("look") or {}
        o.append(f"## {k} ({m.get('sec')} s, {m.get('w')}x{m.get('h')}, {m.get('fps')} fps)")
        o.append(f"- audio: {a.get('lufs')} LUFS, LRA {a.get('lra')}, silence {a.get('silenceShare')}")
        pm = mo.get("perMin") or {}
        if pm:
            o.append("- per minute: " + ", ".join(f"{x} {y}" for x, y in pm.items()))
        ls = mo.get("lines") or []
        if ls:
            ent = {}
            for l in ls:
                ent[l.get("in")] = ent.get(l.get("in"), 0) + 1
            o.append(f"- caption lines: {len(ls)}, entrances {ent}")
        for f in EYE:
            if lk.get(f) not in (None, "", [], False):
                o.append(f"- {f}: {json.dumps(lk[f], ensure_ascii=False) if not isinstance(lk[f], str) else lk[f]}")
        o.append(f"- sheets: {len(d.get('sheets') or [])}")
        o.append("")
    return "\n".join(o)


def main():
    a = sys.argv[1:]
    if not a or a[0] not in ("auto", "ocr", "look", "save", "load", "md", "clear"):
        sys.exit("usage: refdoc.py auto <src> <motion.json|-> <out.json> | ocr <src> <A.json> | look <A.json> <look.json> | save <sid> <ref> <A.json> | load <sid> | md <sid> | clear <sid>")
    if a[0] == "auto":
        return auto(a[1], None if a[2] == "-" else a[2], a[3])
    if a[0] == "ocr":
        return ocr(a[1], a[2])
    if a[0] == "look":
        d = json.load(open(a[1])); lk = json.load(open(a[2]))
        bad = [k for k in lk if k not in EYE]
        if bad:
            sys.exit(f"unknown look fields {bad}; allowed {EYE}")
        d["look"] = {**(d.get("look") or {}), **lk}; json.dump(d, open(a[1], "w"), ensure_ascii=False)
        return print(json.dumps({"look": sorted(d["look"])}))
    if not ok(a[1]):
        sys.exit("bad sid")
    base = f"presets/{a[1]}/refdoc"
    if a[0] == "save":
        if not ok(a[2]):
            sys.exit("bad ref")
        d = json.load(open(a[3]))
        if len(json.dumps(d)) > MAX:
            sys.exit(f"record over {MAX} bytes")
        call("set", path=f"{base}/{a[2]}", data={"ref": a[2], **d, "at": int(time.time() * 1000)})
        return print(json.dumps({"saved": a[2]}))
    docs = {d["id"]: d.get("data") for d in (call("list", path=base, limit=500).get("docs") or [])}
    if a[0] == "load":
        return print(json.dumps(docs, ensure_ascii=False))
    if a[0] == "md":
        return print(md(docs))
    for k in docs:
        call("delete", path=f"{base}/{k}")
    print(json.dumps({"cleared": len(docs)}))


if __name__ == "__main__":
    main()
