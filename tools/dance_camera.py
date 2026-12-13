# -*- coding: utf-8 -*-
import io, json, os, subprocess, sys
sys.setrecursionlimit(100000)
import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d, minimum_filter1d

FPS = 5
DFPS = 30
MW, MH = 480, 270
SIG = 0
EDGE_M = 0.01
V_X, A_X = 0.31, 1.1
V_Y, A_Y = 0.07, 0.3
V_ZO, A_ZO = 0.12, 0.6
TR_FC, TR_BETA, TR_DFC = 1.0, 3.0, 1.0
V_Z, A_Z = 0.035, 0.1
DZ_X = 0.025
DZ_Y = 0.02
TOL = 0.4
PUNCH_Z = 2.0
PUNCH_HEAD = 0.14
HMIN = 0.45

work = os.path.abspath(sys.argv[1])
E = json.load(io.open(os.path.join(work, "edit.json"), encoding="utf-8"))
SRC = E["source"] if os.path.isabs(E["source"]) else os.path.join(work, E["source"])
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
js = ("import {loadPreset} from 'file:///%s/shortsmith/lib/preset.mjs';"
      "const r=loadPreset(process.argv[1], process.argv[2]);process.stdout.write(JSON.stringify({w:r.preset.layout.window,c:r.preset.camera||{}}))") % ROOT.replace(os.sep, "/")
PR = json.loads(subprocess.run(["node", "--input-type=module", "-e", js, E["preset"], work], capture_output=True, text=True, check=True).stdout)
Wn, PCAM = PR["w"], PR["c"]
ASP = Wn["w"] / Wn["h"]
pr = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,duration",
                     "-of", "csv=p=0", SRC], capture_output=True, text=True).stdout.strip().split(",")
if pr[2] == "N/A":
    pr[2] = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", SRC],
                           capture_output=True, text=True).stdout.strip()
SW, SH, DUR = int(pr[0]), int(pr[1]), float(pr[2])
REG = (E.get("camera") or {}).get("region") or [0, 1]


def seg_region(f, infer, cv2):
    if REG == [0, 1]:
        return seg_frame(f, infer, cv2)
    a, b = int(REG[0] * f.shape[1]), int(REG[1] * f.shape[1])
    m = seg_frame(f, infer, cv2, (a, b))
    pad = int(0.03 * f.shape[1])
    if m[:, :max(0, a - pad)].sum() + m[:, b + pad:].sum() <= 0.15 * max(1, m.sum()):
        return m
    out = np.zeros(f.shape[:2], bool)
    out[:, a:b] = seg_frame(f[:, a:b].copy(), infer, cv2)
    return out


def keep_ranges():
    K = E.get("keep") or [[0, DUR]]
    out = []
    for k in K:
        if isinstance(k, dict):
            if k.get("gap") or k.get("source"):
                continue
            out.append((k["s"], k["e"]))
        else:
            out.append((k[0], k[1]))
    return out


def seg_frame(f, infer, cv2, band=None):
    H, W = f.shape[:2]
    im = cv2.resize(f, (1024, 1024)).astype(np.float32) / 255 - np.array([0.485, 0.456, 0.406], np.float32)
    o = infer(im.transpose(2, 0, 1)[None])
    if o.max() < 0.5:
        return np.zeros((H, W), bool)
    o = (o - o.min()) / (o.max() - o.min() + 1e-9)
    m = (cv2.resize(o, (W, H)) > 0.5).astype(np.uint8)
    n, lab, s_, cen = cv2.connectedComponentsWithStats(m)
    out = np.zeros((H, W), bool)
    if n > 1:
        if band is None:
            k = 1 + int(np.argmax(s_[1:, cv2.CC_STAT_AREA]))
        else:
            inb = np.bincount(lab[:, band[0]:band[1]].ravel(), minlength=n)
            k = 1 + int(np.argmax(inb[1:]))
            if inb[k] < 20:
                return out
        bx0, bx1 = s_[k, 0], s_[k, 0] + s_[k, 2]
        by0, by1, bh = s_[k, 1], s_[k, 1] + s_[k, 3], s_[k, 3]
        def near(j, pad):
            return (s_[j, 0] < bx1 + pad and s_[j, 0] + s_[j, 2] > bx0 - pad and
                    s_[j, 1] < by1 + pad and s_[j, 1] + s_[j, 3] > by0 - pad)
        A = s_[k, cv2.CC_STAT_AREA]
        other = lambda j: band is not None and s_[j, cv2.CC_STAT_AREA] > 0.3 * A and not band[0] <= cen[j, 0] < band[1]
        keep = [k] + [j for j in range(1, n) if j != k and s_[j, cv2.CC_STAT_AREA] > 0.01 * A and not other(j) and
                      (near(j, 0) if s_[j, cv2.CC_STAT_AREA] > 0.1 * A else near(j, 0.15 * bh))]
        out = np.isin(lab, keep)
    return out


def body_box(m):
    ys, xs = np.nonzero(m)
    if len(xs) < 20:
        return None
    return (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1, len(xs))


def same_body(p, q, gap):
    h = p[3] - p[1]
    d = abs((p[0] + p[2]) / 2 - (q[0] + q[2]) / 2) + abs((p[1] + p[3]) / 2 - (q[1] + q[3]) / 2)
    return d < h * (0.45 + 0.5 * gap) and 0.6 < q[4] / p[4] < 1.5


def check_masks(have, want, infer, W, H):
    import cv2
    fixed = bad = 0
    R = keep_ranges()
    for ri, (s, e) in enumerate(R):
        e2 = R[ri + 1][0] if ri + 1 < len(R) and R[ri + 1][0] <= e + 0.4 else e + 0.4
        prev, pt = None, None
        for t in [t for t in want if s - 1e-6 <= t < e2 - 1e-6 and t in have]:
            q = body_box(have[t])
            if q is None:
                continue
            if prev is None or same_body(prev, q, t - pt):
                prev, pt = q, t
                continue
            h = prev[3] - prev[1]
            cx = (prev[0] + prev[2]) / 2
            a, b = int(max(REG[0] * MW, cx - 0.75 * h) * W / MW), int(min(REG[1] * MW, cx + 0.75 * h) * W / MW)
            fr = subprocess.run(["ffmpeg", "-v", "error", "-ss", "%.3f" % t, "-i", SRC, "-frames:v", "1", "-vf", "scale=%d:%d" % (W, H),
                                 "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
            full = np.zeros((H, W), bool)
            if len(fr) == W * H * 3 and b - a > 16:
                full[:, a:b] = seg_frame(np.frombuffer(fr, np.uint8).reshape(H, W, 3)[:, a:b].copy(), infer, cv2)
            m = cv2.resize(full.astype(np.uint8), (MW, MH), interpolation=cv2.INTER_NEAREST).astype(bool)
            q = body_box(m)
            if q is not None and same_body(prev, q, t - pt):
                have[t] = m; prev, pt = q, t; fixed += 1
            else:
                have[t] = np.zeros((MH, MW), bool); bad += 1
    if fixed or bad:
        print("  윤곽: 몸이 아닌 것을 잡은 장 %d - 몸 둘레만 다시 잡음 %d, 비움 %d" % (fixed + bad, fixed, bad), flush=True)


def isnet_runner():
    model = os.path.expanduser("~/.u2net/isnet-anime.onnx")
    try:
        import openvino as ov
        core = ov.Core()
        dev = next(d for d in core.available_devices if d.startswith("GPU") and "dGPU" in core.get_property(d, "FULL_DEVICE_NAME"))
        core.set_property({"CACHE_DIR": os.path.expanduser("~/.cache/openvino")})
        cm = core.compile_model(model, dev)
        print("  윤곽: OpenVINO %s (%s)" % (dev, core.get_property(dev, "FULL_DEVICE_NAME")), flush=True)
        return lambda x: cm(x)[0][0, 0]
    except Exception as e:
        import onnxruntime as ort
        print("  윤곽: onnxruntime CPU (%s)" % (type(e).__name__,), flush=True)
        sess = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
        return lambda x: sess.run(None, {"img": x})[0][0, 0]


def masks_isnet():
    st = os.stat(SRC)
    key = json.dumps({"src": SRC.replace(os.sep, "/"), "size": st.st_size, "mtime": int(st.st_mtime), "fps": FPS, "w": MW, "v": 7, **({"region": REG, "rv": 2} if REG != [0, 1] else {})})
    cache = os.path.join(work, "char_masks.npz")
    have = {}
    if os.path.exists(cache):
        z = np.load(cache)
        norm = lambda k: {**json.loads(k), "src": os.path.basename(json.loads(k)["src"])}
        if norm(str(z["key"])) == norm(key):
            have = {round(float(t), 3): np.unpackbits(b)[:MW * MH].reshape(MH, MW).astype(bool) for t, b in zip(z["t"], z["m"])}
    want = sorted({round(round(t * FPS) / FPS, 3) for s, e in keep_ranges()
                   for t in np.arange(max(0, s - 0.4), min(DUR, e + 0.4), 1 / FPS)})
    todo = [t for t in want if t not in have]
    if todo:
        import cv2
        infer = isnet_runner()
        W, H = 1024, int(round(1024 * SH / SW))
        groups, g = [], [todo[0]]
        for t in todo[1:]:
            if t - g[-1] > 1.5 / FPS:
                groups.append(g); g = [t]
            else:
                g.append(t)
        groups.append(g)
        done = 0
        seg = lambda f: cv2.resize(seg_region(f, infer, cv2).astype(np.uint8), (MW, MH), interpolation=cv2.INTER_NEAREST).astype(bool)
        for g in groups:
            p = subprocess.Popen(["ffmpeg", "-v", "error", "-ss", "%.3f" % g[0], "-i", SRC, "-t", "%.3f" % (g[-1] - g[0] + 0.5 / FPS),
                                  "-vf", "fps=%d:round=up,scale=%d:%d" % (FPS, W, H), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
            for t in g:
                b = p.stdout.read(W * H * 3)
                if len(b) < W * H * 3:
                    break
                have[t] = seg(np.frombuffer(b, np.uint8).reshape(H, W, 3))
                done += 1
                if done % 50 == 0:
                    print("  윤곽 %d/%d" % (done, len(todo)), flush=True)
            p.kill()
        check_masks(have, want, infer, W, H)
        ts = sorted(have)
        np.savez_compressed(cache, key=key, t=np.array(ts), m=np.array([np.packbits(have[t].ravel()) for t in ts]))
    return {t: have[t] for t in want if t in have}


def stats(pts):
    if len(pts) < 20:
        return [np.nan] * 7
    sx, sy = SW / MW, SH / MH
    k = max(3, int(0.0005 * len(pts)))
    xs = np.partition(pts[:, 0], (k, len(pts) - 1 - k))
    x0, x1 = xs[k], xs[len(pts) - 1 - k]
    y0, y1 = np.percentile(pts[:, 1], [0.5, 99.5])
    cx, bh = pts[:, 0].mean(), y1 - y0
    band = pts[np.abs(pts[:, 0] - cx) < 0.08 * bh]
    hy = np.percentile(band[:, 1], 0.5) if len(band) >= 10 else y0
    up = pts[pts[:, 1] < hy + 0.35 * bh]
    ux = up[:, 0].mean() if len(up) >= 10 else cx
    return [x0 * sx, y0 * sy, x1 * sx, y1 * sy, cx * sx, hy * sy, ux * sx]


from concurrent.futures import ThreadPoolExecutor
POOL = ThreadPoolExecutor(8)


IGN = (E.get("camera") or {}).get("ignore") or []


def gray_at(t):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", "%.3f" % t, "-i", SRC, "-frames:v", "1", "-vf",
                          "scale=%d:%d,format=gray" % (MW, MH), "-f", "rawvideo", "-"], capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(MH, MW).astype(np.int16)


def static_mask():
    out = []
    for g in IGN:
        x0_, y0_, x1_, y1_ = g["box"]
        r = np.zeros((MH, MW), bool)
        r[int(y0_ * MH / SH):int(np.ceil(y1_ * MH / SH)), int(x0_ * MW / SW):int(np.ceil(x1_ * MW / SW))] = True
        out.append((r, gray_at(g["plate"]), g.get("tol", 14)))
    return out


def dense():
    import cv2
    M = masks_isnet()
    if IGN:
        PL = static_mask()
    mt = np.array(sorted(M))
    T, V = [], []
    R = keep_ranges()
    for ri, (s, e) in enumerate(R):
        a0 = max(0.0, round(round((s - 0.2) * FPS) / FPS, 3))
        if ri and R[ri - 1][1] >= s - 1e-6:
            a0 = s
        dur = min(DUR, e + 0.4) - a0
        raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", "%.3f" % a0, "-i", SRC, "-t", "%.3f" % dur, "-vf",
                              "fps=%d,scale=%d:%d,format=gray" % (DFPS, MW, MH), "-f", "rawvideo", "-"], capture_output=True).stdout
        F = np.frombuffer(raw, np.uint8).reshape(-1, MH, MW)
        ft = a0 + np.arange(len(F)) / DFPS
        flow = lambda ij: cv2.calcOpticalFlowFarneback(F[ij[0]], F[ij[1]], None, 0.5, 3, 21, 3, 5, 1.1, 0)
        anchors = [(int(round((t - a0) * DFPS)), t) for t in mt if a0 - 1e-6 <= t <= ft[-1] + 1e-6 and M[t].any()
                   and int(round((t - a0) * DFPS)) < len(F)]
        vals = np.full((len(F), 7), np.nan)
        if IGN:
            for ia, ta in anchors:
                for r, plate, tol in PL:
                    M[ta] = M[ta] & ~(r & (np.abs(F[ia].astype(np.int16) - plate) < tol))
        for ia, ta in anchors:
            vals[ia] = stats(np.argwhere(M[ta])[:, ::-1].astype(np.float32))
        for (ia, ta), (ib, tb) in zip(anchors, anchors[1:]):
            if ib - ia < 2:
                continue
            fw = {}
            need = [(i, i + 1) for i in range(ia, ib - 1)] + [(i, i - 1) for i in range(ib, ia + 1, -1)]
            FL = dict(zip(need, POOL.map(flow, need)))
            p = np.argwhere(M[ta])[::3, ::-1].astype(np.float32)
            for i in range(ia, ib - 1):
                fl = FL[(i, i + 1)]
                q = np.clip(p.round().astype(int), 0, [MW - 1, MH - 1])
                p = p + fl[q[:, 1], q[:, 0]]
                fw[i + 1] = stats(p)
            p = np.argwhere(M[tb])[::3, ::-1].astype(np.float32)
            for i in range(ib, ia + 1, -1):
                fl = FL[(i, i - 1)]
                q = np.clip(p.round().astype(int), 0, [MW - 1, MH - 1])
                p = p + fl[q[:, 1], q[:, 0]]
                u = (i - 1 - ia) / (ib - ia)
                vals[i - 1] = (1 - u) * np.array(fw[i - 1]) + u * np.array(stats(p))
        ix = np.arange(len(F))
        for c in range(vals.shape[1]):
            ok = ~np.isnan(vals[:, c])
            if ok.any():
                vals[:, c] = np.interp(ix, ix[ok], vals[ok, c])
        nxt = R[ri + 1][0] if ri + 1 < len(R) and R[ri + 1][0] <= e + 1e-6 else None
        keep = (ft >= s - 1e-6) & ((ft < nxt - 1e-6) if nxt is not None else (ft <= e + 1e-6))
        T.extend(ft[keep]); V.extend(vals[keep])
    T, V = np.array(T), np.array(V)
    for c in range(V.shape[1]):
        ok = ~np.isnan(V[:, c])
        V[:, c] = np.interp(T, T[ok], V[ok, c])
    return T, V


def dense_cached():
    cache = os.path.join(work, "dense.npz")
    key = json.dumps([list(r) for r in keep_ranges()] + ([IGN] if IGN else []))
    masks = os.path.join(work, "char_masks.npz")
    if os.path.exists(cache) and os.path.exists(masks) and os.path.getmtime(cache) >= os.path.getmtime(masks):
        z = np.load(cache)
        if json.dumps(json.loads(str(z["key"]))) == key and "--fresh" not in sys.argv:
            return z["T"], z["B"]
    T, V = dense()
    np.savez_compressed(cache, key=key, T=T, B=V)
    return T, V


T, B = dense_cached()
x0, y0, x1, y1, mcx = B[:, :5].T

cam = E.get("camera") or {}
punch = cam.get("punch") or []
sg = lambda a, sec: gaussian_filter1d(a, sec * DFPS) if sec > 0 else a
KSTART = {int(np.searchsorted(T, s0 - 1e-6)): s0 for s0, _ in keep_ranges()[1:]}
KSTART = {i: s0 for i, s0 in KSTART.items() if 0 < i < len(T)}
RESET = set(KSTART)
SEGSTART = np.maximum.accumulate(np.where(np.isin(np.arange(len(T)), list(RESET | {0})), np.arange(len(T)), 0))
X0, Y0, X1, Y1, MC = (sg(v, SIG) for v in (x0, y0, x1, y1, mcx))


FILL0 = 0.82
FILL_HI = 0.97
WIDE_HOLD = 2.0
HEAD_KEEP = 0.045
FOOT_KEEP = 0.02
KNEE = 0.04
V_FC, V_BETA = 1.0, 1.5
CUT_M = 0.005
A_XS = 3.0
DZ_C = 0.01


def dead(target, band, reset=()):
    out, c = np.empty(len(target)), float(target[0])
    for i, tg in enumerate(target):
        if i in reset:
            c = float(tg)
        c = min(max(c, tg - band[i]), tg + band[i])
        out[i] = c
    return out


def follow(target, vmax, amax, scale, reset=(), snap=True):
    vmax, amax = np.broadcast_to(vmax, target.shape), np.broadcast_to(amax, target.shape)
    """target 을 따라간다. 속도 vmax · 가속 amax (scale 곱) 안이면 같은 프레임에 딱 맞고, 넘치면 그만큼만 천천히.
    멈출 거리를 봐서 넘어가지 않게 줄인다. 앞 프레임 값만 쓴다 (미리 움직이지 않는다)"""
    dt = 1.0 / DFPS
    c, v, out = float(target[0]), 0.0, np.empty(len(target))
    for i, tg in enumerate(target):
        if i in reset:
            c, v = float(tg), 0.0
        vm, am = vmax[i] * scale[i], amax[i] * scale[i]
        e = tg - c
        vd = np.sign(e) * min(vm, np.sqrt(2 * am * abs(e)), abs(e) / dt)
        v += np.clip(vd - v, -am * dt, am * dt)
        c2 = c + v * dt
        if snap and (c2 - tg) * (c - tg) < 0:
            c2, v = float(tg), 0.0
        c = c2
        out[i] = c
    return out


def zoom_follow(target, reset=()):
    dt = 1.0 / DFPS
    c, v, out = float(target[0]), 0.0, np.empty(len(target))
    for i, tg in enumerate(target):
        if i in reset:
            c, v = float(tg), 0.0
        vm, am = (V_ZO, A_ZO) if tg > c else (V_Z, A_Z)
        vm, am = vm * c, am * c
        e = tg - c
        vd = np.sign(e) * min(vm, np.sqrt(2 * am * abs(e)), abs(e) / dt)
        v += np.clip(vd - v, -am * dt, am * dt)
        c2 = c + v * dt
        if (c2 - tg) * (c - tg) < 0:
            c2, v = float(tg), 0.0
        c = c2
        out[i] = c
    return out


def track(target, scale, reset=(), fc=None, beta=None):
    dt = 1.0 / DFPS
    a_of = lambda fc: 1.0 / (1.0 + 1.0 / (2 * np.pi * fc * dt))
    c, d, out = float(target[0]), 0.0, np.empty(len(target))
    for i, tg in enumerate(target):
        if i in reset:
            c, d = float(tg), 0.0
        d += a_of(TR_DFC) * ((tg - c) / dt - d)
        c += a_of((TR_FC if fc is None else fc) + (TR_BETA if beta is None else beta) * abs(d) / scale[i]) * (tg - c)
        out[i] = c
    return out


full = y1 - B[:, 5]
segs = sorted(RESET | {0}) + [len(T)]
H0, C0 = np.empty(len(T)), np.empty(len(T))
for a, b in zip(segs, segs[1:]):
    f = full[a:b]
    lim = max(np.percentile(f, 98) / FILL_HI, np.percentile(x1[a:b] - x0[a:b], 90) / (ASP * 0.96))
    h0 = np.clip(max(np.median(f) / FILL0, lim), HMIN * SH, SH)
    c0 = np.median((B[a:b, 5] + y1[a:b]) / 2)
    mf, top_b, bot_b = (1 - FILL0) / 2, c0 - np.median(f) / 2, c0 + np.median(f) / 2
    if c0 + h0 / 2 > SH:
        h0 = np.clip(max((SH - top_b) / (1 - mf), lim), HMIN * SH, SH); c0 = SH - h0 / 2
    elif c0 - h0 / 2 < 0:
        h0 = np.clip(max(bot_b / (1 - mf), lim), HMIN * SH, SH); c0 = h0 / 2
    H0[a:b], C0[a:b] = h0, c0
need = np.maximum(full / (1 - 2 * FOOT_KEEP), (x1 - x0) / (ASP * (1 - 2 * EDGE_M)))
hold = np.array([need[max(int(SEGSTART[i]), i - int(WIDE_HOLD * DFPS)):i + 1].max() for i in range(len(T))])
H = np.clip(zoom_follow(np.maximum(H0, hold), RESET), HMIN * SH, SH)
Wd = H * ASP
lo, hi = x1 - Wd / 2 + 2 * EDGE_M * Wd, x0 + Wd / 2 - 2 * EDGE_M * Wd
CX = track(np.where(lo <= hi, np.clip(dead(mcx, DZ_C * H, RESET), lo, hi), (lo + hi) / 2), H, RESET)
CX = np.clip(follow(CX, 1.0, A_XS, H, RESET, snap=False), Wd / 2, SW - Wd / 2)
def knee(p, w):
    return np.where(p <= -w, 0.0, np.where(p >= w, p, (p + w) ** 2 / (4 * w)))


home = C0 - H / 2
TOP = home - knee(home - (y0 - HEAD_KEEP * H), KNEE * H)
TOP = TOP + knee((y1 + FOOT_KEEP * H - H) - TOP, KNEE * H)
TOP = track(TOP, H, RESET, V_FC, V_BETA)
TOP = np.minimum(TOP, B[:, 5] - CUT_M * H)
TOP = np.maximum(TOP, y1 + CUT_M * H - H)
TOP = np.clip(TOP, 0, SH - H)
X = CX - Wd / 2
BASE = float(np.median(H0))

M_FILL, M_HARD, M_WIN, M_Q, M_SMOOTH = 0.82, 0.90, 3.0, 85, 0.7
M_MOVE_V, M_MOVE_SEC, M_EDGE = 0.25, 0.5, 0.02


def seg_apply(f, *a):
    out = np.empty(len(T))
    for s0, s1 in zip(segs, segs[1:]):
        out[s0:s1] = f(s0, s1, *a)
    return out


def plan_margin():
    bw, bh = x1 - x0, y1 - y0
    need = np.maximum(bh, bw / ASP)
    w = int(M_WIN * DFPS)
    def soft(a, b):
        tg = need[a:b] / M_FILL
        q = np.array([np.percentile(tg[max(0, i - w):i + w + 1], M_Q) for i in range(b - a)])
        cx, cy = (x0[a:b] + x1[a:b]) / 2, (y0[a:b] + y1[a:b]) / 2
        v = np.hypot(np.gradient(sg(cx, 0.25)), np.gradient(sg(cy, 0.25))) * DFPS / np.maximum(q, 1)
        mv = v > M_MOVE_V
        i = 0
        while i < len(mv):
            if not mv[i]:
                i += 1; continue
            j = i
            while j < len(mv) and mv[j]:
                j += 1
            if j - i >= M_MOVE_SEC * DFPS:
                lo_, hi_ = max(0, i - w), min(len(q), j + w)
                q[lo_:hi_] = q[lo_:hi_].max()
            i = j
        return sg(q, M_SMOOTH)
    h = seg_apply(soft)
    hard = seg_apply(lambda a, b: sg(maximum_filter1d(need[a:b] / M_HARD, int(0.8 * DFPS)), 0.2))
    h = np.clip(np.maximum(h, hard), HMIN * SH, SH)
    wd = h * ASP
    cx = seg_apply(lambda a, b: track(dead((x0[a:b] + x1[a:b]) / 2, DZ_C * h[a:b]), h[a:b]))
    lo_, hi_ = x1 - wd / 2 + M_EDGE * wd, x0 + wd / 2 - M_EDGE * wd
    cx = np.where(lo_ <= hi_, np.clip(cx, lo_, hi_), (lo_ + hi_) / 2)
    cx = np.clip(cx, wd / 2, SW - wd / 2)
    cy = seg_apply(lambda a, b: track(dead((y0[a:b] + y1[a:b]) / 2, DZ_C * h[a:b]), h[a:b], (), V_FC, V_BETA))
    top = cy - h / 2
    top = np.minimum(top, y0 - M_EDGE * h)
    top = np.maximum(top, y1 + M_EDGE * h - h)
    return cx - wd / 2, np.clip(top, 0, SH - h), h


CUT, DYN = np.zeros(len(T), bool), None
if PCAM.get("mode") == "dynamic":
    import dance_beats
    X, TOP, H, CUT, DYN = dance_beats.plan(T, B, (X, TOP, H), dict(
        SW=SW, SH=SH, ASP=ASP, DFPS=DFPS, follow=follow, dead=dead, src=SRC, work=work,
        DZ_X=DZ_X, DZ_Y=DZ_Y, V_X=V_X, A_X=A_X, V_Y=V_Y, A_Y=A_Y))
if PCAM.get("mode") == "flow":
    import dance_beats
    X, TOP, H, CUT, DYN = dance_beats.plan_flow(T, B, (X, TOP, H), dict(SW=SW, SH=SH, ASP=ASP, DFPS=DFPS, track=track, dead=dead, follow=follow, A_XS=A_XS, src=SRC, REG=REG))
if PCAM.get("mode") == "margin":
    X, TOP, H = plan_margin()
CUT[sorted(RESET)] = True

def simplify(i, j, out):
    if j <= i + 1:
        return
    u = (T[i + 1:j] - T[i]) / (T[j] - T[i])
    err = np.max(np.abs(np.stack([X[i + 1:j] - (X[i] + (X[j] - X[i]) * u), TOP[i + 1:j] - (TOP[i] + (TOP[j] - TOP[i]) * u),
                                  H[i + 1:j] - (H[i] + (H[j] - H[i]) * u)])), axis=0)
    k = i + 1 + int(np.argmax(err))
    if err[k - i - 1] > TOL:
        simplify(i, k, out); out.append(k); simplify(k, j, out)

box = lambda i: {"x": round(float(X[i]), 1), "y": round(float(TOP[i]), 1), "h": round(float(H[i]), 1)}
keys = []
segs = [0] + [i for i in range(1, len(T)) if CUT[i]] + [len(T)]
for a, b in zip(segs, segs[1:]):
    idx = [a]
    simplify(a, b - 1, idx)
    idx = sorted(set(idx + [b - 1]))
    t0 = KSTART.get(a, float(T[idx[0]]))
    keys += [dict(t=round(t0, 3), **box(idx[0]))] + [dict(t=round(float(T[i]), 3), **box(i), **{"in": "linear"}) for i in idx[1:]]

for p in punch:
    s, e, z = p["s"], p["e"], p.get("z", PUNCH_Z)
    m = (T >= s) & (T < e)
    i1 = min(len(T) - 1, int(np.searchsorted(T, e)))
    h = max(HMIN * SH, H[i1] / z)
    w = h * ASP
    pc = {"x": round(float(np.clip(np.median(mcx[m]) - w / 2, 0, SW - w)), 1),
          "y": round(float(np.clip(np.min(y0[m]) - PUNCH_HEAD * h, 0, SH - h)), 1), "h": round(float(h), 1)}
    keys = [k for k in keys if not (s - 1e-6 <= k["t"] <= e + 1e-6)]
    keys.append(dict(t=round(s, 3), **pc))
    keys.append(dict(t=round(e, 3), **box(i1)))
    keys.sort(key=lambda k: k["t"])

def cam_at(t):
    k0 = [k for k in keys if k["t"] <= t + 1e-6]
    a = k0[-1] if k0 else keys[0]
    nx = [k for k in keys if k["t"] > t + 1e-6]
    if nx and nx[0].get("in") == "linear":
        b = nx[0]; u = (t - a["t"]) / (b["t"] - a["t"])
        return {c: a[c] + (b[c] - a[c]) * u for c in ("x", "y", "h")}
    return a


clip = []
for t, b in zip(T, B):
    if not any(s <= t <= e for s, e in keep_ranges()) or any(p["s"] <= t < p["e"] for p in punch) or             (DYN is not None and DYN["kind"][int(np.argmin(abs(T - t)))] != "base"):
        continue
    k = cam_at(t)
    w = k["h"] * ASP
    over = max(k["x"] - b[0], b[2] - k["x"] - w, k["y"] - b[1], b[3] - k["y"] - k["h"])
    if over > 0.01 * k["h"]:
        clip.append((t, over / k["h"]))

cam["keys"] = keys
cam["basis"] = ("tools/dance_camera.py margin (pose box fill %.2f, %.0fs each side q%d, smooth %.1fs, hard fill %.2f, zoom held around one-way moves)" % (M_FILL, M_WIN, M_Q, M_SMOOTH, M_HARD)) if PCAM.get("mode") == "margin" else "tools/dance_camera.py (isnet-anime %dfps + 광학 흐름 %dfps, 구간 고정 배율 FILL0 %.2f, 위 여백 %.3f)" % (FPS, DFPS, FILL0, HEAD_KEEP)
E["camera"] = cam
io.open(os.path.join(work, "edit.json"), "w", encoding="utf-8").write(json.dumps(E, ensure_ascii=False, indent=2) + "\n")
hs = [k["h"] for k in keys]
tot = sum(e - s for s, e in keep_ranges())
sp = np.abs(np.diff(CX)) * DFPS / H[1:]
print("카메라: 트래킹 키 %d (%.1f초) · 확대 %d · 배율 h %d-%d (가운데값 %d, 원본 %d) · 가로 속도 가운데값 %.3f / 95%% %.3f h/초"
      % (len(keys), tot, len(punch), min(hs), max(hs), BASE, SH, np.median(sp), np.percentile(sp, 95)))
if DYN is not None and DYN.get("flow"):
    print("흐름: %.1f BPM · 마디 %d · 배율 h %d (허벅지 위) - %d (넓음) · 배율이 움직이는 시간 %.0f%% · 샷 시간 " % (DYN["bpm"], DYN["bars"], DYN["h"][0], DYN["h"][1], DYN["moving"] * 100)
          + " · ".join("%s %.0f%%" % (k, v * 100) for k, v in DYN["shots"].items()))
elif DYN is not None:
    print("비트: %.1f BPM · 박 %d · 마디 %d · 센스 %.0f%% (덩이 %d) · 순간 확대 %d번 · 컷 %d" % (DYN["bpm"], DYN["beats"], DYN["bars"],
          DYN["sense"] * 100, DYN["runs"], len(DYN["pulses"]), int(CUT.sum())))
    print("  손이 움직이는 시간 %.0f%%" % (DYN["hand_dyn"] * 100))
    print("  샷 시간: " + " · ".join("%s %.0f%%" % (k, v * 100) for k, v in DYN["shots"].items()))
print("몸이 잘리는 순간 (1%% 넘게): %d%s" % (len(clip), "" if not clip else "  " + ", ".join("%.1f초 %.0f%%" % (t, o * 100) for t, o in clip[:12])))

if "--sheet" in sys.argv:
    import cv2
    shots = []
    for t in np.arange(keep_ranges()[0][0], keep_ranges()[-1][1], 2.0):
        fr = subprocess.run(["ffmpeg", "-v", "error", "-ss", "%.2f" % t, "-i", SRC, "-frames:v", "1", "-vf", "scale=640:-2",
                             "-f", "rawvideo", "-pix_fmt", "bgr24", "-"], capture_output=True).stdout
        h6 = len(fr) // (640 * 3)
        im = np.frombuffer(fr, np.uint8).reshape(h6, 640, 3).copy()
        k, sc = cam_at(t), 640 / SW
        cv2.rectangle(im, (int(k["x"] * sc), int(k["y"] * sc)), (int((k["x"] + k["h"] * ASP) * sc), int((k["y"] + k["h"]) * sc)), (0, 255, 255), 2)
        i = int(np.argmin(abs(T - t)))
        cv2.rectangle(im, (int(B[i, 0] * sc), int(B[i, 1] * sc)), (int(B[i, 2] * sc), int(B[i, 3] * sc)), (255, 0, 255), 1)
        cv2.putText(im, "%.0f" % t, (6, 22), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
        shots.append(im)
    while len(shots) % 4:
        shots.append(np.zeros_like(shots[0]))
    sheet = np.vstack([np.hstack(shots[r:r + 4]) for r in range(0, len(shots), 4)])
    ok, buf = cv2.imencode(".jpg", sheet, [cv2.IMWRITE_JPEG_QUALITY, 80])
    buf.tofile(os.path.join(work, "camera_sheet.jpg"))
    print("camera_sheet.jpg")
