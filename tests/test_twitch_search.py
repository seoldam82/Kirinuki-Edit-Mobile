import os, sys, unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "cloud"))
import search_vods as sv


def user(login, followers, n_vods, name=None, partner=False, more=False):
    return {"id": "1", "login": login, "displayName": name or login, "followers": {"totalCount": followers}, "profileImageURL": None, "roles": {"isPartner": partner},
            "videos": {"edges": [{"node": {"id": str(1000 + i), "title": f"t{i}", "publishedAt": "2026-03-01T20:30:00Z", "lengthSeconds": 60 + i,
                                            "previewThumbnailURL": "https://x.invalid/_404/404_processing_192x108.png" if i == 0 else None}} for i in range(n_vods)],
                       "pageInfo": {"hasNextPage": more}}}


class Fake:
    def __init__(self, suggest, users, fail_suggest=False):
        self.suggest, self.users, self.fail, self.calls = suggest, users, fail_suggest, []

    def __call__(self, body):
        self.calls.append(body)
        if body.get("operationName"):
            if self.fail:
                raise RuntimeError("PersistedQueryNotFound")
            return {"searchSuggestions": {"edges": [{"node": {"content": {"login": x} if x else None}} for x in self.suggest]}}
        v = body["variables"]
        return {"users": [dict(u, videos=dict(u["videos"], edges=u["videos"]["edges"][:v["n"]])) if u else None for u in (self.users.get(x) for x in v["logins"])]}


class TwitchSearch(unittest.TestCase):
    def setUp(self):
        self.gql, self.thumb, self.avatar = sv.tw_gql, sv.thumb, sv.avatar
        sv.thumb = sv.avatar = lambda u, *a, **k: None

    def tearDown(self):
        sv.tw_gql, sv.thumb, sv.avatar = self.gql, self.thumb, self.avatar

    def test_order_by_followers_and_names(self):
        sv.tw_gql = Fake(["small", None, "big"], {"small": user("small", 5, 0), "big": user("big", 900, 3, name="큰 채널", partner=True, more=True)})
        out = sv.twitch("big")
        self.assertEqual([c["id"] for c in out], ["big", "small"])
        self.assertEqual(out[0]["name"], "큰 채널 (big)")
        self.assertEqual(out[1]["name"], "small")
        self.assertTrue(out[0]["verified"] and out[0]["more"])
        self.assertEqual(len(out[0]["vods"]), 3)

    def test_exact_name_stays_in_list(self):
        users = {f"c{i}": user(f"c{i}", 100 + i, 0) for i in range(10)}
        users["me"] = user("me", 1, 0)
        sv.tw_gql = Fake(list(users)[:10], users)
        out = sv.twitch("ME")
        self.assertEqual(len(out), 8)
        self.assertEqual(out[-1]["id"], "me")
        self.assertEqual(out[0]["id"], "c9")

    def test_channel_link_and_missing_user(self):
        f = sv.tw_gql = Fake([], {"abc_1": user("abc_1", 3, 1)})
        self.assertEqual([c["id"] for c in sv.twitch("https://www.twitch.tv/abc_1?x=1")], ["abc_1"])
        self.assertEqual(f.calls[0]["variables"]["queryFragment"], "abc_1")
        sv.tw_gql = Fake([], {})
        self.assertEqual(sv.twitch("nobody"), [])
        self.assertEqual(sv.twitch("한글 이름"), [])

    def test_suggestions_down(self):
        sv.tw_gql = Fake([], {"abc": user("abc", 3, 1)}, fail_suggest=True)
        self.assertEqual([c["id"] for c in sv.twitch("abc")], ["abc"])
        with self.assertRaises(RuntimeError):
            sv.twitch("two words")

    def test_vod_fields(self):
        sv.tw_gql = Fake([], {"abc": user("abc", 3, 2)})
        v = sv.twitch("abc")[0]["vods"][0]
        self.assertEqual(v, {"no": "1000", "title": "t0", "date": "2026-03-02", "dur": 60, "thumb": None})

    def test_pages(self):
        f = sv.tw_gql = Fake([], {"abc": user("abc", 3, 45, more=False)})
        v0, m0 = sv.twitch_vods("abc", 0)
        self.assertEqual((len(v0), f.calls[-1]["variables"]["n"]), (20, 20))
        v1, _ = sv.twitch_vods("abc", 1)
        v2, m2 = sv.twitch_vods("abc", 2)
        self.assertEqual(([x["no"] for x in v1][0], len(v1), len(v2), m2), ("1020", 20, 5, False))
        sv.tw_gql = Fake([], {"abc": user("abc", 3, 100, more=True)})
        self.assertTrue(sv.twitch_vods("abc", 3)[1])
        self.assertEqual(sv.twitch_vods("abc", 4)[1], False)
        self.assertEqual(sv.twitch_vods("abc", 5), ([], False))
        self.assertEqual(sv.twitch_vods("a b", 0), ([], False))
        self.assertEqual(sv.twitch_vods("gone", 0), ([], False))


if __name__ == "__main__":
    unittest.main()
