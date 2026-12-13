import subprocess, sys, numpy as np, json
def run(f, t0=None, t1=None):
    a = ['ffmpeg', '-v', 'error'] + (['-ss', str(t0), '-to', str(t1)] if t0 is not None else []) + ['-i', f, '-ac', '1', '-ar', '16000', '-af', 'highpass=f=300,lowpass=f=3000', '-f', 's16le', '-']
    x = np.frombuffer(subprocess.run(a, capture_output=True).stdout, np.int16).astype(float) / 32768
    H = 160; n = len(x) // H
    e = 20 * np.log10(np.sqrt((x[:n * H] ** 2).reshape(n, H).mean(1)) + 1e-9)
    s = np.convolve(e, np.ones(5) / 5, 'same')
    floor = np.percentile(s, 10); sp = s > floor + 15
    pk = []
    for i in range(1, n - 1):
        if not sp[i] or not (s[i] >= s[i - 1] and s[i] > s[i + 1]): continue
        lo = min(s[max(0, i - 15):i].min(), s[i + 1:i + 16].min())
        if s[i] - lo >= 5 and (not pk or i - pk[-1] >= 9): pk.append(i)
        elif pk and i - pk[-1] < 9 and s[i] > s[pk[-1]] and s[i] - lo >= 5: pk[-1] = i
    T = sp.sum() * 0.01
    return len(pk) / max(T, 0.1), T / (n * 0.01), n * 0.01


if __name__ == "__main__":
    import os
    ep = sys.argv[1]; E = json.load(open(os.path.join(ep, "edit.json")))
    pid = sys.argv[sys.argv.index("--preset") + 1] if "--preset" in sys.argv else E["preset"]
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    U = json.load(open(os.path.join(root, "presets", pid, "preset.json")))["pacing"]["speedUp"]
    import tempfile
    src = os.path.join(ep, E.get("source", "src.mp4")); K = [k if isinstance(k, dict) else {"s": k[0], "e": k[1]} for k in E["keep"]]
    K = [k for k in K if not k.get("gap") and not k.get("source")]
    tmp = tempfile.mkdtemp(); cut = os.path.join(tmp, "cut.wav"); t = os.path.join(tmp, "t.wav")
    fc = "".join(f"[0:a]atrim={k['s']}:{k['e']},asetpts=PTS-STARTPTS[a{i}];" for i, k in enumerate(K)) + "".join(f"[a{i}]" for i in range(len(K))) + f"concat=n={len(K)}:v=0:a=1[c]"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", src, "-filter_complex", fc, "-map", "[c]", "-ac", "1", cut], check=True)
    rate = run(cut)[0]; best = 1.0
    if rate < U["minSyllablesPerSec"]:
        sp = 1.05
        while sp <= U.get("max", 2.0) + 1e-9:
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", cut, "-af", f"atempo={sp:.2f}", t], check=True)
            r = run(t)[0]; print(f"  {sp:.2f}x -> {r:.2f} syll/s")
            if r >= U["target"] - 0.1: best = round(sp, 2); break
            sp += 0.05
    print(f"speech {rate:.2f} syll/s (min {U['minSyllablesPerSec']}, target {U['target']}) -> speed {best}")
