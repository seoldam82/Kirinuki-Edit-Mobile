#!/usr/bin/env python3
import base64, gzip, json, os, re, subprocess, sys, urllib.error, urllib.request

UA = {"User-Agent": "Mozilla/5.0", "Origin": "https://chzzk.naver.com"}
API = "https://api.chzzk.naver.com/service"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAX_BODY = 4_200_000
SITU_MAX = 1000
SITU_MD = 8000


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
        return json.loads(r.read().decode("utf-8"))


def video(no):
    return get(f"{API}/v2/videos/{no}")["content"]


def chats_between(no, t0, t1):
    out, seen, ms, end = [], set(), int(t0 * 1000), int(t1 * 1000)
    while ms < end:
        try:
            c = get(f"{API}/v1/videos/{no}/chats?playerMessageTime={ms}&size=100")["content"]
        except urllib.error.HTTPError as e:
            if e.code != 400:
                raise
            c = get(f"{API}/v1/videos/{no}/chats?playerMessageTime={ms}")["content"]
        rows = c.get("videoChats") or []
        for x in rows:
            t = int(x.get("playerMessageTime") or 0)
            text = (x.get("content") or "").strip()
            row = (t / 1000, text, str(x.get("messageTypeCode")), x.get("userIdHash"))
            if ms <= t < end and text and row not in seen:
                seen.add(row)
                out.append(row)
        nxt = c.get("nextPlayerMessageTime")
        ms = ms + 60_000 if not rows or not nxt or int(nxt) <= ms else int(nxt)
    return out


def clip_data(info, replays=10, pages=80):
    try:
        cid, no = info["channel"]["channelId"], info["videoNo"]
    except Exception:
        return [], []
    if not info.get("liveOpenDate"):
        return [], []
    older = []
    try:
        vl = get(f"{API}/v1/channels/{cid}/videos?sortType=LATEST&pagingType=PAGE&page=0&size=30")["content"]["data"]
        nos = [v["videoNo"] for v in vl if v.get("videoType") == "REPLAY" and v["videoNo"] < no][:replays]
    except Exception:
        nos = []
    for v in nos:
        try:
            older.append(video(v))
        except Exception:
            pass
    stop = min(d["liveOpenDate"] for d in [info] + older if isinstance(d.get("liveOpenDate"), str))
    clips, nxt = [], None
    for _ in range(pages):
        q = f"{API}/v1/channels/{cid}/clips?orderType=RECENT&size=50" + (f"&clipUID={nxt}" if nxt else "")
        try:
            c = get(q)["content"]
        except Exception:
            break
        data = c.get("data") or []
        clips += [{k: x.get(k) for k in ("createdDate", "duration", "readCount", "clipTitle")} for x in data]
        nxt = ((c.get("page") or {}).get("next") or {}).get("clipUID")
        if not data or not nxt or (data[-1].get("createdDate") or "") < stop:
            break
    keep = ("videoNo", "duration", "liveOpenDate")
    return [{k: d.get(k) for k in keep} for d in older], clips


def api_score(payload):
    sys.path.insert(0, os.path.join(ROOT, "cloud"))
    import kedb
    body = json.dumps({"op": "highlight", "gz": base64.b64encode(gzip.compress(json.dumps(payload, ensure_ascii=False).encode())).decode()})
    if len(body) > MAX_BODY:
        raise RuntimeError("채팅이 너무 많습니다 - 구간을 좁혀 주세요")
    req = urllib.request.Request(kedb.BASE + "/api/agent", data=body.encode(),
                                 headers={"content-type": "application/json",
                                          "authorization": "Bearer " + os.environ.get("KEDB_TOKEN", "proxy-injected")})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code} {e.read()[:300].decode('utf8', 'replace')}")


def own_situations():
    extra = os.environ.get("KE_SITU_EXTRA")
    out = []
    if extra and os.path.isdir(extra):
        for f in sorted(os.listdir(extra)):
            if f.endswith(".md"):
                out.append({"id": f[:-3], "md": open(os.path.join(extra, f), encoding="utf-8").read()[:SITU_MD]})
        return out[:SITU_MAX]
    try:
        sys.path.insert(0, os.path.join(ROOT, "cloud"))
        from situdb import situations
        for i, d in situations():
            if d.get("md"):
                out.append({"id": i, "md": d["md"][:SITU_MD]})
    except BaseException as e:
        print(f"own situations not loaded ({e})", file=sys.stderr)
    return sorted(out, key=lambda x: x["id"])[:SITU_MAX]


def situ_dir(situ):
    import tempfile
    d = tempfile.mkdtemp(prefix="situ_")
    for x in situ:
        with open(os.path.join(d, re.sub(r"[^\w-]", "_", x["id"]) + ".md"), "w", encoding="utf-8") as f:
            f.write(x["md"])
    return d


def private_tool():
    names = ("kirinuki-edit-secret", "Kirinuki-Edit-Secret")
    roots = [os.environ.get("KE_PRIVATE")] + [os.path.join(d, n) for d in (os.path.dirname(ROOT), os.path.expanduser("~"), "/home/user", "/home/claude") for n in names]
    for r in roots:
        p = r and os.path.join(r, "KE-M", "tools", "highlight_find.py")
        if p and os.path.isfile(p):
            return p


def main():
    a = sys.argv
    no = a[1]
    opt = lambda k, d=None: a[a.index(k) + 1] if k in a else d
    tw = opt("--platform", "chzzk") == "twitch"
    if tw:
        sys.path.insert(0, os.path.join(ROOT, "cloud"))
        import twitch
        try:
            info = twitch.video(no)
        except LookupError as e:
            sys.exit(str(e))
    else:
        info = video(no)
    dur = info.get("duration") or 0
    f, t = float(opt("--from", 0)), float(opt("--to", 100))
    if not 0 <= f < t <= 100:
        sys.exit(f"--from / --to는 영상 길이의 퍼센트(0-100)입니다: {f} {t}")
    t0, t1 = dur * f / 100, dur * t / 100
    if opt("--chats"):
        chats = [tuple(x) for x in json.load(open(opt("--chats"), encoding="utf-8"))]
    else:
        chats = twitch.chats_between(no, t0, t1, log=lambda n, t: print(f"chats {n} · {int(t)} s", file=sys.stderr)) if tw else chats_between(no, t0, t1)
        if opt("--save-chats"):
            json.dump(chats, open(opt("--save-chats"), "w", encoding="utf-8"), ensure_ascii=False)
    no_clips = "--no-clips" in a
    placed = []
    if tw:
        older, clips = [], []
        if not no_clips:
            try:
                placed = twitch.clips(no)[0]
            except Exception as e:
                print(f"clips not loaded ({e})", file=sys.stderr)
    else:
        older, clips = ([], []) if no_clips else clip_data(info)
    words = []
    if opt("--transcript"):
        for w in json.load(open(opt("--transcript"), encoding="utf-8")).get("words", []):
            words.append([float(w["start"]), w.get("word") or w.get("text") or ""])
    ids = {}
    packed = [[round(float(s), 3), m, str(t), ids.setdefault(u, len(ids))] for s, m, t, u in chats]
    payload = {"t0": t0, "t1": t1, "chats": packed, "words": words, "noClips": no_clips, "maxLen": float(opt("--max-len", 179)),
               "info": {"videoNo": info.get("videoNo"), "duration": dur, "liveOpenDate": info.get("liveOpenDate"),
                        "channel": {"channelId": (info.get("channel") or {}).get("channelId")}},
               "older": older, "clips": clips}
    if tw:
        payload["platform"] = "twitch"
        payload["placed"] = placed
    situ = own_situations()
    if situ:
        payload["situations"] = situ
    cid = (info.get("channel") or {}).get("channelId")
    try:
        sys.path.insert(0, os.path.join(ROOT, "cloud"))
        from emotes import load as emo_load, todo as emo_todo
        emo = emo_load(cid)
        emo_left = emo_todo(chats, emo, words=tw)
    except Exception as e:
        print(f"emotes not loaded ({e})", file=sys.stderr)
        emo, emo_left = {}, []
    if emo:
        payload["emotes"] = emo
    try:
        out = api_score(payload)
    except Exception as e:
        tool = private_tool()
        if not tool:
            sys.exit(f"하이라이트 점수 서버 오류: {e}")
        print(f"score API failed ({e}); using {tool}", file=sys.stderr)
        args = a[1:]
        if not opt("--chats"):
            import tempfile
            fd, tmp = tempfile.mkstemp(suffix=".json")
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(chats, f, ensure_ascii=False)
            args += ["--chats", tmp]
        env = dict(os.environ)
        if tw:
            import tempfile
            fd, itmp = tempfile.mkstemp(suffix=".json")
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump({"info": info, "placed": placed}, f, ensure_ascii=False)
            args += ["--info", itmp]
        if emo:
            import tempfile
            fd, etmp = tempfile.mkstemp(suffix=".json")
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(emo, f, ensure_ascii=False)
            args += ["--emotes", etmp]
        if situ and not env.get("KE_SITU_EXTRA"):
            env["KE_SITU_EXTRA"] = situ_dir(situ)
        sys.exit(subprocess.call([sys.executable, tool] + args, cwd=ROOT, env=env))
    out.update({"dur": dur, "from": t0, "to": t1, "chats": len(chats), "ownSituations": len(situ),
                "channelId": cid, "emotes": len(emo), "emotesTodo": emo_left})
    if tw:
        out["platform"] = "twitch"
    n = int(t1 // 10) + 1 - int(t0 // 10)
    out["heatT"] = [int(t0 // 10) * 10, max(1, n // 300) * 10]
    try:
        sys.path.insert(0, os.path.join(ROOT, "cloud"))
        from search_vods import thumb
        out["thumb"] = thumb(info.get("thumbnailImageUrl"))
    except Exception:
        out["thumb"] = None
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
