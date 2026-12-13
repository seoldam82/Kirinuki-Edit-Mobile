import cv2, json, os, subprocess, sys, numpy as np

ep, t, out = sys.argv[1], float(sys.argv[2]), sys.argv[3]
arg = lambda k, n=1, d=None: (sys.argv[sys.argv.index(k) + 1: sys.argv.index(k) + 1 + n] if k in sys.argv else d)
E = json.load(open(os.path.join(ep, "edit.json")))
c = arg("--crop", 4)
x, y, w, h = map(int, c) if c else (E["crop"]["x"], E["crop"]["y"], E["crop"]["w"], E["crop"]["h"])
stroke = int(arg("--stroke", 1, ["12"])[0]); size = int(arg("--size", 1, ["1000"])[0])

png = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(t), "-i", os.path.join(ep, E.get("source", "src.mp4")), "-frames:v", "1",
                      "-vf", f"crop={w}:{h}:{x}:{y}", "-f", "image2pipe", "-vcodec", "png", "-"], capture_output=True, check=True).stdout
f = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_COLOR)
rgb = cv2.cvtColor(f, cv2.COLOR_BGR2RGB)

import onnxruntime as ort
sess = ort.InferenceSession(os.path.expanduser("~/.u2net/isnet-anime.onnx"), providers=["CPUExecutionProvider"])
im = cv2.resize(rgb, (1024, 1024)).astype(np.float32) / 255 - np.array([0.485, 0.456, 0.406], np.float32)
o = sess.run(None, {sess.get_inputs()[0].name: im.transpose(2, 0, 1)[None]})[0][0, 0]
if o.max() < 0.5: sys.exit("no character found in that frame")
o = (o - o.min()) / (o.max() - o.min() + 1e-9)
a = cv2.resize(o, (w, h))
m = (a > 0.5).astype(np.uint8)
n, lab, st, _ = cv2.connectedComponentsWithStats(m)
keep = 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA]))
m = (lab == keep).astype(np.uint8)
m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
alpha = np.clip(a * m * 1.4, 0, 1)

pad = stroke * 3
ys, xs = np.where(m > 0); bx0, bx1, by0, by1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
k = (size - 2 * pad) / max(bx1 - bx0, by1 - by0)
rgb_c = cv2.resize(f[by0:by1, bx0:bx1], None, fx=k, fy=k, interpolation=cv2.INTER_LANCZOS4)
al_c = cv2.resize(alpha[by0:by1, bx0:bx1].astype(np.float32), (rgb_c.shape[1], rgb_c.shape[0]))
H2, W2 = rgb_c.shape[0] + 2 * pad, rgb_c.shape[1] + 2 * pad
A = np.zeros((H2, W2), np.float32); A[pad:-pad, pad:-pad] = al_c
C = np.zeros((H2, W2, 3), np.uint8); C[pad:-pad, pad:-pad] = rgb_c
ring = cv2.dilate((A > 0.5).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * stroke + 1, 2 * stroke + 1)))
ring = cv2.GaussianBlur(ring.astype(np.float32), (3, 3), 0)
shadow = cv2.GaussianBlur(cv2.dilate((A > 0.5).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * stroke + 7, 2 * stroke + 7))).astype(np.float32), (0, 0), stroke / 2) * 0.35
outA = np.maximum(np.maximum(shadow, ring), A)
col = np.zeros((H2, W2, 3), np.float32)
col[:] = 0
wr = np.clip(ring / np.maximum(outA, 1e-6), 0, 1)[..., None]
col = col * (1 - wr) + 255 * wr
col = col * (1 - A[..., None]) + C.astype(np.float32) * A[..., None]
rgba = np.dstack([col.astype(np.uint8), (outA * 255).astype(np.uint8)])
cv2.imwrite(out, rgba)
print(f"sticker {W2}x{H2} -> {out}")
