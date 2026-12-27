#!/usr/bin/env python3
import json, os, sys, argparse, mimetypes, urllib.request

BASE = os.environ.get("KEDB_URL", "https://ke-m.vercel.app")


def call(op, **kw):
    req = urllib.request.Request(BASE + "/api/agent", data=json.dumps({"op": op, **kw}).encode(),
                                 headers={"content-type": "application/json",
                                          "authorization": "Bearer " + os.environ.get("KEDB_TOKEN", "proxy-injected")})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f"kedb {op}: HTTP {e.code} {e.read()[:300].decode('utf8', 'replace')}")


ENV_CHECKS = [
    ("npm", lambda: os.path.isdir("shortsmith/node_modules/remotion")),
    ("torch", lambda: all(_has(m) for m in ("torch", "torchaudio")) and _imports("torchvision")),
    ("whisper", lambda: all(_has(m) for m in ("faster_whisper", "transformers", "safetensors"))),
    ("models", lambda: all(os.path.isfile(os.path.expanduser(f)) for f in ("~/models/large-v3/model.bin", "~/models/ko-align/model.safetensors"))),
    ("fonts", lambda: all(os.path.isfile(os.path.expanduser("~/.local/share/fonts/" + f)) for f in ("BlackHanSans-Regular.ttf", "Pretendard-ExtraBold.otf", "CookieRun-Regular.woff"))),
    ("u2net", lambda: os.path.getsize(os.path.expanduser("~/.u2net/isnet-anime.onnx")) > 0),
]


def _has(m):
    import importlib.util
    try:
        return importlib.util.find_spec(m) is not None
    except Exception:
        return False


def _imports(m):
    import subprocess
    return subprocess.run([sys.executable, "-c", f"import {m}"], capture_output=True, timeout=120).returncode == 0


def env_probe():
    miss = []
    for code, ok in ENV_CHECKS:
        try:
            good = ok()
        except Exception:
            good = False
        if not good: miss.append(code)
    return miss


def version(model=None):
    import hashlib, subprocess, time
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    try:
        commit = subprocess.run(["git", "-C", root, "rev-parse", "--short=7", "HEAD"], capture_output=True, text=True, timeout=10).stdout.strip()
    except Exception:
        commit = ""
    h = hashlib.sha1()
    import glob
    kinds = sorted(os.path.relpath(f, root) for f in glob.glob(os.path.join(root, "cloud", "kinds", "*.md")))
    for f in ["cloud/ROUTINE.md", "cloud/README.md", *kinds, "CLAUDE.md", "docs/dance_shorts_rules.md", "docs/integrated_preset_rules.md"]:
        try:
            h.update(open(os.path.join(root, f), "rb").read())
        except OSError:
            h.update(b"-")
    v = {"commit": commit or "?", "docs": h.hexdigest()[:8], "at": int(time.time() * 1000)}
    try:
        ref = subprocess.run(["git", "-C", root, "ls-remote", "origin", "refs/heads/stable"], capture_output=True, text=True, timeout=15).stdout.split()
        full = subprocess.run(["git", "-C", root, "rev-parse", "HEAD"], capture_output=True, text=True, timeout=10).stdout.strip()
        if ref and full: v["stable"] = ref[0] == full
    except Exception:
        pass
    try:
        v["caps"] = [c for c in json.load(open(os.path.join(root, "cloud", "caps.json"))) if isinstance(c, str)][:20]
    except Exception:
        pass
    m = (model or os.environ.get("KE_MODEL") or "").strip()[:80]
    if m: v["model"] = m
    return v


def val(s):
    return json.load(open(s[1:], encoding="utf8")) if s.startswith("@") else json.loads(s)


def main():
    a = argparse.ArgumentParser()
    a.add_argument("op"); a.add_argument("args", nargs="*")
    a.add_argument("--merge", action="store_true"); a.add_argument("--order"); a.add_argument("--desc", action="store_true")
    a.add_argument("--limit", type=int, default=50); a.add_argument("--type"); a.add_argument("--state")
    a.add_argument("--kind", default="out", choices=["src", "ref", "pv", "dl", "out", "mdl", "etc"])
    a.add_argument("--dry", action="store_true"); a.add_argument("--force", action="store_true"); a.add_argument("--quick", action="store_true")
    a.add_argument("--model")
    o = a.parse_args(); x = o.args
    if o.op == "whoami": out = call("whoami")
    elif o.op == "version": out = version(o.model)
    elif o.op == "env": out = call("env", missing=env_probe())
    elif o.op == "queue": out = call("queue")
    elif o.op == "dequeue": out = call("dequeue", rid=x[0])
    elif o.op == "progress":
        import time
        d = call("get", path="requests/" + x[0]).get("data") or {}
        now = int(time.time() * 1000); e = {"at": now, "text": x[1]}
        if o.state: e["state"] = o.state
        up = {"progress": x[1], "log": ((d.get("log") or []) + [e])[-60:], "updatedAt": now}
        if o.state: up["state"] = o.state
        if o.state == "error": up["error"] = x[1]
        if o.state == "taken":
            v = version(o.model); up["ver"] = v
            up["vers"] = ((d.get("vers") or []) + [v])[-5:]
        out = call("update", path="requests/" + x[0], data=up)
    elif o.op == "get": out = call("get", path=x[0])
    elif o.op == "list": out = call("list", path=x[0], orderBy=o.order, desc=o.desc, limit=o.limit)
    elif o.op == "set": out = call("set", path=x[0], data=val(x[1]), merge=o.merge)
    elif o.op == "update": out = call("update", path=x[0], data=val(x[1]))
    elif o.op == "delete": out = call("delete", path=x[0])
    elif o.op == "upload":
        fn = x[-1]
        typ = o.type or mimetypes.guess_type(fn)[0] or "application/octet-stream"
        r = call("putUrl", type=typ, size=os.path.getsize(fn), kind=o.kind)
        with open(fn, "rb") as f:
            up = urllib.request.Request(r["putUrl"], data=f.read(), method="PUT", headers={"content-type": typ})
        urllib.request.urlopen(up, timeout=600).read()
        out = {"id": r["id"], "size": os.path.getsize(fn)}
    elif o.op == "download":
        urllib.request.urlretrieve(call("getUrl", id=x[0])["url"], x[1]); out = {"ok": True, "out": x[1]}
    elif o.op == "sweep": out = call("sweep", dry=o.dry, force=o.force, quick=o.quick)
    elif o.op == "rmfile": out = call("removeFile", id=x[0])
    else: sys.exit("unknown op " + o.op)
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
