import json, os, re, subprocess, sys, tempfile, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin

UA = {"User-Agent": "Mozilla/5.0"}
API = os.environ.get("CHZZK_API", "https://api.chzzk.naver.com/service")


def fetch(url, headers=None):
    return urllib.request.urlopen(urllib.request.Request(url, headers=headers or UA), timeout=30).read()


def info(no):
    return json.loads(fetch(f"{API}/v2/videos/{no}"))["content"]


def renditions(no, c=None):
    c = c or info(no)
    mpd = fetch(f"https://apis.naver.com/neonplayer/vodplay/v2/playback/{c['videoId']}?key={c['inKey']}",
                {**UA, "Accept": "application/dash+xml"}).decode()
    out = []
    for m in re.finditer(r'<Representation id="PD_[^"]*"[^>]*?height="(\d+)"[^>]*>(.*?)</Representation>', mpd, re.S):
        u = re.search(r"<BaseURL>([^<]+)</BaseURL>", m.group(2))
        if u:
            out.append((int(m.group(1)), u.group(1).replace("&amp;", "&")))
    return sorted(out)


def hls_variants(c):
    master = json.loads(c["liveRewindPlaybackJson"])["media"][0]["path"]
    lines = fetch(master).decode().splitlines()
    out = []
    for i, l in enumerate(lines):
        m = re.search(r"RESOLUTION=\d+x(\d+)", l)
        if m and i + 1 < len(lines):
            out.append((int(m.group(1)), urljoin(master, lines[i + 1])))
    return sorted(out)


def hls_piece(url, s, e, path):
    t, d, cur, segs = 0.0, 0.0, None, []
    for l in fetch(url).decode().splitlines():
        if l.startswith("#EXT-X-MAP"):
            cur = l.split('URI="')[1].split('"')[0]
        elif l.startswith("#EXTINF"):
            d = float(l.split(":")[1].split(",")[0])
        elif l and not l.startswith("#"):
            if t + d > s and t < e:
                segs.append((t, l, cur))
            t += d
    if not segs:
        raise RuntimeError(f"no segments for {s}-{e} (playlist {t:.1f} s)")
    if len({x[2] for x in segs}) > 1:
        raise RuntimeError("segments span two init maps")
    with ThreadPoolExecutor(6) as ex:
        body = list(ex.map(lambda x: fetch(urljoin(url, x[1])), segs))
    head = fetch(urljoin(url, segs[0][2])) if segs[0][2] else b""
    with open(path, "wb") as f:
        f.write(head + b"".join(body))
    return segs[0][0]


def source(no, s, e, height, copy, tmp):
    c = info(no)
    if c.get("inKey"):
        try:
            r = renditions(no, c)
            return (r[-1] if copy else next((x for x in r if x[0] >= height), r[-1]))[1], s
        except urllib.error.HTTPError as err:
            if err.code != 401 or not c.get("liveRewindPlaybackJson"):
                raise
    if not c.get("liveRewindPlaybackJson"):
        raise RuntimeError("no playback source for this video")
    v = hls_variants(c)
    url = (v[-1] if copy else next((x for x in v if x[0] >= height), v[-1]))[1]
    start = hls_piece(url, s, e, tmp)
    return tmp, s - start


def cut(no, s, e, out, height=360, copy=False):
    fd, tmp = tempfile.mkstemp(suffix=".mp4")
    os.close(fd)
    try:
        src, ss = source(no, s, e, height, copy, tmp)
        vf = [] if copy else ["-vf", f"scale=-2:{height},fps=30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "32", "-c:a", "aac", "-b:a", "96k"]
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{ss:.2f}", "-i", src, "-t", f"{e - s:.2f}"] + (["-c", "copy"] if copy else vf) + ["-movflags", "+faststart", out]
        subprocess.run(cmd, check=True)
    finally:
        os.remove(tmp)


if __name__ == "__main__":
    a = sys.argv
    cut(a[1], float(a[2]), float(a[3]), a[4], int(a[a.index("--height") + 1]) if "--height" in a else 360, "--copy" in a)
