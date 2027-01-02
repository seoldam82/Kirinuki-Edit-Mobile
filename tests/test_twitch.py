import os, sys, unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "cloud")]
import twitch, twitch_clip


def edge(cid, sec, fragments, user="u1", cursor=None):
    return {"cursor": cursor or "c" + cid, "node": {"id": cid, "contentOffsetSeconds": sec, "commenter": {"id": user, "login": "l" + str(user)},
                                                   "message": {"fragments": fragments}}}


def text(t):
    return {"emote": None, "text": t}


def emote(t):
    return {"emote": {"emoteID": "e"}, "text": t}


class Chat(unittest.TestCase):
    def test_emote_fragments_become_tokens(self):
        m = {"fragments": [text("so funny "), emote("chanLaugh"), text(" "), emote(":)"), emote("chanLaugh")]}
        self.assertEqual(twitch.text_of(m), "so funny {:chanLaugh:} :){:chanLaugh:}")
        self.assertEqual(twitch.text_of(None), "")

    def test_pages_by_cursor_and_keeps_the_range(self):
        pages = {None: {"edges": [edge("a", 5, [text("early")]), edge("b", 10, [text("one")]), edge("c", 12, [emote("chanHi")], cursor="k1")],
                        "pageInfo": {"hasNextPage": True}},
                 "k1": {"edges": [edge("c", 12, [emote("chanHi")]), edge("d", 19, [text("two")], user=None), edge("e", 20, [text("late")], cursor="k2")],
                        "pageInfo": {"hasNextPage": True}},
                 "k2": {"edges": [edge("f", 40, [text("never read")])], "pageInfo": {"hasNextPage": False}}}
        seen = []

        def fetch(no, offset=None, cursor=None):
            seen.append((offset, cursor))
            return pages[cursor]

        with mock.patch.object(twitch.time, "sleep"):
            out = twitch.chats_between("1", 10, 20, fetch=fetch)
        self.assertEqual(out, [(10.0, "one", "1", "u1"), (12.0, "{:chanHi:}", "1", "u1"), (19.0, "two", "1", "lNone")])
        self.assertEqual(seen, [(10, None), (10, "k1")])

    def test_falls_back_to_offsets_when_a_cursor_is_refused(self):
        calls = []

        def fetch(no, offset=None, cursor=None):
            calls.append((offset, cursor))
            if cursor:
                raise RuntimeError("refused")
            if offset == 0:
                return {"edges": [edge("a", 1, [text("one")]), edge("b", 7, [text("two")], cursor="k1")], "pageInfo": {"hasNextPage": True}}
            if offset == 7:
                return {"edges": [edge("b", 7, [text("two")]), edge("c", 9, [text("three")])], "pageInfo": {"hasNextPage": False}}
            raise AssertionError(offset)

        with mock.patch.object(twitch.time, "sleep"):
            out = twitch.chats_between("1", 0, 100, fetch=fetch)
        self.assertEqual([x[1] for x in out], ["one", "two", "three"])
        self.assertEqual(calls, [(0, None), (0, "k1"), (7, None)])


class Clips(unittest.TestCase):
    def test_parallel_ranges_match_one_pass(self):
        import random
        random.seed(3)
        every = sorted((random.randint(0, 1999), i) for i in range(900))
        bad = {"n": 0}

        def fetch(no, offset=None, cursor=None):
            if offset == 700 and not cursor and bad["n"] < 1:
                bad["n"] += 1
                raise RuntimeError("once")
            i = int(cursor) + 1 if cursor else next((k for k, e in enumerate(every) if e[0] >= offset), len(every))
            part = every[i:i + 40]
            return {"edges": [edge(str(c), s, [text("m%d" % c)], cursor=str(i + k)) for k, (s, c) in enumerate(part)],
                    "pageInfo": {"hasNextPage": i + 40 < len(every)}}

        with mock.patch.object(twitch.time, "sleep"):
            one = twitch.chats_between("1", 100.5, 1800.5, fetch=fetch)
            many = twitch.chats_fast("1", 100.5, 1800.5, fetch=fetch)
        self.assertEqual(sorted(one), sorted(many))
        self.assertEqual([r[0] for r in many], sorted(r[0] for r in many))
        self.assertEqual(bad["n"], 1)

    def test_places_clips_on_the_vod_clock(self):
        data = {"video": {"clips": {"pageInfo": {"hasNextPage": False}, "edges": [
            {"node": {"title": "b", "viewCount": 1200, "durationSeconds": 30, "videoOffsetSeconds": 300}},
            {"node": {"title": "a", "viewCount": 5, "durationSeconds": None, "videoOffsetSeconds": 40}},
            {"node": {"title": "no place", "viewCount": 9, "durationSeconds": 30, "videoOffsetSeconds": None}}]}}}
        with mock.patch.object(twitch, "gql", return_value=data):
            self.assertEqual(twitch.clips("1"), ([[40.0, 70.0, 5, "a"], [300.0, 330.0, 1200, "b"]], False))

    def test_missing_video(self):
        with mock.patch.object(twitch, "gql", return_value={"video": None}):
            self.assertEqual(twitch.clips("1"), ([], False))
            with self.assertRaises(LookupError):
                twitch.video("1")


class Playback(unittest.TestCase):
    MASTER = "\n".join([
        "#EXTM3U",
        '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,VIDEO="chunked"', "https://example.invalid/chunked/index-dvr.m3u8",
        '#EXT-X-STREAM-INF:BANDWIDTH=700000,RESOLUTION=640x360,VIDEO="360p30"', "https://example.invalid/360p30/index-dvr.m3u8",
        '#EXT-X-STREAM-INF:BANDWIDTH=160000,CODECS="mp4a.40.2",VIDEO="audio_only"', "https://example.invalid/audio_only/index-dvr.m3u8"])

    def test_variants_sorted_without_audio_only(self):
        self.assertEqual(twitch.variants(self.MASTER), [(360, "https://example.invalid/360p30/index-dvr.m3u8"),
                                                        (1080, "https://example.invalid/chunked/index-dvr.m3u8")])

    def test_restricted_vod_is_refused(self):
        tok = {"videoPlaybackAccessToken": {"value": '{"authorization":{"forbidden":true}}', "signature": "s"}}
        with mock.patch.object(twitch, "gql", return_value=tok):
            with self.assertRaises(PermissionError):
                twitch.renditions("1")

    def test_cut_picks_the_rendition(self):
        r = [(360, "u360"), (720, "u720"), (1080, "u1080")]
        with mock.patch.object(twitch, "renditions", return_value=r), mock.patch.object(twitch_clip.subprocess, "run") as run:
            twitch_clip.cut("1", 10, 25, "o.mp4", height=720)
            twitch_clip.cut("1", 10, 25, "o.mp4", copy=True)
            twitch_clip.cut("1", 10, 25, "o.mp4", height=2160)
        cmds = [c.args[0] for c in run.call_args_list]
        self.assertEqual([c[c.index("-i") + 1] for c in cmds], ["u720", "u1080", "u1080"])
        self.assertEqual(cmds[0][cmds[0].index("-ss") + 1], "10.00")
        self.assertEqual(cmds[0][cmds[0].index("-t") + 1], "15.00")
        self.assertIn("copy", cmds[1])
        self.assertNotIn("copy", cmds[0])


class Words(unittest.TestCase):
    def test_todo_lists_lone_words_only_when_asked(self):
        with mock.patch.dict(sys.modules, {"kedb": mock.MagicMock()}):
            import emotes
        chats = [(i, "zzz", "1", "u") for i in range(6)] + [(9, "zzz zzz", "1", "u"), (9, "real talk zzz", "1", "u")]
        chats += [(i, "{:chanA:} yay", "1", "u") for i in range(3)] + [(1, "known", "1", "u")] * 5 + [(2, "rare", "1", "u")] * 4
        self.assertEqual(emotes.todo(chats, {"known": "none"}), [{"name": "chanA", "n": 3, "with": ["yay"]}])
        self.assertEqual(emotes.todo(chats, {"known": "none"}, words=True),
                         [{"name": "chanA", "n": 3, "with": ["yay"]}, {"name": "zzz", "n": 7, "word": True}])
        self.assertIn("hi", emotes.KINDS)


if __name__ == "__main__":
    unittest.main()
