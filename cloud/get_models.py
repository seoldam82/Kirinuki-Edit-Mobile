import hashlib, json, os, sys, time, urllib.request
REPO = {"large-v3": "Systran/faster-whisper-large-v3", "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
        "ko-align": "kresnik/wav2vec2-large-xlsr-korean", "spk": "microsoft/wavlm-base-plus-sv"}
FILES = {"large-v3": ["model.bin", "config.json", "preprocessor_config.json", "tokenizer.json", "vocabulary.json"],
         "large-v3-turbo": ["model.bin", "config.json", "preprocessor_config.json", "tokenizer.json", "vocabulary.json"],
         "ko-align": ["model.safetensors", "config.json", "vocab.json", "preprocessor_config.json", "tokenizer_config.json",
                      "special_tokens_map.json"],
         "spk": ["pytorch_model.bin", "config.json", "preprocessor_config.json"]}
ROOT = os.path.expanduser("~/models")

def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 22), b""): h.update(b)
    return h.hexdigest()

def get(url, dst, size=None):
    have = os.path.getsize(dst) if os.path.exists(dst) else 0
    if size and have == size: return
    req = urllib.request.Request(url, headers={"Range": f"bytes={have}-"} if have else {})
    with urllib.request.urlopen(req, timeout=60) as r, open(dst, "ab" if have and r.status == 206 else "wb") as f:
        t0, n = time.time(), 0
        while b := r.read(1 << 20):
            f.write(b); n += len(b)
    print(f"  {os.path.basename(dst)} {os.path.getsize(dst) / 1e6:.0f} MB ({n / 1e6 / max(time.time() - t0, 1e-3):.0f} MB/s)", flush=True)

for m in sys.argv[1:]:
    repo, d = REPO[m], os.path.join(ROOT, m); os.makedirs(d, exist_ok=True)
    tree = {e["path"]: e for e in json.load(urllib.request.urlopen(f"https://huggingface.co/api/models/{repo}/tree/main", timeout=60))}
    print(m, flush=True)
    for f in FILES[m]:
        if f not in tree: continue
        e, p = tree[f], os.path.join(d, f)
        get(f"https://huggingface.co/{repo}/resolve/main/{f}?download=true", p, e.get("size"))
        oid = (e.get("lfs") or {}).get("oid")
        if oid and sha(p) != oid: os.remove(p); sys.exit(f"{m}/{f}: sha256 mismatch, removed - run again")
    print(m, "ok", flush=True)
