import json, re, subprocess, sys, urllib.request, urllib.parse

UA = {"User-Agent": "Mozilla/5.0"}


def renditions(no):
    c = json.loads(urllib.request.urlopen(urllib.request.Request(f"https://api.chzzk.naver.com/service/v2/videos/{no}", headers=UA), timeout=20).read())["content"]
    if not c.get("inKey") and c.get("liveRewindPlaybackJson"):
        from urllib.parse import urljoin
        m = json.loads(c["liveRewindPlaybackJson"])["media"][0]["path"]
        txt = urllib.request.urlopen(urllib.request.Request(m, headers=UA), timeout=20).read().decode()
        out = []
        for h, u in re.findall(r"RESOLUTION=\d+x(\d+)[^\n]*\n([^\n]+)", txt):
            out.append((int(h), urljoin(m, u.strip())))
        return sorted(out)
    mpd = urllib.request.urlopen(urllib.request.Request(
        f"https://apis.naver.com/neonplayer/vodplay/v2/playback/{c['videoId']}?key={c['inKey']}",
        headers={**UA, "Accept": "application/dash+xml"}), timeout=20).read().decode()
    out = []
    for m in re.finditer(r'<Representation id="PD_[^"]*"[^>]*?height="(\d+)"[^>]*>(.*?)</Representation>', mpd, re.S):
        u = re.search(r"<BaseURL>([^<]+)</BaseURL>", m.group(2))
        if u:
            out.append((int(m.group(1)), u.group(1).replace("&amp;", "&")))
    return sorted(out)


def cut(no, s, e, out, height=360, copy=False):
    r = renditions(no)
    url = (r[-1] if copy else next((x for x in r if x[0] >= height), r[-1]))[1]
    vf = [] if copy else ["-vf", f"scale=-2:{height},fps=30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "32", "-c:a", "aac", "-b:a", "96k"]
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{s:.2f}", "-i", url, "-t", f"{e - s:.2f}"] + (["-c", "copy"] if copy else vf) + ["-movflags", "+faststart", out]
    subprocess.run(cmd, check=True)


if __name__ == "__main__":
    a = sys.argv
    cut(a[1], float(a[2]), float(a[3]), a[4], int(a[a.index("--height") + 1]) if "--height" in a else 360, "--copy" in a)


def hls_cut(no, s, e, out, height=144, audio_only=False):
    import os, tempfile, concurrent.futures as cf
    from urllib.parse import urljoin
    r = renditions(no)
    url = next((x for x in r if x[0] >= height), r[-1])[1]
    txt = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read().decode()
    init, segs, t = None, [], 0.0
    lines = txt.splitlines()
    for i, ln in enumerate(lines):
        if ln.startswith("#EXT-X-MAP:"):
            init = urljoin(url, re.search(r'URI="([^"]+)"', ln).group(1))
        elif ln.startswith("#EXTINF:"):
            d = float(ln[8:].split(",")[0]); u = lines[i + 1].strip()
            if t + d > s and t < e:
                segs.append((t, urljoin(url, u)))
            t += d
    if not segs:
        raise RuntimeError("no segments")
    td = tempfile.mkdtemp()
    def get(a):
        k, u = a
        for _ in range(4):
            try:
                b = urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=30).read()
                open(os.path.join(td, f"{k:06d}"), "wb").write(b); return
            except Exception:
                pass
        raise RuntimeError("segment failed")
    jobs = list(enumerate([u for _, u in segs]))
    with cf.ThreadPoolExecutor(16) as ex:
        list(ex.map(get, jobs))
    raw = os.path.join(td, "all.mp4")
    with open(raw, "wb") as f:
        if init:
            f.write(urllib.request.urlopen(urllib.request.Request(init, headers=UA), timeout=30).read())
        for k, _ in jobs:
            f.write(open(os.path.join(td, f"{k:06d}"), "rb").read())
    off = s - segs[0][0]
    if audio_only:
        cmd = ["ffmpeg", "-y", "-v", "error", "-ss", f"{max(0, off):.3f}", "-i", raw, "-t", f"{e - s:.3f}", "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", out]
    else:
        cmd = ["ffmpeg", "-y", "-v", "error", "-ss", f"{max(0, off):.3f}", "-i", raw, "-t", f"{e - s:.3f}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-c:a", "aac", "-b:a", "160k", out]
    subprocess.run(cmd, check=True)
    import shutil; shutil.rmtree(td, ignore_errors=True)
    return segs[0][0]
