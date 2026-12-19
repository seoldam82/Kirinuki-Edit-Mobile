#!/usr/bin/env python3
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kedb import call

MAX = 200_000


def ok(x):
    return re.fullmatch(r"[\w-]{1,64}", x or "") is not None


def main():
    a = sys.argv[1:]
    if len(a) < 2 or a[0] not in ("save", "load", "clear") or not ok(a[1]):
        sys.exit("usage: presetcheck.py save <sid> <ref> <json|@file> | load <sid> | clear <sid>")
    op, sid = a[0], a[1]
    base = f"presets/{sid}/measure"
    if op == "save":
        if len(a) < 4 or not ok(a[2]):
            sys.exit("save needs <ref> and <json|@file>")
        data = json.load(open(a[3][1:], encoding="utf8")) if a[3].startswith("@") else json.loads(a[3])
        if len(json.dumps(data)) > MAX:
            sys.exit(f"measurement over {MAX} bytes: keep numbers only")
        call("set", path=f"{base}/{a[2]}", data={"ref": a[2], "data": data, "at": int(time.time() * 1000)})
        print(json.dumps({"saved": a[2]}))
    elif op == "load":
        docs = call("list", path=base, limit=500).get("docs") or []
        print(json.dumps({d["id"]: (d.get("data") or {}).get("data") for d in docs}, ensure_ascii=False))
    else:
        docs = call("list", path=base, limit=500).get("docs") or []
        for d in docs:
            call("delete", path=f"{base}/{d['id']}")
        print(json.dumps({"cleared": len(docs)}))


if __name__ == "__main__":
    main()
