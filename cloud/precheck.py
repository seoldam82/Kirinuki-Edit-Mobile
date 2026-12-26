import json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "tools"))
GAP = 1.2
LOUD_DB, LOUD_WIN, LOUD_MIN = 6, 0.2, 0.3


def run(args):
    r = subprocess.run([sys.executable, *args], capture_output=True, text=True)
    return r.returncode, (r.stdout or "") + (r.stderr or "")


def loud_runs(db, v):
    import numpy as np
    from speech_snap import runs_of, HOP
    if not v.any(): return []
    n = int(round(LOUD_WIN / HOP))
    lv = 10 * np.log10(np.convolve(10 ** (db / 10), np.ones(n) / n, "same") + 1e-12)
    return runs_of(lv >= np.median(db[v]) - LOUD_DB, minlen=LOUD_MIN)


def gaps(ep, loud=True):
    from speech_snap import voice_map, runs_of
    wav = next((p for p in (f"{ep}/src_16k.wav", f"{ep}/src_audio.wav") if os.path.exists(p)), None)
    if not wav: return None
    E = json.load(open(f"{ep}/edit.json"))
    if E.get("camera"): return []
    K = E.get("keep") or []
    db, v = voice_map(wav); R = runs_of(v)
    if loud: R = sorted(R + loud_runs(db, v))
    out, t, bad = 0.0, 0.0, []
    for k in K:
        if "gap" in k:
            if k["gap"] >= GAP: bad.append((t, t + k["gap"], "gap"))
            t += k["gap"]; continue
        s, e = k["s"], k["e"]
        cur = s
        for a, b in R:
            if b <= s or a >= e: continue
            if a - cur >= GAP: bad.append((t + cur - s, t + a - s, "silence"))
            cur = max(cur, b)
        if e - cur >= GAP and cur > s: bad.append((t + cur - s, t + e - s, "silence"))
        t += e - s
    return bad


def main():
    ep = sys.argv[1].rstrip("/"); pid = sys.argv[2] if len(sys.argv) > 2 else None
    probs, notes = [], []
    c, o = run([os.path.join(ROOT, "tools", "speech_snap.py"), ep, "--check"])
    m = re.search(r"cuts still inside voice: (\d+)", o)
    if not m: notes.append("speech_snap: no result (" + o.strip().splitlines()[-1][:120] + ")" if o.strip() else "speech_snap: no output")
    elif int(m.group(1)): probs.append(f"cuts inside voice {m.group(1)}: " + "; ".join(l.strip() for l in o.splitlines() if " inside " in l)[:400])
    c, o = run([os.path.join(ROOT, "tools", "edit_audit", "fit.py"), ep])
    m = re.search(r"\[글자가 작아지는 줄\] (\d+)", o)
    if m and int(m.group(1)):
        blk = o.split("[글자가 작아지는 줄]")[1].split("\n[")[0].strip().splitlines()[1:]
        probs.append(f"caption lines that shrink {m.group(1)}: " + " | ".join(x.strip() for x in blk)[:400])
    m = re.search(r"치우침[^\]]*\] (\d+)", o)
    if m and int(m.group(1)): notes.append(f"lopsided two-line splits {m.group(1)} (fix only a split sentence)")
    if os.path.exists(os.path.join(HERE, "fxcheck.py")):
        c, o = run([os.path.join(HERE, "fxcheck.py"), ep])
        if c: probs.append("fxcheck: " + " ".join(o.strip().splitlines()[-1:])[:300])
    if pid:
        c, o = run([os.path.join(HERE, "lock_check.py"), "check", ep, pid])
        m = re.search(r"locks changed: (\d+)", o)
        if m and int(m.group(1)): probs.append(f"locks changed {m.group(1)}: " + " ".join(o.split("locks changed")[1].splitlines()[1:])[:300])
    try:
        G = gaps(ep)
        L = [x for x in gaps(ep, loud=False) or [] if x not in (G or [])]
    except Exception as e:
        G, L = None, []; notes.append(f"gap check failed: {e}")
    if G: probs.append(f"empty stretches over {GAP}s in the output {len(G)}: " + ", ".join(f"{a:.1f}-{b:.1f} {k}" for a, b, k in G))
    if L: notes.append(f"no single voice found but loud, not silence {len(L)} (look only if nothing happens there): " + ", ".join(f"{a:.1f}-{b:.1f}" for a, b, _ in L))
    for n in notes: print("note:", n)
    for p in probs: print("problem:", p)
    print(f"precheck: {len(probs)} problems")
    sys.exit(1 if probs else 0)


if __name__ == "__main__":
    main()
