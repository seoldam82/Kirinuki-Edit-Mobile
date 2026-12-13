#!/usr/bin/env python3
import argparse, hashlib, json, math, os, queue, shutil, subprocess, sys, threading, time, urllib.request

import numpy as np
import torch
import torch.nn.functional as F

DIR = os.path.expanduser("~/.cache/ke-upscale")
BASE = ("https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-wdn-x4v3.pth",
        os.path.join(DIR, "realesr-general-wdn-x4v3.pth"))
DEPTH = "depth-anything/Depth-Anything-V2-Small-hf"
CAP = int(0.95 * 1024 ** 3)
EST_BPS = 50e6


def spandrel():
    try:
        import spandrel as sp
    except ImportError:
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "spandrel"])
        import spandrel as sp
    return sp


def model(src):
    url, path = src
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        urllib.request.urlretrieve(url, path + ".part")
        os.replace(path + ".part", path)
    return spandrel().ModelLoader().load_from_file(path).model.eval()


def depth_model():
    try:
        from transformers import pipeline
    except ImportError:
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "transformers"])
        from transformers import pipeline
    return pipeline("depth-estimation", model=DEPTH, device="cpu")


def probe(src):
    r = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_packets",
                                            "-show_entries", "stream=width,height,r_frame_rate,nb_read_packets",
                                            "-show_entries", "format=duration", "-of", "json", src]))
    s = r["streams"][0]
    return s["width"], s["height"], s["r_frame_rate"], int(s.get("nb_read_packets") or 0), float(r["format"]["duration"])


def bf16():
    try:
        with torch.inference_mode(), torch.autocast("cpu", dtype=torch.bfloat16):
            torch.nn.Conv2d(3, 3, 3)(torch.rand(1, 3, 8, 8))
        return True
    except Exception:
        return False


def keyof(o):
    if o.part:
        return "p_" + o.part[0]
    if o.report:
        return o.report[2]
    st = os.stat(o.src)
    return hashlib.sha1(f"{os.path.abspath(o.src)}|{st.st_size}|{st.st_mtime}|{o.seconds}".encode()).hexdigest()[:16]


def main():
    a = argparse.ArgumentParser()
    a.add_argument("src"); a.add_argument("out")
    a.add_argument("--short", type=int, default=2160)
    a.add_argument("--in-short", type=int, default=540)
    a.add_argument("--crf", type=int, default=18)
    a.add_argument("--preset", default="medium")
    a.add_argument("--seconds", type=float)
    a.add_argument("--progress")
    a.add_argument("--warp", type=float, default=8)
    a.add_argument("--lines", type=float, default=2.5)
    a.add_argument("--fine", type=float, default=0.6)
    a.add_argument("--depth-step", type=int, default=3)
    a.add_argument("--segment", type=float, default=20)
    a.add_argument("--fresh", action="store_true")
    a.add_argument("--report", nargs=3, metavar=("RID", "PID", "FROM"))
    a.add_argument("--parts", default="")
    a.add_argument("--part", nargs=3, metavar=("RID", "K", "N"))
    o = a.parse_args()
    if o.report or o.part:
        import kedb
        if kedb.call("whoami").get("plan") != "pro":
            msg, now = "이 계정에서는 4K를 쓸 수 없습니다", int(time.time() * 1000)
            for rid in [o.report[0]] if o.report else [o.part[0]]:
                kedb.call("update", path="requests/" + rid, data={"state": "error", "error": msg, "progress": msg, "updatedAt": now})
                kedb.call("dequeue", rid=rid)
            if o.report: kedb.call("update", path="projects/" + o.report[1], data={"up4k": None, "updatedAt": now})
            sys.exit(msg)
    torch.set_num_threads(os.cpu_count() or 4)
    W, H, fps, n, dur = probe(o.src)
    fpsf = eval(fps)
    if o.seconds:
        n = min(n, round(o.seconds * fpsf)); dur = min(dur, o.seconds)
    k = min(1, o.in_short / min(W, H), o.short / 4 / min(W, H) * 4)
    iw, ih = max(2, round(W * k / 2) * 2), max(2, round(H * k / 2) * 2)
    ow, oh = round(W * o.short / min(W, H) / 2) * 2, round(H * o.short / min(W, H) / 2) * 2
    rate = min(80e6, max(2e6, CAP * 8 / max(dur, 1) - 400e3))
    est = int(min(CAP, dur * min(rate, EST_BPS) / 8))
    key = keyof(o)
    done_path = os.path.join(DIR, "done", key + ".mp4")
    parts = os.path.join(DIR, "parts", key)
    rep = Reporter(*o.report) if o.report else None
    if os.path.exists(done_path) and not o.fresh:
        shutil.copyfile(done_path, o.out)
        print(json.dumps({"ok": True, "cached": True, "out": o.out, "size": [ow, oh], "bytes": os.path.getsize(o.out)}))
        return
    if rep:
        short = rep.space(est * 2 if o.parts else est)
        if short:
            print(json.dumps({"ok": False, "error": "quota", "message": short, "estimate": est}))
            sys.exit(3)
    if o.fresh:
        shutil.rmtree(parts, ignore_errors=True)
    os.makedirs(parts, exist_ok=True)
    seg = max(1, round(o.segment * fpsf))
    nseg = max(1, math.ceil(n / seg)) if n else 10 ** 6
    have = {s for s in range(nseg) if os.path.exists(os.path.join(parts, f"{s:04d}.mp4"))}
    use = o.lines or o.fine or o.warp
    m = {"sr": model(BASE), "depth": depth_model() if use else None, "warp": o.warp, "lines": o.lines, "fine": o.fine,
         "step": o.depth_step}
    use16 = bf16()
    lim = ["-t", str(o.seconds)] if o.seconds else []
    enc_args = ["-c:v", "libx264", "-crf", str(o.crf), "-preset", o.preset, "-maxrate", str(int(rate)),
                "-bufsize", str(int(rate * 2)), "-pix_fmt", "yuv420p", "-an"]
    t0 = time.time()
    i, made = 0, 0

    def present():
        return {x for x in range(nseg) if os.path.exists(os.path.join(parts, f"{x:04d}.mp4"))}

    def render(k, N, reporter):
        nonlocal i, made
        a, b = k * nseg // N, (k + 1) * nseg // N
        if a >= b:
            return
        lo, hi = a * seg, min(n, b * seg) if n else None
        skip = present() | {x for x in range(nseg) if x < a or x >= b}
        dec = subprocess.Popen(["ffmpeg", "-v", "error", *lim, "-i", o.src, "-vf", f"scale={iw}:{ih}:flags=area",
                                "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
        try:
            i2, m2 = run(dec, m, use16, iw, ih, ow, oh, n, fps, seg, parts, skip, enc_args, o.progress, reporter, lo, hi)
            i, made = max(i, i2), made + m2
        finally:
            dec.kill() if dec.poll() is None else None
        dec.wait()

    if o.part:
        prid, K, N = o.part[0], int(o.part[1]), int(o.part[2])
        pr = PartReporter(prid)
        if pr.taken_by_main():
            print(json.dumps({"ok": False, "skip": "taken by main"})); return
        render(K, N, pr)
        a, b = K * nseg // N, (K + 1) * nseg // N
        need = [x for x in range(a, b) if not os.path.exists(os.path.join(parts, f"{x:04d}.mp4"))]
        if need:
            print(json.dumps({"ok": False, "error": "incomplete", "missing": need})); sys.exit(1)
        if pr.taken_by_main():
            print(json.dumps({"ok": False, "skip": "taken by main"})); shutil.rmtree(parts, ignore_errors=True); return
        ids = pr.upload(parts, range(a, b))
        print(json.dumps({"ok": True, "part": K, "of": N, "segments": [a, b], "pieces": sum(len(v) for v in ids.values()),
                          "sec": round(time.time() - t0, 1)}))
        shutil.rmtree(parts, ignore_errors=True)
        return

    prids = [x for x in o.parts.split(",") if x]
    N = len(prids) + 1
    if rep:
        rep.others, rep.total_all, rep.seg, rep.nseg, rep.N, rep.present = prids, n, seg, nseg, N, present
    render(0, N, rep)
    pieces = []
    while len(present()) < nseg and N > 1:
        acted = False
        for k, prid in enumerate(prids, 1):
            a, b = k * nseg // N, (k + 1) * nseg // N
            if all(x in present() for x in range(a, b)):
                continue
            d = (rep.get_req(prid) if rep else {}) or {}
            if d.get("parts"):
                for key, ids in d["parts"].items():
                    x = int(key)
                    dst = os.path.join(parts, f"{x:04d}.mp4")
                    if x in present():
                        continue
                    tmpf = dst + ".dl"
                    with open(tmpf, "wb") as out:
                        for j, pid_ in enumerate(ids):
                            fetch_piece(pid_, tmpf + f".{j}")
                            with open(tmpf + f".{j}", "rb") as f:
                                out.write(f.read())
                            os.remove(tmpf + f".{j}")
                    os.replace(tmpf, dst)
                    pieces += ids
                acted = True
                continue
            now = time.time() * 1000
            beat = d.get("beat") or d.get("updatedAt") or d.get("createdAt") or 0
            if d.get("takenBy") == "main" or d.get("state") in (None, "pending", "error") or now - beat > 15 * 60 * 1000:
                if rep:
                    rep.claim(prid)
                render(k, N, rep)
                if rep:
                    rep.finish_part(prid, "본 작업이 이어서 처리")
                acted = True
        if not acted:
            time.sleep(60)
    got = sorted(f for f in os.listdir(parts) if f.endswith(".mp4"))
    if not got or (n and len(got) < nseg):
        print(json.dumps({"ok": False, "error": "incomplete", "parts": len(got), "of": nseg}))
        sys.exit(1)
    lst = os.path.join(parts, "list.txt")
    open(lst, "w").write("".join(f"file '{os.path.join(parts, f)}'\n" for f in got))
    rc = subprocess.call(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, *lim, "-i", o.src,
                          "-map", "0:v", "-map", "1:a?", "-c:v", "copy", "-c:a", "copy", "-shortest",
                          "-movflags", "+faststart", o.out])
    el = time.time() - t0
    ok = rc == 0 and os.path.exists(o.out)
    if ok:
        os.makedirs(os.path.dirname(done_path), exist_ok=True)
        shutil.copyfile(o.out, done_path)
        shutil.rmtree(parts, ignore_errors=True)
        if rep:
            rep.cleanup(prids, pieces)
    print(json.dumps({"ok": ok, "frames": i, "made": made, "size": [ow, oh], "sec": round(el, 1),
                      "perFrame": round(el / max(made, 1), 2), "bf16": use16, "out": o.out,
                      "bytes": os.path.getsize(o.out) if ok else 0, "done": done_path if ok else None}))
    sys.exit(0 if ok else 1)


class Reporter:
    def __init__(s, rid, pid, src):
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import kedb
        s.call, s.rid, s.pid, s.src, s.pct, s.dec, s.busy = kedb.call, rid, pid, src, -1, 0, threading.Lock()
        s.old, s.others, s.total_all, s.seen, s.docs = None, [], 0, 0, {}
        s.safe(lambda: setattr(s, "old", ((s.call("get", path="projects/" + pid).get("data") or {}).get("up4k") or {}).get("old")))

    def safe(s, f):
        try:
            f()
        except BaseException as e:
            print("report:", e, file=sys.stderr)

    def space(s, est):
        me = {}
        s.safe(lambda: me.update(s.call("whoami")))
        used, quota = me.get("used"), (me.get("limits") or {}).get("bytes")
        if not isinstance(used, (int, float)) or not quota or used + est <= quota:
            return None
        g = 1024 ** 3
        msg = (f"저장 공간이 부족합니다 ({used / g:.2f} / {quota / g:.0f} GB) · 4K 파일(약 {est // 1024 ** 2}MB)이 들어갈 "
               f"공간을 비운 뒤 4K 버튼을 다시 눌러 주세요")
        now = int(time.time() * 1000)
        s.safe(lambda: s.call("update", path="projects/" + s.pid, data={"up4k": {
            "state": "error", "from": s.src, "rid": s.rid, "error": msg, "at": now, **({"old": s.old} if s.old else {})}}))
        return msg

    def get_req(s, rid):
        out = {}
        s.safe(lambda: out.update(s.call("get", path="requests/" + rid).get("data") or {}))
        return out

    def others_done(s):
        if not s.others:
            return 0
        if time.time() - s.seen > 60:
            s.seen = time.time()
            s.docs = {r: s.get_req(r) for r in s.others}
        have, t = s.present(), 0
        for k, r in enumerate(s.others, 1):
            a, b = k * s.nseg // s.N, (k + 1) * s.nseg // s.N
            d = s.docs.get(r) or {}
            if d.get("takenBy") == "main" or all(x in have for x in range(a, b)):
                continue
            t += int(d.get("pdone") or 0)
        return t

    def claim(s, rid):
        now = int(time.time() * 1000)
        s.safe(lambda: s.call("update", path="requests/" + rid, data={"takenBy": "main", "state": "taken", "updatedAt": now,
                                                                      "progress": "본 작업이 이어서 처리 중"}))

    def finish_part(s, rid, text):
        now = int(time.time() * 1000)
        s.safe(lambda: s.call("update", path="requests/" + rid, data={"state": "done", "progress": text, "updatedAt": now}))
        s.safe(lambda: s.call("dequeue", rid=rid))

    def cleanup(s, rids, pieces):
        for i in pieces:
            s.safe(lambda: s.call("removeFile", id=i))
        for r in rids:
            now = int(time.time() * 1000)
            s.safe(lambda: s.call("update", path="requests/" + r, data={"state": "done", "progress": "완료 · 합침", "parts": None, "updatedAt": now}))
            s.safe(lambda: s.call("dequeue", rid=r))

    def tick(s, done, total, eta):
        if s.others and s.total_all:
            have = s.present()
            done = min(s.total_all, len(have) * s.seg + done + s.others_done()); total = s.total_all
        if not total:
            return
        pct = min(100, done * 100 // total)
        if pct == s.pct or not s.busy.acquire(blocking=False):
            return
        s.pct = pct
        dec = pct // 10 * 10

        def go():
            try:
                now = int(time.time() * 1000)
                s.safe(lambda: s.call("update", path="projects/" + s.pid, data={"up4k": {
                    "state": "working", "from": s.src, "rid": s.rid, "done": done, "total": total, "eta": eta, "at": now,
                    **({"old": s.old} if s.old else {})}}))
                if dec > s.dec:
                    s.dec = dec

                    def log():
                        d = s.call("get", path="requests/" + s.rid).get("data") or {}
                        t = f"4K 업스케일 {dec}%"
                        s.call("update", path="requests/" + s.rid, data={
                            "progress": t, "log": ((d.get("log") or []) + [{"at": now, "text": t}])[-60:], "updatedAt": now})
                    s.safe(log)
            finally:
                s.busy.release()
        threading.Thread(target=go, daemon=True).start()



def fetch_piece(i, out):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import kedb
    for t in range(4):
        try:
            with urllib.request.urlopen(kedb.call("getUrl", id=i)["url"], timeout=900) as r, open(out, "wb") as o:
                shutil.copyfileobj(r, o, 1 << 20)
            return
        except Exception:
            if t == 3:
                raise
            time.sleep(5 * (t + 1))


class PartReporter:
    def __init__(s, rid):
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import kedb
        s.call, s.rid, s.pct, s.busy = kedb.call, rid, -1, threading.Lock()
        s.beat()

    def safe(s, f):
        try:
            f()
        except BaseException as e:
            print("report:", e, file=sys.stderr)

    def beat(s, **kw):
        now = int(time.time() * 1000)
        s.safe(lambda: s.call("update", path="requests/" + s.rid, data={"beat": now, "updatedAt": now, **kw}))

    def taken_by_main(s):
        d = {}
        s.safe(lambda: d.update(s.call("get", path="requests/" + s.rid).get("data") or {}))
        return d.get("takenBy") == "main" or d.get("state") == "done"

    def tick(s, done, total, eta):
        if not total:
            return
        pct = min(100, done * 100 // total)
        if pct == s.pct or not s.busy.acquire(blocking=False):
            return
        s.pct = pct

        def go():
            try:
                s.beat(pdone=done, ptotal=total, progress=f"4K 나눠 처리 {pct}%")
            finally:
                s.busy.release()
        threading.Thread(target=go, daemon=True).start()

    def upload(s, parts, segs):
        from workpack import put_file
        out = {}
        for x in segs:
            f = os.path.join(parts, f"{x:04d}.mp4")
            out[f"{x:04d}"] = put_file(f, parts)
        now = int(time.time() * 1000)
        s.safe(lambda: s.call("update", path="requests/" + s.rid, data={"parts": out, "state": "done", "beat": now, "updatedAt": now,
                                                                         "progress": "4K 조각 완료 · 본 작업이 합치는 중"}))
        s.safe(lambda: s.call("dequeue", rid=s.rid))
        return out


LUMA = torch.tensor([0.299, 0.587, 0.114]).view(1, 3, 1, 1)


def kern(sigma):
    r = max(1, int(sigma * 3 + 0.5))
    g = torch.exp(-torch.arange(-r, r + 1, dtype=torch.float32) ** 2 / (2 * sigma * sigma))
    return g / g.sum(), r


def gauss(y, sigma):
    g, r = kern(sigma)
    y = F.conv2d(F.pad(y, (r, r, 0, 0), mode="reflect"), g.view(1, 1, 1, -1))
    return F.conv2d(F.pad(y, (0, 0, r, r), mode="reflect"), g.view(1, 1, -1, 1))


def fit(y, ow, oh):
    if y.shape[-2:] == (oh, ow):
        return y
    down = oh < y.shape[-2]
    return F.interpolate(y, size=(oh, ow), mode="area" if down else "bicubic")


def depth_of(m, x):
    from PIL import Image
    a = x[0].mul(255).byte().permute(1, 2, 0).contiguous().numpy()
    d = m["depth"](Image.fromarray(a))["depth"].resize((a.shape[1], a.shape[0]))
    return torch.from_numpy(np.asarray(d, dtype=np.float32)).view(1, 1, a.shape[0], a.shape[1])


def grad(g):
    return (F.pad(g[..., :, 2:] - g[..., :, :-2], (1, 1, 0, 0), mode="replicate"),
            F.pad(g[..., 2:, :] - g[..., :-2, :], (0, 0, 1, 1), mode="replicate"))


_grid = {}


def warp(img, amount):
    h, w = img.shape[-2:]
    gx, gy = grad(gauss((img * LUMA).sum(1, keepdim=True), 2.0))
    e = (gx * gx + gy * gy).sqrt()
    e = gauss((e / (e.amax() * 0.25 + 1e-6)).clamp_(0, 1), 3.0)
    ex, ey = grad(e)
    if (h, w) not in _grid:
        yy, xx = torch.meshgrid(torch.linspace(-1, 1, h), torch.linspace(-1, 1, w), indexing="ij")
        _grid.clear(); _grid[(h, w)] = (xx, yy)
    xx, yy = _grid[(h, w)]
    g = torch.stack([xx - ex[0, 0] * amount * 2 / w, yy - ey[0, 0] * amount * 2 / h], -1)[None]
    return F.grid_sample(img, g, mode="bilinear", padding_mode="border", align_corners=True)


def finish(y, base, mask, m):
    y0 = (y * LUMA).sum(1, keepdim=True)
    wy = warp(y, m["warp"]) if m["warp"] else y
    yl = (wy * LUMA).sum(1, keepdim=True)
    h = yl - gauss(yl, 0.8)
    ln = (yl + m["lines"] * h.clamp(max=0) + 0.3 * h.clamp(min=0)).clamp_(0, 1)
    if m["fine"]:
        ln = (ln + m["fine"] * (ln - gauss(ln, 0.8))).clamp_(0, 1)
    out = y0 + mask * (ln - y0)
    return (base + (out - (base * LUMA).sum(1, keepdim=True))).clamp_(0, 1)


class Seg:
    def __init__(s, path, ow, oh, fps, enc_args):
        s.path, s.tmp = path, path + ".tmp.mp4"
        s.p = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{ow}x{oh}",
                                "-r", fps, "-i", "-", *enc_args, s.tmp], stdin=subprocess.PIPE)
        s.q = queue.Queue(4)
        s.t = threading.Thread(target=s.pump); s.t.start()

    def pump(s):
        s.err = None
        while (b := s.q.get()) is not None:
            if s.err is None:
                try:
                    s.p.stdin.write(b)
                except OSError as e:
                    s.err = e
        try:
            s.p.stdin.close()
        except OSError:
            pass

    def put(s, b):
        if getattr(s, "err", None):
            raise RuntimeError(f"encoder stopped: {s.err}")
        s.q.put(b)

    def close(s, keep):
        s.q.put(None); s.t.join()
        rc = s.p.wait()
        if keep and rc == 0:
            os.replace(s.tmp, s.path)
        elif os.path.exists(s.tmp):
            os.remove(s.tmp)


def run(dec, m, use16, iw, ih, ow, oh, n, fps, seg, parts, have, enc_args, progress, rep=None, lo=0, hi=None):
    fb, i, made, t0, last = iw * ih * 3, 0, 0, time.time(), 0
    hi = hi if hi is not None else n
    pend, prev, step, cur, sid, k = [], None, max(1, m["step"]), None, -1, 0

    def emit(x, y, d):
        if d is not None:
            mk = gauss(fit(((d - 60) / 40).clamp_(0, 1), ow, oh), 4)
            base = F.interpolate(x, size=(oh, ow), mode="bicubic", align_corners=False).clamp_(0, 1)
            y = finish(y, base, mk, m)
        cur.put(y[0].clamp_(0, 1).mul_(255).add_(0.5).permute(1, 2, 0).to(torch.uint8).contiguous().numpy().tobytes())

    def flush():
        nonlocal pend
        for px, py in pend:
            emit(px, py, prev)
        c = len(pend); pend = []
        return c

    def tick():
        el = time.time() - t0
        tot = (hi - lo) if hi else 0
        dn = max(0, min(i, hi or i) - lo)
        eta = round(el / made * max(0, tot - dn)) if made and tot else None
        if rep:
            rep.tick(dn, tot, eta)
        nonlocal last
        if progress and (time.time() - last > 20 or dn == tot):
            last = time.time()
            json.dump({"done": dn, "total": tot, "made": made, "sec": round(el), "eta": eta}, open(progress, "w"))

    ok = False
    try:
        while (not hi or i < hi) and len(buf := dec.stdout.read(fb)) == fb:
            if i < lo:
                i += 1; continue
            s = i // seg
            if s != sid:
                if cur:
                    with torch.inference_mode():
                        made += flush()
                    cur.close(True); cur = None
                sid, k, prev = s, 0, None
                if s not in have:
                    cur = Seg(os.path.join(parts, f"{s:04d}.mp4"), ow, oh, fps, enc_args)
            i += 1
            if cur is None:
                tick(); continue
            x = torch.frombuffer(bytearray(buf), dtype=torch.uint8).view(1, ih, iw, 3).permute(0, 3, 1, 2).float().div_(255)
            with torch.inference_mode():
                with torch.autocast("cpu", dtype=torch.bfloat16, enabled=use16):
                    y = fit(m["sr"](x).float(), ow, oh)
                if m["depth"] is None:
                    emit(x, y, None); made += 1
                elif k % step == 0:
                    d = depth_of(m, x)
                    for j, (px, py) in enumerate(pend):
                        a = (j + 1) / (len(pend) + 1)
                        emit(px, py, d if prev is None else prev * (1 - a) + d * a)
                    made += len(pend); pend = []
                    emit(x, y, d); made += 1; prev = d
                else:
                    pend.append((x, y))
            k += 1
            tick()
        if cur:
            with torch.inference_mode():
                made += flush()
        ok = True
    finally:
        if cur:
            cur.close(ok)
    return i, made


if __name__ == "__main__":
    main()
