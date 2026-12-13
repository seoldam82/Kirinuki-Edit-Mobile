import json, os, sys, wave
import numpy as np, torch, torchaudio
from transformers import Wav2Vec2ForCTC

ep = sys.argv[1]
MD = sys.argv[sys.argv.index("--model") + 1] if "--model" in sys.argv else next(
    p for p in (os.path.expanduser("~/models/ko-align"), "/home/user/models/ko-align") if os.path.isdir(p))
W = json.load(open(f"{ep}/word_level_words.json"))
R = json.load(open(f"{ep}/word_level_raw.json")) if os.path.exists(f"{ep}/word_level_raw.json") else W
with wave.open(f"{ep}/src_16k.wav") as f:
    assert f.getframerate() == 16000 and f.getnchannels() == 1
    a = np.frombuffer(f.readframes(f.getnframes()), np.int16).astype(np.float32) / 32768
vocab = json.load(open(f"{MD}/vocab.json")); BLANK = vocab["[PAD]"]; UNK = vocab["[UNK]"]; SEP = vocab["|"]
m = Wav2Vec2ForCTC.from_pretrained(MD).eval()
torch.set_num_threads(os.cpu_count() or 4)
T = len(a) / 16000
blocks, cur = [], []
for i in range(len(W)):
    r = R[i] if len(R) == len(W) else W[i]
    if cur:
        p = R[cur[-1]] if len(R) == len(W) else W[cur[-1]]
        b0 = R[cur[0]] if len(R) == len(W) else W[cur[0]]
        if r["start"] - p["end"] > 1.0 or r["end"] - b0["start"] > 30: blocks.append(cur); cur = []
    cur.append(i)
if cur: blocks.append(cur)
out = [dict(s, words=[dict(w) for w in s["words"]]) for s in W]
for bi, B in enumerate(blocks):
    rr = [R[i] if len(R) == len(W) else W[i] for i in B]
    pe = (R[B[0] - 1]["end"] if len(R) == len(W) else W[B[0] - 1]["end"]) if B[0] else -9
    ns = (R[B[-1] + 1]["start"] if len(R) == len(W) else W[B[-1] + 1]["start"]) if B[-1] + 1 < len(W) else 9e9
    lo = max(0, rr[0]["start"] - 0.8, (pe + rr[0]["start"]) / 2)
    hi = min(T, rr[-1]["end"] + 0.8, (rr[-1]["end"] + ns) / 2)
    toks, owner = [], []
    for si in B:
        for wi, w in enumerate(out[si]["words"]):
            ch = [c for c in w["word"] if "가" <= c <= "힣" or c.isalnum()]
            if not ch: continue
            if toks: toks.append(SEP); owner.append(None)
            for c in ch: toks.append(vocab.get(c, UNK)); owner.append((si, wi))
    x = a[int(lo * 16000):int(hi * 16000)]
    if not toks or len(x) < 1600: continue
    x = (x - x.mean()) / (x.std() + 1e-7)
    with torch.inference_mode():
        lp = torch.log_softmax(m(torch.from_numpy(x)[None]).logits, -1)
    fps = lp.shape[1] / (len(x) / 16000)
    try:
        al, sc = torchaudio.functional.forced_align(lp, torch.tensor([toks], dtype=torch.int32), blank=BLANK)
    except RuntimeError as e:
        print("skip block", bi, e); continue
    spans = torchaudio.functional.merge_tokens(al[0], sc[0].exp(), blank=BLANK)
    assert len(spans) == len(toks)
    by = {}
    for k, o in enumerate(owner):
        if o: by.setdefault(o, []).append(spans[k])
    for (si, wi), sp in by.items():
        w = out[si]["words"][wi]
        w["stage2"] = [w["start"], w["end"]]
        w["start"] = round(lo + sp[0].start / fps, 3); w["end"] = round(lo + sp[-1].end / fps, 3)
        w["score"] = round(float(np.mean([t.score for t in sp])), 3)
    print(f"block {bi}: segs {B[0]}-{B[-1]} {lo:.2f}-{hi:.2f}", flush=True)
fl = [w for s in out for w in s["words"] if "score" in w]
first = {id(s["words"][0]) for s in out if s["words"]}
for k in range(len(fl) - 1):
    w, n = fl[k], fl[k + 1]
    if id(w) in first and w["end"] - w["start"] <= 0.04 and n["start"] - w["end"] > 1.0:
        d = max(0.12, 0.08 * len(w["word"].strip()))
        w["start"], w["end"], w["moved"] = round(n["start"] - d - 0.02, 3), round(n["start"] - 0.02, 3), True
json.dump(out, open(f"{ep}/word_level_aligned.json", "w"), ensure_ascii=False, indent=1)
print("wrote", f"{ep}/word_level_aligned.json")
