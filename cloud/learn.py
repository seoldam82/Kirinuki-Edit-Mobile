import csv
import hashlib
import json
import os
import re
import sys

MARK = re.compile(r"«([^«»|]+)\|[A-Za-z]+»")
COLS = ("x", "y", "scale", "look", "tf")
SNAP = "learn_snap.json"


def state(ep):
    fxp, capp = os.path.join(ep, "fx.json"), os.path.join(ep, "captions.csv")
    title = ""
    if os.path.isfile(fxp):
        t = json.load(open(fxp, encoding="utf-8")).get("title")
        title = t if isinstance(t, str) else ""
    rows = list(csv.DictReader(open(capp, encoding="utf-8", newline=""))) if os.path.isfile(capp) else []
    return {"title": title, "rows": rows}


def lines(text):
    t = MARK.sub(r"\1", text or "").replace("\\n", "\n")
    return [s.strip() for s in t.split("\n") if s.strip()]


def shape(slot, text):
    ls = lines(text)
    if not ls:
        return []
    out = [(slot + ".lines", len(ls)), (slot + ".maxChars", max(len(s) for s in ls))]
    if len(ls) == 2:
        out.append((slot + ".break", round(10 * len(ls[0]) / (len(ls[0]) + len(ls[1])))))
    return out


def diff(a, b):
    out = []
    if a["title"] != b["title"] and lines(a["title"]) != lines(b["title"]):
        out += [("title",) + c for c in shape("title", b["title"])]
    if len(a["rows"]) == len(b["rows"]):
        for p, q in zip(a["rows"], b["rows"]):
            kind = re.sub(r"[^\w-]", "", q.get("kind") or "") or "speech"
            slot = "caption." + kind
            if (p.get("text") or "") != (q.get("text") or ""):
                out += [("caption",) + c for c in shape(slot, q.get("text"))]
            for k in COLS:
                if k in q and (p.get(k) or "") != (q.get(k) or "") and (q.get(k) or "") != "":
                    out.append(("caption", slot + "." + k, q[k]))
    return out


def merge(old, found, preset, vid):
    cands = dict(old.get("cands") or {})
    seen = set()
    for kind, slot, value in found:
        key = re.sub(r"[^\w.=-]", "_", "%s=%s" % (slot, value))[:120]
        if key in seen:
            continue
        seen.add(key)
        c = dict(cands.get(key) or {"kind": kind, "slot": slot, "value": value, "basis": "measured",
                                    "count": 0, "videos": [], "state": "open"})
        c["count"] = int(c.get("count") or 0) + 1
        if vid not in c["videos"]:
            c["videos"] = list(c["videos"]) + [vid]
        cands[key] = c
    return {"preset": preset, "cands": cands}, len(seen)


def main(av):
    if len(av) < 2:
        print("learn: usage snap <episode> | record <episode> <preset> <key>")
        return
    cmd, ep = av[0], av[1]
    sp = os.path.join(ep, SNAP)
    if cmd == "snap":
        json.dump(state(ep), open(sp, "w", encoding="utf-8"), ensure_ascii=False)
        print("learn: snapshot saved")
        return
    if cmd == "record":
        if len(av) < 4 or not os.path.isfile(sp):
            print("learn: nothing to compare")
            return
        found = diff(json.load(open(sp, encoding="utf-8")), state(ep))
        os.remove(sp)
        if not found:
            print("learn: 0 candidates")
            return
        preset = re.sub(r"[^\w.@-]", "_", av[2])
        vid = hashlib.sha1(av[3].encode("utf-8")).hexdigest()[:10]
        if os.environ.get("LEARN_DRY"):
            doc, n = merge({}, found, preset, vid)
            print(json.dumps(doc, ensure_ascii=False))
            return
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import kedb
        path = "learn/" + preset
        try:
            old = (kedb.call("get", path=path) or {}).get("data") or {}
        except SystemExit:
            old = {}
        doc, n = merge(old, found, preset, vid)
        kedb.call("set", path=path, data=doc, merge=False)
        print("learn: %d candidates recorded" % n)
        return
    print("learn: unknown command")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except BaseException as e:
        print("learn: skipped (%s)" % type(e).__name__)
    sys.exit(0)
