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


SENT = re.compile(r"(?<=[.;!?])\s+")
PAREN = re.compile(r"\s*\([^()]*\)")
CLEAN_V = 1


LEAD = re.compile(r"\b(?:the )?user(?: request| said)? \d{4}-\d{2}-\d{2}(?::| [^,.;:()]*, so) ?|\b\d{4}-\d{2}-\d{2}: user: ?", re.I)
INNER = re.compile(r"(?:[,;] ?)?\b(?:the )?user(?: request| said)?:? \d{4}-\d{2}-\d{2}|(?:[,;] ?)?\d{4}-\d{2}-\d{2}:? user\b", re.I)


def clean_paren(m):
    x = m.group(0)
    if not RECORD_TEXT.search(x):
        return x
    y = re.sub(r"^(\s*)\(\s*(?:the )?user(?: request)?:(?!\s*['\"\u201c\u2018])\s*", r"\1(", INNER.sub("", x), flags=re.I)
    return "" if RECORD_TEXT.search(y) or not re.sub(r"[\s(),;:-]", "", y) else re.sub(r"\(\s*[,;]\s*", "(", y)


def clean_text(t):
    t2 = PAREN.sub(clean_paren, LEAD.sub("", t))
    if RECORD_TEXT.search(t2):
        t2 = " ".join(x for x in SENT.split(t2) if not RECORD_TEXT.search(x))
    return re.sub(r"\s{2,}", " ", t2).strip() if t2 != t else t


def clean(o, path=""):
    if isinstance(o, dict):
        out, gone = {}, []
        for k, v in o.items():
            p = f"{path}.{k}" if path else k
            if k in RECORD_KEYS:
                gone.append(p)
                continue
            out[k], g = clean(v, p)
            gone += g
        return out, gone
    if isinstance(o, list):
        out, gone = [], []
        for i, v in enumerate(o):
            c, g = clean(v, f"{path}[{i}]")
            gone += g
            if not (isinstance(v, str) and v and not c):
                out.append(c)
        return out, gone
    if isinstance(o, str) and RECORD_TEXT.search(o):
        return clean_text(o), [path]
    return o, []


def clean_file(f):
    raw = open(f, encoding="utf8").read()
    o, gone = clean(json.loads(raw))
    if gone:
        open(f, "w", encoding="utf8").write(json.dumps(o, ensure_ascii=False, indent=2) + "\n")
    return raw, gone


def backup(sid, raw, gone):
    data = raw.encode("utf8")
    r = call("putUrl", type="application/json", size=len(data), kind="etc")
    urllib.request.urlopen(urllib.request.Request(r["putUrl"], data=data, method="PUT", headers={"content-type": "application/json"}), timeout=120).read()
    prev = (call("get", path="presets/" + sid).get("data") or {}).get("presetBackups") or []
    call("set", path="presets/" + sid, merge=True, data={"presetBackups": prev[-4:] + [
        {"id": r["id"], "size": len(data), "removed": gone[:50], "at": int(time.time() * 1000)}]})
    return r["id"]


def pack(src):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as t:
        for dp, dn, fn in os.walk(src):
            dn[:] = [d for d in dn if d not in ("node_modules", "__pycache__")]
            for f in sorted(fn):
                p = os.path.join(dp, f)
                t.add(p, arcname=os.path.relpath(p, src))
    return buf.getvalue()


def upload(sid, data, old):
    r = call("putUrl", type="application/gzip", size=len(data), kind="etc")
    urllib.request.urlopen(urllib.request.Request(r["putUrl"], data=data, method="PUT", headers={"content-type": "application/gzip"}), timeout=300).read()
    call("update", path="presets/" + sid, data={"presetPack": {"id": r["id"], "size": len(data), "at": int(time.time() * 1000)}, "cleanV": CLEAN_V})
    if old and old != r["id"]:
        call("removeFile", id=old)
    return r["id"]


def unpack(data, dst):
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as t:
        for m in t.getmembers():
            n = os.path.normpath(m.name)
            if not (m.isfile() or m.isdir()) or n.startswith("..") or os.path.isabs(n):
                sys.exit(f"presetpack: bad member {m.name}")
        t.extractall(dst, filter="data")


def check(pid):
    f = os.path.join(ROOT, pid, "preset.json")
    if not os.path.isfile(f):
        sys.exit(f"presetpack: {f} missing")
    return records(json.load(open(f, encoding="utf8")))


def save(pid, sid):
    src = os.path.join(ROOT, pid)
    if not os.path.isfile(os.path.join(src, "preset.json")):
        sys.exit(f"presetpack: {src}/preset.json missing")
    raw, gone = clean_file(os.path.join(src, "preset.json"))
    if gone:
        print("presetpack: removed request history at " + ", ".join(gone[:20]), file=sys.stderr)
        backup(sid, raw, gone)
    data = pack(src)
    old = ((call("get", path="presets/" + sid).get("data") or {}).get("presetPack") or {}).get("id")
    return {"id": upload(sid, data, old), "size": len(data), "removed": gone}


def clean_all():
    done = []
    for d in call("list", path="presets", orderBy="updatedAt", desc=True, limit=500).get("docs", []):
        x = d.get("data") or {}
        old = (x.get("presetPack") or {}).get("id")
        if not old or (x.get("cleanV") or 0) >= CLEAN_V:
            continue
        try:
            with urllib.request.urlopen(call("getUrl", id=old)["url"], timeout=300) as r:
                data = r.read()
            tmp = tempfile.mkdtemp()
            unpack(data, tmp)
            f = os.path.join(tmp, "preset.json")
            raw, gone = clean_file(f) if os.path.isfile(f) else ("", [])
            if gone:
                backup(d["id"], raw, gone)
                upload(d["id"], pack(tmp), old)
            else:
                call("update", path="presets/" + d["id"], data={"cleanV": CLEAN_V})
            done.append({"sid": d["id"], "removed": len(gone)})
        except (Exception, SystemExit) as e:
            done.append({"sid": d["id"], "error": str(e)[:200]})
    return {"presets": done}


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
    unpack(data, tmp)
    if os.path.isfile(os.path.join(tmp, "preset.json")):
        clean_file(os.path.join(tmp, "preset.json"))
    os.replace(tmp, dst)
    return {"ok": True, "from": docs[0]["id"]}


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["clean-all"]:
        print(json.dumps(clean_all(), ensure_ascii=False)); sys.exit(0)
    if len(a) < 2 or a[0] not in ("save", "load", "check") or (a[0] == "save" and len(a) != 3):
        sys.exit("usage: presetpack.py save <presetId> <sid> | load <presetId> | check <presetId> | clean-all")
    if a[0] == "check":
        bad = check(a[1]); print(json.dumps({"records": bad}, ensure_ascii=False)); sys.exit(1 if bad else 0)
    print(json.dumps(save(a[1], a[2]) if a[0] == "save" else load(a[1]), ensure_ascii=False))
