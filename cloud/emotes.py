#!/usr/bin/env python3
import json, os, re, sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kedb

KINDS = ("laugh", "wow", "shy", "cute", "hi", "none")
STOCK = re.compile(r"(d|lck|mlb)_\d+")
TOKEN = re.compile(r"\{:([A-Za-z0-9_]{1,60}):\}")
WORD = re.compile(r"[A-Za-z0-9_]{1,60}", re.A)
SOLO_MIN = 5


def path(cid):
    return "emotes/" + re.sub(r"[^A-Za-z0-9_-]", "", str(cid or ""))[:80]


def load(cid):
    if not cid:
        return {}
    try:
        d = kedb.call("get", path=path(cid))
    except SystemExit:
        return {}
    m = ((d or {}).get("data") or {}).get("map") or {}
    return {k: v for k, v in m.items() if v in KINDS}


def todo(chats, known, min_n=3, cap=60, words=False):
    n, near, solo = Counter(), defaultdict(list), Counter()
    for row in chats:
        text = str(row[1])
        names = set(TOKEN.findall(text))
        rest = TOKEN.sub("", text).strip()
        for e in names:
            n[e] += 1
            if rest and len(near[e]) < 3 and rest not in near[e]:
                near[e].append(rest[:40])
        if words:
            t = set(TOKEN.sub(" ", text).split())
            if len(t) == 1:
                solo.update(w for w in t if WORD.fullmatch(w))
    out = [{"name": e, "n": c, "with": near[e]} for e, c in n.most_common()
           if c >= min_n and e not in known and not STOCK.fullmatch(e)]
    out = out[:cap]
    if words:
        out += [{"name": w, "n": c, "word": True} for w, c in solo.most_common()
                if c >= max(min_n, SOLO_MIN) and w not in known and w not in n][:cap]
    return out


def save(cid, new):
    m = load(cid)
    for k, v in new.items():
        if TOKEN.fullmatch("{:%s:}" % k) and v in KINDS:
            m[k] = v
    kedb.call("set", path=path(cid), data={"map": m}, merge=True)
    return m


def main():
    a = sys.argv[1:]
    if len(a) >= 3 and a[0] == "save":
        m = save(a[1], json.loads(a[2]))
        print(json.dumps({"saved": len(m)}, ensure_ascii=False))
    elif len(a) >= 2 and a[0] == "get":
        print(json.dumps(load(a[1]), ensure_ascii=False))
    elif len(a) >= 3 and a[0] == "todo":
        chats = json.load(open(a[2], encoding="utf-8"))
        print(json.dumps(todo(chats, load(a[1])), ensure_ascii=False))
    else:
        sys.exit("usage: emotes.py get <channelId> | todo <channelId> <chats.json> | save <channelId> '<json>'")


if __name__ == "__main__":
    main()
