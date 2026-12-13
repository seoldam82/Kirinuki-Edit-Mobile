#!/usr/bin/env python3
import csv, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kedb import call


def rj(p, d=None):
    return json.load(open(p, encoding="utf8")) if os.path.exists(p) else d


def r3(v):
    if isinstance(v, float):
        return round(v, 3)
    if isinstance(v, dict):
        return {k: r3(x) for k, x in v.items()}
    if isinstance(v, list):
        return [r3(x) for x in v]
    return v


def out_map(edit):
    sp, o, M = edit.get("speed") or 1, 0.0, []
    for p in edit.get("keep") or []:
        if "gap" in p:
            o += p["gap"]; continue
        M.append((p["s"], p["e"], o)); o += (p["e"] - p["s"]) / sp
    return M, sp


def to_src(M, sp, o):
    for s, e, a in M:
        if o <= a + (e - s) / sp + 1e-6:
            return s + max(0.0, o - a) * sp
    return M[-1][1] if M else 0.0


def to_out(M, sp, t, end=False):
    for s, e, a in M:
        if s - 1e-6 <= t <= e + 1e-6:
            return a + (t - s) / sp
    best = None
    for s, e, a in M:
        if (s > t and not end) or (e < t and end):
            v = a if not end else a + (e - s) / sp
            if best is None or (v < best if not end else v > best):
                best = v
    return best


def spans(L):
    return [(x["a"], x["b"]) if isinstance(x, dict) else tuple(x) for x in L.get("src") or []]


AUD = {"gainDb", "ahide"}


def part(p, av):
    if av == "a":
        return {k: v for k, v in p.items() if k in AUD or k in ("s", "e")}
    if av == "v":
        return {k: v for k, v in p.items() if k not in AUD}
    return p


def hit(a, b, R):
    return any(a < y and b > x for x, y in R)


def finger(ep, locks):
    edit = rj(f"{ep}/edit.json", {})
    M, sp = out_map(edit)
    rows = []
    cf = os.path.join(ep, edit["captions"]) if isinstance(edit.get("captions"), str) else None
    if cf and os.path.exists(cf):
        rows = list(csv.DictReader(open(cf, encoding="utf8")))
        if edit.get("captionClock", "output") != "source":
            for r in rows:
                r["start"], r["end"] = str(round(to_src(M, sp, float(r["start"])), 3)), str(round(to_src(M, sp, float(r["end"])), 3))
    fxf = edit.get("fx")
    fx = (rj(os.path.join(ep, fxf), {}) or {}).get("fx", []) if isinstance(fxf, str) else (fxf or [])
    cam = (edit.get("camera") or {}).get("keys") or []
    first = M[0][0] if M else 0
    out = []
    for L in locks:
        R = spans(L)
        kp = []
        for p in edit.get("keep") or []:
            if "gap" in p:
                continue
            for x, y in R:
                if p["s"] < y and p["e"] > x:
                    kp.append({**p, "s": max(p["s"], x), "e": min(p["e"], y)})
        caps = [r for r in rows if hit(float(r["start"]), float(r["end"]), R)]
        texts = {r.get("text") for r in caps}
        fl = []
        for f in fx:
            if isinstance(f.get("from"), (int, float)):
                a, b = to_src(M, sp, f["from"]), to_src(M, sp, f.get("to", f["from"]))
                if hit(a, b + 1e-3, R):
                    fl.append({**f, "from": a, "to": b})
            elif isinstance(f.get("at"), list):
                if texts & set(f["at"]):
                    fl.append(f)
            elif isinstance(f.get("at"), (int, float)):
                a = to_src(M, sp, f["at"])
                if hit(a, a + 1e-3, R):
                    fl.append({**f, "at": a})
            elif hit(first, first + 0.5, R):
                fl.append(f)
        ck = [k for k in cam if hit(k["t"], k["t"] + 1e-3, R)]
        for x, _ in R:
            pv = [k for k in cam if k["t"] <= x]
            if pv:
                ck.append(max(pv, key=lambda k: k["t"]))
        av = L.get("av") or "av"
        kp = [part(p, av) for p in kp]
        if av == "a":
            caps, fl, ck = [], [], []
        out.append(r3({"src": R, "av": av, "keep": kp, "caps": caps, "fx": fl, "cam": ck, "crop": None if av == "a" else edit.get("crop")}))
    return out


def locks_of(pid):
    return (call("get", path="projects/" + pid).get("data") or {}).get("locks") or []


def main():
    op, ep, pid = sys.argv[1], sys.argv[2].rstrip("/"), sys.argv[3]
    locks = locks_of(pid)
    if not locks:
        print(json.dumps({"locks": 0})); return
    snap = f"{ep}/locks_snap.json"
    if op == "snap":
        json.dump(finger(ep, locks), open(snap, "w", encoding="utf8"), ensure_ascii=False, indent=1)
        print(json.dumps({"locks": len(locks), "snap": snap})); return
    if op == "check":
        old, new, bad = rj(snap), finger(ep, locks), []
        if old is None:
            sys.exit("no locks_snap.json - run snap before editing")
        for i, (a, b) in enumerate(zip(old, new)):
            for k in ("keep", "caps", "fx", "cam", "crop"):
                if a.get(k) != b.get(k):
                    bad.append(f"lock {i + 1} {k}: {json.dumps(a.get(k), ensure_ascii=False)[:160]} -> {json.dumps(b.get(k), ensure_ascii=False)[:160]}")
        print(f"locks changed: {len(bad)}")
        for x in bad:
            print("  " + x)
        sys.exit(1 if bad else 0)
    if op == "update":
        edit = rj(f"{ep}/edit.json", {})
        M, sp = out_map(edit)
        nl = []
        for L in locks:
            R = spans(L)
            if not R:
                nl.append(L); continue
            a = to_out(M, sp, min(x for x, _ in R))
            b = to_out(M, sp, max(y for _, y in R), end=True)
            if a is None or b is None or b <= a:
                nl.append({**L, "lost": True}); continue
            nl.append({**L, "s": round(a, 2), "e": round(b, 2)})
        call("update", path="projects/" + pid, data={"locks": nl})
        print(json.dumps({"locks": [[x.get("s"), x.get("e")] for x in nl]})); return
    sys.exit("usage: lock_check.py snap|check|update <episode> <pid>")


if __name__ == "__main__":
    main()
