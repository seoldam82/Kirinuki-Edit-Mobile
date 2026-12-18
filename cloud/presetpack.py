#!/usr/bin/env python3
import io, json, os, sys, tarfile, tempfile, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kedb import call

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "presets")


def save(pid, sid):
    src = os.path.join(ROOT, pid)
    if not os.path.isfile(os.path.join(src, "preset.json")):
        sys.exit(f"presetpack: {src}/preset.json missing")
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
    if len(sys.argv) < 3 or sys.argv[1] not in ("save", "load") or (sys.argv[1] == "save" and len(sys.argv) != 4):
        sys.exit("usage: presetpack.py save <presetId> <sid> | load <presetId>")
    print(json.dumps(save(sys.argv[2], sys.argv[3]) if sys.argv[1] == "save" else load(sys.argv[2]), ensure_ascii=False))
