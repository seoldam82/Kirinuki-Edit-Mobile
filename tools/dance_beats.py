# -*- coding: utf-8 -*-
import subprocess
import numpy as np
from numpy.lib.stride_tricks import sliding_window_view
from scipy.ndimage import gaussian_filter1d

SENSE = 0.7
FRACS = (0.40, 0.50, 0.65, 0.80)
HMIN_CU = 0.24
MAX_RUN = 3
CU_HEAD = 0.04
POSE_FPS = 5
LM_HAND = (15, 16, 19, 20)
HAND_V = 1.0
HAND_PAD = 0.04
HEAD_W = 0.07
FIT_SHARE = 0.7
SIDE_CU = 0.04
PULL_B = 2
PULSE_Z = 0.12
PULSE_UP, PULSE_DOWN = 0.067, 0.30
FIT_X, FIT_Y = 0.8, 0.3
HOLD_IN = 0.15


def poses(src, t0, t1, boxfn, cache):
    import os, json
    st = os.stat(src)
    key = json.dumps([src.replace(os.sep, "/"), st.st_size, int(st.st_mtime), round(t0, 3), round(t1, 3), POSE_FPS, 2])
    if os.path.exists(cache):
        z = np.load(cache)
        if str(z["key"]) == key:
            return z["t"], z["p"]
    import mediapipe as mp
    from mediapipe.tasks.python import vision, BaseOptions
    W, H = map(int, subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                                    "-of", "csv=p=0", src], capture_output=True, text=True).stdout.strip().split(","))
    lm = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=os.path.expanduser("~/.cache/mediapipe/pose_landmarker_full.task")),
        running_mode=vision.RunningMode.IMAGE))
    pr = subprocess.Popen(["ffmpeg", "-v", "error", "-ss", "%.3f" % t0, "-i", src, "-t", "%.3f" % (t1 - t0), "-vf", "fps=%d:round=up" % POSE_FPS,
                           "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    ts, P = [], []
    while True:
        b = pr.stdout.read(W * H * 3)
        if len(b) < W * H * 3:
            break
        im = np.frombuffer(b, np.uint8).reshape(H, W, 3)
        t = t0 + len(ts) / POSE_FPS
        bx0, by0, bx1, by1 = boxfn(t)
        pad = 0.15 * (by1 - by0)
        cx0, cy0, cx1, cy1 = int(max(0, bx0 - pad)), int(max(0, by0 - pad)), int(min(W, bx1 + pad)), int(min(H, by1 + pad))
        r = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(im[cy0:cy1, cx0:cx1])))
        row = np.full((33, 3), np.nan)
        if r.pose_landmarks:
            for i, q in enumerate(r.pose_landmarks[0]):
                row[i] = (cx0 + q.x * (cx1 - cx0), cy0 + q.y * (cy1 - cy0), q.visibility)
        ts.append(t); P.append(row)
    pr.kill()
    np.savez_compressed(cache, key=key, t=np.array(ts), p=np.array(P))
    return np.array(ts), np.array(P)


def beat_grid(src, t0, t1):
    sr, hop, n = 22050, 512, 2048
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", "%.3f" % t0, "-i", src, "-t", "%.3f" % (t1 - t0), "-ac", "1",
                          "-ar", str(sr), "-f", "s16le", "-"], capture_output=True).stdout
    y = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
    L = np.log1p(1000 * np.abs(np.fft.rfft(sliding_window_view(y, n)[::hop] * np.hanning(n), axis=1)))
    env = np.maximum(0, np.diff(L, axis=0)).sum(1)
    low = np.maximum(0, np.diff(L[:, :int(150 * n / sr)], axis=0)).sum(1)
    fo = sr / hop
    tt = t0 + (np.arange(len(env)) + 1) * hop / sr + n / 2 / sr
    env = np.maximum(env - gaussian_filter1d(env, fo * 0.5), 0)
    env /= env.std() + 1e-9
    m = len(env)
    f = np.fft.rfft(env - env.mean(), 2 * m)
    ac = np.fft.irfft(f * np.conj(f))[:m]
    bpm = 60 * fo / np.maximum(np.arange(m), 1)
    w = np.where((bpm >= 70) & (bpm <= 180), np.exp(-0.5 * (np.log2(bpm / 120) / 0.9) ** 2), 0)
    w[0] = 0
    k = int(np.argmax(ac * w))
    a, b, c = ac[k - 1], ac[k], ac[k + 1]
    p = k + 0.5 * (a - c) / (a - 2 * b + c + 1e-9)
    score, back = env.copy(), np.full(m, -1)
    for i in range(m):
        lo, hi = max(0, i - int(2 * p)), i - int(p / 2)
        if hi <= lo:
            continue
        j = np.arange(lo, hi)
        cand = score[j] - 100 * np.log((i - j) / p) ** 2
        q = int(np.argmax(cand))
        if cand[q] > 0:
            score[i] += cand[q]; back[i] = j[q]
    i = m - int(p) + int(np.argmax(score[m - int(p):]))
    idx = []
    while i >= 0:
        idx.append(i); i = back[i]
    idx = np.array(idx[::-1])
    ph = int(np.argmax([low[idx[q::4]].mean() if len(idx[q::4]) else 0 for q in range(4)]))
    return tt[idx], ph, 60 * fo / p, env[idx]


def plan(T, body, base, ctx):
    SW, SH, ASP, DFPS = ctx["SW"], ctx["SH"], ctx["ASP"], ctx["DFPS"]
    follow, dead = ctx["follow"], ctx["dead"]
    x0, y0, x1, y1, mc, hy, uc = body.T
    X, TOP, H = (np.asarray(v, float) for v in base)
    n = len(T)
    bt, ph, bpm, st = beat_grid(ctx["src"], T[0], T[-1])
    per = 60 / bpm
    down = bt[ph::4]
    fr = lambda t: int(np.clip(np.searchsorted(T, t - 0.5 / DFPS), 0, n - 1))
    edges = [0] + [fr(t) for t in down if T[0] + 0.5 / DFPS < t < T[-1]] + [n - 1]
    bars = [(a, b) for a, b in zip(edges, edges[1:]) if b > a]
    href = float(np.median(H))
    body_h = float(np.percentile(y1 - hy, 75))
    d = lambda v: np.abs(np.diff(v, prepend=v[0])) * DFPS / href
    mot = d(y1) + d(mc) + d(x1 - x0)
    bm = np.array([mot[a:b].mean() for a, b in bars])
    cu_h = lambda frac: float(np.clip(body_h * frac / (1 - CU_HEAD), HMIN_CU * SH, SH))
    import os
    pt_t, PS = poses(ctx["src"], T[0], T[-1], lambda t: [np.interp(t, T, v) for v in (x0, y0, x1, y1)],
                     os.path.join(ctx["work"], "pose.npz"))
    hand = PS[:, LM_HAND, :]
    seen = hand[:, :, 2] > 0.5
    sp = np.zeros(len(pt_t))
    for i in range(1, len(pt_t)):
        both = seen[i] & seen[i - 1]
        if both.any():
            sp[i] = np.max(np.hypot(*(hand[i, both, :2] - hand[i - 1, both, :2]).T)) * POSE_FPS / body_h
    dyn = np.maximum.reduce([sp, np.roll(sp, 1), np.roll(sp, -1)]) > HAND_V

    def frame(frac, i):
        h = cu_h(frac)
        t = pt_t[i]
        top = np.interp(t, T, hy) - CU_HEAD * h
        u = np.interp(t, T, uc)
        lo, hi, ok = u - HEAD_W * body_h, u + HEAD_W * body_h, True
        if dyn[i] and seen[i].any():
            hp = hand[i, seen[i], :2]
            pad = HAND_PAD * body_h
            lo, hi = min(lo, hp[:, 0].min() - pad), max(hi, hp[:, 0].max() + pad)
            top = min(top, hp[:, 1].min() - pad)
            ok = hp[:, 1].max() + pad <= top + h
        return (lo + hi) / 2, top, ok and (hi - lo) <= h * ASP * (1 - 2 * SIDE_CU)
    cen, topv, fitp = {}, {}, {}
    for frac in FRACS:
        r = [frame(frac, i) for i in range(len(pt_t))]
        cen[frac], topv[frac], fitp[frac] = (np.array(v) for v in zip(*r))
    def fits_motion(k, frac):
        m = (pt_t >= T[bars[k][0]]) & (pt_t < T[bars[k][1]])
        return not m.any() or fitp[frac][m].mean() >= FIT_SHARE
    fits = lambda k, frac: fits_motion(k, frac) and (np.ptp(uc[bars[k][0]:bars[k][1]]) < FIT_X * cu_h(frac) * ASP and
                            np.ptp(hy[bars[k][0]:bars[k][1]]) < FIT_Y * cu_h(frac))
    fitf = [next((f_ for f_ in FRACS if fits(k, f_)), None) for k in range(len(bars))]
    if os.environ.get("DANCE_DEBUG"):
        for k, (a, b) in enumerate(bars):
            m = (pt_t >= T[a]) & (pt_t < T[b])
            print("마디 %5.2f 움직임 %.2f 손빠름 %.0f%% 맞는샷 %s | 손담김 %s | 오간폭 x %.2f y %.2f (0.80 샷 기준)" % (
                T[a], bm[k], 100 * dyn[m].mean() if m.any() else 0, fitf[k],
                " ".join("%.0f%%" % (100 * fitp[f_][m].mean()) if m.any() else "-" for f_ in FRACS),
                np.ptp(uc[a:b]) / (cu_h(0.8) * ASP), np.ptp(hy[a:b]) / cu_h(0.8)))
    looser = lambda f_: FRACS[min(FRACS.index(f_) + 1, len(FRACS) - 1)]

    total = T[-1] - T[0]
    sense = np.zeros(len(bars), bool)
    acc = 0.0
    def run_len(k):
        a = b = k
        while a > 0 and sense[a - 1]:
            a -= 1
        while b + 1 < len(bars) and sense[b + 1]:
            b += 1
        return b - a + 1
    for k in np.argsort(bm):
        if k == 0 or fitf[k] is None or acc >= SENSE * total:
            continue
        sense[k] = True
        if run_len(k) > MAX_RUN:
            sense[k] = False
            continue
        acc += T[bars[k][1]] - T[bars[k][0]]
    runs, k = [], 0
    while k < len(bars):
        if sense[k]:
            j = k
            while j + 1 < len(bars) and sense[j + 1]:
                j += 1
            runs.append((k, j)); k = j + 1
        else:
            k += 1

    def cu_path(a, b, frac):
        h = cu_h(frac)
        hh = np.full(b - a + 1, h)
        w = h * ASP
        aim_x = np.interp(T[a:b + 1], pt_t, cen[frac]) if len(pt_t) else uc[a:b + 1]
        cx = follow(dead(aim_x, ctx["DZ_X"] * hh * ASP), ctx["V_X"], ctx["A_X"], hh)
        cx = np.clip(cx, uc[a:b + 1] - (0.5 - HOLD_IN) * w, uc[a:b + 1] + (0.5 - HOLD_IN) * w)
        aim_top = np.interp(T[a:b + 1], pt_t, topv[frac]) if len(pt_t) else hy[a:b + 1] - CU_HEAD * h
        top = follow(dead(aim_top, ctx["DZ_Y"] * hh), ctx["V_Y"], ctx["A_Y"], hh)
        return np.clip(cx - w / 2, 0, SW - w), np.clip(top, 0, SH - h), hh

    oX, oT, oH = X.copy(), TOP.copy(), H.copy()
    cut = np.zeros(n, bool)
    kind = np.array(["base"] * n, dtype=object)
    ease_io = lambda u: u * u * (3 - 2 * u)
    ease_out = lambda u: 1 - (1 - u) ** 2
    for r0, r1 in runs:
        nb = r1 - r0 + 1
        plan_ = ([("cut", fitf[r0])] if nb == 1 else
                 [("push", looser(fitf[r0]))] + [("cut", fitf[r0 + q] if q % 2 else looser(fitf[r0 + q])) for q in range(1, nb)])
        shots = []
        for q, (kd, fr_) in enumerate(plan_):
            if shots and shots[-1][0] == kd == "cut" and shots[-1][1] == fr_:
                shots[-1][3] = bars[r0 + q][1]
            else:
                shots.append([kd, fr_, bars[r0 + q][0], bars[r0 + q][1]])
        for q, (kd, fr_, a, b) in enumerate(shots):
            b = b if b == n - 1 else b - 1
            sl = slice(a, b + 1)
            if kd == "push":
                px, pt, ph_ = cu_path(a, b, fr_)
                u = ease_io(np.linspace(0, 1, b - a + 1))
                oX[sl] = X[sl] + (px - X[sl]) * u; oT[sl] = TOP[sl] + (pt - TOP[sl]) * u; oH[sl] = H[sl] + (ph_ - H[sl]) * u
                kind[sl] = "push"
                continue
            px, pt, ph_ = cu_path(a, b, fr_)
            oX[sl], oT[sl], oH[sl] = px, pt, ph_
            cut[a] = True
            kind[sl] = "close" if fr_ <= 0.5 else "mid"
            if q == len(shots) - 1 and nb > 1:
                pa = max(a + 1, b - int(round(PULL_B * per * DFPS)))
                u = ease_out(np.linspace(0, 1, b - pa + 1))
                s2, o = slice(pa, b + 1), pa - a
                oX[s2] = px[o:] + (X[s2] - px[o:]) * u
                oT[s2] = pt[o:] + (TOP[s2] - pt[o:]) * u
                oH[s2] = ph_[o:] + (H[s2] - ph_[o:]) * u
                kind[s2] = "pull"
        if nb == 1 and bars[r1][1] < n - 1:
            cut[bars[r1][1]] = True

    dstr = st[ph::4][:len(down)]
    thr = float(np.median(dstr)) if len(dstr) else np.inf
    pulses = []
    for t, s_ in zip(down, dstr):
        i = fr(t)
        j = i + int((PULSE_UP + PULSE_DOWN) * DFPS) + 1
        if s_ < thr or j >= n or (kind[i:j] != "base").any() or cut[i:j].any():
            continue
        tt = T[i:j] - T[i]
        f = 1 + PULSE_Z * np.where(tt < PULSE_UP, tt / PULSE_UP, 1 - ease_out(np.clip((tt - PULSE_UP) / PULSE_DOWN, 0, 1)))
        cx, cy = oX[i:j] + oH[i:j] * ASP / 2, oT[i:j] + oH[i:j] / 2
        h = oH[i:j] / f
        oX[i:j], oT[i:j], oH[i:j] = cx - h * ASP / 2, cy - h / 2, h
        kind[i:j] = "pulse"
        pulses.append(float(T[i]))
    cut[0] = False
    info = dict(bpm=bpm, beats=len(bt), bars=len(bars), sense=float(acc / total), runs=len(runs), pulses=pulses,
                downbeats=[float(t) for t in down],
                shots={kd: float(np.mean(kind == kd)) for kd in ("base", "pulse", "push", "close", "mid", "pull")}, hand_dyn=float(dyn.mean()), kind=kind)
    return oX, oT, oH, cut, info


FLOW_CLOSE = 0.62
FLOW_WIDE = 0.88
FLOW_PUSH = 4
FLOW_PULL = 2
FLOW_BREATH = 0.05
FLOW_HEAD = 0.06
FLOW_DZ = 0.03
FLOW_A = 2.0
FLOW_ENV = 0.6
FLOW_AVOID = 0.15


def plan_flow(T, body, base, ctx):
    SW, SH, ASP, DFPS, track = ctx["SW"], ctx["SH"], ctx["ASP"], ctx["DFPS"], ctx["track"]
    x0, y0, x1, y1, mcx, hy, ux = body.T
    X0, TOP0, H0 = base
    n = len(T)
    bt, ph, bpm, _ = beat_grid(ctx["src"], T[0], T[-1] + 0.05)
    bars = bt[ph::4]
    if len(bars) == 0 or bars[0] > T[0] + 1e-3:
        bars = np.concatenate([[T[0]], bars])
    beat = 60 / bpm
    bh = np.maximum(y1 - hy, 1)
    BH = float(np.median(bh))
    sp = lambda a: np.abs(np.gradient(a)) * DFPS / BH
    act = gaussian_filter1d(sp(x0) + sp(x1) + 2 * sp(y1) + 2 * sp(mcx) + sp(hy), 0.25 * DFPS)
    bi = np.clip(np.searchsorted(bars, T, side="right") - 1, 0, len(bars) - 1)
    nb = len(bars)
    ba = np.array([act[bi == b].mean() if (bi == b).any() else 0 for b in range(nb)])
    rank = np.argsort(np.argsort(ba)) / max(1, nb - 1)
    h_close = FLOW_CLOSE * BH / (1 - FLOW_HEAD)
    h_wide = min(SH, BH / FLOW_WIDE)
    tgt = np.empty(nb)
    for b in range(nb):
        m = bi == b
        need_w = np.percentile(x1[m] - x0[m], 98) * 1.08 / ASP if m.any() else 0
        tgt[b] = np.clip(max(h_close * (h_wide / h_close) ** rank[b], need_w), h_close, SH)
    g = np.log(np.maximum(tgt[bi] * (1 + FLOW_BREATH * np.sin(2 * np.pi * (T - T[0]) / (16 * beat))), (x1 - x0) * 1.04 / ASP))
    H = np.empty(n)
    z1 = z2 = np.log(h_wide); v1 = v2 = 0.0; dt = 1.0 / DFPS
    for i in range(n):
        w = 5.3 / ((FLOW_PUSH if g[i] < z2 else FLOW_PULL) * beat)
        v1 += (w * w * (g[i] - z1) - 2 * w * v1) * dt; z1 += v1 * dt
        v2 += (w * w * (z1 - z2) - 2 * w * v2) * dt; z2 += v2 * dt
        H[i] = np.exp(z2)
    H = np.clip(H, 0.24 * SH, SH)
    W = H * ASP
    c = np.clip(np.log(h_wide / H) / np.log(h_wide / h_close), 0, 1)
    cx = (1 - c) * mcx + c * ux
    reg = ctx.get("REG") or [0, 1]
    if reg[1] < 0.98:
        over = cx + W / 2 - reg[1] * SW
        room = np.maximum(0, (x0 - 0.03 * W) - (cx - W / 2))
        cx = cx - np.clip(np.minimum(over, room), 0, FLOW_AVOID * W)
    if reg[0] > 0.02:
        over = reg[0] * SW - (cx - W / 2)
        room = np.maximum(0, (cx + W / 2) - (x1 + 0.03 * W))
        cx = cx + np.clip(np.minimum(over, room), 0, FLOW_AVOID * W)
    lo, hi = x1 + 0.03 * W - W / 2, x0 - 0.03 * W + W / 2
    cx = ctx["dead"](cx, FLOW_DZ * H, ())
    CX = track(np.clip(np.where(lo <= hi, np.clip(cx, lo, hi), (lo + hi) / 2), W / 2, SW - W / 2), H)
    CX = np.clip(ctx["follow"](CX, 1.0, FLOW_A, H, snap=False), W / 2, SW - W / 2)
    env = lambda a: np.min(sliding_window_view(np.concatenate([np.full(int(FLOW_ENV * DFPS) - 1, a[0]), a]), int(FLOW_ENV * DFPS)), axis=1)
    hyE, y0E = env(hy), env(y0)
    top_w = (hyE + y1) / 2 - H / 2
    top_c = hyE - FLOW_HEAD * H
    top = (1 - c) * top_w + c * top_c
    top = np.minimum(top, y0E - 0.03 * H)
    wf = np.clip((H - 1.02 * bh) / (0.04 * bh), 0, 1)
    top = top + wf * np.maximum(0, (y1 + 0.02 * H - H) - top)
    top = np.minimum(top, hyE - 0.03 * H)
    top = np.clip(top, 0, SH - H)
    TOP = ctx["follow"](track(top, H), 1.0, FLOW_A, H, snap=False)
    TOP = np.minimum(TOP, hy - 0.005 * H)
    TOP = np.clip(TOP, 0, SH - H)
    X = CX - W / 2
    kind = np.where(c > 0.15, "close", "base")
    shots = {"wide": float((c <= 0.15).mean()), "mid": float(((c > 0.15) & (c <= 0.6)).mean()), "close": float((c > 0.6).mean())}
    moving = float((np.abs(np.gradient(np.log(H))) * DFPS > 0.03).mean())
    return X, TOP, H, np.zeros(n, bool), dict(flow=True, bpm=bpm, beats=len(bt), bars=nb, kind=kind, shots=shots, moving=moving,
                                               h=(h_close, h_wide))
