#!/usr/bin/env python3
"""Measure the motion and effects of one reference video (preset analysis, cloud/kinds/project.md step 8).

    python3 cloud/ref_motion.py measure ref.mp4 m.json [--band 0.62 0.98] [--fps 30] [--sheet dir]
    python3 cloud/ref_motion.py agg m1.json m2.json ... > auto.json

`measure` reads every frame at --fps (scaled to 480 wide) and finds, with numbers:
  - picture motion: punch-ins / punch-outs (one-frame or fast scale jumps), slow push / pull drift, pans, shakes
  - transitions at each scene change: hard cut, flash (bright dip), black dip, dissolve (gradual), zoom-blur
  - picture effects without a cut: mono (grey) spans, blur spans
  - captions in the band (fraction of the height): every line change, its entrance (cut / fade / pop / slide /
    typewriter / bounce), exit, size, fill colour, and caption shakes
  - overlays: local graphics that pop up outside the band while the picture holds still (stickers, emoji, images)
`refilter` applies the v2 rules (2026-12-20) to a v1 file whose video is gone; `agg` pools several measure files into the numbers for the preset's `effects.auto` block (per-reference medians and
shares; see cloud/kinds/project.md step 8). Numbers only - no names or links.
Needs opencv (cv2) and ffmpeg.
"""
import argparse, json, math, os, subprocess, sys

try:
    import numpy as np
    import cv2
except ImportError:  # setup.sh installs it; the analysis must not fall back to captions only
    sys.exit("ref_motion: needs numpy + opencv (pip install opencv-python-headless)")

W0 = 480


def probe(src):
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                        "stream=width,height:format=duration", "-of", "json", src], capture_output=True, text=True)
    d = json.loads(r.stdout or "{}")
    s = (d.get("streams") or [{}])[0]
    return int(s.get("width") or 0), int(s.get("height") or 0), float((d.get("format") or {}).get("duration") or 0)


def frames(src, fps, w, h):
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-i", src, "-vf", f"fps={fps},scale={w}:{h}:flags=area",
                          "-f", "rawvideo", "-pix_fmt", "bgr24", "-"], stdout=subprocess.PIPE)
    n = w * h * 3
    while True:
        b = p.stdout.read(n)
        if len(b) < n:
            break
        yield np.frombuffer(b, np.uint8).reshape(h, w, 3)
    p.wait()


def med(a, q=50):
    a = [x for x in a if x is not None]
    return round(float(np.percentile(a, q)), 4) if a else None


def runs(mask, min_len):
    out, s = [], None
    for i, m in enumerate(list(mask) + [False]):
        if m and s is None:
            s = i
        elif not m and s is not None:
            if i - s >= min_len:
                out.append((s, i))
            s = None
    return out


def ink_mask(band):
    """Caption ink: bright or saturated strokes next to a dark or light edge (outlined text)."""
    g = cv2.cvtColor(band, cv2.COLOR_BGR2GRAY)
    hsv = cv2.cvtColor(band, cv2.COLOR_BGR2HSV)
    k = np.ones((3, 3), np.uint8)
    dark = cv2.dilate((g < 60).astype(np.uint8), k) > 0
    light = cv2.dilate((g > 205).astype(np.uint8), k) > 0
    bright = g > 200
    bright &= ~cv2.morphologyEx(bright.astype(np.uint8), cv2.MORPH_OPEN, np.ones((9, 9), np.uint8)).astype(bool)  # strokes, not lit areas
    vivid = (hsv[..., 1] > 120) & (hsv[..., 2] > 140)
    blackfill = g < 40
    return (bright & dark) | (vivid & light) | (blackfill & light)


def measure(a):
    sw, sh, dur = probe(a.src)
    if not sw:
        sys.exit("ref_motion: cannot read " + a.src)
    h = int(round(W0 * sh / sw / 2) * 2)
    fps = a.fps
    b0, b1 = int(a.band[0] * h), int(a.band[1] * h)
    orb = cv2.ORB_create(700)
    bf = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True)
    F, INK, back, TH = [], [], [], []
    prev = pk = pd = pink = None
    for i, f in enumerate(frames(a.src, fps, W0, h)):
        g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
        pic = g.copy()
        pic[b0:b1] = 0  # captions move on their own; measure the picture without them
        hsv = cv2.cvtColor(f, cv2.COLOR_BGR2HSV)
        r = {"lum": float(g.mean()), "sat": float(hsv[..., 1][:b0].mean()) if b0 > 8 else float(hsv[..., 1].mean()),
             "sharp": float(cv2.Laplacian(pic[:b0] if b0 > 8 else pic, cv2.CV_64F).var())}
        k, d = orb.detectAndCompute(pic, None)
        ink = ink_mask(f[b0:b1])
        ys, xs = np.nonzero(ink)
        if len(xs) > 30:
            x0, x1 = np.percentile(xs, [2, 98]); y0, y1 = np.percentile(ys, [2, 98])
            fill = f[b0:b1][ink & (g[b0:b1] > 120)]
            r["ink"] = [float(x0), float(x1), float(y0 + b0), float(y1 + b0), int(len(xs)),
                        [int(c) for c in (np.median(fill, 0)[::-1] if len(fill) > 10 else (0, 0, 0))]]
            r["inkv"] = float(g[b0:b1][ink].mean())
        if prev is not None:
            r["diff"] = float(np.abs(pic.astype(np.int16) - prev.astype(np.int16)).mean())
            if d is not None and pd is not None and len(k) > 25 and len(pk) > 25:
                m = bf.match(pd, d)
                if len(m) >= 18:
                    p0 = np.float32([pk[x.queryIdx].pt for x in m]); p1 = np.float32([k[x.trainIdx].pt for x in m])
                    M, inl = cv2.estimateAffinePartial2D(p0, p1, ransacReprojThreshold=2.0)
                    wp = cv2.warpAffine(prev, M, (W0, h)) if M is not None else None
                    if wp is not None:
                        yb = b0 if b0 > 8 else h
                        cy0, cy1, cx0, cx1 = int(0.2 * yb), int(0.8 * yb), int(0.2 * W0), int(0.8 * W0)  # centre: a zoom out reveals new edges
                        resid = float(np.abs(pic[cy0:cy1, cx0:cx1].astype(np.int16) - wp[cy0:cy1, cx0:cx1].astype(np.int16)).mean())
                        raw = float(np.abs(pic[cy0:cy1, cx0:cx1].astype(np.int16) - prev[cy0:cy1, cx0:cx1].astype(np.int16)).mean())
                        r["resid"] = resid
                    if M is not None and inl is not None and inl.sum() >= 14 and not (resid > 30 and resid > 0.6 * raw):
                        r["s"] = float(math.hypot(M[0, 0], M[1, 0]))
                        r["tx"] = float(M[0, 2] - (r["s"] - 1) * W0 / 2)  # translation in px at 480 wide, scale about the centre removed
                        r["ty"] = float(M[1, 2] - (r["s"] - 1) * h / 2)
                        r["inl"] = int(inl.sum())
                        # local pop-ups: diff left after warping the previous frame by the global motion
                        if b0 > 8:
                            res = (np.abs(pic.astype(np.int16) - wp.astype(np.int16)) > 45).astype(np.uint8)
                            res[b0:] = 0
                            res = cv2.morphologyEx(res, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
                            n, _, st, _ = cv2.connectedComponentsWithStats(res)
                            big = [s for s in st[1:] if 0.004 * W0 * h < s[4] < 0.12 * W0 * h]
                            if big:
                                r["pop"] = [[int(v) for v in s[:5]] for s in big[:3]]
        if i >= 6 and d is not None and len(k) > 25 and back[0][1] is not None and len(back[0][0]) > 25:
            m6 = bf.match(back[0][1], d)
            if len(m6) >= 18:
                p0 = np.float32([back[0][0][x.queryIdx].pt for x in m6]); p1 = np.float32([k[x.trainIdx].pt for x in m6])
                M6, in6 = cv2.estimateAffinePartial2D(p0, p1, ransacReprojThreshold=2.0)
                if M6 is not None and in6 is not None and in6.sum() >= 14:
                    r["s6"] = float(math.hypot(M6[0, 0], M6[1, 0]))
        back = (back + [(k, d)])[-6:]
        INK.append(np.packbits(ink))
        TH.append(cv2.resize(g, (W0 // 4, h // 4), interpolation=cv2.INTER_AREA))
        F.append(r)
        prev, pk, pd, pink = pic, k, d, ink
    n = len(F)
    if n < fps:
        sys.exit("ref_motion: too short")
    dt = 1 / fps
    mins = n * dt / 60
    S = np.array([x.get("s", np.nan) for x in F]); TX = np.array([x.get("tx", np.nan) for x in F]); TY = np.array([x.get("ty", np.nan) for x in F])
    D = np.array([x.get("diff", 0) for x in F]); L = np.array([x["lum"] for x in F]); SH = np.array([x["sharp"] for x in F])
    SAT = np.array([x["sat"] for x in F])
    dmed = float(np.median(D[1:])) if n > 2 else 1
    tracked = ~np.isnan(S)

    # scene changes: big picture difference and no global fit
    cut = (D > max(18, 4 * dmed)) & ~tracked
    cuts = [s for s, e in runs(cut, 1)]
    # merge cut frames closer than 3 frames
    merged = []
    for c in cuts:
        if not merged or c - merged[-1] > int(0.3 * fps):
            merged.append(c)
    trans = []
    lsm = np.convolve(L, np.ones(3) / 3, "same")
    for c in merged:
        lo, hi = max(0, c - 12), min(n - 1, c + 12)
        around = L[lo:hi + 1]
        base = float(np.median(np.r_[L[max(0, c - 20):max(1, c - 8)], L[min(n - 1, c + 8):min(n, c + 20)]])) if n > 30 else float(L.mean())
        kind, d = "cut", 0.0
        if around.max() - base > 45:
            kind = "flash"; d = float((around > base + 25).sum() * dt)
        elif base - around.min() > 45 and around.min() < 30:
            kind = "black"; d = float((around < base - 25).sum() * dt)
        else:
            # dissolve: several frames of mid-size difference with no fit before the hard frame
            g0 = c
            while g0 > lo and not tracked[g0 - 1] and D[g0 - 1] > 2.5 * dmed:
                g0 -= 1
            g1 = c
            while g1 < hi and not tracked[g1 + 1] and D[g1 + 1] > 2.5 * dmed:
                g1 += 1
            if g1 - g0 >= 3:
                kind = "dissolve"; d = float((g1 - g0 + 1) * dt)
            seg = SH[lo:hi + 1]
            sc = S[lo:hi + 1]
            if np.nanmax(np.abs(np.log(np.where(np.isnan(sc), 1, sc)))) > 0.05 and seg.min() < 0.35 * np.median(SH):
                kind = "zoomBlur"; d = float((seg < 0.5 * np.median(SH)).sum() * dt)
        trans.append({"t": round(c * dt, 3), "type": kind, "d": round(d, 3)})

    # punch-ins / outs: scale jump >= 5 % in one frame, or >= 8 % within 2-5 frames of >= 1.5 % steps, with a good fit
    good = tracked & (np.array([x.get("inl", 0) for x in F]) >= 30)
    lS = np.log(np.where(tracked, S, 1.0))
    punches, i = [], 1
    while i < n:
        if good[i] and abs(lS[i]) >= math.log(1.05):
            j = i
            while j + 1 < n and good[j + 1] and abs(lS[j + 1]) >= math.log(1.015) and np.sign(lS[j + 1]) == np.sign(lS[i]) and j - i < 4:
                j += 1
            z = float(math.exp(lS[i:j + 1].sum()))
            punches.append({"t": round(i * dt, 3), "z": round(z, 3), "frames": j - i + 1})
            i = j + 1; continue
        if good[i]:
            j, acc = i, 0.0
            while j < n and j - i < 5 and good[j] and math.log(1.015) <= abs(lS[j]) and (acc == 0 or np.sign(lS[j]) == np.sign(acc)):
                acc += lS[j]; j += 1
            if j - i >= 2 and abs(acc) >= math.log(1.08):
                punches.append({"t": round(i * dt, 3), "z": round(float(math.exp(acc)), 3), "frames": j - i})
                i = j; continue
        i += 1

    # slow drift (push / pull) and pans: smoothed motion held for >= 0.4 s
    k = max(3, int(0.2 * fps))
    sm = lambda v: np.convolve(np.where(np.isnan(v), 0, v), np.ones(k) / k, "same")
    S6 = np.array([x.get("s6", np.nan) for x in F])
    t6 = ~np.isnan(S6)
    rate = np.convolve(np.where(t6, np.log(np.where(t6, S6, 1.0)), 0), np.ones(k) / k, "same") * fps / 6  # log-scale per second
    for p_ in punches:  # a punch inside the 6-frame span is not drift
        f0 = int(round(p_["t"] / dt)); rate[max(0, f0 - 2):f0 + p_["frames"] + 8] = 0
    drift, camzoom = [], []  # camzoom: long slow zooms - the source's camera (a game's), not an editing push
    for sgn in (1, -1):
        for s, e in runs((sgn * rate > math.log(1.027)) & (sgn * rate < math.log(1.4)), int(0.3 * fps)):
            tot = float(math.exp(rate[s:e].sum() / fps))
            if abs(math.log(tot)) < math.log(1.03):
                continue
            row = {"t": round(s * dt, 3), "sec": round((e - s) * dt, 2), "z": round(tot, 3)}
            (drift if (e - s) * dt <= 2.5 else camzoom).append(row)
    pans = []
    vx = sm(TX) * fps / W0; vy = sm(TY) * fps / W0
    for s, e in runs((np.hypot(vx, vy) > 0.04) & (np.hypot(vx, vy) < 1.5) & tracked, int(0.4 * fps)):
        pans.append({"t": round(s * dt, 3), "sec": round((e - s) * dt, 2), "dx": round(float(np.nansum(TX[s:e]) / W0), 3), "dy": round(float(np.nansum(TY[s:e]) / W0), 3)})

    # shakes: fast zig-zag of the whole picture - at least 4 turns within 0.4 s (5 Hz or more), each swing at least
    # 0.5 % of the width, over a good fit. Walking bob and a game camera's own wobble are slower or smaller.
    shakes = []
    hf = np.where(tracked, TX, 0) - sm(TX); hfy = np.where(tracked, TY, 0) - sm(TY)
    amp = np.hypot(hf, hfy)
    win = max(4, int(0.4 * fps))
    i = 0
    busy = np.zeros(n, bool)
    for p_ in punches:
        f0 = int(round(p_["t"] / dt)); busy[max(0, f0 - 3):f0 + p_["frames"] + 3] = True
    for c in merged:
        busy[max(0, c - 4):c + 5] = True
    hf[busy] = 0; hfy[busy] = 0; amp = np.hypot(hf, hfy)
    while i < n - win:
        seg = hf[i:i + win]; segy = hfy[i:i + win]
        big = 0.005 * W0
        zig = lambda v: int(sum(1 for q in range(1, len(v)) if v[q] * v[q - 1] < 0 and abs(v[q]) >= big and abs(v[q - 1]) >= big))
        flips = max(zig(seg), zig(segy))
        if flips >= 4 and good[i:i + win].mean() > 0.8:
            j = i + win
            while j < n - 2 and amp[j] >= 0.003 * W0:
                j += 1
            shakes.append({"t": round(i * dt, 3), "sec": round((j - i) * dt, 2), "amp": round(float(amp[i:j].max() / W0), 4)})
            i = j
        else:
            i += 2

    # picture effects without a cut
    satm = float(np.median(SAT))
    mono = [{"t": round(s * dt, 3), "sec": round((e - s) * dt, 2)} for s, e in runs((SAT < 0.15 * satm) & (satm > 25), int(0.2 * fps))]
    shm = float(np.median(SH))
    blur = [{"t": round(s * dt, 3), "sec": round((e - s) * dt, 2)} for s, e in runs((SH < 0.25 * shm) & tracked, int(0.25 * fps))]

    # captions: line changes and their entrances. Text holds still while the picture under it moves, so a line is
    # found from ink that stays put for two frames; its entrance is read inside the settled line's box.
    bh = b1 - b0
    unpack = lambda i: np.unpackbits(INK[i])[: bh * W0].reshape(bh, W0).astype(bool)
    # what is never a caption: text that stays for most of the video (HUD, logos, a corner label) and the side
    # columns (a stream's chat, the avatar); captions sit in --cols (side captions next to a speaker still overlap it)
    cnt = np.zeros((bh, W0), np.int32)
    for i in range(n):
        cnt += unpack(i)
    hud = cv2.dilate(((cnt > 0.85 * n) * 1).astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
    keep = np.zeros((bh, W0), bool)
    keep[:, int(a.cols[0] * W0):int(a.cols[1] * W0)] = True
    keep &= ~hud
    # still ink: inked now, a frame ago and LAG frames ago. A slow game camera moves its own outlines a few pixels in
    # that time, so they drop out; a caption stays put. The line start is found again by walking back (below).
    LAG = max(2, int(0.25 * fps))
    ST = [None] * n
    hist = []
    for i in range(n):
        cm = unpack(i) & keep
        if len(hist) >= LAG:
            ST[i] = np.packbits(cm & hist[-1] & hist[-LAG])
        else:
            ST[i] = np.packbits(np.zeros_like(cm))
        hist = (hist + [cm])[-LAG:]
    sun0 = lambda i: np.unpackbits(ST[i])[: bh * W0].reshape(bh, W0).astype(bool)
    # the caption row: still ink piles up where the lines sit; background bits spread over the band
    prof = np.zeros(bh)
    for i in range(n):
        prof += sun0(i).sum(1)
    prof = np.convolve(prof, np.ones(5) / 5, "same")
    rowm = np.zeros((bh, W0), bool)
    if prof.max() > 0:
        pk_ = int(prof.argmax()); r0 = r1 = pk_
        while r0 > 0 and prof[r0 - 1] > 0.25 * prof[pk_]:
            r0 -= 1
        while r1 < bh - 1 and prof[r1 + 1] > 0.25 * prof[pk_]:
            r1 += 1
        pad = int(0.5 * (r1 - r0 + 1))
        rowm[max(0, r0 - pad):min(bh, r1 + pad + 1)] = True
    sun = lambda i: sun0(i) & rowm
    area = np.array([int(sun(i).sum()) for i in range(n)])
    amed = float(np.median(area[area > 30])) if (area > 30).any() else 0
    on = area > max(40, 0.2 * amed)
    change = np.zeros(n, bool)
    dl = lambda m_: cv2.dilate(m_.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    def iou(x, y):
        x, y = dl(x), dl(y)
        u_ = (x | y).sum()
        return (x & y).sum() / u_ if u_ else 1.0
    G = LAG + 3  # still ink blends the old and the new line for LAG frames, so compare across that gap
    for i in range(G, n):
        if on[i]:
            a0, a1 = sun(i - G), sun(i)
            if not on[i - G]:
                change[i] = True
            elif iou(a0, a1) < 0.45 and (i + 3 >= n or iou(a0, sun(i + 3)) < 0.45):  # a lasting change, not flicker
                # a line that grows word by word keeps what it had: that is the same line, not a new one
                if a0.sum() and (a0 & cv2.dilate(a1.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)).sum() / a0.sum() > 0.8:
                    continue
                change[i] = True
    starts = []
    for i in np.nonzero(change)[0]:
        if not starts or i - starts[-1] > int(0.25 * fps):
            starts.append(int(i))
    caps = []
    for k_, s in enumerate(starts):
        e = s
        lim = starts[k_ + 1] if k_ + 1 < len(starts) else n
        while e < lim and (on[e] or (e + 3 < lim and on[e + 1:e + 4].any())):
            e += 1
        if (e - s) * dt >= 0.3:
            caps.append({"s": s, "e": e, "c": s, "lo": caps[-1]["e"] if caps else 0})
    lines = []
    for c in caps:
        s, e = c["s"], c["e"]
        settle = min(e - 3, s + max(4, int(0.4 * fps)))
        if settle <= s:
            continue
        sm_ = sun(settle) & sun(settle + 1) & sun(settle + 2)
        if sm_.sum() < 30:
            continue
        # the text row: the densest run of rows (background details elsewhere in the band are left out)
        rp = np.convolve(sm_.sum(1).astype(float), np.ones(3) / 3, "same")
        pk_ = int(rp.argmax()); y0 = y1 = pk_
        while y0 > 0 and rp[y0 - 1] > 0.2 * rp[pk_]:
            y0 -= 1
        while y1 < bh - 1 and rp[y1 + 1] > 0.2 * rp[pk_]:
            y1 += 1
        cp = sm_[y0:y1 + 1].sum(0)
        xs_ = np.nonzero(cp > 0)[0]
        if len(xs_) < 5:
            continue
        # columns: the longest stretch with gaps under one text height
        gap = max(4, int(1.2 * (y1 - y0 + 1)))
        segs, a_, b_ = [], xs_[0], xs_[0]
        for x_ in xs_[1:]:
            if x_ - b_ > gap:
                segs.append((a_, b_)); a_ = x_
            b_ = x_
        segs.append((a_, b_))
        x0, x1 = max(segs, key=lambda q: cp[q[0]:q[1] + 1].sum())
        x0, x1, y0, y1 = float(x0), float(x1), float(y0), float(y1)
        h_ref, w_ref = max(2.0, y1 - y0), max(2.0, x1 - x0)
        y_ref = (y0 + y1) / 2
        R0, R1 = int(max(0, y0 - 1.5 * h_ref)), int(min(bh, y1 + 1.5 * h_ref))
        C0, C1 = int(max(0, x0 - 0.15 * w_ref)), int(min(W0, x1 + 0.15 * w_ref))
        a_ref = float(sm_[R0:R1, C0:C1].sum())

        # walk back from the detected change to where the new line first shows (moving or growing text is not
        # caught by the still-ink test, so the entrance frames come before it)
        dil = lambda m_: cv2.dilate(m_.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
        raw_ = lambda i: unpack(i)[R0:R1, C0:C1]
        newm = dil(raw_(settle))
        # still ink needs LAG frames, so the change is seen about LAG + 3 frames after the line starts: look from
        # there for the first frame that already holds more of the new line than of the old one
        c0 = c["c"]; j0 = max(c["lo"], c0 - LAG - 8)
        oldm = dil(raw_(max(0, j0 - 2)) & keep[R0:R1, C0:C1])
        st = c0
        for j_ in range(j0, c0 + 1):
            m_ = raw_(j_) & keep[R0:R1, C0:C1]; a_ = m_.sum()
            if a_ < 0.3 * a_ref:
                continue
            if (m_ & newm).sum() / a_ >= (m_ & oldm).sum() / a_:
                st = j_
                break
        s = c["s"] = st

        def rawbox(i):
            m_ = unpack(i)[R0:R1, C0:C1]
            tot = float(m_.sum())
            if tot < 0.1 * a_ref:
                return None, tot
            rp_ = np.convolve(m_.sum(1).astype(float), np.ones(3) / 3, "same")
            p_ = int(rp_.argmax()); q0 = q1 = p_
            while q0 > 0 and rp_[q0 - 1] > 0.2 * rp_[p_]:
                q0 -= 1
            while q1 < len(rp_) - 1 and rp_[q1 + 1] > 0.2 * rp_[p_]:
                q1 += 1
            xx = np.nonzero(m_[q0:q1 + 1].any(0))[0]
            wq = (xx[-1] - xx[0]) if len(xx) > 1 else 0
            return (float(q1 - q0 + 1), (q0 + q1) / 2.0, float(wq + 1)), tot
        refs_ = [rawbox(i)[0] for i in range(settle, min(e, settle + 3))]
        refs_ = [r_ for r_ in refs_ if r_]
        if not refs_:
            continue
        rh_, rc_, rw_ = (float(np.median([r_[q] for r_ in refs_])) for q in range(3))
        ra_ = float(np.median([rawbox(i)[1] for i in range(settle, min(e, settle + 3))]))

        def box(i):
            b_, tot = rawbox(i)
            if b_ is None:
                return 0.0, None, 0.0, tot / max(1, ra_)
            return b_[0] / rh_, (b_[1] - rc_) / rh_, b_[2] / rw_, tot / max(1, ra_)
        B = [box(i) for i in range(s, settle + 1)]
        hs = [b[0] for b in B]; ys = [b[1] if b[1] is not None else 0 for b in B]; ws = [b[2] for b in B]; ars = [b[3] for b in B]
        k_in = 0
        for j_ in range(len(B) - 1, -1, -1):
            if not (abs(hs[j_] - 1) < 0.06 and abs(ys[j_]) < 0.1 and ws[j_] > 0.94 and ars[j_] > 0.85):
                k_in = j_ + 1
                break
        # skip leading frames where the old line or nothing was there
        j0 = next((j_ for j_ in range(k_in) if ars[j_] > 0.15), k_in)
        frames_in = k_in - j0
        ent, ms = "cut", 0
        if frames_in >= 2:
            ms = round(frames_in * dt * 1000)
            hh = hs[j0:k_in]; yy = ys[j0:k_in]; ww = ws[j0:k_in]; aa = ars[j0:k_in]
            over = max(hs[j0:]) > 1.06
            if abs(yy[0]) > 0.4 or (abs(yy[0]) > 0.25 and hh[0] > 0.6):
                ent = "slideUp" if yy[0] > 0 else "slideDown"
            elif hh[0] < 0.88 and over:
                ent = "bounce" if sum(1 for q in range(1, len(hs) - j0) if (hs[j0 + q] - 1) * (hs[j0 + q - 1] - 1) < 0) >= 2 else "pop"
            elif hh[0] < 0.88:
                ent = "pop"
            elif ww[0] < 0.8:
                ent = "typewriter"
            elif aa[0] < 0.7:
                ent = "fade"
            else:
                ent, ms = "cut", 0
        ex = "cut"
        if e - settle > 6:
            tail = [box(i) for i in range(e - 4, e)]
            if tail[-1][0] and tail[-1][0] < 0.85:
                ex = "shrink"
        cxs = []
        for i in range(settle, min(e, settle + int(2 * fps))):
            m_ = unpack(i)[R0:R1, C0:C1]
            xx = np.nonzero(m_.any(0))[0]
            if len(xx) > 5:
                cxs.append((xx[0] + xx[-1]) / 2)
        jit = float(np.std(np.diff(cxs))) / h_ref if len(cxs) > 4 else 0
        fr = F[settle].get("ink")
        fill = "#%02X%02X%02X" % tuple(fr[5]) if fr else "#000000"
        lines.append({"t": round(s * dt, 3), "sec": round((e - s) * dt, 2), "in": ent, "inMs": ms, "out": ex,
                      "h": round(h_ref / h, 4), "y": round((y_ref + b0) / h, 4), "x": round((x0 + x1) / 2 / W0, 4),
                      "fill": fill, "shake": bool(jit > 0.06)})

    # overlays: local pop-ups lasting >= 0.3 s in the same place
    pops = []
    calm = busy.copy()
    for sh_ in shakes:
        f0 = int(round(sh_["t"] / dt)); calm[f0:f0 + int(sh_["sec"] * fps) + 3] = True
    for t_ in trans:
        f0 = int(round(t_["t"] / dt)); calm[max(0, f0 - int(0.3 * fps)):f0 + int(0.4 * fps)] = True
    hold = int(0.3 * fps)

    def stays(i, p):
        if i < 1 or i + hold >= n:
            return False
        x0, y0, w_, h_ = (v // 4 for v in p[:4])
        if w_ < 2 or h_ < 2:
            return False
        a0, a1, a2 = (TH[j][y0:y0 + h_, x0:x0 + w_].astype(np.int16) for j in (i - 1, i + 2, i + hold))
        return np.abs(a2 - a0).mean() > 25 and np.abs(a2 - a1).mean() < 12
    for i, x in enumerate(F):
        if calm[i] or not tracked[i]:
            continue
        for p in x.get("pop", []):
            if not stays(i, p):
                continue
            same = [q for q in pops if abs(p[0] - q["x"]) < 40 and abs(p[1] - q["y"]) < 40 and i - q["i"] < 4 * fps]
            if same:
                if "end" not in same[-1] and i - same[-1]["i"] > int(0.5 * fps):
                    same[-1]["end"] = i  # the same graphic going away
                continue
            pops.append({"i": i, "x": p[0], "y": p[1], "w": p[2], "h": p[3]})
    overlays = [{"t": round(p["i"] * dt, 3), "sec": round((p["end"] - p["i"]) * dt, 2) if "end" in p else None, "x": round(p["x"] / W0, 3), "y": round(p["y"] / h, 3), "w": round(p["w"] / W0, 3), "h": round(p["h"] / h, 3)} for p in pops]

    out = {
        "v": 1, "w": sw, "h": sh, "sec": round(n * dt, 2), "fps": fps, "band": a.band, "cols": a.cols, "v2": True,
        "tracked": round(float(tracked.mean()), 3),
        "perMin": {k: round(len(v) / mins, 2) for k, v in (("cut", [t for t in trans if t["type"] == "cut"]), ("transition", [t for t in trans if t["type"] != "cut"]),
                                                          ("punchIn", [p for p in punches if p["z"] > 1]), ("punchOut", [p for p in punches if p["z"] < 1]),
                                                          ("push", [d for d in drift if d["z"] > 1]), ("pull", [d for d in drift if d["z"] < 1]),
                                                          ("pan", pans), ("camZoom", camzoom), ("shake", shakes), ("mono", mono), ("blur", blur),
                                                          ("line", lines), ("overlay", overlays))},
        "transitions": trans, "punches": punches, "drift": drift, "camZoom": camzoom, "pans": pans, "shakes": shakes,
        "mono": mono, "blur": blur, "lines": lines, "overlays": overlays,
    }
    if os.environ.get("RM_DEBUG"):
        out["_f"] = [[round(x.get("s", 0), 4), round(x.get("diff", 0), 1), round(x.get("resid", -1), 1)] for x in F]
    json.dump(out, open(a.out, "w"))
    if a.sheet:
        sheet(a.src, out, a.sheet)
    print(json.dumps({"sec": out["sec"], "tracked": out["tracked"], "perMin": out["perMin"],
                      "lineIn": {k: sum(1 for l in lines if l["in"] == k) for k in {l["in"] for l in lines}}}, ensure_ascii=False))


def sheet(src, m, d):
    """A few frames around each kind of event, so the analysis can look before it trusts a number."""
    os.makedirs(d, exist_ok=True)
    picks = [("punch", p["t"]) for p in m["punches"][:4]] + [("trans_" + t["type"], t["t"]) for t in m["transitions"] if t["type"] != "cut"][:4]
    picks += [("in_" + l["in"], l["t"]) for l in m["lines"] if l["in"] != "cut"][:4] + [("shake", s["t"]) for s in m["shakes"][:2]] + [("overlay", o["t"]) for o in m["overlays"][:3]]
    for name, t in picks:
        out = os.path.join(d, f"{name}_{t:.2f}.jpg")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(max(0, t - 0.1)), "-i", src, "-frames:v", "6",
                        "-vf", "fps=30,scale=320:-2,tile=6x1", "-update", "1", out])


def refilter(src, dst):
    """Apply the v2 rules, as far as they can be applied without the video, to a v1 measure file (one made before
    2026-12-20, when the references may already be deleted). Shakes cannot be checked for zig-zag again, so only
    small ones are dropped; the result is marked `refiltered` and is rougher than a fresh measure."""
    m = json.load(open(src))
    if m.get("v2"):
        json.dump(m, open(dst, "w")); return
    mins = max(1e-6, m["sec"] / 60)
    m["punches"] = [p for p in m["punches"] if (p["frames"] == 1 and abs(math.log(p["z"])) >= math.log(1.05))
                    or (1 < p["frames"] <= 5 and abs(math.log(p["z"])) >= math.log(1.08))]
    dr = [d for d in m["drift"] if d["sec"] > 0 and abs(math.log(d["z"])) / d["sec"] >= math.log(1.027)]
    m["camZoom"] = [d for d in dr if d["sec"] > 2.5]
    m["drift"] = [d for d in dr if d["sec"] <= 2.5]
    m["shakes"] = [x for x in m["shakes"] if x["amp"] >= 0.008]
    lines = []
    for l in m["lines"]:
        if l["sec"] < 0.3:
            continue
        if lines and l["t"] - lines[-1]["t"] < 0.25 + 1e-6:
            continue
        lines.append(l)
    m["lines"] = lines
    tr = m["transitions"]
    m["perMin"] = {k: round(len(v) / mins, 2) for k, v in (
        ("cut", [t for t in tr if t["type"] == "cut"]), ("transition", [t for t in tr if t["type"] != "cut"]),
        ("punchIn", [p for p in m["punches"] if p["z"] > 1]), ("punchOut", [p for p in m["punches"] if p["z"] < 1]),
        ("push", [d for d in m["drift"] if d["z"] > 1]), ("pull", [d for d in m["drift"] if d["z"] < 1]),
        ("pan", m.get("pans", [])), ("camZoom", m["camZoom"]), ("shake", m["shakes"]), ("mono", m.get("mono", [])),
        ("blur", m.get("blur", [])), ("line", lines), ("overlay", m.get("overlays", [])))}
    m["refiltered"] = True
    json.dump(m, open(dst, "w"))
    print(json.dumps({"perMin": m["perMin"]}))


def agg(paths):
    M = [json.load(open(p)) for p in paths]
    n = len(M)
    def per_ref(key):
        return [m["perMin"].get(key, 0) for m in M]
    def pooled(key, field):
        return [x[field] for m in M for x in m[key]]
    out = {"refs": n, "perMin": {}, "share": {}}
    for k in ("cut", "transition", "punchIn", "punchOut", "push", "pull", "pan", "camZoom", "shake", "mono", "blur", "line", "overlay"):
        v = per_ref(k)
        out["perMin"][k] = {"median": med(v), "p25": med(v, 25), "p75": med(v, 75), "refsWith": sum(1 for x in v if x > 0)}
    zin = [p["z"] for m in M for p in m["punches"] if p["z"] > 1]
    out["punchIn"] = {"z": [med(zin, 25), med(zin), med(zin, 75)], "oneFrame": round(sum(1 for m in M for p in m["punches"] if p["z"] > 1 and p["frames"] == 1) / max(1, len(zin)), 3)}
    out["drift"] = {"z": [med([d["z"] for m in M for d in m["drift"] if d["z"] > 1], q) for q in (25, 50, 75)], "sec": med(pooled("drift", "sec"))}
    out["shake"] = {"amp": med(pooled("shakes", "amp")), "sec": med(pooled("shakes", "sec"))}
    tt = [t["type"] for m in M for t in m["transitions"]]
    out["share"]["transitions"] = {k: round(tt.count(k) / max(1, len(tt)), 3) for k in sorted(set(tt))}
    out["transitionSec"] = {k: med([t["d"] for m in M for t in m["transitions"] if t["type"] == k]) for k in sorted(set(tt)) if k != "cut"}
    ent = [l["in"] for m in M for l in m["lines"]]
    out["share"]["captionIn"] = {k: round(ent.count(k) / max(1, len(ent)), 3) for k in sorted(set(ent))}
    out["captionInMs"] = {k: med([l["inMs"] for m in M for l in m["lines"] if l["in"] == k]) for k in sorted(set(ent)) if k != "cut"}
    out["captionInRefs"] = {k: sum(1 for m in M if any(l["in"] == k for l in m["lines"])) for k in sorted(set(ent))}
    hs = [l["h"] for m in M for l in m["lines"]]
    hm = med(hs) or 0
    out["captionSize"] = {"h": [med(hs, 25), hm, med(hs, 75)], "bigShare": round(sum(1 for x in hs if hm and x > 1.3 * hm) / max(1, len(hs)), 3)}
    fills = [l["fill"] for m in M for l in m["lines"]]
    out["captionFill"] = {"distinct": len(set(fills)), "whiteShare": round(sum(1 for f in fills if all(int(f[i:i + 2], 16) > 215 for i in (1, 3, 5))) / max(1, len(fills)), 3)}
    out["captionShakeShare"] = round(sum(1 for m in M for l in m["lines"] if l["shake"]) / max(1, len(ent)), 3)
    out["lines"] = len(ent)
    out["note"] = "pan and camZoom are the source's own camera (a game's), not editing effects - keep them out of effects.auto"
    out["refiltered"] = sum(1 for m in M if m.get("refiltered"))
    out["tracked"] = med([m["tracked"] for m in M])
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sp = ap.add_subparsers(dest="cmd", required=True)
    m = sp.add_parser("measure")
    m.add_argument("src"); m.add_argument("out")
    m.add_argument("--band", nargs=2, type=float, default=[0.62, 0.98], help="caption band, fractions of the height")
    m.add_argument("--cols", nargs=2, type=float, default=[0.12, 0.88], help="caption columns, fractions of the width")
    m.add_argument("--fps", type=float, default=30)
    m.add_argument("--sheet")
    rf = sp.add_parser("refilter", help="v2 rules on a v1 measure file (video no longer needed)")
    rf.add_argument("src"); rf.add_argument("dst")
    g = sp.add_parser("agg")
    g.add_argument("paths", nargs="+")
    a = ap.parse_args()
    if a.cmd == "measure":
        measure(a)
    elif a.cmd == "refilter":
        refilter(a.src, a.dst)
    else:
        agg(a.paths)
