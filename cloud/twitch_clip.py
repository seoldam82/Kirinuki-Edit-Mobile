import os, subprocess, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import twitch


def command(url, s, e, out, height=360, copy=False):
    enc = ["-c", "copy", "-bsf:a", "aac_adtstoasc"] if copy else ["-vf", f"scale=-2:{height},fps=30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "32", "-c:a", "aac", "-b:a", "96k"]
    return ["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{s:.2f}", "-i", url, "-t", f"{e - s:.2f}"] + enc + ["-movflags", "+faststart", out]


def cut(no, s, e, out, height=360, copy=False):
    r = twitch.renditions(no)
    url = (r[-1] if copy else next((x for x in r if x[0] >= height), r[-1]))[1]
    subprocess.run(command(url, s, e, out, height, copy), check=True)


if __name__ == "__main__":
    a = sys.argv
    try:
        cut(a[1], float(a[2]), float(a[3]), a[4], int(a[a.index("--height") + 1]) if "--height" in a else 360, "--copy" in a)
    except (LookupError, PermissionError) as x:
        sys.exit(str(x))
