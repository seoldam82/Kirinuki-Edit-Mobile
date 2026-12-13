import base64, io, json, sys, urllib.parse, urllib.request
from datetime import datetime

UA = {"User-Agent": "Mozilla/5.0"}
N_CH, N_VOD = 8, 20


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
        return json.loads(r.read().decode("utf-8"))


def avatar(url, px=96, w=None, h=None, q=72):
    if not url:
        return None
    try:
        from PIL import Image
        if url.startswith("//"):
            url = "https:" + url
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=15) as r:
            im = Image.open(io.BytesIO(r.read())).convert("RGB")
        if w:
            W, H = im.size; s = max(w / W, h / H); im = im.resize((round(W * s), round(H * s)), Image.LANCZOS)
            W, H = im.size; im = im.crop(((W - w) // 2, (H - h) // 2, (W - w) // 2 + w, (H - h) // 2 + h))
        else:
            W, H = im.size; m = min(W, H)
            im = im.crop(((W - m) // 2, (H - m) // 2, (W + m) // 2, (H + m) // 2)).resize((px, px), Image.LANCZOS)
        b = io.BytesIO(); im.save(b, "JPEG", quality=q)
        return "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()
    except Exception:
        return None


def thumb(url):
    return avatar(url, w=192, h=108, q=50)


def chzzk_vods(cid, page=0):
    c = get(f"https://api.chzzk.naver.com/service/v1/channels/{cid}/videos?sortType=LATEST&pagingType=PAGE&page={page}&size={N_VOD}")["content"]
    vods = [{"no": v["videoNo"], "title": v.get("videoTitle") or "", "date": (v.get("publishDate") or "")[:10],
             "dur": v.get("duration"), "thumb": thumb(v.get("thumbnailImageUrl"))} for v in c.get("data") or []]
    return vods, (page + 1) * N_VOD < (c.get("totalCount") or 0)


def chzzk(q):
    d = get("https://api.chzzk.naver.com/service/v1/search/channels?" + urllib.parse.urlencode({"keyword": q, "offset": 0, "size": N_CH}))
    out = []
    for x in d["content"]["data"]:
        ch = x["channel"]
        vods, more = chzzk_vods(ch["channelId"])
        out.append({"id": ch["channelId"], "name": ch["channelName"], "followers": ch.get("followerCount"),
                    "verified": bool(ch.get("verifiedMark")), "img": avatar(ch.get("channelImageUrl")), "vods": vods, "more": more})
    return out


def soop_vods(uid, page=1):
    d = get(f"https://chapi.sooplive.co.kr/api/{uid}/vods/review?page={page}&per_page={N_VOD}&orderby=reg_date")
    vods = []
    for v in d.get("data") or []:
        ms = (v.get("ucc") or {}).get("total_file_duration")
        vods.append({"no": v["title_no"], "title": v.get("title_name") or "", "date": (v.get("reg_date") or "")[:10],
                     "dur": round(ms / 1000) if isinstance(ms, (int, float)) else None, "thumb": thumb((v.get("ucc") or {}).get("thumb"))})
    m = d.get("meta") or {}
    return vods, (m.get("current_page") or page) < (m.get("last_page") or 0)


def soop(q):
    d = get("https://sch.sooplive.co.kr/api.php?" + urllib.parse.urlencode({"m": "bjSearch", "v": "3.0", "szKeyword": q, "nListCnt": N_CH}))
    out = []
    for x in d.get("DATA") or []:
        vods, more = soop_vods(x["user_id"])
        out.append({"id": x["user_id"], "name": x.get("user_nick") or x["user_id"], "followers": int(x.get("favorite_cnt") or 0),
                    "verified": False, "img": avatar(x.get("station_logo")), "vods": vods, "more": more})
    return out


if __name__ == "__main__":
    plat, q = sys.argv[1], sys.argv[2]
    if "--channel" in sys.argv:
        cid = sys.argv[sys.argv.index("--channel") + 1]
        page = int(sys.argv[sys.argv.index("--page") + 1]) if "--page" in sys.argv else 1
        vods, more = chzzk_vods(cid, page) if plat == "chzzk" else soop_vods(cid, page + 1)
        print(json.dumps({"vods": vods, "more": more}, ensure_ascii=False))
    else:
        chans = chzzk(q) if plat == "chzzk" else soop(q)
        out = {"channels": [], "vods": {}}
        for c in chans:
            v = c.pop("vods")
            while len(json.dumps(v)) > 200_000 and any(x["thumb"] for x in v):
                next(x for x in reversed(v) if x["thumb"])["thumb"] = None
            out["vods"][c["id"]] = {"vods": v, "more": c["more"]}
            out["channels"].append({**c, "last": v[0]["date"] if v else None, "count": len(v)})
        print(json.dumps(out, ensure_ascii=False))
