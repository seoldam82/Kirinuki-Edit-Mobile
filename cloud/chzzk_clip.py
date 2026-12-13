import json, re, subprocess, sys, urllib.request

UA = {"User-Agent": "Mozilla/5.0"}


def renditions(no):
    c = json.loads(urllib.request.urlopen(urllib.request.Request(f"https://api.chzzk.naver.com/service/v2/videos/{no}", headers=UA), timeout=20).read())["content"]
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
