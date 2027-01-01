#!/usr/bin/env python3
import hashlib, json, os, re, shutil, sys, tarfile, tempfile, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kedb import call

PIECE = 95 * 1024 * 1024
SKIP_DIRS = {"cache", "out", "phone", "kdenlive", "node_modules", "__pycache__"}


def cache_keep(ep):
    c = os.path.join(ep, "cache")
    if not os.path.isdir(c):
        return []
    names = set()
    for lst in ("concat.txt", "chunks.txt"):
        f = os.path.join(c, lst)
        if os.path.isfile(f):
            names.add(lst)
            names.update(re.findall(r"file '([^']+)'", open(f, encoding="utf8").read()))
    keys = set()
    bj = os.path.join(ep, "body.json")
    if os.path.isfile(bj):
        keys.update(re.findall(r"\b[0-9a-f]{16}\b", open(bj, encoding="utf8").read()))
    for n in os.listdir(c):
        m = re.match(r"^(win|vf|tr|bg|bgp|black|wprev)_([0-9a-f]{16})\.", n)
        if m and m.group(2) in keys:
            names.add(n)
    return sorted(n for n in names if "/" not in n and "\\" not in n and os.path.isfile(os.path.join(c, n)))


def skip(rel):
    parts = rel.split("/")
    if any(p in SKIP_DIRS for p in parts[:-1]):
        return True
    n = parts[-1]
    return n.endswith(".mkv") or n.endswith("_preview.mp4") or n.startswith("tmp") or n.endswith(".part")


def put(path):
    size = os.path.getsize(path)
    r = call("putUrl", type="application/octet-stream", size=size, kind="src")
    for i in range(4):
        try:
            with open(path, "rb") as f:
                req = urllib.request.Request(r["putUrl"], data=f.read(), method="PUT",
                                             headers={"content-type": "application/octet-stream"})
            urllib.request.urlopen(req, timeout=900).read()
            return {"id": r["id"], "size": size}
        except Exception as e:
            if i == 3:
                raise
            time.sleep(5 * (i + 1))


BIG = 1024 * 1024


def put_file(path, tmp):
    size, ids = os.path.getsize(path), []
    if size <= PIECE:
        return [put(path)["id"]]
    with open(path, "rb") as f:
        k = 0
        while True:
            chunk = f.read(PIECE)
            if not chunk:
                break
            pp = os.path.join(tmp, f"q{threading.get_ident()}_{k}")
            with open(pp, "wb") as o:
                o.write(chunk)
            ids.append(put(pp)["id"]); os.remove(pp); k += 1
    return ids


def fetch(i, out):
    with urllib.request.urlopen(call("getUrl", id=i)["url"], timeout=900) as r, open(out, "wb") as o:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            o.write(b)


def small_sig(small):
    h = hashlib.sha256()
    for rel, full in sorted(small):
        with open(full, "rb") as f:
            d = f.read()
        h.update(("%s\0%d\0" % (rel, len(d))).encode("utf-8"))
        h.update(d)
    return h.hexdigest()


def listing(ep):
    out = []
    for root, dirs, names in os.walk(ep):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for n in names:
            full = os.path.join(root, n)
            rel = os.path.relpath(full, ep).replace(os.sep, "/")
            if os.path.isfile(full) and not skip(rel):
                out.append((rel, full))
    out += [("cache/" + n, os.path.join(ep, "cache", n)) for n in cache_keep(ep)]
    return out


def save(ep, pid):
    ep = ep.rstrip("/")
    old = (call("get", path="projects/" + pid).get("data") or {}).get("workPack") or {}
    prev = {b["p"]: b for b in old.get("big") or []}
    tmp = tempfile.mkdtemp(prefix="wp_")
    tar = os.path.join(tmp, "pack.tar")
    files, big, todo, reused, small = 0, [], [], 0, []
    for rel, full in listing(ep):
        st = os.stat(full)
        files += 1
        if st.st_size < BIG:
            small.append((rel, full))
            continue
        o = prev.get(rel)
        if o and o.get("size") == st.st_size and o.get("mt") == str(st.st_mtime_ns) and o.get("ids"):
            big.append(o)
            reused += 1
        else:
            e = {"p": rel, "size": st.st_size, "mt": str(st.st_mtime_ns)}
            big.append(e)
            todo.append((e, full))
    sig = small_sig(small)
    same = bool(small) and sig == old.get("sig") and bool(old.get("ids"))
    if not same and small:
        with tarfile.open(tar, "w") as t:
            for rel, full in small:
                t.add(full, arcname=rel)
    with ThreadPoolExecutor(4) as X:
        for e, ids in zip([e for e, _ in todo], X.map(lambda x: put_file(x[1], tmp), todo)):
            e["ids"] = ids
    if same:
        tids, total = old["ids"], old.get("size", 0)
    else:
        total = os.path.getsize(tar) if os.path.exists(tar) else 0
        tids = put_file(tar, tmp) if total else []
    shutil.rmtree(tmp, ignore_errors=True)
    pack = {"ids": tids, "size": total, "big": big, "sig": sig, "files": files, "at": int(time.time() * 1000),
            "episode": os.path.basename(ep)}
    call("update", path="projects/" + pid, data={"workPack": pack})
    keep = set(tids) | {i for b in big for i in b["ids"]}
    for i in (old.get("ids") or []) + [i for b in old.get("big") or [] for i in b.get("ids") or []]:
        if i not in keep:
            call("removeFile", id=i)
    return {**{k: v for k, v in pack.items() if k != "big"}, "big": len(big), "uploaded": len(todo), "reused": reused, "smallReused": same}


def load(pid, ep):
    pack = (call("get", path="projects/" + pid).get("data") or {}).get("workPack") or {}
    if not pack.get("ids") and not pack.get("big"):
        return {"ok": False, "reason": "no workPack"}
    os.makedirs(ep, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix="wp_")
    jobs = [(i, os.path.join(tmp, f"t{k}")) for k, i in enumerate(pack.get("ids") or [])]
    for b in pack.get("big") or []:
        dst = os.path.join(ep, b["p"])
        if b["p"].startswith("/") or ".." in b["p"].split("/"):
            return {"ok": False, "reason": "bad path"}
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        b["parts"] = [os.path.join(tmp, f"b{len(jobs) + k}") for k in range(len(b["ids"]))]
        jobs += list(zip(b["ids"], b["parts"]))
    with ThreadPoolExecutor(4) as X:
        list(X.map(lambda j: fetch(*j), jobs))
    tar = os.path.join(tmp, "pack.tar")
    with open(tar, "wb") as o:
        for _, f in jobs[:len(pack.get("ids") or [])]:
            with open(f, "rb") as x:
                o.write(x.read())
            os.remove(f)
    if os.path.getsize(tar) != pack.get("size", os.path.getsize(tar)):
        return {"ok": False, "reason": "size mismatch"}
    if os.path.getsize(tar):
        with tarfile.open(tar) as t:
            t.extractall(ep, filter="data")
    os.remove(tar)
    for b in pack.get("big") or []:
        dst = os.path.join(ep, b["p"])
        with open(dst, "wb") as o:
            for f in b["parts"]:
                with open(f, "rb") as x:
                    o.write(x.read())
                os.remove(f)
        if os.path.getsize(dst) != b["size"]:
            return {"ok": False, "reason": "size mismatch " + b["p"]}
        os.utime(dst, ns=(int(b["mt"]), int(b["mt"])))
    os.rmdir(tmp)
    return {"ok": True, "files": pack.get("files"), "size": pack.get("size", 0) + sum(b["size"] for b in pack.get("big") or []),
            "episode": pack.get("episode")}


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] not in ("save", "load"):
        sys.exit("usage: workpack.py save <episode> <pid> | load <pid> <episode>")
    out = save(sys.argv[2], sys.argv[3]) if sys.argv[1] == "save" else load(sys.argv[2], sys.argv[3])
    print(json.dumps(out, ensure_ascii=False))
    if out.get("ok") is False:
        sys.exit(1)
