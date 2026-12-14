import copy, hashlib, json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIRS = [os.path.join(ROOT, "presets"), os.path.join(ROOT, "shortsmith", "presets")]
SLOTS = {"layout": ["layout", "canvas"], "brand": ["brand", "ident"], "captions": ["captions"], "title": ["title"],
         "chat": ["chat", "chatLooks"], "effects": ["effects", "sounds"], "pacing": ["pacing", "guidance", "cuts"]}


def find(pid):
    for d in DIRS:
        f = os.path.join(d, pid, "preset.json")
        if os.path.exists(f):
            return f
    sys.exit(f"preset not found: {pid}")


def merge(base, over):
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            merge(base[k], v)
        else:
            base[k] = copy.deepcopy(v)


def load(pid):
    f = find(pid)
    p = json.load(open(f, encoding="utf-8"))
    dirs = [os.path.dirname(f)]
    if p.get("extends"):
        b, bd = load(p["extends"])
        merge(b, p)
        p, dirs = b, dirs + bd
    return p, dirs


def absolutize(p, dirs):
    def fix(o, k):
        if isinstance(o, dict) and isinstance(o.get(k), str) and not os.path.isabs(o[k]):
            hit = next((os.path.join(d, o[k]) for d in dirs if os.path.exists(os.path.join(d, o[k]))), None)
            if hit:
                o[k] = hit
    fix((p.get("brand") or {}).get("background"), "file")
    fix((p.get("chat") or {}).get("icon"), "file")
    for c in (p.get("chatLooks") or {}).values():
        if isinstance(c, dict):
            fix(c.get("icon"), "file"); fix(c.get("bg"), "file")
    for s in (p.get("sounds") or {}).values():
        fix(s, "file")
    pm = (p.get("ident") or {}).get("platformMark") or {}
    for k in list((pm.get("logo") or {}).keys()):
        fix(pm["logo"], k)
    return p


def build(bp):
    base = bp["base"]
    parts = {k: v for k, v in (bp.get("parts") or {}).items() if v and v != base and k in SLOTS}
    key = json.dumps({"base": base, "parts": dict(sorted(parts.items()))}, sort_keys=True)
    pid = "bp-" + hashlib.sha1(key.encode()).hexdigest()[:8]
    out, odirs = load(base)
    absolutize(out, odirs)
    fontsrc = list(odirs)
    names = []
    for slot, src in sorted(parts.items()):
        p, dirs = load(src)
        absolutize(p, dirs)
        for k in SLOTS[slot]:
            if k in p:
                out[k] = copy.deepcopy(p[k])
            else:
                out.pop(k, None)
        out["fonts"] = {**(out.get("fonts") or {}), **(p.get("fonts") or {})}
        fontsrc += dirs
        names.append(f"{slot}={p.get('name', src)}")
    out.pop("extends", None)
    out["id"], out["name"] = pid, out.get("name", base) + " + " + ", ".join(names) if names else out.get("name", base)
    out["blueprint"] = {"base": base, "parts": parts}
    return save(out, fontsrc, pid)


def build_chain(chain):
    chain = [c for c in chain if c and c != "none"]
    if len(chain) == 1:
        return chain[0]
    key = json.dumps({"chain": chain})
    pid = "bp-" + hashlib.sha1(key.encode()).hexdigest()[:8]
    base, chain = chain[0], chain[1:]
    out, odirs = load(base)
    absolutize(out, odirs)
    fontsrc, names = list(odirs), []
    for src in chain:
        p, dirs = load(src)
        absolutize(p, dirs)
        p.pop("extends", None)
        merge(out, {k: v for k, v in p.items() if k not in ("id", "name", "doc", "blueprint")})
        fontsrc += dirs
        names.append(p.get("name", src))
    out.pop("extends", None)
    out["id"], out["name"] = pid, " -> ".join([out.get("name", base)] + names)
    out["blueprint"] = {"chain": [base] + chain}
    return save(out, fontsrc, pid)


def build_any(bp):
    if isinstance(bp, str):
        return bp
    if bp.get("bp") == 2:
        base = bp.get("base") or "gibon-shorts-all"
        r = {ch: build_chain(g.get("p") or []) for ch, g in (bp.get("chains") or {}).items() if [c for c in g.get("p") or [] if c and c != "none"]}
        return {"main": base, **r}
    return build(bp)


def save(out, fontsrc, pid):
    d = os.path.join(ROOT, "presets", pid)
    os.makedirs(os.path.join(d, "fonts"), exist_ok=True)
    for sd in fontsrc:
        fd = os.path.join(sd, "fonts")
        if os.path.isdir(fd):
            for n in os.listdir(fd):
                t = os.path.join(d, "fonts", n)
                if not os.path.exists(t):
                    os.symlink(os.path.join(fd, n), t)
    with open(os.path.join(d, "preset.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    return pid


if __name__ == "__main__":
    a = json.loads(sys.argv[1])
    r = build_any(a)
    print(r if isinstance(r, str) else json.dumps(r, ensure_ascii=False))
