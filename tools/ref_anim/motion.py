import cv2, numpy as np, json, sys
src, out = sys.argv[1], sys.argv[2]
WT, WB, BT, BB = (list(map(int, sys.argv[3:7])) if len(sys.argv) >= 7 else [190, 520, 520, 660])
cap = cv2.VideoCapture(src); fps = cap.get(cv2.CAP_PROP_FPS)
orb = cv2.ORB_create(800); bf = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True)
prev = None; pk = None; pd = None; pband = None; R = []
i = 0
while True:
    ok, f = cap.read()
    if not ok: break
    if f.shape[1] != 480: f = cv2.resize(f, (480, 854))
    g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
    win = g[WT:WB]
    band = g[BT:BB]
    k, d = orb.detectAndCompute(win, None)
    rec = {"i": i, "t": round(i / fps, 3), "lum": round(float(win.mean()), 1)}
    if prev is not None:
        rec["diff"] = round(float(np.abs(win.astype(int) - prev.astype(int)).mean()), 2)
        rec["bdiff"] = round(float(np.abs(band.astype(int) - pband.astype(int)).mean()), 2)
        if d is not None and pd is not None and len(k) > 20 and len(pk) > 20:
            m = bf.match(pd, d)
            if len(m) >= 15:
                a = np.float32([pk[x.queryIdx].pt for x in m]); b = np.float32([k[x.trainIdx].pt for x in m])
                M, inl = cv2.estimateAffinePartial2D(a, b, ransacReprojThreshold=2.0)
                if M is not None and inl.sum() >= 12:
                    s = float(np.hypot(M[0, 0], M[1, 0]))
                    rec.update(s=round(s, 4), tx=round(float(M[0, 2]), 2), ty=round(float(M[1, 2]), 2), inl=int(inl.sum()))
    rec["sharp"] = round(float(cv2.Laplacian(win, cv2.CV_64F).var()), 1)
    br = band > 200; dk = cv2.dilate((band < 50).astype(np.uint8), np.ones((5, 5))) > 0
    ink = br & dk; cols = np.where(ink.sum(0) > 1)[0]; rows = np.where(ink.sum(1) > 1)[0]
    rec["ink"] = [int(cols[0]), int(cols[-1]), int(rows[0]), int(rows[-1])] if len(cols) > 5 and len(rows) else None
    R.append(rec); prev, pk, pd, pband = win, k, d, band; i += 1
json.dump({"fps": fps, "f": R}, open(out, "w"))
