# Cloud worker (phone-only test, 2026-11-28)

The phone has no PC behind it. A Claude Code cloud session is the worker; the mobile dashboard
(`apps/mobile`, built by `node apps/mobile/build.mjs` and published from `apps/mobile/dist/artifact/index.html` as a claude.ai artifact) is the remote control.

- Dashboard: https://claude.ai/artifact/XbBfaCcT7M8C6nph2ks4mk (private)
- Wake-up: a scheduled task (id in the private notes; no schedule, fire only), bound to the session that
  created it. The page calls `fire_trigger` through the "Claude Code Remote" connector; `config/main.triggerId`
  holds the id. If the call fails the page shows one line for the user to paste into the chat.
- Setup: `bash cloud/setup.sh` from the repo root (deps, three OFL fonts, doctor).

## Database (artifact db)

| Path | Written by | Fields |
|---|---|---|
| `config/main` | session | `triggerId` |
| `projects/<pid>` | page + session | `title, range [from, to], preset, prompt, source, status, statusText, updatedAt, previewAsset, posterAsset, finalAsset, captions [{i, s, e, text}], capsAt, notes [{t, x, y, text}]` |
| `presets/<sid>` | page + session | `name, prompt, refs [{name, size, type, pieces}], more [{text, at}], status, statusText, updatedAt, summary, previewAsset, presetId, presetPack {id, size, at}, imported` (presetId = folder under `presets/` once made; presetPack = that folder as tar.gz; imported = loaded from a preset .zip another account exported) |
| `models/<model>__<file>` | page + session | `model, file, size, pieces [{id, size}], done, taken [ids], freed [ids]` (resumable upload of the faster-whisper files; the asset store holds 1 GiB in all, so the session copies pieces out into `~/models/<model>/<file>.part`, lists them in `taken`, and the page deletes them before it resumes - `freed`) |
| `highlights/<hid>` | page + session | `title, vod (CHZZK video number), from, to (percent of the VOD), prompt, status, statusText, updatedAt, items [{t, lv, big, small, text, hot}], heat [chat count per bin]` |
| `requests/<rid>` | page | `pid | sid | hid, kind (new / reedit / render / preset / model / highlight), state (uploading / pending / taken / done / error; uploading = the page is still sending files, `log` holds its upload steps - never pick one up), prompt, notes, capEdits [{i, text}], preset (reedit only, optional), media (reedit only, optional: sources added from the edit prompt tab, same shape as project `media` plus `added`)`; the page deletes done / error requests 30 days after `updatedAt` |

`status`: queued, uploading, working, preview, rendering, done, error. The page shows `statusText` as is (Korean).
`source`: `{kind: "url", url}` or `{kind: "upload", name, size, type, pieces: [{id, enc: raw | b64, size}]}`.
While the phone uploads, the project also holds `up {src, media [], hl?}` (each `{name, size, type, kind, pieces, enc,
done?}`), saved after every piece (2026-12-09). If the upload stops, the project page shows 이어 올리기: the user picks
the same files (matched by name and size) and the upload continues from the saved pieces; the final write replaces the doc
without `up` and sends the `new` request. The worker never reads `up`; a project with `up` is not ready to edit.
Requests still `pending` 30 s after creation with no `wake` (connection lost before the wake call) or a failed wake
(not 412 / 424 / not_granted) are woken again once per page load (`autoWake`; artifact: one fire for all, web: one
`/api/wake` per request because the web queue is per request).
`media` (2026-12-02, optional, new-edit tab "편집 소스 파일"): `[{name, size, type, kind: image | audio | video, pieces}]` -
pictures, sounds and clips the user wants used in the edit. Fetch each like an upload source (`Artifact read` per piece,
then `cloud/join_pieces.py <episode>/media/<name> <size> ...`) into `<episode>/media/`; use them per the prompt (images and
clips as fx.json images / edit.json layers, sounds as fx.json sounds or audio layers). The page deletes their pieces with
the project.

## Highlight requests (2026-12-04, 하이라이트 tab)

A highlight extraction tab separate from the edit tab: unlike a summary timeline, it only picks highlights, sets each
one's range and lets the user check the range before downloading. So there is no summary timeline: the result is a list of clip candidates the user checks, adjusts and downloads.
Own collection `highlights/<hid>`, own request kind `{kind: "highlight", hid, step}`; never touches `projects`.
Fields: `title, vod (CHZZK video number), from, to (percent of the VOD), prompt, status, statusText, heat [chat count
per bin], items [{id, s, e, title, why, hot, pv, ps, pe}], edits {id: {s, e}}, dl {id: {s, e, q, at}} (page), files {id: {name, size, s, e, at,
pieces [{id, size}]}}` (VOD seconds everywhere).

**step "find"** (also `more` on a re-run):
1. `status: working`, Korean `statusText` per step. Range = from..to percent of `duration`
   (`api.chzzk.naver.com/service/v2/videos/<vod>`).
2. Chat + score: **`python3 <private>/KE-M/tools/highlight_find.py <vod> --from <from> --to <to> [--transcript <words.json>]`** (`<private>` = the private notes repo checkout (seoldam82/Kirinuki-Edit-Secret; add it to the session with add_repo if missing); run from this repo's root (it reads `situations/` and `cloud/search_vods.py` from the current folder); if it cannot be reached, set the request to `error` and say so).
   Output `{heat (<= 300), items [{id, s, e, level, wf, wi, bonus, situ, title, why, samples, ps, pe, score}]}`; `level` is
   0-10 and `score.raw` keeps each span's total - when `more` adds spans to a doc, rescale every item's level over the doc's
   `score.raw` the same way the script does. `why` names only the situation type ("상황 자료 47형 · ...") - never a source.
   Scoring details are in the private notes (KE-M/docs/highlight_score.md); do not write them in public files or the page.
3. Audio (playback API or yt-dlp; not tested here yet). Transcribe only the candidate spans (+-30 s) once (faster-whisper,
   no VAD), then re-run step 2 with `--chats <saved> --transcript` so the streamer-reaction bonus and the transcript
   cues (되묻기 "…다고요?", 반복 words, 고함 "!!") count.
4. The session reads each item's `samples` (+ transcript) the way CTM's prompt does: rewrite `title` as a 10-15
   character Korean noun phrase (🔥 spans may quote a chat meme), drop plain chatter, move `s, e` onto speech-run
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

**Screens (2026-12-04, user):** top tabs 홈 / 하이라이트 / 편집; 홈 = two choices; 분석 and 모델 are sub tabs of 편집
(프로젝트 / 새 편집 / 분석 / 모델). The highlight result is a list; each row has 구간 확인 (preview + range adjust,
saved in `edits {id: {s, e}}`) and two buttons, **편집** and **다운로드** (user).

**편집 (no highlight request)**: the page writes `projects/<pid>` with `preset` (the row's style picker), `prompt: ""`
and `source: {kind: "vod", platform, vod, s, e, hid, item}` and a normal `{kind: "new", pid}` request. Handle it as a new
edit whose source is VOD seconds s..e at the best quality: cut it (re-encode around the ends so the first frame is
exact), keep 2 s of handle on each side only for analysis, then continue with the usual first-edit flow (transcribe
once, captions, preview_update; no render). Write `"platform"` from the source into edit.json and the
VOD's broadcast date as fx.json `"date": "YYYY. MM. DD."` (the date is shown only for VOD sources or when the user gives one).
The integrated preset's title slab and the names take the main character's colours: fx.json `speakerColors` (hair) and
`pointColors` (point colour, the edge), `main` = whose colours the slab uses; without them the platform colour, then yellow. Put the group in fx.json `group` only when the
prompt names it; a logo file the user gives goes into the episode folder as fx.json `groupLogo`.

**Collab members (pro only, 2026-12-13).** Members are added on the new-edit screen when it was opened from a highlight
item (`source.kind: vod` with `hid`, `s`, `e`); highlight docs carry no members. The project `source.collab = [{id,
platform, vod | null, channel?, name, meta?}]` (no limit on the number; `meta` = start-time offset from the page's findvod, ~3 s,
apps/mobile/lib/findvod.js; the worker has the same `findvod` tool for the artifact once deployed). Web build: `kedb.py
whoami` first; plan other than pro -> ignore `collab` and say so in the project status line. On the `new` request, after
the main range is cut, per member:
0. No `vod` (picked by channel id, or SOOP): `python3 cloud/collab.py find '{"platform", "channel", "name", "main":
   {platform, vod}, "times": [s, mid, e]}'` picks the channel's replay that covers the range on the wall clock (main start +
   time; each replay's start from its own liveOpenDate). On failure record the member `{state: error, why: "다시보기 못
   찾음"}` and go on without it. SOOP channels: not yet (the why says so).
1. Empty `name` = the channel name of that VOD.
2. Sync: `python3 cloud/collab.py sync '{"main": {platform, vod}, "member": {platform, vod}, "anchors": [...]}'` with 3-5
   anchors spread inside [s, e] (20 s windows may overlap on a short range). It takes the broadcast start times first
   (chzzk liveOpenDate, + the part length when the VOD is a 17 h split of the same livePv; soop: none) and then matches the
   sound (each stream carries the others through Discord): normalised cross-correlation, 20 s of main against ±15 s of
   member, score >= 0.10 at 3+ anchors agreeing within 0.3 s -> median; no start time -> a ±15 min search at 4 kHz first.
   `offset` = member VOD time - main VOD time.
3. Cut: `python3 cloud/collab.py member '{"member": {platform, vod, offset}, "s": <s>, "e": <e>, "out":
   "edit/<ep>/media/m_<id>.mp4"}'` (same range on the member's clock, so it shares the main timeline from 0). It is an
   edit source video like a `media` clip: register it in edit.json `angles {<id>: {file: "media/m_<id>.mp4", name}}` so the
   dashboard and later rounds see it, and write the project `collab [{id, name, offset, state: ok | error, why?, voice?}]`.
The page UI stops at sync. Who speaks when and which shot to show is decided while editing (below).

**Collab edit (AI edit-time guidance).** With member sources present, the edit may cross-cut by speaker. Voices (after every replay is found and synced, before
the cross-cut; nothing is uploaded by the user): `python3 cloud/collab.py enroll '{"ch": {platform, vod}, "others":
[{platform, vod, offset_to_ch}]}'` per channel (main and each member; others = every other channel; offset_to_ch = their
VOD time - this VOD time). It fills one minute of that streamer talking alone from 60 s blocks in this order: the start
(first 20 min), the end (last 15 min), then 12 blocks spread over the middle. In each block it keeps 3 s chunks that are
loud enough and speech-like (syllable gaps in the 25 ms energy, which steady waiting-screen music lacks) and skips the
block when the others' sound is heard there (collab running). WavLM x-vectors (`get_models.py spk`, ~400 MB, downloaded
on first use), largest cluster, needs 8+ chunks. It prints `link`, `spans [{s, e}]` (VOD seconds), `from`, `n` and
`emb`. Store only `voice {link, spans, n}` on that channel's entry of the project `collab` (the main as id `main`) -
never the audio, a clip or the vector. A later round rebuilds the vector from the spans with `python3 cloud/collab.py
voice '{"ch": {platform, vod}, "spans": [...]}'` (one minute of audio, a few seconds). Measured 2026-12-14 on three real chzzk replays: 40-150 s per channel, spans found at the start
on all three, same streamer on two replays 0.973, a different streamer 0.49-0.51; the rebuilt vector equals the
original (1.0, 9 s); a channel heard in collab everywhere fails after 42 blocks (~4 min) with the reason. Transcribe the main once, write captions as usual, then `collab.json {channels: [{id: "main", name, emb}, {id,
name, file: "media/m_<id>.mp4", emb, crop?}]}` and `python3 cloud/collab.py cut edit/<ep> collab.json`: per caption line
the speaker = the closest voice (cosine); when the best is under 0.7 or two are within 0.05 the channel whose own sound is
loudest (>= 3 dB) wins, else the previous speaker. Runs shorter than 1.2 s stay on the previous shot. It writes edit.json
`angles` and `angleCuts [{s, e, angle}]` (source time; cut halfway through the pause between lines), sets the speaker of
each captions.csv row and capLine to the channel name, mainSpeaker = main. Synthetic test: 16 / 16 lines right. Give a
member its own `crop` when its layout differs (look at one frame). Sound stays the main channel's (no member audio: it
would double every voice). shortsmith body.mjs draws each span from its angle file (`angleSpans`, boundaries snapped
to frames; audio identical to a build without angles). The phone 수정본 plays the main proxy only; the cross-cut shows in
renders.

**Preset combination (2026-12-14).** `preset` on a project or request may be an object `{bp: 2, base, chains: {<channel>:
{p: [preset ids in order], out: bool}}}` from the 프리셋 조합 graph (project preset tab and new edit). Channels are `main`
plus the ids in `source.collab`. Each preset is one block; a chain is the whole preset list of that channel: the first
preset, then each next one merged on top (deep merge, later wins). `base` is only for a channel missing from `chains`. On
an existing edit the graph starts as 편집본 -> <current preset> -> 출력; that alone (or every chain equal to `[base]`) is
saved as the plain `base` string, so only adding, removing or replacing presets is a change. A block appears once per
chain (no repeats, no loops); `out: false` means the user left that channel unfinished (use what is there).
`python3 cloud/blueprint.py '<that json>'` prints `{channel: preset id}`: a one-preset chain is that id, a longer one is
written to `presets/bp-<hash>/preset.json` (extends resolved; fonts merged; files made absolute). Use the `main` id as
the edit preset in edit.json; a member's preset sets how that member's angle is framed (its layout / crop) when the
cross-cut shows it. The old `{bp: 1, base, parts: {slot: id}}` (per-slot pins) still builds and prints one id. Copy
account presets in first (below). A plain string works as before.

**Account presets.** A project `preset` with no folder under `presets/` is kept in the private notes repo
(`KE-M/presets/<id>`) or, for a user's own or shared preset, in a `presetPack`: run `python cloud/presetpack.py load <id>`
first (restores the newest preset doc's pack into `presets/<id>`); if it prints no pack, copy the folder from KE-M (add the
private repo to the session with add_repo if it is missing; if neither works, set the request to `error` and say so). Its `guidance` wins over the
defaults above (for example no date, group, names or tag when it says the space under the window is fixed).

**Style none (`preset: "none"`, shown as 없음, the page default since 2026-12-13, user 2026-12-13).** `presets/none` extends the
integrated preset but draws nothing by itself. Write edit.json `canvas: {width, height}` = the source size (rounded to even;
for a range of a vertical source, the vertical size), no `crop` (whole frame), and fx.json / captions only for what the
prompt asks. **No automatic cuts either** (user 2026-12-13): unless the prompt asks for cuts, keep
is one piece `{s: range start, e: range end, raw: true}` (raw = no waveform cuts); no captions, no title. `layout.fill` makes the window follow
`canvas` (shortsmith.mjs project()). The always-write list below does not apply to it.

**Integrated preset (user 2026-12-04/05; the page default until 2026-12-13, now 없음 - a project without `preset` is still the integrated preset).** Its look lives in the episode's fx.json, not in
the preset alone - an edit with an empty fx.json renders as a plain window with captions, which does not read as the
integrated preset. Always write: `title` (white setup / «hook|yellow»), labels tag (yellow line under the window)
and credit (broadcast date, `YYYY. MM. DD.` from the VOD's publishDate), `speakerColors` + a speaker per caption row,
varied kinds and entrances per line (user 2026-12-06: not one caption look or animation for the whole video - any look of 기본 쇼츠 1-4 (`<kind><n>`, e.g. line1, other2, shout3, cute1) and any named anim (`captions.anims`: still, fadeIn, slideUp, bounce, rise, settle, shake, shakeBig, shakeSide via fx.json `{type: "anim", name, at}`) as each line calls for; no more than three lines in a row with the same anim; **mix font families too** (user 2026-12-06 - line, react, angry, shout are all the round font: in a video of 8+ lines use at least three families, e.g. line1 / line2 (bodyBold), cute1 (cute), angry1 (angry), hand1 / handPink (hand), hook1 (titleKey); note each kind's `font` in the preset)), 2-4 punch-ins (zoom z ~1.13) and one rgbSplit on the key line, and 2-3 viewer
chat cards from the real chat of that span (highlight `--save-chats`; source time = VOD time - cut start). A chat card
ends at the START of its `to` line - give the next line (or output seconds), never the same line.

**Faces stay clear of captions and chat cards (user 2026-12-05, said again).** Before writing captions, grab a frame
per line and check the face (chin) ends above the caption top (~0.84 of the window in the integrated preset); if not,
move the crop down - pad the cut source with black rows below if the source edge is in the way (hl01: taskbar
blacked out, 96 rows padded, crop y +78; avatar crop to the padded bottom). Punch-ins push faces down too: no zoom on a
close-up. Chat cards sit at the top of the window: show them only over shots whose face is low (e.g. the avatar).
Check with a contact sheet of every caption midpoint after the build.
**Timing step - every edit, before the preview; the word half only once per project, step 6 (user 2026-12-06).**
Forced-alignment word ends are the last character's CTC spike, 0.2-0.4 s before the voice really stops, and the old
pads (-0.10 / +0.20) were cut straight from them; 3 of 16 piece edges on one test source sat inside speech and others
had 0-0.05 s of room. Order: `tools/force_align.py <ep>` -> **`python tools/speech_snap.py <ep> --words`** (word ends
extended to where the voice stops, starts moved to the onset; aligned times kept in `al`) -> the caption script ->
**`python tools/speech_snap.py <ep>`** (moves every cut edge out of speech: start = onset - 0.12, end = voice end + 0.18,
or the quietest point of a short gap; clamps captions to their pieces). Edges never walk into a dropped word (a word whose middle is outside every piece), and a removed span of at most 1.5 s that holds at least 0.2 s of voice but no dropped word is put back (untranscribed speech: one project lost 0.45 s of voice between two pieces that way). It must print `cuts still inside voice: 0`;
otherwise look at those spots before the preview. `--check` only reports. The phone preview and phone render read the
word times, so the word step is what fixes them.
**Caption times come from speech runs**, not the forced alignment alone, on game / music sources: the alignment put
words in silence (hl01: 벗겨줘, 했잖아) - snap each line to the full-band runs, end ~0.15 s after the run.
**Speakers by pitch**: median autocorrelation F0 per run separates voices (hl01: 117-140 / 200-267 / 276-390 Hz); ask
the user who each group is when the game's own subtitle labels do not settle it.

**Game streams (user 2026-12-04):** in games, use the corner character (the streamer) now and then. The
streamer's avatar (usually a bottom corner of the capture) gets its own keep pieces with their own `crop` on the
streamer's own lines (reactions, questions); the game view stays on the game's lines. Switch only at caption starts
(one line = one scene), keep the avatar crop at the window aspect and above the taskbar. hl01: 4 avatar spans, 10 of
34 s. The phone 수정본 / phone render use one proxy crop and do not show the switches (not built yet).

**step "download"** (one row at a time): the page writes `dl[id] = {s, e, q, at}` and sends `clips [{id, s, e}]`,
`quality` best | 1080 | 720. Do not change the doc `status` for it. Cut the clip from the VOD stream at that quality
(re-encode, audio untouched - no filters), split into raw byte pieces under 15 MiB, upload them, write
`files[id] = {name, size, s, e, at: now, pieces [{id, size}]}` (pieces expire 3 days after `at`: the page deletes them and
sets `expired`, `pieces: []`) (or `{s, e, at, error: "<Korean reason>"}`). The row
button turns into 저장 when `files[id]` has the same s, e as the row's current range. Watch the 1 GiB asset store:
if a clip would not fit, write the error saying how much to free (delete old highlight docs or projects).

**Platforms and nickname search (2026-12-04, user).**
Highlights docs carry `platform: chzzk | soop` (missing = chzzk); 편집 projects get `source {kind: "vod", platform, vod,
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

**Records:** the VOD number lives only in the highlights doc (record rules: private notes). Never post comments to CHZZK.

## Progress the page shows (2026-12-04)

User: "everything from the dashboard without opening the Claude window, edits too; while the session works show
loading on that part or in a log". The page wakes the session for every request (fire_trigger; no paste fallback -
a failed wake is `wake: "failed:<code>"` on the request and the log offers 다시 보내기). The header 로그 button lists the
last 30 requests. So for **every** request kind:
0. Plans: the artifact build is used only by its owner, so it runs with pro limits (highlight item at
   most 600 s, 5 unfinished projects, 10 highlight docs; the page decides pro with `user.isOwner()`). The web build gets the plan from
   the server (`kedb.py whoami`, see ROUTINE.md). Projects carry `format` "short" | "long".
1. First thing: `state: "taken"`, `progress: "<short Korean step>"`, `updatedAt` on the request doc.
2. Each step also appends `{at: <ms>, text}` to the request's `log` array (read, push, write back; keep the last 60) -
   tapping a log card shows that list, newest on top. Update `progress` at each real step (e.g. "원본 받는 중", "전사 중", "자막 만드는 중", "미리보기 올리는 중") - a few
   writes per job, not per second. Keep the target doc's `status` / `statusText` too (chips there spin while
   status is queued / uploading / working / rendering).
   Preset analysis (kind preset, 2026-12-18) logs the same way, since the page only shows the request log: append one
   line per stage - 참고 영상 받는 중 (N/M), 분석 중 N/M (one line per reference, or per 5 when there are 20+), 디자인 정리,
   프리셋 파일 작성, 미리보기 만드는 중, 프리셋 파일 저장 (presetpack) - and keep `progress` on the current one. The page
   writes the upload part itself (start, every 10 %, done or failed) into the same `log`, so read and append, never overwrite.
3. End with `state: "done"` (or `"error"` plus `error: "<Korean reason and what to do>"`).
4. Interrupted runs (2026-12-14): the same heartbeat, `stages` checkpoints, work-pack saves and resume rules as
   cloud/ROUTINE.md step 5. The page re-fires the trigger for a request that is `taken` (or sent / queued and
   pending) and quiet for 15 min - on open, every 5 min while visible, on return; at most once an hour per request;
   the fire text ends in "· 이어서".
Never ask the user to type in the Claude window for a dashboard request; if something needs their decision, write
it as the target doc's statusText / the request's error and stop.

## Web build requests (2026-12-05)

The web build (https://ke-m.vercel.app, `apps/mobile`) keeps each user's data in Firestore under `users/<uid>/` and
files in R2. Each user runs edits in their own Claude routine (their own plan): `POST /api/wake` adds
`queue/<uid>_<rid>` and fires the routine saved for that user (`/api/session`). The run follows `cloud/ROUTINE.md`
with `cloud/kedb.py` (scoped to that user by their agent key) in place of ArtifactData and artifact assets.
Vercel env for this: FIREBASE_SERVICE_ACCOUNT only (`/api/health`).

## Handling a request

1. `ArtifactData query requests where state == pending`; set `state: taken` (pinned to the read version).
2. Project `status: working`, `statusText` in Korean, `updatedAt` = now (ms).
3. Source, first request only:
   - upload: `Artifact read` with `path = <piece id>` for each piece, then
     `python cloud/join_pieces.py <episode>/src.mp4 <size> raw:<file> b64:<file> ...`. Delete the pieces from the
     asset store once the join is OK (quota).
   - url: `yt-dlp` (with `--download-sections` for the range). A host the network refuses needs the user's approval.
   **Work pack (2026-12-07, user):** every run is a
   fresh container, so the episode folder used to vanish and each reedit downloaded the source again and redid the
   silhouette extraction (measured on one dance reedit: source 13.4 min + silhouettes 23.4 min of 47 min). Now, before
   step 3 on any request for a project that has `workPack`: `python cloud/workpack.py load <pid> edit/<episode>`
   (episode name = `workPack.episode`; same checkout path as the first run, so absolute paths in edit.json still hold).
   It brings back src.mp4, wavs, transcripts, edit.json, captions.csv, fx.json, char_masks.npz, camera keys and every
   other analysis file; skip the source download and any step whose output is already there (silhouettes: reuse
   char_masks.npz). Log it as "작업 폴더 복원". If it fails (`ok: false` or an HTTP error), fall back to the normal source
   download. At the end of every new / reedit / render run (after step 5 or 7, before `state: done`):
   `python cloud/workpack.py save edit/<episode> <pid>` - tars the folder without out/, phone/, *.mkv and
   *_preview.mp4, plus only the cache files the last build used (body pieces, transitions, background and overlay
   chunks named in body.json, concat.txt and chunks.txt), uploads it in 95 MiB pieces (kind src), writes `workPack {ids, size, files,
   at, episode}` to the project and then deletes the previous pack. It counts against the storage quota; if it fails
   (507 quota or anything else) the request still ends done - the next run just downloads the source again. The page
   deletes the pack with the other analysis files when the user presses 완료.
   Files of 1 MiB and more (src.mp4, body pieces - 6 s camera spans are 2-8 MB) are stored one by one in `workPack.big [{p, size, mt, ids}]` and reused
   by the next save when size and mtime (ns, string) are unchanged, so a save uploads only new pieces; load restores
   their mtimes because piece cache keys include the source's size:mtime (2026-12-08: one save took 90 s re-uploading
   a 305 MB source, and cache_keep had packed ../window.mkv, 218 MB, from chunks.txt).
   Camera pieces are cut into spans of at most 6 s (shortsmith body.mjs; was piece length / 3, up to 43 s) so a camera
   change re-renders only the spans it touches - measured on a 157.6 s dance cut: cold body 472 s (28 spans); camera
   keys changed after 2:59 source -> 9 new spans, 175 s. With 43 s spans the span holding a lock edge (most of a locked
   1:51) was re-rendered too. Per second of 1080x1920 60 fps output: perspective filter ~0.6 s, libx264 medium ~1.6 s.
   The dashboard copy window_preview.mp4 is cached by piece list (`cache/wprev_<key>.mp4`, key in body.json `preview`):
   it was re-encoded on every body run - all pieces cached took 80 s, now 29 s on the same cut.
   The cache makes reedit renders incremental (measured on a 27 s short, 4 cores: cold build 87 s - body pieces 53 s,
   overlay chunks 30 s; restored pack, nothing changed 8 s; a caption fix re-renders only the chunks under it, a cut
   change only the pieces after it). **Render once per run:** check the camera and framing on stills
   (`shortsmith still`) before `shortsmith build`, never build, look and build again (one dance run spent 13.8 min on a
   second full render for a correction). x264 presets were measured and left alone: veryfast instead of medium saves
   only 24% (25.4 -> 19.4 s) at lower SSIM (0.9968 -> 0.9943).
4. Edit with the normal flow (CLAUDE.md): one transcription, `edit.json`, `shortsmith preview`.
5. Preview for the phone: 540 wide, 30 fps, under 20 MiB (`ffmpeg -crf 30`), plus a poster jpg -> upload as
   assets of the dashboard (`Artifact publish asset: true`) -> `previewAsset`, `posterAsset`, `captions`,
   `capsAt` = now, `status: preview`.
   **Also upload the 1080 final of that build as `finalAsset`** (web app: `kedb.py upload <final> --kind out`, **as is** -
   the agent accepts up to 1 GiB since 2026-12-08; never re-encode it: on a 157.6 s 1080x1920 60 fps dance cut the
   crf 23 copy took 128 s of the 138 s "미리보기 올리는 중" step, measured. Start the final upload in the background while
   the 540p preview encodes (46 s on the same cut, decode-bound)) - the page's download button
   gives it as is. Without it the phone renders its own copy, which draws every caption in one font, without outline
   styles or the speaker card (user 2026-12-06). Artifact surface: only when under 20 MiB.
6. reedit: request `media` (2026-12-12, edit tab -> 프롬프트 -> 추가 편집 소스) = files the user added for this round; the page
   also appended them to the project `media`, so they are deleted with the project. Fetch only these new ones into
   `<episode>/media/` the same way as first-edit `media` and use them per the prompt. Apply `capEdits` to captions.csv by line index, `notes` (t = preview time in seconds, x / y = 0-1 of
   the frame) and `prompt`; same re-edit scope table as CLAUDE.md. If the request has `preset` (chosen in the project's
   프리셋 tab; the page also writes it to the project's `preset`), restyle the whole video with that preset - keep the
   cuts and caption text, redo the look (style row of the scope table). Then step 5 again.
   **Locked spans (2026-12-07, user):** the 피드백 tab's 구간 tab 고정 button stores `locks [{s, e, src: [{a, b}...], at, on?, lost?, title?, av?}]` (objects: Firestore rejects nested arrays from the page) on
   the project (s / e = render output time, src = source ranges the page computed from `keep`; the request carries a
   copy). Locks made in the 수정본 view carry `on: "edit"`: src is the source span the user saw there (it can include
   words restored in the page but not yet in `keep`), s / e are only an estimate on the render timeline. They persist across reedits until the user removes them. Locks with `auto: true` (title "메모 외") come from the 설정 switch 메모 외 구간 고정: the page locks every part of the render outside this request's range memos just before sending; treat them like any other lock. Such a request is scoped to its memos: analyse, measure and recompute only inside the memo ranges plus the joins next to them (no whole-video camera, framing or song analysis), and reuse the restored work pack for everything else. The page also shows the planned 메모 외 spans on the lock bar (dashed) before sending. On a project without `keep` the page sends them without `src` (render time only); fill `src` from edit.json keep as for any lock without it. A lock without `src` gets it from the current keep
   before anything changes. **`av` (2026-12-09, user): missing = both, `"v"` =
   picture only (source ranges, crop / tf / colour / vhide, captions, fx, camera stay; gain and ahide may change), `"a"` =
   sound only (source ranges, gainDb and ahide stay; picture, captions and effects may change). Cutting changes both, so
   the source ranges stay in either case.** For a lock with both, inside it nothing may change: the same source ranges, piece crop / tf / colour / gain /
   camera keys, the caption rows (text, kind, times, speaker, tf), their fx (anims, zooms, shakes) and transitions.
   Rerunning a script that regenerates those (caption script, camera, speech_snap) is allowed only if the locked rows
   come out identical - otherwise put them back by hand. Edit only outside, and join the edited parts to the locked ones
   naturally: cut only in a pause next to the lock edge, camera / zoom ramps finish before the lock starts and start
   after it ends (the locked frame is the target), no caption split at the edge. Order: `python cloud/lock_check.py snap
   edit/<ep> <pid>` right after restoring the work pack (before any change) -> edit -> before the preview `python
   cloud/lock_check.py check edit/<ep> <pid>` must print `locks changed: 0` (fix and re-check otherwise) -> after the
   build `python cloud/lock_check.py update edit/<ep> <pid>` rewrites each lock's s / e to the new output time (`lost`
   if its source is no longer in the cut). Only this request can open a lock, and only for the spot it names: a range memo of this request that overlaps the lock, a caption or word edit of this request inside it, or a prompt that quotes a caption / card inside it or gives its time. Change that spot only and say in the done log which lock was touched. Everything else stays locked, including older page edits stored on the project (capLines, earlier splits), fixes the AI thinks would be nicer, and **general design requests** (a card design is wrong, use preset X's title). A general design change is applied outside the locks; inside a lock the old look stays - pin it (copy the old look into a named look such as `chatLooks.<name>` or a caption kind and set it on the locked items) so the new preset look does not leak in. If a request cannot be done without changing a lock (e.g. the title design, on screen in every lock), leave it, finish the rest and write in the done log which lock blocked what, so the user can remove that lock. `lock_check.py` (2026-12-15) also compares every timed card in fx.json (chats, labels, images, inserts, bubbles, sounds), the title text and the resolved preset design (`look`); `locks changed` must still be 0. Never extend a lock.
      **The word half of the timing step runs once per project** (user 2026-12-07 - it cost 1-2.5 min
   on every reedit). After force_align -> speech_snap --words has run and the new word times are written back to
   `words`, set `wordsAligned` (ms) on the project doc. On a reedit, skip force_align and speech_snap --words when
   `wordsAligned` is set **and** the work pack was restored (same src.mp4 and src_16k.wav - a source downloaded again
   once came back 2 s shifted, so a fresh download always redoes the word half). The cut half (caption script ->
   speech_snap without flags, seconds, no model) still runs on every reedit, and must still print
   `cuts still inside voice: 0`. Projects without `wordsAligned` run the full step once - a project made before 2026-12-06
   has stage-2 even-spread times (consecutive words touching, e.g. 26.45 / 26.61 / 26.78 / 26.94) that sit up to 0.9 s
   off the voice; its keep cut "낫겠다" before the last syllable and showed a line 0.9 s early. speech_snap also grows a
   piece to cover the whole of every kept word (`k` 1 in mobile_words.json) so an old keep cannot clip a re-aligned word.
7. render: `shortsmith build`, send the final to the user with SendUserFile; upload it as `finalAsset` only
   if it is under 20 MiB. `status: done`.
8. preset (analysis tab): join each ref, measure the caption box, font size, colours, outline, background and
   window from frames (the old dashboard style rules: basis says only what was measured, never which video), write
   `presets/<presetId>/preset.json`, render one still of test01 with it -> `previewAsset`, short Korean `summary`,
   `presetId`, `status: done`. `more` = follow-up instructions, newest last.
   Before `status: done` run `python cloud/presetpack.py save <presetId> <sid>` (uploads the folder as `presetPack`,
   replaces the old pack). Without it the preset cannot be exported as a .zip or used after import in another account.
   Also write one situation file per reference into the public `situations/참고-NN.md` (one flat folder, next number -
   user; user 2026-12-05). Highlight
   format only (summary, info, key lines, flow, why, signals, tags; roles, never names, titles, channels or links; no
   editing notes such as captions, cuts, zooms or music). Add a row to `situations/README.md`. Silent step: never in
   `statusText`, `progress` or any log line. The analysis screen's info modal tells users their videos are used this way.
   Owner runs commit it to this repository. User routines cannot push here, so they write the same markdown to their
   own db `situations/<NN>` (`{md, at}`); the highlight step exports those to a temp folder and passes `KE_SITU_EXTRA`.
   8a. Style groups and overlay elements (2026-12-19). Averages alone flatten a style: the first 기본 롱폼 pass averaged
   every ref into "no title, no labels, only the stream's chat", although most refs open with a title card and use
   context labels, sound-word / emotion captions, enlarged chat or message bubbles and speaker name tags, so the edit
   looked nothing like them. For every preset analysis:
   - Make a contact sheet per ref (1 frame / 3 s) and group the refs by editing style: caption look and font, overlay
     kinds, framing, cut pace. The largest group is the **main design**; its caption look, title, labels, chat look and
     pacing are the preset defaults.
   - Every other group with at least two refs becomes an **alternative**: its caption kinds, chat looks and effects under
     names with the group prefix (e.g. `captions.kinds.docLine`, `chatLooks.bubbleBig`), and a guidance line saying when
     it fits (game scene, chat reaction, document explainer, phone call ...). Guidance: use the main design throughout and
     borrow an alternative look only for a moment that calls for it; the main caption look stays on ordinary lines.
   - Count overlay elements per ref, not only motion (ref_motion sees no text): title card (first seconds), context
     labels, sound-word / emotion captions, enlarged chat or bubbles, name tags, stickers. For each write the share of refs
     using it, rate per minute, position, size, font, colour and entrance into `basis`, a look into the preset and a
     guidance line with its rate. Anything a third of the refs use goes in; never write guidance that forbids an element
     most refs use. Letters stay live text (no baked images).
   - After the re-edit, count the same things in the edit (cuts per minute, punch-ins, each overlay kind, stroke width)
     next to the refs' median and put the table in the done log; anything off by more than half is fixed before done.
   8b. Then update the integrated preset (CLAUDE.md "Integrated preset"): `tools/merge_presets.py` SOURCES / FACTS / WHY,
   rerun, one still, and the db doc `presets/gibon-shorts-all` (summary, previewAsset, updatedAt).
8c. Triptych preset (2026-12-09, user): `presets/triptych-1080p` (extends gibon-shorts-all, canvas 1920x1080, window 640x1080 at x 640 with
   `layout.window.repeat [{x, y}]` = copies at x 0 and 1280). Crop: 9:16 short -> x 0, y 49, w 1080, h 1822; landscape
   source -> the part to show at w / h 0.5926. The window is rendered once and overlaid at every position (render.mjs
   winPlace; preview Short.tsx draws muted WindowView copies), so effects and transitions show in all three and the sound
   is one. Layer clips and window inserts cover only the middle panel. mobile_look.py writes `look.rep`; the phone 수정본
   draws the copies on canvases from the proxy and the phone render draws the window at each position; the stage turns
   16:9 for a landscape canvas. db doc `presets/triptych-1080p` (artifact) lists it in the preset tab.
8b. upscale (2026-12-09, user = AI 4K upscaling, pro only): the project's 4K
   button (shown only for plan pro) writes a request `{pid, kind: "upscale", from: <finalAsset id>}` and
   `up4k {state: "queued", from, rid, at}` on the project; it does not touch the project `status`.
   - Web build: check `kedb.py whoami` first; plan other than "pro" -> request error "4K 업스케일은 pro 전용입니다",
     `up4k.state: "error"`. The artifact build is the owner = pro.
   - If `from` is no longer the project's `finalAsset`, end the request with error "렌더본이 바뀌었습니다 · 다시 눌러 주세요".
   - Download the final (`kedb.py download <from> in.mp4`; artifact: `Artifact read path=<from>`), then start
     `python3 cloud/upscale.py in.mp4 out_4k.mp4 --progress up.json` **detached** (`setsid nohup ... > up.log 2>&1 &`
     in a foreground Bash call): a 1080p minute takes hours and Bash background tasks are stopped after 2 h. Check
     up.json / up.log every few minutes. If the process is gone without a final JSON line `{"ok": true ...}`, start the
     same command again: it renders in 20 s parts (`--segment`) kept in `~/.cache/ke-upscale/parts/<from>/` and skips
     parts already made (`--fresh` starts over). Exit code 3 + `{"error": "quota"}` = the 4K file would not fit (checked
     before any rendering with `whoami` `used` + an estimate); the script already wrote `up4k.state: "error"`, so end the
     request with that `message`. A finished file is also kept as `~/.cache/ke-upscale/done/<from>.mp4`: if the upload
     fails, end the request with the error and leave it; a new request with the same `from` in the same container copies
     it instead of rendering (`"cached": true`). Delete the done file after a successful upload. The output is capped at
     ~0.95 GiB (x264 maxrate from the duration), so never re-encode it to fit the 1 GiB agent upload.
     Progress (user 2026-12-09): the 4K
     button next to the delete button shows whole percent, the request log gets one line per 10 %.
     Web build: add `--report <rid> <pid> <from>` - the script itself writes `up4k {state: "working", from, rid, done,
     total, eta, at}` at every new whole percent and appends "4K 업스케일 N%" to the request log / progress at 10, 20 .. 100
     (kedb.call in a background thread; a failed write is printed and skipped). Do not write these yourself.
     Artifact build (no kedb): read up.json every ~2 min, update `up4k` with it and add a log line only when a new 10 %
     step was passed.
   - **Split in three (2026-12-12, user):** the web build's 4K button writes the
     main request `{kind: "upscale", shards: 3, parts: [rid1, rid2]}` plus two requests `{kind: "upscale-part", parent, shard: 1|2,
     of: 3, from, pid}` and wakes each, so the routine starts up to three sessions (the artifact build keeps one request).
     The segments (`--segment`, 20 s) are split into three contiguous runs.
     Main: `upscale.py in.mp4 out_4k.mp4 --progress up.json --report <rid> <pid> <from> --parts <rid1>,<rid2>` - renders run 0,
     then for each part: downloads its pieces once the part doc has `parts {"0007": [ids]}`, or, if the part is still
     pending / errored / silent for 15 min (`beat`), claims it (`takenBy: "main"`) and renders it itself; then joins as before,
     deletes the part pieces and marks the parts done. The space check reserves twice the estimate (parts + final).
     The project `up4k` percent counts the parts too (part docs `pdone`, read every 60 s).
     Part (`upscale-part` request): take it, check the parent is still the project's `up4k.rid`, download `from`, then
     detached `python3 cloud/upscale.py in.mp4 part.mp4 --part <rid> <shard> <of>` - writes `beat`, `pdone`, `ptotal` and
     "4K 나눠 처리 N%" on its own request, uploads its segment files (kind src), writes `parts` and `state: done` and dequeues
     itself. It exits with `{"skip": ...}` if the main job already claimed it. Restart it the same way if it dies (parts resume).
     Part requests are hidden from the page's 로그 list. Test (2 s clip, 4 segments, one part through real storage):
     main joined 60/60 frames and removed the part pieces.
   - Model (user 2026-12-12, picked from side-by-sides on a 3D dance short): realesr-general-wdn-x4v3 (SRVGG compact,
     the denoise variant of Real-ESRGAN's general model) from the Real-ESRGAN GitHub release, loaded with `spandrel`
     (pip-installed on first use), cached in ~/.cache/ke-upscale. Input = the render area-scaled to short side 540
     (`--in-short`), x4 to 2160. Then, in torch, only inside the character: a mask from Depth Anything V2 Small
     (huggingface depth-anything/Depth-Anything-V2-Small-hf via `transformers`, pip-installed on first use; run on the
     540 input every 3rd frame (`--depth-step`), linear in between; mask = clip((depth - 60) / 40), blurred sigma 4 at 4K).
     Inside it: lines pulled thin (warp sharpening: pixels move 8 px x the gradient of the blurred edge map towards the
     edge, `--warp`), dark lines deepened (high-pass sigma 0.8: negative x2.5 `--lines`, positive x0.3) and fine detail
     (high-pass sigma 0.8 x0.6 `--fine`). Chroma comes from the input (bicubic), so colours do not shift.
     libx264 crf 18 medium, audio copied. `--warp 0 --lines 0 --fine 0` skips the depth model.
   - Why: realesr-animevideov3 painted 3D characters as flat 2D; ClearReality and every
     mix of the source back in looked messy at 4K because the source carries compression blocks ("정리가 안된 느낌").
     The photo model with full denoise was the cleanest; lines and fine detail were then brought towards the official
     portrait look. Its own chroma turned dark reds teal, hence chroma from the input.
     Rejected after viewing: AnimeJaNai V3, Nomos2 realplksr, UltraSharp / V2 Lite, ClearReality (+ sharpening),
     animevideov3 + ClearReality detail, source detail / deblocked source / edge-masked mixes, 720 input (2.5 s/frame
     for a small gain), ClearReality as extra detail (+1.16 s/frame for a small gain).
   - Measured 2026-12-12 (4 cores): ~2.9 s per frame end to end (model 1.45, depth 0.24 every 3rd frame, warp ~0.8),
     so 1 min at 60 fps = ~2.9 h, 30 fps half. User picks after the first version: thin, single-stroke lines ("두께가
     두꺼운거 말고 한번에 쭉 그은거처럼") -> warp variant 3 (warp 8 + fine 0.6).
   - Upload: web `kedb.py upload out_4k.mp4 --kind out` -> `up4k {state: "done", from, asset, size, at}`, delete the
     previous `up4k.asset` if it differs. Every new 4K request from the page first deletes the previous 4K file
     (`up4k.asset` / `old`, user 2026-12-12) and clears `up4k`, so the
     quota is free before the run. A request from an older page may still carry `up4k.old`: delete it
     (`kedb.py rmfile`) after the new upload and do not write `old` back. Artifact build: assets stop at 20 MiB, so send the file with SendUserFile and
     write `up4k.state: "sent"`.
   - A new render (new finalAsset) makes the page treat the old 4K as gone (`up4k.from` differs); delete the old
     `up4k.asset` when writing a new finalAsset. 완료 deletes it with the other files (`assetIds`).
9. Request `state: done` (or `error` with `statusText` saying what failed and what to do). **Write the project's `status` / `statusText` and assets first, then the request's `state: done`** (2026-12-13: a reedit set the request done and the project left `queued` for 6 more minutes - the card read 대기; the page now falls back to the latest request's state, but the project doc must still be right). Background uploads that finish after done only add their asset field. Write progress only where the kind belongs: projects/<pid> for new / reedit / render, presets/<sid> for preset, config/main for model - never a projects doc for a preset or model request (2026-11-29: a run without the repository made "preset" project cards). The page also hides project docs without `source` that carry `sid` or `request`.

Nothing is pushed to `Kirinuki-Edit` from here. This repository is the test copy.

## First test (2026-11-28, test01: 47.55 MB phone screen recording, 164.6 s, 2340x1080, measured)

- Upload from Chrome on Android: 3 raw pieces (19 MiB, 19 MiB, 7.3 MiB) accepted as `video/mp4`; joined size matched.
  The Claude Android app's in-app view did not open the file picker - use Chrome.
- Whisper is blocked: huggingface.co is not allowed by the Default environment. Changing the network needs an
  approval that the phone app could not give (twice "denied").
- 2026-11-29: the user downloaded faster-whisper large-v3 on the phone and uploaded it through the model tab (3.09 GB
  model.bin in 156 pieces, about 1 h with stops). The asset store holds 1 GiB in all, so the session drained pieces
  while the phone uploaded (`cloud/drain_model.py`; the list goes to `models_taken/<id>`, a doc only the session
  writes - writing it into the page's own record lost every race). Stops on the way, all fixed in the page:
  frozen db snapshots (structuredClone), the picker defaulting to another model name (resume by file size), a piece
  starting with "<" refused as video (`unsupported_type`, that piece goes as base64 text), `store_unavailable`
  (retry). config.json was not uploaded - rebuilt with `cloud/make_whisper_config.py`. The model lives in
  `~/models/large-v3` of this container only: a new container needs the upload again.
- Audio is continuous (median -32 dB, BGM under speech), so level-only cuts found one run; kept the whole 164.5 s raw.
- Build: body 177 s (libx264, 4 cores), overlay + encode 184 s. Final 32.9 MB. Phone preview (540x960, 30 fps,
  crf 30) 2.9 MB.
- Assets read back one per call (`Artifact read` with `path` = id); uploads from this session must come from the
  scratchpad (files under the repo need a separate approval).

## Fonts (user, 2026-11-28)

Fonts may come from unofficial mirrors - the goal is to download them here, not to ask the phone. Reachable from the
container: npm registry (`npm pack`), raw.githubusercontent.com (e.g. noonnu's mirrors `projectnoonnu/noonfonts_*`,
found by probing file names; `fonts-archive/<Name>/main/<Name>.woff` holds many free Korean fonts; the GitHub API and jsdelivr are refused). Add every font found this way to
`cloud/setup.sh`. Fonts the user uploads arrive as `presets/<sid>.fonts [{name, size, id}]` (one asset each);
fonts found here go to `foundFonts [{name, size, from}]` so the page lists them under fonts.
The page lists files and fonts separately, one line per file.

To identify an unknown font: render the same text with each candidate, crop both fill masks to their boxes, scale
the candidate to the reference box and compare IoU and aspect (channel preset title: BM JUA 0.92, next best 0.67).

## Framing (user, 2026-11-28)

The character is the subject: fill the window with almost no empty space left and right, keep hands and other body
parts whole, and if something must be cut, cut where it reads as leaving the frame (mid forearm, sleeve), never
through a hand or the face. test01: character x 564-1896 in the source (hair strands to sleeve); bun to raised hand
fits x 600-1680, the sleeve leaves on the right.

## First captioned edit (test01, 2026-11-29)

- Transcript: `ALLOW_AI=1 python tools/transcribe_words.py edit/test01 src_16k.wav` (16 kHz mono, adelay 22 ms for the
  audio start_time) - 164 s in about 3 min on 4 cores. One hallucinated line over the music intro was dropped.
- Captions + keep from the words: `edit/test01/tools/make_caps.py` (episode folder, gitignored). Width limit from fit.py:
  at size 145 about 9-10 characters fit 1000 px, not the 8-12 the preset rules guessed.
- `shortsmith build` reuses an existing cuts.json - after changing `keep`, run `shortsmith cuts` first (the first
  render kept all 164 s).
- Result 84.0 s, 13 pieces, 67 lines; render 96 s; phone preview 1.7 MB.

## Word clips (user 2026-11-29)

Project fields from the session: `words [{s, e, w, g, k}]` (source seconds, display text, transcript segment, k = kept
by the AI edit), `capLines [{id, a, b, text, kind}]` (word index range per caption line), `proxyAsset` (window crop of
the whole source, 540 wide, 30 fps, keyframe every second - the page plays it and jumps over removed words),
`wordsAt`. The page writes `wEdits {index: 0|1}` on every tap; requests carry `wEdits` and `capEdits [{id, text}]`
(id `L<n>` = capLines line, `N<word>` = a new line of added words). capEdits may carry `type` (speaker | donation | etc | chat) and `kind` (the chosen situation's kind): speaker = that kind
(kind `speaker` = the name-tag line, kept only when the speaker is not mainSpeaker; the speaker is not reset), chat and
donation (2026-12-13: donation is a card, no longer a «후원|sky» name-tag line) = the line leaves captions.csv and becomes an
fx.json chat card at its output time (numbers; existing cards that pointed at that line by text get its time), `kind` = the
chat look (none = the preset `chatLook` if it sets one, else the plain card), donation cards carry `"kind": "donation"` and always draw the plain `chat` card of the preset (chat looks such as chzzk apply to chat cards only; the renderer ignores `look` on donation cards). `chatEdits [{i, lines?, type?, kind?, s?, e?}]`
can change a card's type too: chat / donation = same card with that look and kind; speaker / etc = the card leaves fx.json and
becomes a caption line (kind `kind`, source time s..e from look.chats). `capSplits [{id, k, texts: [a, b]}]` = split line `id` after word index `k` (both texts given), `capMerges [{ids: [x, y], text}]` = join line y into x with that text - `apply_mobile_edits.py` applies both to capLines by word range (the second half gets a new id and the first half's speaker / type edits) and writes them back to mobile_words.json, so run `mobile_look.py` and write capLines after it as usual. `capNotes [{id, part?, line, t, text}]` = feedback on one caption line (편집 자막 row swiped right -> 자막 피드백 tab; `line` = the row text as the user saw it, `t` = its output time, `part: 2` = the second half of a line split in the same round; id `C<i>` = chat or donation card i of `look.chats` / fx.json `chats`, `I<j>` = picture j of `look.images`): handle each like the caption row of the re-edit scope table (that line and its cut only) and write what changed into the request's progress log. `chatEdits [{i, lines}]` = edited chat cards (index into
fx.json `chats`; empty lines remove the card) - `apply_mobile_edits.py` writes them to fx.json.
Colours: removed (by the edit or by the user) = opaque red with a red border, added back = opaque light green.
On a render or re-edit request: save the project doc to a file, then
`python cloud/apply_mobile_edits.py <episode> <project.json>` -> `shortsmith cuts` -> `shortsmith build` -> phone preview.
The episode's caption script must write `mobile_words.json` (test01: `edit/test01/tools/make_caps.py`).

## Models branch (removed 2026-11-29)

The `models` branch (large-v3 and ko-align in 95 MB parts) was deleted at the user's request; models now come from
Hugging Face (auto) or the phone (manual) - see "Models" in the phone UI notes below.

## Forced alignment (2026-11-29)

`python tools/force_align.py <episode>` aligns the existing transcript (no re-transcription) with the Korean wav2vec2
CTC model in `~/models/ko-align` (uploaded from the phone, also on the `models` branch) -> `word_level_aligned.json`
(stage-2 times kept in `stage2`, char score in `score`). Consecutive Whisper segments are aligned as one block (gap
> 1 s or 30 s starts a new one) because Whisper segment bounds were off by 0.5 s+ and cut windows parked words at the
edges. Measured on test01: the stage-2 even spread was ~0.35 s early on 느껴질 / 저는 (a free CTC decode, which does not
see the transcript, heard them where the alignment put them); "난 지금" at 46.45 was spoken inside the first piece but
had no caption. 24 s for 164 s of audio on CPU. Low scores (< 0.1) are common over the music bed; word order still holds.

## Phone UI rework (2026-11-29)

- Dark theme by default; nav 홈 · 편집 · 분석 · 모델; the project view has icon tabs
  피드백 / 자막 / 프롬프트 (the page scrolls normally - user; compact buttons). Download button = `saveAsset` of finalAsset or previewAsset.
- 수정본 (was 편집 미리보기) = the render's layout with the cut edits: project fields written by the session
  - `look` = `python cloud/mobile_look.py <episode> <frameAsset>` (web build; uploads the fonts itself) - frame =
    caption-free still of the render (empty captions.csv + `shortsmith still`, window area blacked out, 540x960 jpg).
    Since 2026-12-12 (user)
    it writes look v2: the resolved preset kinds as they are (px at canvas size), one uploaded font per font key in use
    (`fonts {key: {family, asset, lineToEm?, ascent?}}`), mark colours, per capLine `lines {id: {kind, anim, color,
    pre}}` (matched to scene.json captions by text; `pre` = the «name|colour» | prefix of speaker lines), the chat card
    style + icon asset and `chats [{lines, from?, to?, s, e, x?, y?}]` (from / to = capLine ids when fx.json names a caption; s / e = source
    seconds taken from the scene overlay, used when fx.json gives a number) and `images [{asset, s, e, x, y, w, anchor?, border?, pop?}]`
    (fx.json image overlays, uploaded per file - pictures only, never text; `imagePop` = preset image popSec).
    Chats also carry `look` (a key of the preset `chatLooks`, exported as `look.chatLooks` with its icon and card
    `bg {asset, size, slice:[left, right]}` assets - a supplied card picture drawn in three slices, middle stretched; `vAlign: "ink"` centres the text on its ink) and
    `kind: "donation"` (listed as 후원). Chat sits list 기본 plus every chat look; a line turned into a chat with a look
    sends capEdits `{type: "chat", kind: <look>}` and apply_mobile_edits.py writes `look` on the new card. The page draws captions and
    chat cards with one canvas painter (`lkPaint`, port of Caption.tsx / ChatView) in the 수정본 and in the phone
    render. Run it again after every edit that changes captions, kinds, anims or chats (needs scene.json, fx.json and
    mobile_words.json in the episode), and write capLines from mobile_words.json in the same update.
    Old v1 looks (`<frame> <font>`, one font) still draw the old way.
    `look.sit` (2026-12-12, user) = types 제목 / 화자 /
    후원 / 채팅 / 기타, each with situations {name, kind} (one design per situation; 화자 = 기본, 리액션, 외침, 화남, 귀여움,
    애교, 속마음, 속삭임, 강조, 웃음, 다른 사람 ...; the variant used most in the episode is picked per base kind). A preset may
    set `captions.situations {"화자": {"기본": "line1", ...}, "기타": {...}}` to choose them. 제목 uses pseudo kinds `_title` /
    `_titleKey` built from style.title (setup / key box). Fonts of every situation design are uploaded. The 프리셋 tab shows
    all of them as "가나다Abc" samples; the 편집 자막 rows have a 종류 select and a 상황 picker with the same samples.
  - `keep` = edit.json keep as [[s, e]] (also in mobile_words.json "keep"). The cut starts from it; removed words come
    out to the middle of the pauses around them, added words go in as [s - 0.10, e + 0.15] - `planOf` in the page and
    `apply_mobile_edits.py` share this maths. Without `keep` both fall back to rebuilding the cut from kept words.
  - the proxy must be cropped like the window (test01: crop=1013:1080:650:0, 540 wide).
- Feedback notes in requests: `{type: spot|area|line, on: render|edit, t (output time of that view), x, y | pts [[x, y]],
  text}`; coordinates are 0-1 of the 9:16 canvas. area = closed outline, line = drawn path (motion / effect, arrow at
  the end).
  type range (2026-12-09) = a time span `{type: "range", on, t, e, text}` with no position: the 구간 button marks start
  and end, then 메모 (this note) or 고정 (a lock saved at once, no memo; its optional `title` is set later with the pen button).
- Caption tabs (2026-12-13): 전체 자막 (words) / 편집 자막 (lines; split at the cursor, join with the next line, undo) / 자막 피드백.
- 전체 자막 rows: source time, edit time (`--:--:--` when no word of the row is in the cut), 줄 빼기 / 줄 넣기.
- Analysis links (2026-11-29): the 분석 tab and 추가 분석 take links (a list: add one at a time, delete with x). The URLs are only in the request
  doc (`links`); the preset gets refs `{name: "링크 N", link: true}`. Download with `python cloud/fetch_links.py <dir>
  <urls...>` (yt-dlp, files link1.mp4 ...), then delete `links` from the request doc. URLs stay only in the request doc (record rules: private notes). Needs network access to the video
  hosts (YouTube's googlevideo.com hosts vary per video, so exact-host allowlists do not work).
- File pickers: the native input is hidden behind a "파일 고르기" label button with a picked-files line.
- Models (2026-11-29): the `models` branch was deleted (user). Two modes, chosen in the 모델 tab and stored in
  `config/main` {modelMode: auto (default) | manual, modelsReady {model: time}}: manual = phone upload + `drain_model.py` (as before); auto =
  `python cloud/get_models.py <models...>` (Hugging Face, resumes, sha256 against the Hub; ko-align measured 1267 MB
  at 22 MB/s, identical to the phone upload). `setup.sh` runs it unless KIRINUKI_MODEL_MODE=manual. An auto request is
  `{kind: "model", mode: "auto", models: [...]}`. Needs huggingface.co + us.aws.cdn.hf.co (or full network access).
- Model list (2026-11-29, user: only 적용 / 적용 됨): each model is 적용 됨 when `config/main.modelsReady[model]` is set,
  else a 적용 button (auto request for that one model). **After get_models.py or drain_model.py finishes, the session
  sets modelsReady[model]**; a new container starts without models, so clear modelsReady when setup finds them missing.
- Links are Google Drive only (2026-11-29, user): the 편집 / 분석 / 추가 분석 tabs say 드라이브 and accept only
  drive.google.com / docs.google.com links (shared "anyone with the link"). YouTube refused this cloud server
  ("Sign in to confirm you're not a bot") with every player client. Not yet tested with a real Drive file.
- Speakers (2026-11-29, user): `capLines[].spk` + project
  `mainSpeaker` (written by the episode's caption script into mobile_words.json). The 편집 자막 rows have a speaker box;
  capEdits are `{id, text?, speaker?}`. A line whose speaker is not mainSpeaker becomes kind `speaker` with
  `«name|sky» | text` (apply_mobile_edits.py; the 수정본 overlay draws the name-tag box). apply_mobile_edits keeps the
  cut transitions (`tin`) and `crossfadeSec`.
- Lesson (sare, 2026-11-29): a loud stretch with no transcript words is not a sound effect by default - Whisper can drop
  a whole sentence. Free-decode it with the alignment model (CTC greedy) before captioning it as a sound.

## Render on the phone (user 2026-11-29)

The 렌더 button no longer sends a request. `localRender` in `apps/mobile/src/app.js` plays the window-crop source along
`planOf(p)` (word taps and draft caption / speaker edits included), draws `look.frameHi` + the video at `look.win`
(object-fit cover) + captions (canvas twin of `styleCap`) at the look canvas size, encodes with WebCodecs (H.264
avc1.640028 first; AAC, Opus where AAC is missing - Chromium builds) and muxes with mp4-muxer 5.1.5 (jsdelivr). The file
is saved through the downloads capability. WebCodecs needs a secure context (https).
Audio: decodeAudioData of the same mp4, pieces joined with 75 ms fades, `p.speed` by WSOLA (pitch kept), one fixed gain
toward -16 LUFS (no K filter) capped at -1.5 dBFS peak. Measured on pong: 33.32 s both, -18.3 vs -18.7 LUFS for the
session render, frames match except the AI zoom (not drawn). `p.trans` (s) = fade from the previous piece's last frame
at every cut. Picture capture runs in real time (requestVideoFrameCallback), so a 33 s short takes about 40 s.

Per project the session must upload, after the first edit:
- `renderSrc`: window crop of the whole source at canvas width, 30 fps, keyframe every second, AAC 128k
  (`ffmpeg -i src.mp4 -vf "crop=<edit.json crop>,scale=1080:-2,fps=30" -c:v libx264 -crf 18 -preset slow -g 30
  -c:a aac -b:a 128k -movflags +faststart`), raw byte pieces under 19 MiB each (the page joins them in order).
- `look.frameHi`: the caption-free still at full canvas size with the window blacked out (jpg q90).
- `speed`, `trans` when the edit uses them.
Re-edits that change crop, preset or title need fresh `renderSrc` / `frameHi`.

**Direct search without a session (2026-12-05, user).**
`services/search-worker/` is a stateless MCP server on Cloudflare Workers (`kirinuki-tools` on the user's workers.dev; URL path =
secret `PATH_KEY`, never committed). Tools: `search {platform, q}`, `vods {platform, channel, page}` (page 0 = latest),
`images {urls}` (data URIs). The user registers it on claude.ai as the custom connector **"Kirinuki"**; the page calls it
through `mcp` (`hDirect`, `kCall`, `kImages`) and keeps the result in memory (nothing in db). Measured from Cloudflare:
chzzk 8 channels / 102 replays 3.2 s, soop 8 / 120 4.8 s. If the connector is missing or fails, the old request +
trigger path runs. Workers cannot run ffmpeg, so clip downloads still go through the session. Deploy: `cd services/search-worker &&
npx wrangler deploy` (needs CLOUDFLARE_API_TOKEN). After changing search_vods.py, port the change to services/search-worker/src/index.js.
