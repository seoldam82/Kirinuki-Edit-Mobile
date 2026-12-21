# -*- coding: utf-8 -*-
import csv, difflib, json, os, re, sys
ep, pj = sys.argv[1], sys.argv[2]
M = json.load(open(os.path.join(ep, "mobile_words.json"), encoding="utf-8"))
P = json.load(open(pj, encoding="utf-8"))
W, LINES = M["words"], M["capLines"]
MAIN = M.get("mainSpeaker", "방송인")
wE = {int(k): v for k, v in (P.get("wEdits") or {}).items()}
ED0 = json.load(open(os.path.join(ep, "edit.json"), encoding="utf-8"))
OLDKEEP = [k for k in ED0.get("keep", []) if "s" in k]
capp = os.path.join(ep, "captions.csv")
_rd = csv.DictReader(open(capp, encoding="utf-8", newline="")) if os.path.isfile(capp) else None
ALL = list(_rd) if _rd else []
FIELDS = [f for f in (_rd.fieldnames if _rd else None) or [] if f] or ["start", "end", "speaker", "text", "kind"]
NAMES = any(r.get("kind") == "longName" for r in ALL)
ROWS = [r for r in ALL if r.get("kind") != "longName"]
NAME_ROW = {}
for j, r in enumerate(ALL):
    if r.get("kind") == "longName" and j and ALL[j - 1].get("kind") != "longName" and ALL[j - 1]["start"] == r["start"]:
        NAME_ROW[id(ALL[j - 1])] = r
MARK = re.compile(r"«([^«»|]+)\|([A-Za-z]+)»")
plain = lambda t: " ".join(MARK.sub(r"\1", re.sub(r"^«[^«»|]+\|[A-Za-z]+» \| ", "", str(t))).split())
eff = lambda i: wE[i] if i in wE else (1 if W[i]["k"] else 0)
G = []
for i in range(len(W)):
    if not eff(i): continue
    if G and G[-1][1] == i - 1 and eff(i - 1) and W[i]["s"] - W[i - 1]["e"] <= 1.2: G[-1][1] = i
    else: G.append([i, i])
keep = []
for a, b in ([] if M.get("keep") else G):
    pv = W[a - 1] if a > 0 else None; nx = W[b + 1] if b + 1 < len(W) else None
    pre = max(0, min(0.30, (W[a]["s"] - pv["e"]) / 2)) if pv else 0.30
    post = max(0, min(0.45, (nx["s"] - W[b]["e"]) / 2)) if nx else 0.45
    keep.append([round(max(0, W[a]["s"] - pre), 2), round(W[b]["e"] + post, 2)])
if M.get("keep"):
    add, drop = [], []
    for i, v in wE.items():
        w = W[i]; pv = W[i - 1] if i > 0 else None; nx = W[i + 1] if i + 1 < len(W) else None
        if v: add.append([max(0, w["s"] - 0.10), w["e"] + 0.15])
        else: drop.append([max(pv["e"], (pv["e"] + w["s"]) / 2) if pv else max(0, w["s"] - 0.30), min(nx["s"], (w["e"] + nx["s"]) / 2) if nx else w["e"] + 0.45])
    base = [[k["s"], k["e"]] for k in OLDKEEP] or [list(r)[:2] for r in M["keep"]]
    keep = sorted([list(r) for r in base])
    for r in sorted(add):
        hit = [q for q in keep if r[0] <= q[1] + 0.05 and r[1] >= q[0] - 0.05]
        if not hit: keep.append(list(r)); keep.sort(); continue
        for q in hit[1:]: hit[0][0], hit[0][1] = min(hit[0][0], q[0]), max(hit[0][1], q[1]); keep.remove(q)
        hit[0][0], hit[0][1] = min(hit[0][0], r[0]), max(hit[0][1], r[1])
    for a, b in drop:
        keep = [q for x, y in keep for q in ([[x, y]] if b <= x or a >= y else [r for r in ([x, min(y, a)], [max(x, b), y]) if r[1] - r[0] >= 0.1])]
    keep = [[round(a, 2), round(b, 2)] for a, b in keep]
byid = {f"L{L['id']}": L for L in LINES}
row_of, used = {}, set()
for L in LINES:
    t0 = W[L["a"]]["s"] - 0.12 if 0 <= L["a"] < len(W) else 0
    cand = [(abs(float(r["start"]) - t0), j) for j, r in enumerate(ROWS) if j not in used and plain(r["text"]) == " ".join(str(L["text"]).split())]
    cand = [c for c in cand if c[0] < 1.5]
    if cand: j = min(cand)[1]; row_of[f"L{L['id']}"] = j; used.add(j)
for L in LINES:
    if f"L{L['id']}" in row_of or not 0 <= L["a"] < len(W): continue
    t0, lt = W[L["a"]]["s"] - 0.12, " ".join(str(L["text"]).split())
    cand = [(difflib.SequenceMatcher(None, plain(r["text"]), lt).ratio(), -abs(float(r["start"]) - t0), j) for j, r in enumerate(ROWS)
            if j not in used and abs(float(r["start"]) - t0) <= 0.4]
    cand = [c for c in cand if c[0] >= 0.3]
    if cand: j = max(cand)[2]; row_of[f"L{L['id']}"] = j; used.add(j)
remade = set()
for m in P.get("capMerges") or []:
    ids = (m.get("ids") or [])[:2]
    a, b = (byid.get(ids[0]), byid.get(ids[1])) if len(ids) == 2 else (None, None)
    if a and b and a is not b:
        a["a"], a["b"] = min(a["a"], b["a"]), max(a["b"], b["b"])
        a["text"] = str(m.get("text") or (a["text"] + " " + b["text"])).strip()
        LINES.remove(b); byid.pop(ids[1]); remade.update(ids)
split_of, nid = {}, max([L["id"] for L in LINES], default=-1) + 1
for sp in P.get("capSplits") or []:
    L, k, T = byid.get(sp.get("id")), sp.get("k"), sp.get("texts") or []
    if L and isinstance(k, int) and L["a"] <= k < L["b"] and len(T) == 2:
        nw = {**L, "id": nid, "a": k + 1, "text": str(T[1]).strip()}
        L["b"], L["text"] = k, str(T[0]).strip()
        LINES.insert(LINES.index(L) + 1, nw); byid[f"L{nid}"] = nw; split_of[f"L{nid}"] = sp["id"]; remade.update([sp["id"], f"L{nid}"]); nid += 1
if P.get("capMerges") or split_of:
    M["capLines"] = LINES
    json.dump(M, open(os.path.join(ep, "mobile_words.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
out, cov = [], set()
for L in LINES:
    idx = [i for i in range(L["a"], L["b"] + 1) if eff(i)]
    cov.update(range(L["a"], L["b"] + 1))
    if idx: out.append({"id": f"L{L['id']}", "s": W[idx[0]]["s"] - 0.12, "e": W[idx[-1]]["e"], "kind": L.get("kind", "기본"), "spk": L.get("spk", MAIN),
                        "text": L["text"] if len(idx) == L["b"] - L["a"] + 1 else " ".join(W[i]["w"] for i in idx), "last": idx[-1],
                        "whole": len(idx) == L["b"] - L["a"] + 1})
cur = None
for i in range(len(W)):
    if i in cov or not eff(i): cur = None; continue
    if cur and cur["last"] == i - 1 and len(cur["text"] + " " + W[i]["w"]) <= 10 and W[i]["s"] - W[i - 1]["e"] < 0.6:
        cur["text"] += " " + W[i]["w"]; cur["e"] = W[i]["e"]; cur["last"] = i
    else:
        cur = {"id": f"N{i}", "s": W[i]["s"] - 0.12, "e": W[i]["e"], "kind": "기본", "spk": MAIN, "text": W[i]["w"], "last": i}; out.append(cur)
out.sort(key=lambda l: l["s"])
for k, l in enumerate(out):
    n = out[k + 1] if k + 1 < len(out) else None
    l["e"] = n["s"] if n and n["s"] - l["e"] < 0.6 else l["e"] + 0.25
edits = {c["id"]: c for c in (P.get("capEdits") or []) if "id" in c}
for n, o in split_of.items():
    if o in edits: edits[n] = {k: v for k, v in edits[o].items() if k not in ("id", "text")}
def remark(txt, src):
    o = plain(src); pre = 0
    while pre < min(len(o), len(txt)) and o[pre] == txt[pre]: pre += 1
    suf = 0
    while suf < min(len(o), len(txt)) - pre and o[-1 - suf] == txt[-1 - suf]: suf += 1
    for p, c in MARK.findall(src):
        if f"«{p}|" in txt: continue
        if p in txt: txt = txt.replace(p, f"«{p}|{c}»", 1); continue
        ms = o.find(p); me = ms + len(p)
        if ms >= 0 and ms <= pre and len(o) - suf <= me:
            q = txt[ms:me + len(txt) - len(o)].strip()
            if q: txt = txt[:ms] + txt[ms:].replace(q, f"«{q}|{c}»", 1)
    return txt
refs = {}
for l in out:
    ed = edits.get(l["id"]) or {}
    j = row_of.get(split_of.get(l["id"], l["id"]))
    r = ROWS[j] if j is not None else None
    if r and l["id"] not in remade and l.get("whole"):
        l["s"], l["e"], l["kind"], l["spk"] = float(r["start"]), float(r["end"]), r["kind"] or l["kind"], r["speaker"] or l["spk"]
        l["raw"], l["rs"], l["re"] = r["text"], r["start"], r["end"]
    if r: l["row"] = r
    elif r and r["kind"]: l["kind"] = r["kind"]
    if "text" in ed:
        new = ed["text"].strip()
        if r and plain(r["text"]) != plain(new): refs[plain(r["text"])] = plain(new)
        l["text"] = new
        l.pop("raw", None)
    if ed.get("speaker", "").strip(): l["spk"] = ed["speaker"].strip(); l.pop("raw", None)
    t = ed.get("type")
    if t: l.pop("raw", None)
    if t in ("chat", "donation"):
        l["chat"] = (t == "chat" and ed.get("kind")) or True
        if t == "donation": l["donation"] = True
    elif NAMES:
        if t in ("speaker", "etc") and ed.get("kind") and ed["kind"] != "speaker": l["kind"] = ed["kind"]
        if l["kind"] == "speaker": l["kind"] = (r or {}).get("kind") if (r or {}).get("kind") not in (None, "", "speaker") else "longLine"
    elif t in ("speaker", "etc"):
        l["kind"] = ed.get("kind") or l["kind"]
        if l["kind"] == "speaker" and l["spk"] == MAIN: l["kind"] = "line"
    elif "raw" in l: pass
    elif l["spk"] != MAIN: l["kind"] = "speaker"
    elif l["kind"] == "speaker": l["kind"] = "line"
    if r and "raw" not in l: l["text"] = remark(l["text"], r["text"])
out = [l for l in out if l["text"]]
for j, r in enumerate(ROWS):
    if j not in used: out.append({"id": f"R{j}", "s": float(r["start"]), "e": float(r["end"]), "kind": r["kind"], "spk": r["speaker"], "text": r["text"], "raw": r["text"], "rs": r["start"], "re": r["end"], "row": r})
speed = float(json.load(open(os.path.join(ep, "edit.json"), encoding="utf-8")).get("speed") or 1)
def out_t(x):
    acc = 0.0
    for a, b in keep:
        if x <= b: return round((acc + max(0.0, x - a)) / speed, 2)
        acc += b - a
    return round(acc / speed, 2)
ce = [c for c in (P.get("chatEdits") or []) if isinstance(c.get("i"), int)]
fxp = os.path.join(ep, "fx.json")
FX = json.load(open(fxp, encoding="utf-8")) if os.path.isfile(fxp) else {}
for c in ce:
    ch = FX.get("chats") or []
    if c.get("type") in ("speaker", "etc") and 0 <= c["i"] < len(ch) and c.get("s") is not None:
        txt = " ".join(str(x).strip() for x in (c.get("lines") or ch[c["i"]].get("lines") or []) if str(x).strip())
        if txt: out.append({"id": f"C{c['i']}", "s": float(c["s"]) - 0.12, "e": float(c.get("e") or float(c["s"]) + 2), "kind": c.get("kind") or "line", "spk": MAIN, "text": txt})
        c["lines"] = []
out.sort(key=lambda l: l["s"])
chat_lines = [l for l in out if l.get("chat")]
out = [l for l in out if not l.get("chat")]
def csv_rows(l):
    r = l.get("row") or {}
    st, en = l["rs"] if "rs" in l else round(l["s"], 2), l["re"] if "re" in l else round(l["e"], 2)
    txt = l["raw"] if "raw" in l else (f"«{l['spk']}|sky» | " + l["text"]) if l["kind"] == "speaker" and not NAMES else l["text"]
    main = {**{k: r.get(k, "") for k in FIELDS}, "start": st, "end": en, "speaker": l["spk"], "text": txt, "kind": l["kind"]}
    if not NAMES: return [main]
    nr = NAME_ROW.get(id(r)) or {}
    return [main, {**{k: nr.get(k, "") for k in FIELDS}, "start": st, "end": en, "speaker": l["spk"], "text": l["spk"], "kind": "longName"}]
with open(os.path.join(ep, "captions.csv"), "w", newline="", encoding="utf-8") as f:
    c = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore"); c.writeheader()
    for l in out: c.writerows(csv_rows(l))
ed = ED0
UNI = OLDKEEP[1]["tin"] if len(OLDKEEP) > 1 and OLDKEEP[1].get("tin") and all(k.get("tin") == OLDKEEP[1]["tin"] for k in OLDKEEP[1:]) else None
def piece(n, a, b):
    o = next((k for k in OLDKEEP if abs(k["s"] - a) <= 0.06), None)
    p = {**({k: v for k, v in o.items() if k not in ("s", "e")} if o else {"raw": True}), "s": a, "e": b}
    if UNI:
        p.pop("tin", None)
        if n: p["tin"] = UNI
    return p
if wE or not OLDKEEP:
    ed["keep"] = [piece(n, a, b) for n, (a, b) in enumerate(keep)]
ed["captionClock"] = "source"
json.dump(ed, open(os.path.join(ep, "edit.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
if refs and os.path.isfile(fxp):
    def swap(o):
        if isinstance(o, dict): return {k: swap(v) for k, v in o.items()}
        if isinstance(o, list): return [swap(v) for v in o]
        if isinstance(o, str):
            for a, b in refs.items():
                if o == a or (len(a) >= 4 and a in o): o = o.replace(a, b)
        return o
    json.dump(swap(json.load(open(fxp, encoding="utf-8"))), open(fxp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
if (ce or chat_lines) and (os.path.isfile(fxp) or chat_lines):
    fx = json.load(open(fxp, encoding="utf-8")) if os.path.isfile(fxp) else {}; ch = fx.get("chats") or []
    for c in ce:
        if not 0 <= c["i"] < len(ch): continue
        if "lines" in c: ch[c["i"]]["lines"] = [str(x).strip() for x in c.get("lines") or [] if str(x).strip()]
        if c.get("type") in ("chat", "donation"):
            ch[c["i"]].pop("look", None); ch[c["i"]].pop("kind", None)
            if c.get("kind") and c["type"] == "chat": ch[c["i"]]["look"] = c["kind"]
            if c["type"] == "donation": ch[c["i"]]["kind"] = "donation"
    plain = lambda t: re.sub(r"«(.+?)\|[A-Za-z]+»", r"\1", str(t))
    gone = {plain(f"{l['spk']} | {l['text']}" if l["spk"] != MAIN else l["text"]): out_t(l["s"] + 0.12) for l in chat_lines}
    gone.update({l["text"]: out_t(l["s"] + 0.12) for l in chat_lines})
    for c in ch:
        for k in ("from", "to"):
            if isinstance(c.get(k), str) and plain(c[k]) in gone: c[k] = gone[plain(c[k])]
    ch += [{"lines": [l["text"]], "from": out_t(l["s"] + 0.12), "to": out_t(l["e"]), **({"look": l["chat"]} if isinstance(l["chat"], str) else {}), **({"kind": "donation"} if l.get("donation") else {})} for l in chat_lines]
    fx["chats"] = [c for c in ch if c.get("lines")]
    json.dump(fx, open(fxp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"{len(ce)} chat edits, {len(chat_lines)} lines made chat cards")
print(f"{len(keep)} pieces, {sum(b - a for a, b in keep):.1f} s, {len(out)} lines, {len(wE)} word edits, {len(edits)} line edits, {len(P.get('capMerges') or [])} merges, {len(split_of)} splits")
