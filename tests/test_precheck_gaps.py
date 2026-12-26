import json, os, sys, tempfile, unittest, wave
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "cloud"), os.path.join(ROOT, "tools")]
import precheck

SR = 16000


def speech(sec, rng, level=0.12):
    t = np.arange(int(sec * SR)) / SR
    tone = sum(np.sin(2 * np.pi * f * t + p) for f, p in ((220, 0), (660, 1), (1400, 2), (2600, 3)))
    syl = np.clip(np.sin(2 * np.pi * 4.5 * t), 0, 1) ** 0.5
    return level * tone / 2 * syl + rng.normal(0, 1e-4, len(t))


def crowd(sec, rng, level=0.2):
    n = int(sec * SR)
    x = np.convolve(rng.normal(0, 1, n + 8), np.ones(4) / 4, "same")[:n]
    sway = 1 + 0.25 * np.sin(2 * np.pi * 3 * np.arange(n) / SR)
    return level * x * sway


def quiet(sec, rng, level=2e-4):
    return rng.normal(0, level, int(sec * SR))


class Gaps(unittest.TestCase):
    def ep(self, x, keep):
        d = tempfile.mkdtemp()
        with wave.open(f"{d}/src_16k.wav", "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
            w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
        with open(f"{d}/edit.json", "w") as f: json.dump({"keep": keep}, f)
        return d

    def test_sustained_loud_sound_is_not_silence(self):
        r = np.random.default_rng(1)
        d = self.ep(np.concatenate([speech(8, r), crowd(5, r), speech(6, r)]), [{"s": 0, "e": 19}])
        self.assertTrue(precheck.gaps(d, loud=False), "the voice map alone must still show the reported symptom")
        self.assertEqual(precheck.gaps(d), [])

    def test_real_silence_is_still_reported(self):
        r = np.random.default_rng(2)
        d = self.ep(np.concatenate([speech(8, r), quiet(3, r), speech(6, r)]), [{"s": 0, "e": 17}])
        g = precheck.gaps(d)
        self.assertEqual(len(g), 1)
        self.assertAlmostEqual(g[0][0], 8, delta=0.4); self.assertAlmostEqual(g[0][1], 11, delta=0.4)

    def test_quiet_music_under_a_pause_is_still_reported(self):
        r = np.random.default_rng(3)
        x = np.concatenate([speech(8, r), quiet(3, r), speech(6, r)]) + crowd(17, r, 0.012)
        self.assertEqual(len(precheck.gaps(self.ep(x, [{"s": 0, "e": 17}]))), 1)

    def test_silence_next_to_loud_sound_is_still_reported(self):
        r = np.random.default_rng(4)
        d = self.ep(np.concatenate([speech(8, r), crowd(4, r), quiet(2, r), speech(6, r)]), [{"s": 0, "e": 20}])
        g = precheck.gaps(d)
        self.assertEqual(len(g), 1)
        self.assertAlmostEqual(g[0][0], 12, delta=0.4); self.assertAlmostEqual(g[0][1], 14, delta=0.4)

    def test_short_bang_does_not_hide_silence(self):
        r = np.random.default_rng(5)
        d = self.ep(np.concatenate([speech(8, r), quiet(2, r), crowd(0.05, r, 0.4), quiet(2, r), speech(6, r)]), [{"s": 0, "e": 18}])
        self.assertTrue(precheck.gaps(d))


if __name__ == "__main__":
    unittest.main()
