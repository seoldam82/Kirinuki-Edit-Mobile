#!/usr/bin/env python3
import json, os, re, subprocess, sys, tempfile, threading, time, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import kedb

PIECE = 15 * 1024 * 1024 - 1024
CLIPPERS = {"chzzk": "chzzk_clip.py", "twitch": "twitch_clip.py"}
DAY = 86400 * 1000


class Fail(Exception):
    pass


def now():
    return int(time.time() * 1000)


def api(op, **kw):
    req = urllib.request.Request(kedb.BASE + "/api/agent", data=json.dumps({"op": op, **kw}).encode(),
                                 headers={"content-type": "application/json",
                                          "authorization": "Bearer " + os.environ.get("KEDB_TOKEN", "proxy-injected")})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        body = e.read()[:500].decode("utf8", "replace")
        try:
            msg = json.loads(body).get("message") or json.loads(body).get("error")
        except Exception:
            msg = None
        if e.code == 507:
            raise Fail(msg or "저장 공간이 부족합니다 · 오래된 하이라이트나 프로젝트를 지워 주세요")
        raise RuntimeError(f"{op}: HTTP {e.code} {body[:200]}")


def get(path):
    return api("get", path=path).get("data")


def progress(rid, text, state=None, model=None):
    d = get("requests/" + rid) or {}
    if d.get("state") == "canceled": sys.exit("canceled")
    t = now(); e = {"at": t, "text": text}
    if state: e["state"] = state
    up = {"progress": text, "log": ((d.get("log") or []) + [e])[-60:], "updatedAt": t}
    if state: up["state"] = state
    if state == "error": up["error"] = text
    if state == "taken":
        v = kedb.version(model); v["runner"] = "run.py"; up["ver"] = v
        up["vers"] = ((d.get("vers") or []) + [v])[-5:]
    api("update", path="requests/" + rid, data=up)


class Beat:
    def __init__(self, rid, text):
        self.rid, self.text, self.stop = rid, text, threading.Event()
        self.t = threading.Thread(target=self.run, daemon=True)

    def run(self):
        while not self.stop.wait(480):
            try:
                progress(self.rid, self.text)
            except Exception:
                pass

    def __enter__(self):
        self.t.start(); return self

    def __exit__(self, *a):
        self.stop.set()


def script(*args):
    r = subprocess.run([sys.executable, *args], capture_output=True, text=True, timeout=1800)
    if r.returncode:
        raise Fail((r.stderr.strip().splitlines() or ["스크립트 오류"])[-1][:200])
    return r.stdout


def prune_searches(keep):
    for d in api("list", path="searches", limit=500).get("docs") or []:
        x = d.get("data") or {}
        if d["id"] == keep or now() - (x.get("createdAt") or x.get("updatedAt") or now()) < DAY:
            continue
        for c in api("list", path=f"searches/{d['id']}/ch", limit=50).get("docs") or []:
            api("delete", path=f"searches/{d['id']}/ch/{c['id']}")
        api("delete", path="searches/" + d["id"])


def do_search(rid, r):
    qid = r.get("qid") or ""
    if not re.fullmatch(r"[\w-]{1,64}", qid):
        raise Fail("검색 요청에 qid가 없습니다 · 다시 검색해 주세요")
    s = get("searches/" + qid)
    if not s:
        raise Fail("검색 기록이 지워졌습니다 · 다시 검색해 주세요")
    plat, q = s.get("platform") or "chzzk", s.get("q") or ""
    if r.get("channel"):
        cid = str(r["channel"])
        ch = get(f"searches/{qid}/ch/{cid}") or {"vods": []}
        page = len(ch.get("vods") or []) // 20
        progress(rid, "다시보기 더 불러오는 중")
        got = json.loads(script(os.path.join(HERE, "search_vods.py"), plat, q, "--channel", cid, "--page", str(page)))
        api("set", path=f"searches/{qid}/ch/{cid}", data={"vods": (ch.get("vods") or []) + got["vods"], "more": got["more"]})
        chans = [dict(c, more=got["more"]) if str(c.get("id")) == cid else c for c in s.get("channels") or []]
        api("update", path="searches/" + qid, data={"channels": chans, "state": "done", "statusText": s.get("statusText") or f"채널 {len(chans)}개", "updatedAt": now()})
        return
    prune_searches(qid)
    progress(rid, "채널 찾는 중")
    out = json.loads(script(os.path.join(HERE, "search_vods.py"), plat, q))
    for cid, v in out["vods"].items():
        api("set", path=f"searches/{qid}/ch/{cid}", data=v)
    n = len(out["channels"])
    api("update", path="searches/" + qid, data={"channels": out["channels"], "state": "done", "statusText": f"채널 {n}개" if n else "찾은 채널이 없습니다", "updatedAt": now()})


def clip_name(title, s, e):
    t = re.sub(r'[\\/:*?"<>|\s]+', "_", (title or "구간").strip())[:40].strip("_") or "구간"
    return f"{t}_{int(s)}-{int(e)}.mp4"


def upload(path, kind):
    size = os.path.getsize(path)
    r = api("putUrl", type="video/mp4", size=size, kind=kind)
    with open(path, "rb") as f:
        up = urllib.request.Request(r["putUrl"], data=f.read(), method="PUT", headers={"content-type": "video/mp4"})
    urllib.request.urlopen(up, timeout=600).read()
    return {"id": r["id"], "size": size}


def do_download(rid, r):
    hid = r.get("hid") or ""
    h = get("highlights/" + hid) if re.fullmatch(r"[\w-]{1,64}", hid) else None
    if not h:
        raise Fail("하이라이트 기록이 없습니다 · 목록을 새로고침해 주세요")
    plat = h.get("platform") or "chzzk"
    if plat not in CLIPPERS:
        raise Fail("SOOP 다운로드는 아직 지원하지 않습니다")
    titles = {str(i.get("id")): i.get("title") for i in h.get("items") or []}
    q = str(r.get("quality") or "best")
    for c in r.get("clips") or []:
        cid, s, e = str(c["id"]), float(c["s"]), float(c["e"])
        name = clip_name(titles.get(cid), s, e)
        try:
            progress(rid, f"구간 자르는 중 · {name}")
            with tempfile.TemporaryDirectory() as tmp, Beat(rid, f"구간 자르는 중 · {name}"):
                out = os.path.join(tmp, "clip.mp4")
                args = [os.path.join(HERE, CLIPPERS[plat]), str(h["vod"]), f"{s:.2f}", f"{e:.2f}", out]
                script(*(args + (["--copy"] if q == "best" else ["--height", q if q.isdigit() else "1080"])))
                size = os.path.getsize(out); pieces = []
                progress(rid, f"올리는 중 · {name} ({size / 1048576:.0f} MB)")
                with open(out, "rb") as f:
                    k = 0
                    while True:
                        b = f.read(PIECE)
                        if not b: break
                        p = os.path.join(tmp, f"p{k}"); open(p, "wb").write(b); k += 1
                        pieces.append(upload(p, "dl")); os.remove(p)
            api("update", path="highlights/" + hid, data={f"files.{cid}": {"name": name, "size": size, "s": s, "e": e, "at": now(), "pieces": pieces}})
        except Fail as x:
            api("update", path="highlights/" + hid, data={f"files.{cid}": {"s": s, "e": e, "at": now(), "error": str(x)}})
            raise


HANDLERS = {"search": do_search, ("highlight", "download"): do_download}


def main():
    a = sys.argv[1:]
    if not a:
        sys.exit("usage: run.py <rid> [--model <id>]")
    rid = a[0]
    model = a[a.index("--model") + 1] if "--model" in a else None
    r = get("requests/" + rid)
    if not r:
        print(json.dumps({"rid": rid, "handled": False, "why": "no request"})); sys.exit(3)
    h = HANDLERS.get((r.get("kind"), r.get("step"))) or (HANDLERS.get(r.get("kind")) if r.get("kind") != "highlight" else None)
    if not h:
        print(json.dumps({"rid": rid, "handled": False, "kind": r.get("kind")})); sys.exit(3)
    progress(rid, "시작", "taken", model)
    try:
        h(rid, r)
    except Fail as x:
        progress(rid, str(x), "error"); api("dequeue", rid=rid)
        print(json.dumps({"rid": rid, "handled": True, "state": "error", "error": str(x)}, ensure_ascii=False)); return
    except Exception as x:
        print(json.dumps({"rid": rid, "handled": False, "crash": repr(x)[:300]})); sys.exit(4)
    progress(rid, "완료", "done"); api("dequeue", rid=rid)
    print(json.dumps({"rid": rid, "handled": True, "state": "done"}))


if __name__ == "__main__":
    main()
