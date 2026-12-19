#!/usr/bin/env python3
"""Check that an episode uses the motion and effects its preset measured (preset `effects.auto`).

    python3 cloud/fxcheck.py edit/<episode> [--preset <id>] [--report]

Counts in the episode's fx.json / edit.json: punch-ins (fx zoom), push / pull (fx push), screen shakes
(fx screenShake), transitions (edit.json keep[].tin, fx flash, fx introZoom after the start), mono / blur spans and
caption entrances (fx anim / slideUp / bounce), and compares them with `effects.auto.perMin` x the output minutes and
`effects.auto.captionIn` (shares). Prints one line per item; exits 1 when an item is under 60 % of what the preset asks
(rounded down, an item the preset expects at least twice must appear at least once) - fix fx.json and run again.
--report only prints. A preset without `effects.auto` passes with a note (old presets: re-analyse to get one).
"""
import argparse, csv, json, math, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def merge(a, b):
    out = dict(a)
    for k, v in b.items():
        out[k] = merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def load_preset(pid, seen=()):
    for base in ("presets", "shortsmith/presets"):
        p = os.path.join(ROOT, base, pid, "preset.json")
        if os.path.isfile(p):
            d = json.load(open(p, encoding="utf8"))
            ext = d.get("extends")
            if ext and ext not in seen:
                return merge(load_preset(ext, seen + (pid,)), {k: v for k, v in d.items() if k != "extends"})
            return d
    sys.exit(f"fxcheck: preset {pid} not found under presets/ (run cloud/presetpack.py load {pid} first)")


def minutes(edit):
    tot = 0.0
    for k in edit.get("keep") or []:
        if isinstance(k, dict) and k.get("e") is not None:
            tot += (float(k["e"]) - float(k.get("s", 0))) / float(k.get("speed") or edit.get("speed") or 1)
    return tot / 60


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ep")
    ap.add_argument("--preset")
    ap.add_argument("--report", action="store_true")
    a = ap.parse_args()
    edit = json.load(open(os.path.join(a.ep, "edit.json"), encoding="utf8"))
    fxp = os.path.join(a.ep, "fx.json")
    fx = json.load(open(fxp, encoding="utf8")) if os.path.isfile(fxp) else {}
    pid = a.preset or edit.get("preset")
    if isinstance(pid, dict):
        pid = pid.get("base")
    P = load_preset(pid)
    auto = (P.get("effects") or {}).get("auto")
    if not auto:
        print(f"fxcheck: preset {pid} has no effects.auto - nothing to compare (re-analyse the preset to measure its motion)")
        return 0
    mins = minutes(edit)
    rows = []
    cp = os.path.join(a.ep, "captions.csv")
    if os.path.isfile(cp):
        rows = [r for r in csv.DictReader(open(cp, encoding="utf8")) if (r.get("speaker") or "") not in ("title", "제목")]
    F = fx.get("fx") or []
    n_at = lambda f: len(f.get("at") or []) or 1
    cnt = {
        "punchIn": sum(n_at(f) for f in F if f.get("type") == "zoom" and float(f.get("z", 1.2)) > 1),
        "push": sum(1 for f in F if f.get("type") == "push" and float(f.get("z1", 1)) > float(f.get("z0", 1))),
        "pull": sum(1 for f in F if f.get("type") == "push" and float(f.get("z1", 1)) < float(f.get("z0", 1))),
        "shake": sum(n_at(f) for f in F if f.get("type") == "screenShake"),
        "mono": sum(n_at(f) for f in F if f.get("type") == "mono"),
        "blur": sum(n_at(f) for f in F if f.get("type") == "blur"),
        "transition": sum(1 for k in edit.get("keep") or [] if isinstance(k, dict) and (k.get("tin") or {}).get("type"))
                      + sum(n_at(f) for f in F if f.get("type") == "flash")
                      + sum(n_at(f) for f in F if f.get("type") == "introZoom" and (f.get("at") or f.get("from") is not None)),
    }
    moving = 0
    for f in F:
        if f.get("type") in ("anim", "slideUp", "bounce", "shake"):
            nm = f.get("name") if f.get("type") == "anim" else f.get("type")
            if nm not in ("still",):
                moving += n_at(f)
    per = auto.get("perMin") or {}
    bad = []
    print(f"fxcheck {os.path.basename(os.path.normpath(a.ep))}: preset {pid}, {mins * 60:.1f} s, {len(rows)} caption lines")
    for k, rate in per.items():
        if k not in cnt:
            continue
        r = rate.get("median") if isinstance(rate, dict) else rate
        if not r:
            continue
        exp = r * mins
        need = math.floor(0.6 * exp)
        if exp >= 2:
            need = max(1, need)
        ok = cnt[k] >= need
        print(f"  {k:<11} {cnt[k]:>3} in fx  (preset {r}/min -> about {exp:.1f}, at least {need})  {'ok' if ok else 'TOO FEW'}")
        if not ok:
            bad.append(k)
    share = (auto.get("captionIn") or {})
    still = share.get("cut", share.get("still"))
    if rows and still is not None and still < 1:
        exp = (1 - still) * len(rows)
        need = math.floor(0.6 * exp)
        if exp >= 2:
            need = max(1, need)
        ok = moving >= need
        print(f"  {'captionIn':<11} {moving:>3} moving entrances  (preset {1 - still:.0%} of lines -> about {exp:.1f}, at least {need})  {'ok' if ok else 'TOO FEW'}")
        if not ok:
            bad.append("captionIn")
    if bad and not a.report:
        print("fxcheck: too few " + ", ".join(bad) + " - add them to fx.json / edit.json as the preset's effects.auto and guidance say, then run again")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
