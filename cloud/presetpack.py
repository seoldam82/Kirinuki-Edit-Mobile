#!/usr/bin/env python3
import io, json, os, re, sys, tarfile, tempfile, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kedb import call

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "presets")


RECORD_KEYS = {"prompt", "more", "history", "feedback", "requests", "userNotes", "log", "rounds"}
RECORD_TEXT = re.compile(r"\(user\b[^)]*\d{4}-\d{2}-\d{2}[^)]*\)|\buser(?: request| said)?:? ?\d{4}-\d{2}-\d{2}|\d{4}-\d{2}-\d{2}:? user\b"
                         r"|\bprompt:|\buser (?:said|asked|wanted|rejected|approved)\b|\b(?:re-?edit|reedit) \(?(?:first|second|third|fourth|\d)"
                         r"|\(user[:)]|\buser request\b|\bby the user\b|\buser-defined\b|\bthe user approved\b", re.I)


def records(o, path=""):
    out = []
    if isinstance(o, dict):
        for k, v in o.items():
            p = f"{path}.{k}" if path else k
            if k in RECORD_KEYS:
                out.append(p)
            out += records(v, p)
    elif isinstance(o, list):
        for i, v in enumerate(o):
            out += records(v, f"{path}[{i}]")
    elif isinstance(o, str) and RECORD_TEXT.search(o):
        out.append(path)
    return out


def check(pid):
    f = os.path.join(ROOT, pid, "preset.json")
    if not os.path.isfile(f):
        sys.exit(f"presetpack: {f} missing")
    return records(json.load(open(f, encoding="utf8")))


def save(pid, sid):
    src = os.path.join(ROOT, pid)
    if not os.path.isfile(os.path.join(src, "preset.json")):
        sys.exit(f"presetpack: {src}/preset.json missing")
    bad = check(pid)
    if bad:
        sys.exit("presetpack: preset.json still holds user instructions or history (who asked, when, prompts, feedback rounds) at "
                 + ", ".join(bad[:20]) + " - rewrite them as plain design rules or measurements, then save again")
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as t:
        for dp, dn, fn in os.walk(src):
            dn[:] = [d for d in dn if d not in ("node_modules", "__pycache__")]
            for f in sorted(fn):
                p = os.path.join(dp, f)
                t.add(p, arcname=os.path.relpath(p, src))
    data = buf.getvalue()
    r = call("putUrl", type="application/gzip", size=len(data), kind="etc")
    urllib.request.urlopen(urllib.request.Request(r["putUrl"], data=data, method="PUT", headers={"content-type": "application/gzip"}), timeout=300).read()
    old = ((call("get", path="presets/" + sid).get("data") or {}).get("presetPack") or {}).get("id")
    call("update", path="presets/" + sid, data={"presetPack": {"id": r["id"], "size": len(data), "at": int(time.time() * 1000)}})
    if old and old != r["id"]:
        call("removeFile", id=old)
    return {"id": r["id"], "size": len(data)}


def load(pid):
    dst = os.path.join(ROOT, pid)
    if os.path.isfile(os.path.join(dst, "preset.json")):
        return {"ok": True, "had": True}
    docs = [d for d in call("list", path="presets", orderBy="updatedAt", desc=True, limit=100).get("docs", [])
            if (d.get("data") or {}).get("presetId") == pid and (d["data"].get("presetPack") or {}).get("id")]
    if not docs:
        sys.exit(f"presetpack: no pack for {pid}")
    with urllib.request.urlopen(call("getUrl", id=docs[0]["data"]["presetPack"]["id"])["url"], timeout=300) as r:
        data = r.read()
    tmp = tempfile.mkdtemp(dir=ROOT)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as t:
        for m in t.getmembers():
            n = os.path.normpath(m.name)
            if not (m.isfile() or m.isdir()) or n.startswith("..") or os.path.isabs(n):
                sys.exit(f"presetpack: bad member {m.name}")
        t.extractall(tmp, filter="data")
    os.replace(tmp, dst)
    return {"ok": True, "from": docs[0]["id"]}


if __name__ == "__main__":
    if len(sys.argv) < 3 or sys.argv[1] not in ("save", "load", "check") or (sys.argv[1] == "save" and len(sys.argv) != 4):
        sys.exit("usage: presetpack.py save <presetId> <sid> | load <presetId> | check <presetId>")
    if sys.argv[1] == "check":
        bad = check(sys.argv[2]); print(json.dumps({"records": bad}, ensure_ascii=False)); sys.exit(1 if bad else 0)
    print(json.dumps(save(sys.argv[2], sys.argv[3]) if sys.argv[1] == "save" else load(sys.argv[2]), ensure_ascii=False))
