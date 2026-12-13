import cv2, json, csv, os, sys, subprocess, numpy as np
os.chdir(sys.argv[1])
_e = json.load(open("edit.json")); _root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_P = json.load(open(os.path.join(_root, "presets", _e["preset"], "preset.json")))
_L = _P["layout"]; ASPECT = _L["cropAspect"]; WIN_Y = _L["window"]["y"]; WIN_H = round(_L["window"]["w"] / ASPECT); CAP_Y = _L["captionY"]
C = cv2.CascadeClassifier(os.path.expanduser("~/models/animeface/lbpcascade_animeface.xml"))
cap = cv2.VideoCapture("src.mp4"); N = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)); FPS = cap.get(cv2.CAP_PROP_FPS); DUR = N / FPS
SW, SH = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
H = SH; W = round(H * ASPECT)
_ok, _f = cap.read(); _col = np.where(_f.mean((0, 2)) > 8)[0]; X0, X1 = int(_col[0]), int(_col[-1] + 1 - W)
if not os.path.exists("faces_all.json"):
    F = []; t = 0.0
    while t < DUR - 0.05:
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000); ok, f = cap.read()
        if not ok: break
        g = cv2.equalizeHist(cv2.cvtColor(cv2.resize(f, None, fx=0.5, fy=0.5), cv2.COLOR_BGR2GRAY))
        fs = C.detectMultiScale(g, 1.08, 3, minSize=(90, 90))
        F.append([round(t, 2)] + ([int(v * 2) for v in max(fs, key=lambda r: r[2] * r[3])] if len(fs) else [None] * 4))
        t += 0.1
    json.dump(F, open("faces_all.json", "w"))
F = json.load(open("faces_all.json"))
ts = np.array([o[0] for o in F]); ok = np.array([o[1] is not None for o in F])
cx = np.interp(ts, ts[ok], [o[1] + o[3] / 2 for o in F if o[1] is not None])
chin = np.interp(ts, ts[ok], [o[2] + 0.78 * o[4] for o in F if o[1] is not None])
cxm = np.array([np.median(cx[max(0, i - 2):i + 3]) for i in range(len(cx))])
cam = []; c = cxm[0]; c2 = c
for v in cxm:
    d = v - c
    if abs(d) > 35: c += 0.35 * (d - np.sign(d) * 35)
    step = float(np.clip(0.5 * (c - c2), -70, 70)); c2 += step
    cam.append(float(np.clip(c2 - W / 2, X0, X1)))
cam = np.array(cam)
keys = []; prev = None
for t, x in zip(ts, cam):
    x = round(float(x), 1)
    if prev is None: keys.append({"t": float(t), "x": x, "y": 0, "h": H})
    elif abs(x - prev[1]) > 0.5:
        if keys[-1]["t"] < prev[0] - 1e-6: keys.append({"t": float(prev[0]), "x": prev[1], "y": 0, "h": H, "in": "linear"})
        keys.append({"t": float(t), "x": x, "y": 0, "h": H, "in": "linear"})
    prev = (float(t), x if prev is None or abs(x - prev[1]) > 0.5 else prev[1])
e = json.load(open("edit.json")); e["camera"] = {"keys": keys}; e["crop"] = {"x": int(np.median(cam)), "y": 0, "w": W, "h": H}
json.dump(e, open("edit.json", "w"), ensure_ascii=False, indent=1)
print(len(keys), "camera keys; x range", cam.min().round(), cam.max().round())
INK = {"line": 48, "react": 60, "cute": 52, "cutePink": 52, "narr": 50, "sound": 40}
rows = list(csv.DictReader(open("captions.csv", encoding="utf-8")))
FREE = {"note", "laugh", "credit"}
need = []
for r in rows:
    if r["kind"] in FREE: r["tf"] = ""; continue
    m = (ts >= float(r["start"]) - 0.05) & (ts <= float(r["end"]))
    low = WIN_Y + chin[m].max() * WIN_H / H if m.any() else 0
    need.append(int(max(0, low + 12 - (CAP_Y - INK.get(r["kind"], 50)))))
room = WIN_Y + WIN_H - 8 - (CAP_Y + max(INK.values()))
dy = int(min(110, room, max(need or [0])))
for r in rows:
    if r["kind"] not in FREE: r["tf"] = f"0 {dy} 1 0" if dy else ""
moved = len(need) if dy else 0
print("common shift", dy, "px (largest need", max(need or [0]), ", room", room, ")")
with open("captions.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=["start", "end", "speaker", "text", "kind", "tf"]); w.writeheader(); w.writerows(rows)
print(moved, "of", len(rows), "lines moved down")
if "--phone" in sys.argv:
    os.makedirs("phone", exist_ok=True)
    def write(out, width, crf, ab):
        hh = round(H * width / W / 2) * 2
        p = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{width}x{hh}", "-r", "30",
                              "-i", "-", "-i", "src.mp4", "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-crf", str(crf), "-preset", "veryfast",
                              "-g", "30", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", ab, "-shortest", "-movflags", "+faststart", out], stdin=subprocess.PIPE)
        cp = cv2.VideoCapture("src.mp4"); k = 0
        while True:
            t = k / 30; cp.set(cv2.CAP_PROP_POS_MSEC, t * 1000) if False else None
            okf, fr = cp.read()
            if not okf: break
            ft = cp.get(cv2.CAP_PROP_POS_MSEC) / 1000
            if ft + 1e-3 < k / 30: continue
            x = float(np.interp(ft, ts, cam)); xi = int(x)
            crop = fr[:, xi:xi + W + 1]
            M = np.float32([[1, 0, -(x - xi)], [0, 1, 0]])
            crop = cv2.warpAffine(crop, M, (W, H))
            p.stdin.write(cv2.resize(crop, (width, hh), interpolation=cv2.INTER_AREA).tobytes()); k += 1
        p.stdin.close(); p.wait(); print("wrote", out, k, "frames")
    write("phone/proxy.mp4", 540, 31, "80k"); write("phone/render_src.mp4", 1080, 26, "128k")
