import csv, json, os, re, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kedb

MARK = re.compile(r"«([^«»|]+)\|([A-Za-z]+)»")


def plain(t):
    t = re.sub(r"^«[^«»|]+\|[A-Za-z]+» \| ", "", str(t))
    return " ".join(MARK.sub(r"\1", t).split())


def num(v, d=None):
    try:
        return float(v)
    except (TypeError, ValueError):
        return d


def keep_ranges(ep):
    p = os.path.join(ep, "edit.json")
    if not os.path.exists(p):
        return []
    E = json.load(open(p, encoding="utf-8"))
    return [(float(k["s"]), float(k["e"])) for k in E.get("keep") or []
            if isinstance(k, dict) and "s" in k and "e" in k and "gap" not in k]


def build_words(ep):
    for name in ("word_level_aligned.json", "word_level_words.json"):
        p = os.path.join(ep, name)
        if os.path.exists(p):
            break
    else:
        return []
    data = json.load(open(p, encoding="utf-8"))
    segs = data.get("segments", data) if isinstance(data, dict) else data
    K = keep_ranges(ep)
    W = []
    for g, seg in enumerate(segs):
        for w in seg.get("words") or []:
            t = str(w.get("word", "")).strip()
            s, e = num(w.get("start")), num(w.get("end"))
            if not t or s is None or e is None:
                continue
            m = (s + e) / 2
            k = 1 if not K or any(a <= m <= b for a, b in K) else 0
            W.append({"s": round(s, 3), "e": round(e, 3), "w": t, "g": g, "k": k})
    return W


def build_lines(ep, W, main):
    p = os.path.join(ep, "captions.csv")
    if not os.path.exists(p) or not W:
        return []
    L = []
    mids = [(w["s"] + w["e"]) / 2 for w in W]
    for r in csv.DictReader(open(p, encoding="utf-8-sig")):
        s, e = num(r.get("start")), num(r.get("end"))
        if s is None or e is None:
            continue
        idx = [i for i, m in enumerate(mids) if s <= m <= e]
        if not idx:
            continue
        line = {"id": len(L) + 1, "a": idx[0], "b": idx[-1], "text": plain(r.get("text", "")),
                "kind": r.get("kind") or "기본"}
        spk = (r.get("speaker") or "").strip()
        if spk and spk != main:
            line["spk"] = spk
        L.append(line)
    return L


def ep_title(ep):
    fp = os.path.join(ep, "fx.json")
    try:
        t = (json.load(open(fp, encoding="utf-8")).get("title") or "") if os.path.exists(fp) else ""
    except Exception:
        t = ""
    if isinstance(t, str) and t.strip():
        return t.strip()
    cp = os.path.join(ep, "captions.csv")
    if os.path.exists(cp):
        import csv
        for r in csv.DictReader(open(cp, encoding="utf-8-sig")):
            if (r.get("speaker") or "").strip() in ("title", "제목") and (r.get("text") or "").strip():
                return r["text"].strip()
    return ""


def main():
    if len(sys.argv) < 3:
        print("usage: upload_words.py <episode> <projectId> [--dry]")
        sys.exit(2)
    ep, pid = sys.argv[1], sys.argv[2]
    dry = "--dry" in sys.argv
    mp = os.path.join(ep, "mobile_words.json")
    M = json.load(open(mp, encoding="utf-8")) if os.path.exists(mp) else {}
    if not M:
        try:
            D = kedb.call("get", path=f"projects/{pid}").get("data") or {}
        except Exception:
            D = {}
        if D.get("words") and (D.get("wEdits") or D.get("capEdits")):
            M = {"words": D["words"], "capLines": D.get("capLines") or [], "mainSpeaker": D.get("mainSpeaker")}
    W, L = M.get("words") or [], M.get("capLines") or []
    mainspk = M.get("mainSpeaker") or "방송인"
    if not W:
        W = build_words(ep)
    if not L:
        L = build_lines(ep, W, mainspk)
    if not W:
        print("upload_words: no words")
        sys.exit(1)
    if not os.path.exists(mp):
        json.dump({"words": W, "capLines": L, "mainSpeaker": mainspk}, open(mp, "w", encoding="utf-8"),
                  ensure_ascii=False)
    W = [{k: w[k] for k in ("s", "e", "w", "g", "k") if k in w} for w in W]
    L = [{k: l[k] for k in ("id", "a", "b", "text", "kind", "spk") if k in l} for l in L]
    data = {"words": W, "capLines": L, "wordsAt": int(time.time() * 1000), "mainSpeaker": mainspk}
    title = ep_title(ep)
    if title:
        data["title"] = title
    if not dry:
        kedb.call("set", path=f"projects/{pid}", data=data, merge=True)
    print(f"upload_words: {len(W)} words, {len(L)} lines" + (" (dry)" if dry else ""))


if __name__ == "__main__":
    main()
