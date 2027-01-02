#!/usr/bin/env python3
import json, math, re, sys, time, urllib.parse, urllib.request

GQL = "https://gql.twitch.tv/gql"
CLIENT = "kimne78kx3ncx6brgo4mv6wki5h1ko"
COMMENTS = "b70a3591ff0f4e0313d126c6a1502d79a1c02baebb288227c582044aa76adf6a"
EMOTE = re.compile(r"[A-Za-z0-9_]{1,60}", re.A)
UA = {"User-Agent": "Mozilla/5.0"}


def gql(body, tries=4):
    data = json.dumps(body).encode()
    for k in range(tries):
        try:
            req = urllib.request.Request(GQL, data=data, headers={"Client-ID": CLIENT, "Content-Type": "application/json", **UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                out = json.loads(r.read().decode("utf-8"))
            if isinstance(out, list):
                out = out[0]
            if out.get("errors"):
                raise RuntimeError(json.dumps(out["errors"])[:300])
            return out["data"]
        except Exception:
            if k == tries - 1:
                raise
            time.sleep(1.5 * (k + 1))


def video(no):
    q = "query($id:ID!){video(id:$id){id title lengthSeconds createdAt previewThumbnailURL(width:320,height:180) owner{id login displayName}}}"
    v = gql({"query": q, "variables": {"id": str(no)}}).get("video")
    if not v:
        raise LookupError("트위치 다시보기를 찾지 못했습니다 · 링크를 확인해 주세요")
    o = v.get("owner") or {}
    return {"videoNo": str(v["id"]), "duration": v.get("lengthSeconds") or 0, "title": v.get("title") or "",
            "createdAt": v.get("createdAt"), "thumbnailImageUrl": v.get("previewThumbnailURL"),
            "channel": {"channelId": "twitch-" + str(o.get("id") or ""), "login": o.get("login"), "channelName": o.get("displayName")}}


def text_of(message):
    out = []
    for f in (message or {}).get("fragments") or []:
        t = f.get("text") or ""
        out.append("{:%s:}" % t if f.get("emote") and EMOTE.fullmatch(t) else t)
    return "".join(out).strip()


def rows(edges):
    out = []
    for e in edges or []:
        n = e.get("node") or {}
        c = n.get("commenter") or {}
        out.append((n.get("id"), int(n.get("contentOffsetSeconds") or 0), text_of(n.get("message")), c.get("id") or c.get("login")))
    return out


def page(no, offset=None, cursor=None):
    v = {"videoID": str(no)}
    if cursor:
        v["cursor"] = cursor
    else:
        v["contentOffsetSeconds"] = int(offset or 0)
    d = gql({"operationName": "VideoCommentsByOffsetOrCursor", "variables": v,
             "extensions": {"persistedQuery": {"version": 1, "sha256Hash": COMMENTS}}})
    return ((d.get("video") or {}).get("comments")) or {}


def chats_between(no, t0, t1, fetch=page, log=None):
    seen, out = set(), []
    offset, cursor, by_cursor, last, n = int(t0), None, True, int(t0), 0
    while True:
        try:
            p = fetch(no, offset=offset, cursor=cursor if by_cursor else None)
        except Exception:
            if by_cursor and cursor:
                by_cursor, cursor, offset = False, None, last
                continue
            raise
        edges = p.get("edges") or []
        new = 0
        for cid, sec, text, user in rows(edges):
            if cid in seen:
                continue
            seen.add(cid); new += 1
            if t0 <= sec < t1 and text:
                out.append((float(sec), text, "1", user))
        n += 1
        if log and n % 50 == 0:
            log(len(out), last)
        if not edges or not (p.get("pageInfo") or {}).get("hasNextPage"):
            break
        last = int((edges[-1].get("node") or {}).get("contentOffsetSeconds") or last)
        if last >= t1:
            break
        if by_cursor:
            cursor = edges[-1].get("cursor")
            if not cursor:
                by_cursor, offset = False, last
        else:
            offset = last + (0 if new else 1)
        time.sleep(0.05)
    out.sort(key=lambda x: x[0])
    return out


def chats_fast(no, t0, t1, span=300, workers=6, fetch=page, log=None):
    from concurrent.futures import ThreadPoolExecutor
    lo, hi = t0, t1
    t0, t1 = int(t0), int(math.ceil(t1))
    cuts = list(range(t0, t1, span)) or [t0]
    if len(cuts) < 3:
        return chats_between(no, lo, hi, fetch=fetch, log=log)
    done = [0, 0]

    def part(a):
        for k in range(3):
            try:
                rows_ = chats_between(no, a, min(a + span, t1), fetch=fetch)
                break
            except Exception:
                if k == 2:
                    raise
                time.sleep(1 + 2 * k)
        done[0] += len(rows_); done[1] += 1
        if log:
            log(done[0], t0 + (t1 - t0) * done[1] / len(cuts))
        return rows_

    with ThreadPoolExecutor(max_workers=workers) as ex:
        out = [r for rows_ in ex.map(part, cuts) for r in rows_ if lo <= r[0] < hi]
    out.sort(key=lambda x: x[0])
    return out


def clips(no):
    q = "query($id:ID!){video(id:$id){clips(first:100){pageInfo{hasNextPage} edges{node{title viewCount durationSeconds videoOffsetSeconds}}}}}"
    c = ((gql({"query": q, "variables": {"id": str(no)}}).get("video") or {}).get("clips")) or {}
    out = []
    for e in c.get("edges") or []:
        n = e.get("node") or {}
        s = n.get("videoOffsetSeconds")
        if s is None:
            continue
        out.append([float(s), float(s) + float(n.get("durationSeconds") or 30), int(n.get("viewCount") or 0), n.get("title") or ""])
    return sorted(out), bool((c.get("pageInfo") or {}).get("hasNextPage"))


def variants(m3u8):
    out, h = [], None
    for line in m3u8.splitlines():
        line = line.strip()
        if line.startswith("#EXT-X-STREAM-INF"):
            m = re.search(r"RESOLUTION=\d+x(\d+)", line)
            h = int(m.group(1)) if m else 0
        elif line and not line.startswith("#") and h is not None:
            if h:
                out.append((h, line))
            h = None
    return sorted(out)


def renditions(no):
    q = 'query($id:ID!){videoPlaybackAccessToken(id:$id,params:{platform:"web",playerBackend:"mediaplayer",playerType:"site"}){value signature}}'
    t = gql({"query": q, "variables": {"id": str(no)}}).get("videoPlaybackAccessToken")
    if not t:
        raise LookupError("트위치 다시보기를 찾지 못했습니다 · 링크를 확인해 주세요")
    try:
        if (json.loads(t["value"]).get("authorization") or {}).get("forbidden"):
            raise PermissionError("구독자 전용 등 제한된 다시보기는 받을 수 없습니다")
    except ValueError:
        pass
    url = f"https://usher.ttvnw.net/vod/{no}.m3u8?" + urllib.parse.urlencode(
        {"sig": t["signature"], "token": t["value"], "allow_source": "true", "allow_audio_only": "true", "player": "twitchweb"})
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
        out = variants(r.read().decode("utf-8", "replace"))
    if not out:
        raise LookupError("트위치 다시보기 화질 목록이 비어 있습니다")
    return out


if __name__ == "__main__":
    a = sys.argv
    if len(a) >= 3 and a[1] == "info":
        print(json.dumps(video(a[2]), ensure_ascii=False))
    elif len(a) >= 3 and a[1] == "clips":
        print(json.dumps(clips(a[2])[0], ensure_ascii=False))
    else:
        sys.exit("usage: twitch.py info <vod> | clips <vod>")
