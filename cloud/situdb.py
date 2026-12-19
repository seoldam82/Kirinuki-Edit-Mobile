#!/usr/bin/env python3
import json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kedb import call

MAX_MD = 20_000
NEED = ("## 핵심 대사", "## 왜 하이라이트인가", "## 원본에서 찾을 신호", "**태그:**")
LINK = re.compile(r"https?://|www\.|youtu\.?be|chzzk\.naver|afreecatv|sooplive|twitch\.tv", re.I)
USAGE = ("usage: situdb.py save <sid> <ref> <file.md> | missing [<sid>] | export <dir> | list\n"
         "  save     one situation per reference, db situations/<sid>-<ref>\n"
         "  missing  references with no situation, per preset (exit 3 when any)\n"
         "  export   every situation as <dir>/<id>.md\n"
         "  list     ids and titles")


def ok(x):
    return re.fullmatch(r"[\w-]{1,64}", x or "") is not None


def check(md):
    errs = []
    if len(md) > MAX_MD:
        errs.append(f"over {MAX_MD} characters")
    if not re.search(r"^# .+", md, re.M):
        errs.append("first heading '# <title>' missing")
    errs += [f"'{n}' missing" for n in NEED if n not in md]
    if LINK.search(md):
        errs.append("links or platform names are not allowed")
    return errs


def docs(path, limit=500):
    return [(d["id"], d.get("data") or {}) for d in (call("list", path=path, limit=limit).get("docs") or []) if d.get("exists", True)]


def situations():
    return docs("situations")


def missing(only=None):
    have = {}
    for _, d in situations():
        if d.get("sid"):
            have.setdefault(d["sid"], set()).add(str(d.get("ref")))
    out = {}
    presets = [(only, (call("get", path=f"presets/{only}").get("data") or {}))] if only else docs("presets")
    for sid, p in presets:
        if p.get("imported") or (not only and p.get("status") not in ("done", "error")):
            continue
        rec = {k: v for k, v in docs(f"presets/{sid}/refdoc")}
        need = sorted(k for k, v in rec.items() if not v.get("dupOf") and k not in have.get(sid, set()))
        refs = p.get("refs") or []
        live = [r for r in refs if not r.get("gone") and not r.get("link") and (r.get("id") or r.get("pieces"))]
        gone = [r for r in refs if r.get("gone")]
        no_record = max(0, len(live) - len(rec)) if live else 0
        lost = max(0, len(gone) - len(rec)) if not live else 0
        if need or no_record:
            out[sid] = {"name": p.get("name"), "presetId": p.get("presetId"), "needSituation": need,
                        "notRecorded": no_record, "lost": lost}
        elif lost:
            print(f"{sid}: {lost} reference(s) deleted before they were recorded - nothing to write from", file=sys.stderr)
    return out


def main():
    a = sys.argv[1:]
    if not a or a[0] not in ("save", "missing", "export", "list"):
        sys.exit(USAGE)
    if a[0] == "save":
        if len(a) < 4 or not ok(a[1]) or not ok(a[2]):
            sys.exit(USAGE)
        md = open(a[3], encoding="utf-8").read().strip() + "\n"
        errs = check(md)
        if errs:
            sys.exit("situation not saved: " + "; ".join(errs))
        title = re.search(r"^# (?:[^·\n]*· )?(.+)$", md, re.M).group(1).strip()
        call("set", path=f"situations/{a[1]}-{a[2]}", data={"md": md, "title": title, "sid": a[1], "ref": a[2],
                                                            "at": int(time.time() * 1000)})
        return print(json.dumps({"saved": f"{a[1]}-{a[2]}", "title": title}, ensure_ascii=False))
    if a[0] == "missing":
        if len(a) > 1 and not ok(a[1]):
            sys.exit(USAGE)
        out = missing(a[1] if len(a) > 1 else None)
        print(json.dumps(out, ensure_ascii=False, indent=1))
        sys.exit(3 if out else 0)
    if a[0] == "export":
        if len(a) < 2:
            sys.exit(USAGE)
        os.makedirs(a[1], exist_ok=True)
        n = 0
        for i, d in situations():
            if d.get("md") and ok(i):
                with open(os.path.join(a[1], i + ".md"), "w", encoding="utf-8") as f:
                    f.write(d["md"])
                n += 1
        return print(json.dumps({"exported": n, "dir": a[1]}))
    for i, d in situations():
        print(i, "\t", d.get("title") or (re.search(r"^# (.+)$", d.get("md") or "", re.M) or [None, ""])[1])


if __name__ == "__main__":
    main()
