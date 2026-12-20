import json, os, subprocess, sys, tempfile, time, wave

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chzzk_clip import renditions


def model_path():
    env = os.environ.get("WHISPER_MODEL")
    if env:
        return env
    for name in ("large-v3-turbo", "large-v3"):
        for root in (os.path.expanduser("~/models"), "/home/user/models"):
            p = os.path.join(root, name)
            if os.path.exists(os.path.join(p, "model.bin")):
                return p
    return "large-v3-turbo"


def windows(items, pad, t1):
    out = []
    for a, b in sorted((max(0.0, float(x["s"]) - pad), min(t1, float(x["e"]) + pad)) for x in items):
        if out and a <= out[-1][1] + 1:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return [[round(a, 1), round(b, 1)] for a, b in out]


def audio(url, a, b):
    fd, tmp = tempfile.mkstemp(suffix=".wav"); os.close(fd)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{a:.2f}", "-i", url, "-t", f"{b - a:.2f}", "-vn",
                    "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", tmp], check=True)
    w = wave.open(tmp); x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768; w.close()
    os.remove(tmp)
    return x


def main():
    a = sys.argv
    if len(a) < 4:
        sys.exit("usage: highlight_words.py <vod> <find.json> <out.json> [--pad 30]")
    vod, src, dst = a[1], a[2], a[3]
    pad = float(a[a.index("--pad") + 1]) if "--pad" in a else 30.0
    f = json.load(open(src, encoding="utf-8"))
    t1 = float(f.get("to") or 1e9)
    wins = windows(f.get("items") or [], pad, t1)
    have = json.load(open(dst, encoding="utf-8")) if os.path.exists(dst) else {"words": [], "spans": []}
    done = [tuple(x) for x in have.get("spans", [])]
    todo = [w for w in wins if not any(d[0] <= w[0] and w[1] <= d[1] for d in done)]
    if not todo:
        print(json.dumps({"spans": len(done), "words": len(have["words"]), "new": 0}, ensure_ascii=False)); return
    from faster_whisper import WhisperModel
    m = WhisperModel(model_path(), device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4)
    r = renditions(vod)
    url = r[0][1]
    t = time.time(); sec = 0.0
    for i, (wa, wb) in enumerate(todo):
        x = audio(url, wa, wb)
        segs, _ = m.transcribe(x, language="ko", word_timestamps=True, vad_filter=False, beam_size=5, condition_on_previous_text=False)
        for s in segs:
            for w in s.words or []:
                have["words"].append({"start": round(wa + w.start, 2), "end": round(wa + w.end, 2), "word": w.word})
        have["spans"].append([wa, wb]); sec += wb - wa
        have["words"].sort(key=lambda w: w["start"])
        json.dump(have, open(dst, "w", encoding="utf-8"), ensure_ascii=False)
        print(f"{i + 1}/{len(todo)} {wa:.0f}-{wb:.0f}", flush=True)
    print(json.dumps({"spans": len(have["spans"]), "words": len(have["words"]), "new": len(todo), "audio": round(sec), "took": round(time.time() - t)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
