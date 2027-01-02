# Channel and VOD search

Moved out of cloud/README.md on 2026-12-19 (word for word). Shared parts (database, progress, web build) stay in
cloud/README.md; read it first.

**Platforms and nickname search (2026-12-04, user).**
Highlights docs carry `platform: chzzk | soop | twitch` (missing = chzzk; twitch VODs - cloud/kinds/highlight.md "Twitch VODs"; twitch search below); 편집 projects get `source {kind: "vod", platform, vod,
s, e}`. The page cannot reach the platforms, so search goes through the session:
`searches/<qid> {platform, q, state pending | done | error, statusText, channels [{id, name, followers, verified,
vods [{no, title, date (YYYY-MM-DD), dur (s)}], more}]}`, request `{kind: "search", qid, channel?}`. On a plain search
write up to 8 channels (with `img`, a small data-URI profile picture), each with its latest 20 replays; with `channel`, append the next 20 to that channel and set
`more`. Set `state: done` (or error + Korean statusText). Measured 2026-12-04, both reachable from this container:
- chzzk: `api.chzzk.naver.com/service/v1/search/channels?keyword=<q>&offset=0&size=8` -> content.data[].channel
  {channelId, channelName, followerCount, verifiedMark}; replays `service/v1/channels/<id>/videos?sortType=LATEST&
  pagingType=PAGE&page=<n>&size=20` -> content.data[] {videoNo, videoTitle, publishDate, duration}, totalCount.
- soop: `sch.sooplive.co.kr/api.php?m=bjSearch&v=3.0&szKeyword=<q>&nListCnt=8` -> DATA[] {user_id, user_nick,
  favorite_cnt, ...}; replays `chapi.sooplive.co.kr/api/<user_id>/vods/review?page=<n>&per_page=20&orderby=reg_date`
  -> data[] {title_no, title_name, reg_date, ucc.total_file_duration (ms, not verified)}, meta.last_page.
  SOOP VOD chat and video download are not tested (yt-dlp has a soop extractor; chat guess: videoimg ChatLoadSplit).
Delete old `searches` docs (older than a day) when handling a new one.
**Searches must work without the repository** (2026-12-04: a trigger run landed in a worker with no checkout, no
add_repo and GitHub auth refused, and errored). A copy of the script lives in the db at `config/tools.search_py`; the
trigger prompt has a run write it to /tmp and use it. **After any change to cloud/search_vods.py, set config/tools
again** (search_py = file text, updatedAt).
**Output format (2026-12-04, VOD cards with thumbnails):** the script prints `{"channels": [...], "vods": {cid:
{"vods": [{no, title, date, dur, thumb}], "more"}}}`. Write `channels` (each with `img`, `last`, `count`, `more`, no vods)
to searches/<qid> and **one doc per channel** to `searches/<qid>/ch/<cid>` = that vods entry (also for 0 vods - the
page shows skeletons until the doc exists). thumb = 192x108 JPEG data URI (~5 KB); a channel doc is kept under 200 KB
(db documents max 256 KiB, whole db 100 MB - delete searches older than a day with their ch docs). "더 보기"
(`--channel`) appends to the channel doc. Old searches with vods inside the channel still render.
Script: `python cloud/search_vods.py <platform> <q>` prints the channels array (8 channels x latest 20 replays);
"더 보기" = `--channel <id> --page <n>` with n = len(vods) / 20 (the request has no page), append and set `more`.
The page wakes the session through the trigger on every search (fire_trigger worked on 2026-12-04; the run then
failed only because the repository folder was gone after a container restart - the trigger prompt now clones it).

**Twitch search (2027-01-02, user: "트위치도 검색 기능 넣어줘").**
`searches/<qid>` with `platform: "twitch"` is handled by the same script: `python3 cloud/search_vods.py twitch <q>`
(also `--channel <login> --page <n>`); `cloud/run.py` needs no change. Channel `id` is the Twitch login; a channel whose
display name differs from the login is shown as `name (login)`; `verified` = partner; dates are KST. `<q>` may be a
nickname, a login or a channel link. Source (gql.twitch.tv, no login, unofficial, measured 2027-01-02):
- channels: the site's search box suggestions (persisted operation `SearchTray_SearchSuggestions`), plus the query
  itself when it is a valid login; then one `users(logins: [...])` request for name, followers, partner, picture and
  the latest 20 archives of each. Sorted by followers, 8 channels, an exact login match always kept.
  The full search (`searchFor`) answers "failed integrity check" without a browser; do not work around it.
- replays: `videos(first: 20 * (page + 1), type: ARCHIVE, sort: TIME)`, last 20 kept. Cursor paging (`after`) fails the
  same integrity check, so a channel lists 100 replays at most (`more` false from there).
- pictures are on static-cdn.jtvnw.net (192x108 thumbnails, 70 px avatars); a replay still being recorded has none.
The web page asks the web app first (`/api/tools`, answered by the app itself for twitch, result carries
`platform: "twitch"`); a session only gets a twitch search request when that failed and a run has reported the cap
`twsearch` (cloud/caps.json), because a run without this version would search SOOP for it.
