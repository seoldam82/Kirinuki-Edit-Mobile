import json, mimetypes, os, re, sys, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

MARK = re.compile(r"«(.+?)\|([A-Za-z]+)»")
DROP = {"use", "basis", "why", "get", "file", "path", "popBasis", "sources"}


def clean(v):
    if isinstance(v, dict): return {k: clean(x) for k, x in v.items() if k not in DROP}
    if isinstance(v, list): return [clean(x) for x in v]
    return v


def upload(fn, kind="out"):
    from kedb import call
    typ = mimetypes.guess_type(fn)[0] or "application/octet-stream"
    r = call("putUrl", type=typ, size=os.path.getsize(fn), kind=kind)
    with open(fn, "rb") as f:
        urllib.request.urlopen(urllib.request.Request(r["putUrl"], data=f.read(), method="PUT", headers={"content-type": typ}), timeout=600).read()
    return r["id"]


def font_file(f):
    p = f.get("path")
    if p and os.path.isfile(p): return p
    names = f.get("file") or []
    for n in [names] if isinstance(names, str) else names:
        for d in (os.path.expanduser("~/.local/share/fonts"), "/usr/share/fonts", "/usr/local/share/fonts"):
            q = os.path.join(d, n)
            if os.path.isfile(q): return q
    return None


def bare(t):
    t = MARK.sub(r"\1", t)
    return t.split(" | ", 1)[1] if " | " in t else t


def main():
    a = sys.argv[1:]
    ep, frame = a[0], a[1]
    up = "--no-upload" not in a
    s = json.load(open(f"{ep}/scene.json", encoding="utf-8"))
    W, H = s["width"], s["height"]; w = s["window"]; st = s["style"]; C = st["captions"]
    fx = json.load(open(f"{ep}/fx.json", encoding="utf-8")) if os.path.isfile(f"{ep}/fx.json") else {}
    mw = json.load(open(f"{ep}/mobile_words.json", encoding="utf-8")) if os.path.isfile(f"{ep}/mobile_words.json") else {}
    caps, lines = s.get("captions") or [], mw.get("capLines") or []

    out_lines, j = {}, 0
    for L in lines:
        want = re.sub(r"\s+", "", L["text"])
        for k in range(j, min(j + 6, len(caps))):
            c = caps[k]
            if re.sub(r"\s+", "", bare(c["text"])) == want:
                raw = c["text"]; pre = raw[: len(raw) - len(bare(raw))] if raw.endswith(bare(raw)) else ""
                e = {"kind": c.get("kind")}
                if c.get("anim"): e["anim"] = clean(c["anim"])
                if c.get("color"): e["color"] = c["color"]
                if pre: e["pre"] = pre
                out_lines[str(L["id"])] = e; j = k + 1; break

    def line_id(text):
        t = re.sub(r"\s+", "", bare(str(text)))
        for L in lines:
            if re.sub(r"\s+", "", L["text"]) == t: return L["id"]
        return None
    cuts = json.load(open(f"{ep}/cuts.json", encoding="utf-8")).get("pieces", []) if os.path.isfile(f"{ep}/cuts.json") else []
    def src_t(o):
        acc = 0.0
        for q in cuts:
            d = (q["e"] - q["s"]) / (q.get("speed") or 1)
            if o <= acc + d + 1e-6:
                return None if q.get("gap") else round(q["s"] + (o - acc) * (q.get("speed") or 1), 3)
            acc += d
        return round(cuts[-1]["e"], 3) if cuts else None
    ov = s.get("overlays") or []
    ochats = [o for o in ov if o.get("type") == "chat"]
    chats = []
    for i, c in enumerate(fx.get("chats") or []):
        e = {"lines": c.get("lines") or []}
        if isinstance(c.get("from"), str): e["from"] = line_id(c["from"])
        if isinstance(c.get("to"), str): e["to"] = line_id(c["to"])
        o = ochats[i] if i < len(ochats) else None
        if o: e["s"], e["e"] = src_t(o["s"]), src_t(o["e"])
        for k in ("x", "y", "scale", "look", "kind"):
            if k in c: e[k] = c[k]
        if e.get("from") is not None or e.get("s") is not None: chats.append(e)
    images, ups = [], {}
    for o in ov:
        if o.get("type") != "image" or not o.get("src"): continue
        fn = o["src"] if os.path.isabs(o["src"]) else os.path.join(ep, o["src"])
        if not os.path.isfile(fn): continue
        if fn not in ups: ups[fn] = upload(fn) if up else fn
        a, b = src_t(o["s"]), src_t(o["e"])
        if a is None or b is None: continue
        images.append({"asset": ups[fn], "s": a, "e": b, "x": o.get("x", W / 2), "y": o.get("y", H / 2), "w": o["w"],
                       **{k: o[k] for k in ("anchor", "border", "pop") if k in o}})

    kinds = {n: clean(k) for n, k in C["kinds"].items()}
    used = {C.get("defaultKind", "line"), "speaker"} | {e.get("kind") for e in out_lines.values()} | {L.get("kind") for L in lines}
    used |= set((C.get("markKinds") or {}).values())
    fkeys = {kinds[n]["font"] for n in used if n in kinds and kinds[n].get("font")}
    for k in kinds.values():
        if k.get("tag", {}).get("font"): fkeys.add(k["tag"]["font"])
    chat = clean(st["chat"]) if st.get("chat") else None
    if chat: fkeys.add(chat.get("font", "body"))
    ic = (st.get("chat") or {}).get("icon") or {}
    icp = ic.get("path") if ic.get("path") and os.path.isfile(ic["path"]) else None
    if chat and not icp and ic.get("file"):
        import glob
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        icp = next(iter([q for q in [os.path.join(root, "presets", str(st.get("id", "")), ic["file"])] if os.path.isfile(q)] + sorted(glob.glob(os.path.join(root, "presets", "*", ic["file"])))), None)
    if chat and icp: chat["icon"]["asset"] = upload(icp) if up else icp
    looks = {}
    for nm, c in (st.get("chatLooks") or {}).items():
        c2 = clean(c); fkeys.add(c2.get("font", "body"))
        p2 = (c.get("icon") or {}).get("path")
        if p2 and os.path.isfile(p2): c2["icon"]["asset"] = upload(p2) if up else p2
        p3 = (c.get("bg") or {}).get("path")
        if p3 and os.path.isfile(p3): c2["bg"]["asset"] = upload(p3) if up else p3
        looks[nm] = c2
    fonts = {}
    for key in sorted(fkeys):
        f = st["fonts"].get(key)
        if not f: continue
        fn = font_file(f)
        e = {"family": f["family"], **{k: f[k] for k in ("lineToEm", "ascent") if k in f}}
        if fn: e["asset"] = upload(fn) if up else fn
        fonts[key] = e

    SPEAK = [("기본", "line"), ("리액션", "react"), ("외침", "shout"), ("화남", "angry"), ("귀여움", "cute"), ("애교", "cutePink"), ("속마음", "hand"),
             ("속마음 분홍", "handPink"), ("속삭임", "lineSoft"), ("강조", "hook"), ("웃음", "laugh"), ("다른 사람", "other")]
    ETC = [("설명", "narr"), ("나레이션", "narration"), ("효과음", "sound"), ("상황", "context"), ("대화", "talk"), ("메모", "note"), ("가사", "lyric"), ("태그", "tag"), ("출처", "credit")]
    count = {}
    for L in lines: count[L.get("kind")] = count.get(L.get("kind"), 0) + 1
    for e in out_lines.values(): count[e.get("kind")] = count.get(e.get("kind"), 0) + 1
    def pick(base):
        vs = [n for n in kinds if re.sub(r"\d+$", "", n) == base and n != "speaker1"]
        return max(vs, key=lambda n: (count.get(n, 0), n == C.get("defaultKind"), -len(n), [-ord(ch) for ch in n])) if vs else None
    over = C.get("situations") or {}
    def group(name, table):
        if over.get(name): return [{"name": k, "kind": v} for k, v in over[name].items() if v in kinds]
        return [{"name": n, "kind": pick(b)} for n, b in table if pick(b)]
    T = st.get("title") or {}
    if T:
        acc = T.get("accentDefault") or "#FFD23F"
        lum = lambda c: (lambda n: 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255))(int(c.lstrip("#")[:6], 16)) / 255
        sub = lambda c: acc if c == "$accent" else ("#0E0E0E" if lum(acc) > 0.6 else "#FFFFFF") if c == "$ink" else c
        su, ke = T.get("setup") or {}, T.get("key") or {}
        ol = su.get("outline", T.get("outline")) if "outline" in su else T.get("outline")
        kinds["_title"] = {"font": su.get("font", T["font"]), "size": su.get("size", T.get("size", 100)), "fill": sub(su.get("fill") or T.get("fill") or "#FFFFFF"), **({"outline": ol} if ol else {})}
        kb = ke.get("box")
        kinds["_titleKey"] = {"font": ke.get("font", T["font"]), "size": ke.get("size", T.get("size", 100)), "fill": sub(kb["text"]) if kb and kb.get("text") else acc,
                              **({"box": {"pad": kb.get("padX", 24), "padY": kb.get("padY", 14), "radius": kb.get("radius", 0), "color": sub(kb.get("fill", "$accent"))}} if kb else {})}
    sit = [{"type": "title", "name": "제목", "sits": [{"name": "기본", "kind": "_title"}, {"name": "강조", "kind": "_titleKey"}] if T else []},
           {"type": "speaker", "name": "화자", "sits": group("화자", SPEAK)},
           {"type": "donation", "name": "후원", "sits": [{"name": "기본", "chat": True}] if chat else []},
           {"type": "chat", "name": "채팅", "sits": ([{"name": "기본", "chat": st.get("chatLook") if st.get("chatLook") in looks else True}] + [{"name": c.get("name", k), "chat": k} for k, c in looks.items() if k != st.get("chatLook")]) if chat else []},
           {"type": "etc", "name": "기타", "sits": group("기타", ETC)}]
    for g in sit:
        for x in g["sits"]:
            fk = kinds.get(x.get("kind"), {}).get("font")
            if fk and fk not in fonts and st["fonts"].get(fk):
                f = st["fonts"][fk]; fn = font_file(f)
                fonts[fk] = {"family": f["family"], **{y: f[y] for y in ("lineToEm", "ascent") if y in f}, **({"asset": upload(fn) if up else fn} if fn else {})}
    look = {"v": 2, "sit": [g for g in sit if g["sits"]], "canvas": [W, H], "frame": frame, "win": [w["x"] / W, w["y"] / H, w["w"] / W, w["h"] / H],
            **({"rep": [[r["x"] / W, r["y"] / H] for r in w["repeat"]]} if w.get("repeat") else {}),
            "capY": round(st["layout"]["captionY"] / H, 4), "maxW": round(st["layout"].get("maxTextWidth", W) / W, 4),
            "layout": {"captionY": st["layout"]["captionY"], "maxTextWidth": st["layout"].get("maxTextWidth", W)},
            "defaultKind": C.get("defaultKind", "line"), "kinds": kinds, "fonts": fonts,
            **{k: clean(C[k]) for k in ("markColors", "markKinds", "markStyle", "accent", "speakerColors") if C.get(k)},
            **({"speakerColors": fx["speakerColors"]} if fx.get("speakerColors") else {}),
            "lines": out_lines, "chats": chats, **({"images": images, "imagePop": (st.get("image") or {}).get("popSec", 0.14)} if images else {}), **({"chat": chat} if chat else {}), **({"chatLooks": looks} if looks else {}), **({"chatLook": st["chatLook"]} if st.get("chatLook") in looks else {})}
    print(json.dumps(look, ensure_ascii=False))


if __name__ == "__main__":
    main()
