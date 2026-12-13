import os, sys, wave, numpy as np
SR = 48000
out = sys.argv[1]; os.makedirs(out, exist_ok=True)


def sweep(T=0.075, f0=170.0, f1=2150.0, p=2.5, harm=8):
    t = np.arange(int(T * SR)) / SR
    f = f0 * np.exp(np.log(f1 / f0) * (t / T) ** p)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = sum(np.sin(k * ph) / k * (f * k < 9000) for k in range(1, harm + 1))
    env = np.minimum(1, np.minimum(t / 0.004, (T - t) / 0.006))
    return y * env


def pop_up(n=2, gap=0.08):
    s = sweep(); y = np.zeros(int(gap * SR * (n - 1)) + len(s) + int(0.01 * SR))
    for i in range(n):
        a = int(i * gap * SR); y[a:a + len(s)] += s
    return y / np.abs(y).max() * 0.7


def save(y, name):
    st = np.repeat((y * 32767).astype(np.int16)[:, None], 2, 1)
    with wave.open(os.path.join(out, name), 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(st.tobytes())
    print(name, f"{len(y) / SR:.3f} s")


save(pop_up(), "pop_up.wav")
