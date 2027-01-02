# Highlight find and download

Moved out of cloud/README.md on 2026-12-19 (word for word). Shared parts (database, progress, web build) stay in
cloud/README.md; read it first.

## Highlight requests (2026-12-04, 하이라이트 tab)

A highlight extraction tab separate from the edit tab: unlike a summary timeline, it only picks highlights, sets each
one's range and lets the user check the range before downloading. So there is no summary timeline: the result is a list of clip candidates the user checks, adjusts and downloads.
Own collection `highlights/<hid>`, own request kind `{kind: "highlight", hid, step}`; never touches `projects`.
Fields: `title, platform (chzzk | soop | twitch, missing = chzzk), vod (CHZZK video number; for twitch the Twitch video id, see "Twitch VODs" below), from, to (percent of the VOD), prompt, status, statusText, heat [chat count
per bin], items [{id, s, e, title, why, hot, pv, ps, pe}], edits {id: {s, e}}, dl {id: {s, e, q, at}} (page), files {id: {name, size, s, e, at,
pieces [{id, size}]}}` (VOD seconds everywhere).

**step "find"** (also `more` on a re-run):
1. `status: working`, Korean `statusText` per step. Range = from..to percent of `duration`
   (`api.chzzk.naver.com/service/v2/videos/<vod>`).
2. Chat + score: **`python3 cloud/highlight_find.py <vod> --from <from> --to <to> [--transcript <words.json>] [--save-chats <f> | --chats <f>]`** (2026-12-18: works for every user, no private repo needed; 2026-12-19: it also sends the account's own db situations, see ROUTINE.md). It downloads the chats and the channel's clips, and the web app scores them (`/api/agent` op `highlight`, same agent key as `cloud/kedb.py`); the scoring code is not in this repo. If the server fails and a private notes checkout is present it falls back to that copy; otherwise it exits with a Korean error - set the request to `error` with that text.
   Output `{heat (<= 300), heatT [start s, bin s] (write it to the doc with heat), items [{id, s, e, level, wf, wi, bonus, situ, title, why, samples, ps, pe, score}]}`; `level` is
   0-10 and `score.raw` keeps each span's total - when `more` adds spans to a doc, rescale every item's level over the doc's
   `score.raw` the same way the script does. `why` names only the situation type ("상황 자료 47형 · ...") - never a source.
   Scoring details are in the private notes (KE-M/docs/highlight_score.md); do not write them in public files or the page.
   **Channel emotes:** CHZZK stock emotes are already classified. If the output has `emotesTodo` (channel emotes used 3+ times with no class yet), classify each one yourself from its name (and `with`, the text sent next to it) into `laugh`, `wow` (surprise, awe), `shy` (embarrassed, confused), `cute` or `none`, save them with `python3 cloud/emotes.py save <channelId> '{"<name>": "<class>", ...}'` (`channelId` is in the output), then run step 2 again with `--chats <saved file>` (always pass `--save-chats` on the first run). Unsure names are `none`. Classes are stored per channel in the db (`emotes/<channelId>`) and reused by later runs.
   **At least 7 items (2027-01-02, user; every platform):** when fewer spans pass, the script fills the list to 7 with the
   next best ones, marked `weak: true` and "기준보다 약한 후보" in `why` (keep both in the doc). It returns fewer only when
   the range is too short or the chat too thin for 7 separate spans. In step 4 do not drop an item if that leaves fewer
   than 7. The request's prompt comes first: when it asks for a number below 7 or only for certain moments, follow it.
   With fewer than 7 for any other reason, say so in `statusText`, e.g. "후보 4개 · 채팅이 적어 더 찾지 못했습니다".
3. No audio or transcript step: highlights are scored from chat and clips only (span transcription took about 10 min per VOD and was dropped).
4. The session reads each item's `samples` (+ transcript) the way CTM's prompt does: rewrite `title` as a 10-15
   character Korean noun phrase (🔥 spans may quote a chat meme), drop plain chatter (not below 7 items, step 2), move `s, e` onto speech-run
   boundaries (CLAUDE.md cut rules: never mid-sentence, a beat before the setup, end after the reaction), keep `why`,
   `hot`, `id`, `score` (per-row breakdown shown as 상세 점수 in the card: peak, laugh, wow, don, users, f_*, i_*, wf, wi, bonus, situ, situTags, got, need, hits - numbers and family names only). Do not write `samples` into the db (chat text stays out of the page; `level` and `situ` may stay).
**Range cutting** = `cloud/chzzk_clip.py <vod> <s> <e> <out> [--height 360 | --copy]`: v2/videos gives videoId + inKey,
neonplayer `vodplay/v2/playback/<videoId>?key=<inKey>` returns a DASH MPD whose `PD_*` renditions are progressive mp4s
that ffmpeg seeks over HTTP (measured: a 75 s 360p preview in 20 s, ~1-1.8 MB). yt-dlp failed on the same VOD.
5. Preview per item: VOD time `ps = s - 10`, `pe = e + 10` (clamped), 360p 30 fps crf 32 with audio, upload as an
   asset (`pv`). The page plays it and lets the user move start / end (±1 s, "지금 위치" = playhead).
6. `status: preview`, `statusText` e.g. "후보 8개 · 구간을 확인해 주세요". Clear old `edits` and `files` on a re-run.
   Whenever items leave the doc (re-run, score line), append their `pv` ids to `dropPv`: the session cannot delete
   assets, so an editor's page deletes them on its next open and clears the list.


**step "download"** (one row at a time): the page writes `dl[id] = {s, e, q, at}` and sends `clips [{id, s, e}]`,
`quality` best | 1080 | 720. Do not change the doc `status` for it. Cut the clip from the VOD stream at that quality
(re-encode, audio untouched - no filters), split into raw byte pieces under 15 MiB, upload them, write
`files[id] = {name, size, s, e, at: now, pieces [{id, size}]}` (pieces expire 3 days after `at`: the page deletes them and
sets `expired`, `pieces: []`) (or `{s, e, at, error: "<Korean reason>"}`). The row
button turns into 저장 when `files[id]` has the same s, e as the row's current range. Watch the 1 GiB asset store:
if a clip would not fit, write the error saying how much to free (delete old highlight docs or projects).


## Twitch VODs (2027-01-02)

A highlights doc with `platform: "twitch"` comes from a pasted VOD link or from the nickname search (cloud/kinds/search.md "Twitch search"); `vod` is the Twitch
video id. Every step above applies with these differences:

- **find**: `python3 cloud/highlight_find.py <vod> --platform twitch --from <from> --to <to> [--save-chats <f> | --chats <f>]`
  (always pass `--platform twitch`; without it the number is read as a CHZZK video). It reads the chat replay and the
  VOD's clips, each with its place in the VOD, from Twitch's web GraphQL endpoint (`gql.twitch.tv`, no login; unofficial,
  it can change without notice) and sends them to the same score op. Measured 2027-01-02 on one VOD: about 26,000
  messages in 4 min (about 60 a page), 54 clips in one call (at most 100 are listed). Since 2027-01-02 it reads six
  5-minute ranges at a time (72,000 messages of a 3-hour VOD in about 3 min), so let the command finish instead of
  writing your own download. Write a progress line before it on a long VOD. A wrong or removed id exits with a Korean error - write it as the request's error.
- **Output**: the same shape, scored against the chat around each burst (`why` says "주변 채팅의 N배", or
  "웃음·놀람 반응이 주변의 N배" where the reactions jumped but the total did not - usual on a chat that is busy all the
  time), plus
  `dropped [{s, e, peak, why: "greet" | "spam"}]` - bursts left out because chat was greeting or saying goodbye, or was
  emote spam. Do not add them back unless the prompt asks for such moments. Scoring details stay in the private notes.
- **Emotes and words**: Twitch emotes arrive as `{:Name:}` like CHZZK ones. Third-party emote names and reaction words
  arrive as plain text, so `emotesTodo` also lists words chat sent alone many times (`word: true`). Classify both kinds
  from the name (and `with`) into `laugh`, `wow`, `shy`, `cute`, `hi` (greeting or goodbye; Twitch only) or `none`
  (decoration, cheering, dancing, a plain word - anything that is not one of the others), save them with
  `python3 cloud/emotes.py save <channelId> '{...}'` (`channelId` from the output, `twitch-<id>`) and run the find again
  with `--chats <saved file>`. The greeting and emote-spam filter only knows what was classified, so do this before
  trusting the list; two rounds at most per find (a busy channel lists more names than matter).
- **Titles**: still a 10-15 character Korean noun phrase, also when chat is in another language.
- **Range cutting** (previews, downloads, a 편집 source): `python3 cloud/twitch_clip.py <vod> <s> <e> <out> [--height 360 | --copy]`,
  same arguments as `chzzk_clip.py` (`cloud/run.py` picks it for the download step). It asks Twitch for a playback
  token and cuts from the HLS playlist with ffmpeg. A real run cut a preview this way on 2027-01-02. A
  subscriber-only or removed VOD exits with a Korean error - write it as the step's error.

**Records:** the VOD number lives only in the highlights doc (record rules: private notes). Never post comments to CHZZK or Twitch.
