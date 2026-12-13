# -*- coding: utf-8 -*-
import csv, io, json, os, shutil, sys

work, pj = os.path.abspath(sys.argv[1]), sys.argv[2]
PJD = json.load(io.open(pj, encoding="utf-8"))
R = (PJD.get("review") or {})
os.chdir(work)
E = json.load(io.open("edit.json", encoding="utf-8"))
caps = R.get("captions") or []
UCAPS = [o for o in (R.get("userCaps") or []) if (o.get("text") or "").strip()]
if not caps and not (R.get("userClips") or []) and not R.get("userLayers") and not UCAPS:
    sys.exit("피드백 탭에 자막이 없습니다")
clock, speed = E.get("captionClock", "output"), float(E.get("speed") or 1)
if clock == "source":
    sys.exit("captionClock 이 source 인 편은 렌더 단추로 못 굽습니다 (편집으로)")
k = speed if clock == "timeline" else 1.0

EDGE = 0.15
W = [w for sg in (R.get("transcript") or []) for w in (sg.get("words") or [])]


def ranges(flag):
    out = []
    for w in W:
        if not flag(w):
            continue
        if out and w["s"] - out[-1][1] < 0.30:
            out[-1][1] = w["e"]
        else:
            out.append([w["s"], w["e"]])
    return [[round(a, 3), round(b, 3)] for a, b in out]


RS = ranges(lambda w: w.get("restore") and not w.get("drop"))
DS = ranges(lambda w: w.get("drop"))
K = R.get("clips") or []
PIECES = json.load(io.open("cuts.json", encoding="utf-8"))["pieces"] if os.path.exists("cuts.json") else []
MAIN = [pc for pc in PIECES if not pc.get("gap")]
CUT = bool((RS or DS) and K and len(MAIN) == len(K))
UC = [c for c in (R.get("userClips") or []) if c.get("e", 0) - c.get("s", 0) > 0.01]
if UC and K:
    CUT, RS, DS = True, [], []
if (RS or DS) and not CUT:
    print("알림: 되살리기/빼기가 있지만 조각 목록이 cuts.json 과 안 맞아 컷은 반영하지 않습니다 - '편집'(AI)으로 넘기세요")
RPAD0, RPAD1 = 0.10, 0.15
RIP = R.get("ripple") is not False or bool(UC)
P = [[c["s"], c["e"], c["os"]] for c in K]
if UC and K:
    P = sorted([[c["s"], c["e"], c["at"]] for c in UC], key=lambda r: r[2])
    print("사용자 편집 클립 %d 개를 남길 구간으로" % len(P))
elif CUT:
    S = [[c["s"], c["e"], c["os"], False] for c in K]
    for d in DS:
        Q = []
        for r in S:
            if d[1] <= r[0] or d[0] >= r[1]:
                Q.append(r); continue
            if d[0] > r[0] + 0.01: Q.append([r[0], d[0], r[2], True])
            if d[1] < r[1] - 0.01: Q.append([d[1], r[1], r[2] + (d[1] - r[0]), True])
        S = Q
    WS = [w for w in W if (not w.get("drop")) and (w.get("restore") or w.get("keep"))]
    S = [r[:3] for r in S if not r[3] or any(min(w["e"], r[1]) - max(w["s"], r[0]) >= 0.5 * (w["e"] - w["s"]) for w in WS)]
    if RIP:
        gone = []
        for c in K:
            cur = c["os"]
            for r in [r for r in S if c["os"] - 0.001 <= r[2] < c["oe"] - 0.001]:
                if r[2] > cur + 0.001: gone.append((cur, r[2]))
                cur = r[2] + r[1] - r[0]
            if c["oe"] > cur + 0.001: gone.append((cur, c["oe"]))
        for r in S:
            x = r[2]
            r[2] -= sum(max(0.0, min(g1, x) - g0) for g0, g1 in gone)
    for r0 in RS:
        parts = [[max(0.0, r0[0] - RPAD0), r0[1] + RPAD1]]
        for r in S:
            Q = []
            for q in parts:
                if r[1] <= q[0] or r[0] >= q[1]:
                    Q.append(q); continue
                if r[0] > q[0] + 0.001: Q.append([q[0], r[0]])
                if r[1] < q[1] - 0.001: Q.append([r[1], q[1]])
            parts = Q
        for a, b in parts:
            after = before = prev = None
            for r in S:
                if abs(r[1] - a) < 0.002: after = r
                if abs(r[0] - b) < 0.002: before = r
                if r[1] <= a + 0.002 and (prev is None or r[1] > prev[1]): prev = r
            at = after[2] + after[1] - after[0] if after else before[2] if before else (prev[2] + prev[1] - prev[0] if prev else 0.0)
            if RIP:
                for r in S:
                    if r[2] >= at - 0.001: r[2] += b - a
            else:
                if not after and before:
                    at -= b - a
                    if at < 0: a -= at; at = 0.0
                x0, x1, Q = at, at + b - a, []
                for r in S:
                    q0, q1 = r[2], r[2] + r[1] - r[0]
                    if q1 <= x0 + 0.001 or q0 >= x1 - 0.001:
                        Q.append(r); continue
                    if q0 < x0 - 0.02: Q.append([r[0], r[0] + (x0 - q0), q0])
                    if q1 > x1 + 0.02: Q.append([r[0] + (x1 - q0), r[1], x1])
                S = Q
            if b - a > 0.02: S.append([a, b, at])
    M = []
    for r in sorted(S):
        if M and abs(r[0] - M[-1][1]) < 0.002 and abs(r[2] - (M[-1][2] + M[-1][1] - M[-1][0])) < 0.002: M[-1][1] = r[1]
        else: M.append(list(r))
    P = M


def _np(p):
    return str(p or "").replace(chr(92), "/").lower()


SRCP = {_np(R.get("source")), _np((R.get("srcPreview") or {}).get("path"))} - {""}
PC = P + [[float(L["s"]), float(L["e"]), float(L["at"])] for L in (R.get("userLayers") or [])
          if UC and L.get("kind") in ("video", "audio") and _np(L.get("path")) in SRCP
          and float(L.get("e", 0)) - float(L.get("s", 0)) > 0.01]


def planned(t, PP=None):
    best = None
    for r in (PP or P):
        if r[0] <= t < r[1]: return r[2] + (t - r[0])
        if r[1] <= t and (best is None or r[1] > best[1]): best = r
    return best[2] + best[1] - best[0] if best else 0.0


def to_src(t):
    r = None
    for c in K:
        if c["os"] - 0.02 <= t < c["oe"] - 0.02:
            r = c
    return r["s"] + (t - r["os"]) if r else None


def remap(x, end=False, PP=None):
    if not CUT or not RIP:
        return x
    q = x - EDGE if end else x
    sv = to_src(q)
    return x if sv is None else planned(sv, PP) + (x - q)


def kept_of(s0, e0, PP=None):
    a, b = to_src(s0), to_src(e0 - EDGE)
    if a is None or b is None:
        return 1.0
    b += EDGE
    return sum(max(0.0, min(b, r[1]) - max(a, r[0])) for r in (PP or P))


TOTAL = max(r[2] + r[1] - r[0] for r in P) if CUT else None
if CUT:
    keep, cur = [], 0.0
    UVOL = [(c["at"], c["at"] + c["e"] - c["s"], float(c.get("vol") or 0), c.get("color"), c.get("tin"), c.get("tf"), c.get("vhide"), c.get("ahide")) for c in UC] if UC else []
    for a, b, at in sorted(P, key=lambda r: r[2]):
        a0, at0 = a, at
        if at > cur + 0.01:
            keep.append({"gap": round(at - cur, 3)})
        elif at < cur:
            a += cur - at
        cur = max(cur, at + b - a)
        cuts = sorted({a, b} | {x for pc in MAIN for x in (pc["s"], pc["e"]) if a + 0.01 < x < b - 0.01})
        for x, y in zip(cuts, cuts[1:]):
            mid = (x + y) / 2
            inside = next((pc for pc in MAIN if pc["s"] <= mid < pc["e"]), None)
            near = inside or next((pc for pc in reversed(MAIN) if pc["s"] <= mid), None) or MAIN[0]
            ent = {"s": round(x, 3), "e": round(y, 3), "raw": True}
            if inside and inside.get("gainDb"):
                ent["gainDb"] = inside["gainDb"]
            tm = at0 + ((x + y) / 2 - a0)
            u = next((u for u in UVOL if u[0] - 1e-3 <= tm < u[1] + 1e-3), None)
            v = u[2] if u else 0.0
            if v:
                ent["gainDb"] = round((ent.get("gainDb") or 0) + v, 2)
            col = u[3] if u else (inside or {}).get("color")
            if col and (any(abs(float(col.get(k, 1)) - 1) > 1e-3 for k in ("brightness", "contrast", "saturation"))
                        or any(col.get(k) for k in ("lift", "gamma", "gain", "curves"))):
                ent["color"] = col
            tf = u[5] if u else (inside or {}).get("tf")
            if tf:
                ent["tf"] = tf
            if (u[6] if u else (inside or {}).get("vhide")):
                ent["vhide"] = True
            if (u[7] if u else (inside or {}).get("ahide")):
                ent["ahide"] = True
            tin = (u[4] if u else (inside or {}).get("tin")) if abs(x - a) < 1e-3 else None
            if tin and tin.get("d"):
                ent["tin"] = tin
            if near.get("crop"):
                ent["crop"] = near["crop"]
            keep.append(ent)
    shutil.copyfile("edit.json", "edit.json.bak")
    E["keep"] = keep
    io.open("edit.json", "w", encoding="utf-8").write(json.dumps(E, ensure_ascii=False, indent=1) + chr(10))
    print("컷 반영 (리플 %s): 되살림 %d · 뺌 %d -> 조각 %d · %.2f초 (edit.json, 전 판은 edit.json.bak)"
          % ("켬" if RIP else "끔", len(RS), len(DS), len(keep), TOTAL))
    print("CUTS CHANGED")


def hms(t):
    t = max(0.0, t * k)
    return "%d:%02d:%05.2f" % (t // 3600, t % 3600 // 60, t % 60)


out = E.get("captions", "captions.csv")
if UCAPS and not E.get("captions"):
    E1 = json.load(io.open("edit.json", encoding="utf-8")); E1["captions"] = out
    io.open("edit.json", "w", encoding="utf-8").write(json.dumps(E1, ensure_ascii=False, indent=1) + chr(10))
if (caps or UCAPS) and os.path.exists(out):
    shutil.copyfile(out, out + ".bak")
with io.open(out if (caps or UCAPS) else os.devnull, "w", encoding="utf-8-sig", newline="") as f:
    w = csv.writer(f)
    w.writerow(["start", "end", "speaker", "kind", "text", "tf"])
    def ts(c):
        return (c["s2"] if c.get("s2") is not None else c["s"],
                c["e2"] if c.get("e2") is not None else c["e"])

    rows, gone = [], {}
    for c in caps:
        s0, e0 = ts(c)
        txt = (c.get("text") or "").strip()
        if CUT:
            if (c.get("speaker") or "").strip() in ("제목", "title"):
                s0, e0 = 0.0, TOTAL
            elif c.get("os2") is not None and c.get("oe2") is not None:
                a, b = c["os2"], c["oe2"]
                if sum(max(0.0, min(b, r[1]) - max(a, r[0])) for r in PC) < 0.1:
                    gone[txt] = planned(a)
                    continue
                s0, e0 = planned(a, PC), min(planned(b, PC), TOTAL)
            else:
                s1, e1 = remap(s0, False, PC), remap(e0, True, PC)
                if e1 - s1 < 0.05 or kept_of(s0, e0, PC) < 0.1:
                    gone[txt] = s1
                    continue
                s0, e0 = s1, min(e1, TOTAL)
        if e0 - s0 < 0.01 and (c.get("speaker") or "").strip() not in ("제목", "title"):
            gone[txt] = s0
            continue
        tf = c.get("tf") or {}
        tfs = " ".join("%g" % float(tf.get(k, d)) for k, d in (("x", 0), ("y", 0), ("z", 1), ("r", 0))) if tf else ""
        rows.append((s0, e0, c.get("speaker") or "", c.get("kind") or "", txt, tfs))
    if CUT:
        for o in R.get("restoreCaps") or []:
            if (o.get("text") or "").strip() and o.get("src"):
                rows.append((planned(o["src"][0]), planned(o["src"][1]), o.get("speaker") or "방송인", o.get("kind") or "",
                             o["text"].strip(), ""))
    for o in UCAPS:
        tf = o.get("tf") or {}
        tfs = " ".join("%g" % float(tf.get(k, d)) for k, d in (("x", 0), ("y", 0), ("z", 1), ("r", 0))) if tf else ""
        rows.append((float(o["at"]), float(o["at"]) + float(o.get("d") or 2), o.get("speaker") or "", o.get("kind") or "", o["text"].strip(), tfs))
    for r in sorted(rows, key=lambda r: (r[2] not in ("제목", "title"), r[0])):
        w.writerow([hms(r[0]), hms(r[1]), r[2], r[3], r[4], r[5]])

ren = {c["orig"].strip(): c["text"].strip() for c in caps
       if c.get("orig") and (c.get("text") or "").strip() and c["orig"].strip() != c["text"].strip()}
n = 0
if ren and E.get("fx") and os.path.exists(E["fx"]):
    F = json.load(io.open(E["fx"], encoding="utf-8"))

    def sub(v):
        global n
        if isinstance(v, str) and v.strip() in ren:
            n += 1
            return ren[v.strip()]
        if isinstance(v, list):
            return [sub(x) for x in v]
        if isinstance(v, dict):
            return {(sub(a) if a in ren else a): sub(b) for a, b in v.items()}
        return v
    F = sub(F)
    shutil.copyfile(E["fx"], E["fx"] + ".bak")
    io.open(E["fx"], "w", encoding="utf-8").write(json.dumps(F, ensure_ascii=False, indent=1) + "\n")
moved = 0
if (CUT or gone) and E.get("fx") and os.path.exists(E["fx"]):
    F = json.load(io.open(E["fx"], encoding="utf-8"))

    def mv(o):
        global moved
        for key in ("from", "to", "at"):
            v = o.get(key)
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                o[key] = round(remap(v, key == "to"), 3); moved += 1
            elif isinstance(v, str) and v.strip() in gone:
                o[key] = round(gone[v.strip()], 3); moved += 1
    for lst in F.values():
        if isinstance(lst, list):
            for o in lst:
                if isinstance(o, dict):
                    mv(o)
    if isinstance(F.get("kinds"), dict):
        F["kinds"] = {t: v for t, v in F["kinds"].items() if t.strip() not in gone}
    if not os.path.exists(E["fx"] + ".bak") or not ren:
        shutil.copyfile(E["fx"], E["fx"] + ".bak")
    io.open(E["fx"], "w", encoding="utf-8").write(json.dumps(F, ensure_ascii=False, indent=1) + chr(10))
    if gone:
        print("말이 다 빠져 버린 자막 줄 %d: %s" % (len(gone), " / ".join(gone)))
print("자막 %d줄 -> %s (고친 줄 %d, 연출 참조 %d곳 따라 바꿈, 컷 따라 옮긴 연출 시각 %d)" % (len(caps), out, len(ren), n, moved))

if UC:
    fxp = E.get("fx") or "fx.json"
    F = json.load(io.open(fxp, encoding="utf-8")) if os.path.exists(fxp) else {}
    old = F.get("fx") or []
    mine = [dict({k: v for k, v in f.items() if k not in ("s", "e")}, **{"from": round(c["at"], 3), "to": round(c["at"] + c["e"] - c["s"], 3), "user": True})
            for c in UC for f in (c.get("fx") or []) if f.get("type")]
    new = [f for f in old if not f.get("user")] + mine
    if new != old:
        if os.path.exists(fxp) and not os.path.exists(fxp + ".bak"):
            shutil.copyfile(fxp, fxp + ".bak")
        F["fx"] = new
        io.open(fxp, "w", encoding="utf-8").write(json.dumps(F, ensure_ascii=False, indent=1) + chr(10))
        print("화면 효과 (사용자 편집) %d개 -> %s" % (len(mine), fxp))
if not CUT and any(c.get("os2") is not None or c.get("oe2") is not None for c in caps):
    print("알림: 원본 시각 고침은 컷이라 이번 렌더에 안 들어갑니다 - '편집'(AI)으로 넘기세요")

import hashlib
def user_sig(rv):
    w = [[x.get("s"), bool(x.get("restore")), bool(x.get("drop"))] for sg in (rv.get("transcript") or []) for x in (sg.get("words") or [])
         if x.get("restore") or x.get("drop")]
    return hashlib.sha1(json.dumps([rv.get("userClips") or [], w, rv.get("userLayers") or []] + ([rv["userCaps"]] if rv.get("userCaps") else []), sort_keys=True).encode("utf-8")).hexdigest()


if "userLayers" in R:
    LY = [dict(L) for L in (R.get("userLayers") or []) if L.get("path") and L.get("e", 0) - L.get("s", 0) > 0.01]
    for L in LY:
        L["src"] = L.pop("path").replace(chr(92), "/")
    E2 = json.load(io.open("edit.json", encoding="utf-8"))
    if (E2.get("layers") or []) != LY:
        if LY:
            E2["layers"] = LY
        else:
            E2.pop("layers", None)
        io.open("edit.json", "w", encoding="utf-8").write(json.dumps(E2, ensure_ascii=False, indent=1) + chr(10))
        print("덧 트랙 %d 클립 -> edit.json layers" % len(LY))
RO = ((PJD.get("render") or {}).get("opts")) or {}
OUT = {k: RO[k] for k in ("codec", "soft", "q", "size", "fps", "abr", "lufs") if RO.get(k) not in (None, "", 0, False, [])}
E3 = json.load(io.open("edit.json", encoding="utf-8"))
if (E3.get("output") or {}) != OUT:
    if OUT:
        E3["output"] = OUT
    else:
        E3.pop("output", None)
    io.open("edit.json", "w", encoding="utf-8").write(json.dumps(E3, ensure_ascii=False, indent=1) + chr(10))
    print("렌더 설정 -> edit.json output: %s" % (json.dumps(OUT, ensure_ascii=False) if OUT else "기본"))
json.dump({"sig": user_sig(R)}, io.open("applied_review.json", "w", encoding="utf-8"))
