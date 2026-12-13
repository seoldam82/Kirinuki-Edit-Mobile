import os, subprocess, sys
out, urls = sys.argv[1], sys.argv[2:]
os.makedirs(out, exist_ok=True)
start = 1 + sum(1 for f in os.listdir(out) if f.startswith("link") and f.endswith(".mp4"))
for k, u in enumerate(urls, start):
    dst = os.path.join(out, f"link{k}.mp4")
    r = subprocess.run(["yt-dlp", "-q", "--no-warnings", "--js-runtimes", "node", "--no-progress", "--no-mtime", "--no-write-info-json",
                        "--no-write-description", "--no-write-thumbnail", "--no-playlist",
                        "-f", "source/b" if "google.com" in u else "bv*[height<=1080]+ba/b[height<=1080]/b",
                        "--merge-output-format", "mp4", "-o", dst, u],
                       capture_output=True, text=True)
    print(f"link{k}.mp4 {os.path.getsize(dst) / 1e6:.1f} MB" if r.returncode == 0 and os.path.exists(dst) else f"link{k} failed")
