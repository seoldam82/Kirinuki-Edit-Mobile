# -*- coding: utf-8 -*-
import base64, io, json, os, subprocess, sys

HZ, FLOOR = 50, -60.0


def wave_of(work, src):
    st = os.stat(src)
    key = {"src": src, "size": st.st_size, "mtime": int(st.st_mtime), "hz": HZ, "v": 1}
    cache = os.path.join(work, "wave.json")
    if os.path.exists(cache):
        old = json.load(io.open(cache, encoding="utf-8"))
        if old.get("key") == key:
            return old["wave"]
    import numpy as np
    sr = 8000
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", src, "-vn", "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    x = np.abs(np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0)
    n = sr // HZ
    m = len(x) // n
    peak = x[:m * n].reshape(m, n).max(1)
    db = 20 * np.log10(peak + 1e-9)
    b = np.clip((db - FLOOR) / -FLOOR * 255, 0, 255).astype(np.uint8)
    wave = {"hz": HZ, "floor": FLOOR, "b64": base64.b64encode(b.tobytes()).decode("ascii")}
    json.dump({"key": key, "wave": wave}, io.open(cache, "w", encoding="utf-8"))
    return wave


if __name__ == "__main__":
    work = os.path.abspath(sys.argv[1])
    E = json.load(io.open(os.path.join(work, "edit.json"), encoding="utf-8"))
    src = E["source"] if os.path.isabs(E["source"]) else os.path.join(work, E["source"])
    w = wave_of(work, src)
    print("파형 %d칸 (%.1f초) -> %s" % (len(base64.b64decode(w["b64"])), len(base64.b64decode(w["b64"])) / HZ, os.path.join(work, "wave.json")))
