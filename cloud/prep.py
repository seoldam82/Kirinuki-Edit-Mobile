import json, os, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "tools"))


def sh(args, timeout=900):
    try:
        r = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
        return r.returncode, ((r.stdout or "") + (r.stderr or "")).strip()
    except Exception as e:
        return 1, str(e)


def last(o, n=160):
    o = o.strip().splitlines()
    return o[-1][:n] if o else ""


def opt(name, default=None):
    a = sys.argv
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def source(ep):
    try:
        e = json.load(open(os.path.join(ep, "edit.json"), encoding="utf-8"))
        s = e.get("source") or e.get("src")
        if s:
            s = s if os.path.isabs(s) else os.path.join(ep, s)
            if os.path.exists(s): return s
    except Exception:
        pass
    for n in sorted(os.listdir(ep)):
        if n.lower().endswith((".mp4", ".mkv", ".mov", ".webm")) and not n.startswith(("bg_", "window_", "src_preview")):
            return os.path.join(ep, n)
    return None


def step_pack(ep, pid):
    c, o = sh([sys.executable, os.path.join(HERE, "workpack.py"), "load", pid, ep])
    try:
        j = json.loads(o[o.index("{"):])
        if j.get("ok") is False: return "work pack: none (" + str(j.get("why") or j.get("error") or "")[:80] + ")"
        return "work pack: loaded " + " ".join(f"{k}={j[k]}" for k in ("files", "big", "mb", "sec") if k in j)
    except Exception:
        return "work pack: " + ("failed · " if c else "") + last(o)


def step_preset(pid):
    c, o = sh([sys.executable, os.path.join(HERE, "presetpack.py"), "load", pid])
    return "preset %s: %s%s" % (pid, "FAILED · " if c else "", last(o))


def step_probe(src):
    c, o = sh(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,start_time,width,height,r_frame_rate:format=duration", "-of", "json", src])
    try:
        j = json.loads(o)
        v = next((s for s in j["streams"] if s["codec_type"] == "video"), {})
        a = next((s for s in j["streams"] if s["codec_type"] == "audio"), None)
        line = "source: %sx%s %s fps %.1f s" % (v.get("width"), v.get("height"), v.get("r_frame_rate"), float(j["format"]["duration"]))
        if a is None: return line + " · NO AUDIO", float(j["format"]["duration"])
        off = float(a.get("start_time") or 0) - float(v.get("start_time") or 0)
        line += " · audio start_time offset %.3f s" % off
        if abs(off) >= 0.02: line += " -> ALIGN the analysis wav (adelay=%d:all=1)" % round(off * 1000)
        return line, float(j["format"]["duration"])
    except Exception:
        return "source: probe failed · " + last(o), 0.0


def step_level(ep, src):
    wav = os.path.join(ep, "src_16k.wav")
    if not os.path.exists(wav):
        c, o = sh(["ffmpeg", "-v", "error", "-y", "-i", src, "-vn", "-ac", "1", "-ar", "16000", wav])
        if c: return "level: wav failed · " + last(o)
    try:
        from speech_snap import voice_map, runs_of, HOP
        v = voice_map(wav)[1]
        R = [(float(a), float(b)) for a, b in runs_of(v)]
        total = len(v) * HOP
        voiced = sum(b - a for a, b in R)
        gaps = sorted(((R[i + 1][0] - R[i][1], R[i][1]) for i in range(len(R) - 1)), reverse=True)[:5]
        return "level: %d speech runs, voiced %.1f of %.1f s · longest pauses %s" % (
            len(R), voiced, total, ", ".join("%.1fs@%.1f" % (g, t) for g, t in gaps) or "-")
    except Exception as e:
        return "level: failed · " + str(e)[:120]


def step_stills(ep, src, dur, n):
    out = os.path.join(ep, "prep_stills")
    os.makedirs(out, exist_ok=True)
    ts = [dur * (i + 0.5) / n for i in range(n)]

    def one(i):
        p = os.path.join(out, "s%02d_%07.2f.jpg" % (i, ts[i]))
        if os.path.exists(p): return 0
        return sh(["ffmpeg", "-v", "error", "-y", "-ss", "%.3f" % ts[i], "-i", src, "-frames:v", "1", "-vf", "scale=960:-2", "-q:v", "4", p])[0]

    with ThreadPoolExecutor(4) as ex:
        bad = sum(1 for c in ex.map(one, range(n)) if c)
    return "stills: %d in %s%s" % (n - bad, out, " (%d failed)" % bad if bad else "")


def main():
    if len(sys.argv) < 2:
        sys.exit("usage: prep.py <episode> [<pid>] [--preset <id>] [--stills N]")
    ep = sys.argv[1].rstrip("/")
    pid = sys.argv[2] if len(sys.argv) > 2 and not sys.argv[2].startswith("--") else None
    preset = opt("--preset")
    n = int(opt("--stills", "8"))
    os.makedirs(ep, exist_ok=True)
    t0 = time.time()
    with ThreadPoolExecutor(4) as ex:
        fp = ex.submit(step_pack, ep, pid) if pid else None
        fs = ex.submit(step_preset, preset) if preset else None
        if fp: print(fp.result())
        src = source(ep)
        if not src:
            if fs: print(fs.result())
            print("source: none in %s - put the source there and run again" % ep)
            sys.exit(1)
        line, dur = step_probe(src)
        print(line)
        fl = ex.submit(step_level, ep, src)
        ft = ex.submit(step_stills, ep, src, dur, n) if dur and n > 0 else None
        if fs: print(fs.result())
        print(fl.result())
        if ft: print(ft.result())
    print("prep %.0f s" % (time.time() - t0))


if __name__ == "__main__":
    main()
