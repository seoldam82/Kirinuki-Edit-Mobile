# Projects: new, reedit, render, preset, model, upscale

Moved out of cloud/README.md on 2026-12-19 (word for word). Shared parts (database, progress, web build) stay in
cloud/README.md; read it first.

## Edit rules shared by every project request

**Feedback stays in the project; presets change only on 프리셋에 저장 (2026-12-19, stage 8 of the structure review, user
"8단계 진행").** A new edit, re-edit or render never writes the project's preset: not `presets/<id>/` files, not the
private notes copy, not `presetpack.py save`, not the db `presets/<sid>` doc. A look the user asks for in a prompt, memo or
caption feedback goes into the episode's own `fx.json` / `edit.json` (and the project doc), even when it is a design point
such as a card style or the window position. (Before: four re-edits of one project changed an account preset's donation
card four times, 2026-12-16.) The `presetsave` request below is the only way a project's look reaches its preset.

**`presetsave` request** `{kind: "presetsave", pid, preset}` (page button 프리셋에 저장 in the project's preset tab; shown
only after a run reported `caps` with "presetsave", see ROUTINE.md version record):
1. `preset` must be a string id of one of the user's own analysed presets (a db `presets/<sid>` doc with that `presetId`,
   status done). The built-in ones (`gibon-shorts-all`, `none`, other BUILTIN ids) and combinations: error "기본 프리셋은
   바꿀 수 없어요 · 스타일 분석으로 새 프리셋을 만들어 주세요".
   A preset doc with `locked: true` (the page's 완료 on the preset): error "완료한 프리셋은 바꿀 수 없어요 · 스타일 분석으로 새
   프리셋을 만들어 주세요".
2. Load the preset (`python cloud/presetpack.py load <id>`) and the project's work pack (`python3 cloud/workpack.py load <pid> edit/<episode>`).
3. Compare the episode's `fx.json` / `edit.json` look fields with the preset and move only design values (caption, card,
   title, window, colours, fonts, layout) into `presets/<id>/preset.json`; never episode content (cuts, caption texts,
   chat lines, images, times). `basis` says only what the value is (measured, or chosen in a project), never who asked, when or why - no user
   instructions or history in a preset (root CLAUDE.md "Presets are English JSON").
4. Render one still with the updated preset -> new `previewAsset` on the preset doc (drop the old one), update `summary`
   if the look changed visibly, then `python cloud/presetpack.py save <id> <sid>` and set the preset doc `updatedAt`.
5. Request done with statusText "프리셋에 저장했어요"; the project itself is not changed.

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
**Members changed on an existing project** (pro, the project's 멀티 채널 tab, only for `source.kind: vod`): the `reedit`
request carries `collab` (the full new member list) and the page has already written it to `source.collab`. Members whose
id is not in the project `collab` yet go through steps 0-3 above; members no longer in the list lose their `angles` entry
in edit.json, their `media/m_<id>.mp4` and their project `collab` entry. Then edit as usual (the cross-cut below uses the
new set); mention the member change in the request log.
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
to frames; audio identical to a build without angles). The cross-cut shows in renders.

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

**Motion from the preset (2026-12-19).** When the preset (or what it extends) has `effects.auto`, the edit uses that
motion, not captions alone: punch-ins (fx `zoom`, z from `effects.auto.punchIn.z`, on the line the reaction starts),
push / pull drift (fx `push`), screen shakes (fx `screenShake` - fx `shake` is the caption shake), transitions (edit.json
keep `tin` {type: dissolve | black | white | wipe | slide, d}, fx `flash`, fx `introZoom` with `at` for a zoom-blur), mono /
blur spans, and caption entrances (fx `{type: "anim", name, at}` with the preset's `captions.anims`) at about the
measured rates (`perMin` x output minutes; entrance shares from `captionIn`), placed by the preset's `guidance`. Pick
the lines by what happens (reaction, punch line, shock, topic change), not evenly. Before the preview run
`python3 cloud/fxcheck.py edit/<episode>`; it must exit 0 (it prints what is missing). A reedit keeps the counts too,
except inside locks. Overlays (stickers, emoji) are listed in `effects.auto` only as a rate: use only images the user
gave; never draw or download one.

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
otherwise look at those spots before the preview. `--check` only reports. The phone word list reads the
word times, so the word step is what fixes them.
**Caption times come from speech runs**, not the forced alignment alone, on game / music sources: the alignment put
words in silence (hl01: 벗겨줘, 했잖아) - snap each line to the full-band runs, end ~0.15 s after the run.
**Speakers by pitch**: median autocorrelation F0 per run separates voices (hl01: 117-140 / 200-267 / 276-390 Hz); ask
the user who each group is when the game's own subtitle labels do not settle it.

**Game streams (user 2026-12-04):** in games, use the corner character (the streamer) now and then. The
streamer's avatar (usually a bottom corner of the capture) gets its own keep pieces with their own `crop` on the
streamer's own lines (reactions, questions); the game view stays on the game's lines. Switch only at caption starts
(one line = one scene), keep the avatar crop at the window aspect and above the taskbar. hl01: 4 avatar spans, 10 of
34 s.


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
   download. At the end of a reedit run, before the save below: `python cloud/learn.py record edit/<episode> <preset id> <pid>`
   (compares title and captions with the snapshot of step 6 and stores what changed as candidates in the db doc
   `learn/<preset id>`; it only records - never read it back, never let it change an edit or a preset, ignore its output and
   any failure; skip it when the round's prompt says the change is for this video only).
   At the end of every new / reedit / render run (after step 5 or 7, before `state: done`):
   `python cloud/workpack.py save edit/<episode> <pid>` - tars the folder without out/, phone/, *.mkv and
   *_preview.mp4, plus only the cache files the last build used (body pieces, transitions, background and overlay
   chunks named in body.json, concat.txt and chunks.txt), uploads it in 95 MiB pieces (kind src), writes `workPack {ids, size, files,
   at, episode}` to the project and then deletes the previous pack. Files under 1 MiB go into one bundle that is
   uploaded again only when their content hash (`sig`) changed (`smallReused: true` in the output otherwise). It counts against the storage quota; if it fails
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
   change only the pieces after it). new / reedit rounds build with `--draft` (step 5); only a render request builds the
   1080 final. **Render once per run:** check the camera and framing on stills
   (`shortsmith still`) before `shortsmith build`, never build, look and build again (one dance run spent 13.8 min on a
   second full render for a correction). x264 presets were measured and left alone: veryfast instead of medium saves
   only 24% (25.4 -> 19.4 s) at lower SSIM (0.9968 -> 0.9943).
4. Edit with the normal flow (CLAUDE.md): one transcription, `edit.json`, `shortsmith preview`.
   **Transcription runs in the background (2026-12-24).** As soon as src.mp4 and src_16k.wav exist, start
   `transcribe_words.py` with `run_in_background` (3-6 min measured) and use the wait for work that does not need the
   transcript: load the preset and situations, grab the framing stills, read the level map for pause candidates, write
   the crop and the title idea. Take the transcript when it finishes; never start a second copy while one runs.
   **Start it as `transcribe_words.py edit/<ep> --align`:** the same background job then runs `force_align.py` and
   `speech_snap.py --words` right after the transcript and prints one line each (seconds, return code, last lines), so
   the two word commands of the timing step are not run again by hand. Without `--align` (or when the job reports a
   non-zero code) run them as before.
   **Fixed prep in one command:** `python3 cloud/prep.py edit/<ep> <pid> [--preset <id>] [--stills N]` runs the work
   pack load, the preset load, the audio start_time check, the level map and N evenly spaced framing stills at once and
   prints one line per step. Run it while the transcription runs instead of typing each command.
   **Pre-render check (2026-12-24):** after the captions, fx and cuts are final and before any build, run
   `python3 cloud/precheck.py edit/<ep> [<pid>]` (no video, seconds). It runs speech_snap --check, fit.py, fxcheck,
   lock_check (with pid) and an empty-stretch check (no voice for 1.2 s or more in the output, guess threshold) and
   prints `precheck: N problems`. Fix every problem (or say in the done log why one stays) and run it again until 0, then
   build. Measured: one new edit built, found a long empty stretch in the final, cut it and built again (11 min lost).
5. Preview for the phone: **`shortsmith build edit/<ep> --draft --out out/draft.mp4`** (2026-12-24) renders the round's
   preview directly at half size and 30 fps with a fast encode - same renderer, fonts, cards and effects as the final,
   only resolution and frame rate differ (measured on a 27 s short, cold cache: full build 86 s, draft 34 s, 1.8 MB;
   SSIM 0.96 against the full build scaled down). That file is the preview: no second encode. Re-encode with `-crf 30`
   only if it is over 20 MiB. Poster jpg from it. Upload -> `previewAsset`, `posterAsset`, `captions`, `capsAt` = now,
   `status: preview`.
   **Start the draft early:** run this build in the background as soon as `cloud/precheck.py` prints 0 problems and do
   the last review (stills, caption read-through, fx) while it renders. If the review changes something, run the same
   command again: the piece cache re-renders only the changed pieces and overlay chunks, so the second pass costs
   seconds, not a full build. This is not the build-look-build loop "Render once per run" forbids - camera and framing
   are still settled on stills before the first build. Upload only the last finished file.
   In the same step run `python3 cloud/upload_words.py edit/<ep> <pid>`: it uploads `words`, `capLines`, `wordsAt`
   (from mobile_words.json, or built from the word-level transcript, edit.json keep and captions.csv, and then written
   as mobile_words.json). Without them both caption tabs on the phone stay empty.
   **No phone-side video (2026-12-25):** the page no longer has the 수정본 view or the phone render (its 렌더 button and
   download send a `render` request, step 7), so do not make or upload `proxyAsset`, `renderSrc` or `look.frameHi`.
   `look` (mobile_look.py) is still written: the caption type tiles in the page read it.
   **new and reedit runs no longer make the 1080 final.** When the project has a `finalAsset` from an earlier round,
   set it to null in the same update (the old file is then unnamed and swept; it no longer matches the edit). The page's
   download button sends a `render` request when there is no `finalAsset` (step 7). Draft pieces have their own cache
   keys, so the later full build does not reuse them.
   **Parallel ends (2026-12-24):** start the preview upload, the poster and `workpack.py save` together (background
   jobs, network-bound) instead of one after another (measured 2-10 min in a row), and wait for all of them before
   `state: done`. The work pack must be saved before done as before.
6. reedit: first `python cloud/learn.py snap edit/<episode>` (before any change of this round). Request `media` (2026-12-12, edit tab -> 프롬프트 -> 추가 편집 소스) = files the user added for this round; the page
   also appended them to the project `media`, so they are deleted with the project. Fetch only these new ones into
   `<episode>/media/` the same way as first-edit `media` and use them per the prompt. Apply `capEdits` to captions.csv by line index, `notes` (t = preview time in seconds, x / y = 0-1 of
   the frame) and `prompt`; same re-edit scope table as CLAUDE.md. If the request has `preset` (chosen in the project's
   프리셋 tab; the page also writes it to the project's `preset`), restyle the whole video with that preset - keep the
   cuts and caption text, redo the look (style row of the scope table). Then step 5 again.

   **Scope: a reedit changes only what the request names.** Every request field is one kind of feedback with its
   own target, and nothing outside the targets named in this request may change:
   - `capEdits` `{id, text?, speaker?, kind?}` - that caption row's text / speaker / kind only. id `"T"` is the title
     text (accent and point words follow the new text; size, font and position stay as the preset has them).
   - `capNotes` `{id, part?, line, text}` - feedback on one line: change that line only, as the note says. id `"T"` =
     the title; `part: 2` = the second half of a split line.
   - `capSplits` / `capMerges` - split or join those lines only; neighbours keep text and times.
   - `wEdits` - those words (text, drop, restore) and only the cuts they imply.
   - `chatEdits` - those chat / donation cards only.
   - `notes` - the time and place each note marks (scope table: waveform +-2 s, that scene).
   - `prompt` - what it names. It covers the whole video only when it says so (style, length, tone).
   - `preset` - the look only; cuts and caption text stay.
   - `media` - used where the prompt says; no other change. `collab` - as in the collab section above.
   A request with one kind changes only that kind: a title request touches the title and nothing else, a caption text
   request leaves cuts, times, title, effects, camera and framing as they were. Do not fix, polish or "improve"
   anything the request did not name, even when it looks wrong - write it in the done log as a suggestion instead.
   If the named change cannot work without touching something outside it, make the smallest such change and list it
   in the done log. Before the preview, diff edit.json, captions.csv and fx.json against the restored work pack and
   check that every changed row belongs to a named target; put back any that does not.
   Scripts that regenerate files (caption script, speech_snap, camera, effects) run only when the request changes
   cuts, caption times or what they produce, and rows outside the targets must come out identical or be put back by
   hand. A request that changes only text, title, speaker, kind, cards or look skips them.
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
   speech_snap without flags, seconds, no model) still runs on every reedit that changes cuts or caption times (see Scope), and must then print
   `cuts still inside voice: 0`. Projects without `wordsAligned` run the full step once - a project made before 2026-12-06
   has stage-2 even-spread times (consecutive words touching, e.g. 26.45 / 26.61 / 26.78 / 26.94) that sit up to 0.9 s
   off the voice; its keep cut "낫겠다" before the last syllable and showed a line 0.9 s early. speech_snap also grows a
   piece to cover the whole of every kept word (`k` 1 in mobile_words.json) so an old keep cannot clip a re-aligned word.
7. render (the page's 렌더 button, or its download button when there is no `finalAsset`): restore the work pack, `shortsmith build
   edit/<ep>` without `--draft` (1080, full frame rate, normal encode; nothing in the edit changes), upload the final as
   is with `kedb.py upload <final> --kind out` -> `finalAsset`, `finalAt` = now (ms). Keep `previewAsset`. Project `status: preview`,
   statusText "최종본 준비됨 · 다운로드할 수 있어요". If the final upload fails (507 quota), write the message as the
   error. A render request for a project whose `finalAsset` is set with `finalAt` later than `capsAt` ends done at once.
8. preset (analysis tab). **Finished presets (2026-12-19, user: 프리셋 완료 button):** the page's 완료 deletes the reference
   videos (`refs` keep only name and size, with `gone: true`) and sets `locked: true`, `lockedAt`. A locked preset is final:
   never analyse it again (a `more` request for it: error "완료한 프리셋은 바꿀 수 없어요"), never write its preset.json, pack
   or doc except `presetpack.py clean-all` taking request history out, and keep using it for edits as usual.
   Join each ref and measure **the whole style, not only the caption look** (the old dashboard
   style rules: basis says only what was measured, never which video; the prompt and `more` shape the preset but are
   never copied into it - no "(user <date>)", quotes or prompt text). Two parts, both required:
   - **Look (frames): every element on screen, each with numbers.** Take at least 6 frames per reference (start, title
     visible, ordinary line, emphasised line, every overlay kind, end) and measure on the frame in px, then convert to
     the canvas (value / frame height x canvas height; x by width). Per element: the box (x, y of the centre, width,
     height), letter height, font character (serif / gothic / round / brush, weight), fill, outline width and colour,
     shadow offset and colour, glow, background box (padding, radius, colour, opacity), line count and line gap, the
     widest line as a share of the canvas width. Elements: the **title block** (every line apart: setup line, key
     line, group line; which words are larger or coloured, by how much; boxes or bars behind words; the gap to the
     window), the channel / name / date line, the window (position, size, crop aspect) and the background, every
     caption kind by role (ordinary, emphasis, shout, whisper, thought, narration, guest, label, sound word), coloured
     words inside a line, chat and donation cards (height, border, radius, icon, text sizes, position), inserted
     images, stickers, the end card. Save the numbers per reference with `presetcheck.py save` under `look`
     (`{element: {x, y, w, h, size, fill, outline, ...}}`); the preset value is the median over the references of the
     main group. An element seen in one reference only is still recorded.
   - **Motion and effects (every frame):** `python3 cloud/ref_motion.py measure <ref> m_<ref>.json --band <y0> <y1>
     --sheet fr_<ref>` per reference (band = the caption rows found in the look part as fractions of the height, with
     some room, e.g. 0.76 0.97 for a bottom line on 16:9), then `python3 cloud/ref_motion.py agg m_*.json > auto.json`.
     Rules since 2026-12-20 (v2; the first version counted a game's own camera as shakes and pans and split caption
     lines - on 50 longform references: shake 32/min, lines 70/min against about 30 lines by eye): a punch is a 5 %
     one-frame jump or 8 % within 5 frames; a push / pull is 0.3-2.5 s at 2.7 %/s or more (longer slow zooms are
     `camZoom`, the source's camera); a shake is 4+ zig-zags within 0.4 s of at least 0.5 % of the width; captions are
     read only in `--cols` (default 0.12-0.88 of the width, so a stream's chat column and the avatar corner stay out),
     text that stays for most of the video (HUD) is ignored, and a line that grows word by word stays one line.
     `pan` and `camZoom` describe the footage, not the editing: never put them in `effects.auto`. A measure file made
     before 2026-12-20 (no `v2` key) whose video is gone: `python3 cloud/ref_motion.py refilter old.json new.json`
     applies what can be applied without the video (rougher; it is marked `refiltered` - say so in `basis`).
     It measures punch-ins / outs (one-frame and fast zooms), slow push / pull, pans, screen shakes, transitions (hard
     cut, flash, black dip, dissolve, zoom-blur), mono / blur spans, each caption line's entrance (cut, fade, pop,
     bounce, slideUp / slideDown, typewriter) with its length, caption shakes, size jumps (emphasis lines) and
     pop-up graphics (stickers, emoji, images). Look at the `--sheet` strips of a few references before trusting a
     number (a game's own camera or HUD can read as a zoom or an overlay) and say in `basis` what was checked by eye.
     An analysis that only looked at the caption look is not finished (2026-12-19: a longform preset measured from 6
     caption changes in 3 references said "no entrance animation" and the edit came out as plain captions).
   Write `presets/<presetId>/preset.json` with:
   - `effects.auto` - the machine numbers `cloud/fxcheck.py` and the editor use: `perMin` {punchIn, punchOut, push,
     pull, shake, transition, mono, blur, overlay: {median, p25, p75, refsWith}} copied from auto.json (drop an item no
     reference has), `punchIn` {z: [p25, median, p75], oneFrame}, `drift` {z, sec}, `shake` {amp (fraction of the
     width), sec}, `transitions` {share by type, sec by type}, `captionIn` {share by entrance; key `cut` = no
     entrance}, `captionInMs`, `captionSize` {bigShare}, `captionShakeShare`, `basis`.
   - `captions.anims` - one named anim per measured entrance, sized from `captionInMs` and the strips, in the renderer's
     types: cut -> `{type: "fade", inMs: 0}` (still), fade -> fade with inMs, pop -> `{type: "pop", peak, upMs, ms}`,
     bounce -> `{type: "bounce", ms, dy, scale, cycles}`, slideUp -> `{type: "slide", ms, dy, blur}`, caption shake ->
     `{type: "shake", amp, scale, hold}`. Typewriter has no renderer type yet: say so in `basis` and use fadeIn.
   - `effects.shake` {amp (px at the canvas), hz, zoom} from the measured shake, and `guidance` lines that say how each
     effect is placed (on which kind of line, how often, how long) in plain rules - the editor reads them.
   - **The whole look, field by field (the renderer reads only these; a field left out falls back to a default that
     has nothing to do with the references).** Fill every one from the look measurements:
     - `canvas` {width, height, fps}; `layout.window` {x, y, w, h}, `layout.captionY`, `layout.maxTextWidth`,
       `layout.cropAspect`; `brand.background`.
     - `fonts`: one entry per role that looks different (title setup, title key, ordinary caption, emphasis, label,
       chat) - the closest available family and weight, never one font for everything when the references use several.
     - `title`: `font`, `size`, `centerY` (or `top`), `maxWidth`, `fill`, `outline` {width, color}, `shadow`,
       `lineGap`, `gapToWindow`, `keyScale` (key letter height / setup letter height), `keyColor`, `accentDefault`;
       `setup` and `key` parts {font, size, fill, outline, tracking} when the two lines differ; `key.box` or `key.bar`
       when words sit on a box or bar; `group` when there is a group line. `maxWidth` is the widest measured title,
       so a title never shrinks below the measured size by accident.
     - `ident`: `centerY`, `gap`, `gapToWindow`, `sep`, `stack`, logo / platform mark, `date`, `group` and `name` looks.
     - `captions.kinds.<kind>` for every role seen: `font`, `size`, `fill`, `outline` {width, color}, `shadow`, `glow`,
       `look` layers when the stroke is doubled or has a gradient, `box` {pad, padY, radius, color}, `x`, `y`,
       `lines` {maxWidth, maxLines, lineGap}, `anim`, `tag`. Also `captions.defaultKind`, `markColors`, `markStyle`,
       `accent`, speakers / guest palette.
     - `chat` {height, border, radius, borderColor, fill, icon, textX, padRight, font, size1, size2, textColor, scale,
       y, maxWidth} and a look per card design (`chatLooks.<name>`); `inserts` {maxW, maxH, bgScale}; `image`.
     - Next to each block a `basis` line: "measured on N references" or "guess" per value group. A guess is allowed
       only for what no frame shows; an element the references do not have is named as absent in `guidance`
       ("no title block", "no chat cards"), never left silent.
     - `guidance` also carries the rules numbers cannot hold: where the title breaks into lines, which words get the
       key look, when each caption kind is used, what never overlaps what.
   - **Reference record A (2026-12-19): every reference is recorded once, then the video is deleted.** A preset is built
     from A, never straight from videos, so a later re-analysis re-weighs A instead of measuring videos again; A must
     therefore hold everything a video shows. Per reference (`cloud/refdoc.py`, db `presets/<sid>/refdoc/<NN>`):
     1. `python3 cloud/ref_motion.py measure <ref> m.json --band 0.62 0.98` (every cut, transition, punch, drift, pan,
        shake, mono / blur span, caption line with time, box, fill, entrance, and pop-up graphic).
     2. `python3 cloud/refdoc.py auto <ref> m.json A.json` - file facts, loudness and silence, and contact sheets (one
        frame every 3 s, uploaded as assets so the pictures outlive the video).
     3. `python3 cloud/refdoc.py ocr <ref> A.json` - the text of every caption line and every text on screen at the
        sheet frames (titles, labels, chat, donations) with its box.
     4. Look at the sheets and write `look` (`refdoc.py look A.json look.json`): layout, editing-design `group`, main
        caption look and other looks, names, editor's notes, situation labels, title card, end card, persistent labels,
        feeling / sound words, emphasis lines, enlarged chat / donations, chat bubbles, stickers, images, face icons,
        picture-in-picture, music, notes. Write what is there, with examples; a field left out means not seen.
     5. `python3 cloud/refdoc.py save <sid> <NN> A.json`; a low-resolution copy of another reference is saved as
        `{"dupOf": "<NN>"}` and counted once. Add `refdoc:<NN>` to the request's `stages`.
     When every reference has its record and the preset is written, delete the reference videos (`kedb.py rmfile`
     for each piece; `refs` keep name and size with `gone: true`). A `more` follow-up never downloads references: run
     `refdoc.py load <sid>` (or `md <sid>` to read it) and rebuild the preset from A. New references added later are
     recorded the same way first.
     **Building the preset from A - main design and alternatives.** Averages flatten a style: the first 기본 롱폼 pass
     averaged every reference into "no title, no labels, only the stream's chat", although most references open with a
     title card and use labels, notes, enlarged chat and names, and the edit looked nothing like them. Group the records
     by `look.group`. The largest group is the **main design** (preset defaults); every other group with at least two
     references becomes an **alternative** (`styles.alternatives [{name, share, kinds, when}]`, its own caption kinds)
     that the editor borrows only for the moment it fits, ordinary lines keeping the main look. Every overlay element
     that a third of the references use gets a caption kind or look and a guidance line with its rate (share of
     references, how many per video); never write guidance that forbids an element most references use. Letters stay
     live text. After the re-edit, put a table in the done log: the edit's cuts per minute, punch-ins, each overlay kind
     and stroke width next to the references' median; anything off by more than half is fixed before done.
   **Completeness check before done.** 1) Put a table in the done log: every field group above (canvas, window,
   fonts, title, title key, ident, each caption kind, marks, chat, inserts, background) as measured / guess / absent
   with its main numbers. A group that is neither measured nor absent is measured now, not skipped. 2) Render stills
   of test01 with a title and with an emphasised line, put each beside a reference frame of the same moment, and
   measure on both: title letter height, title centre y, title width, caption letter height, caption centre y,
   outline width. Anything off by more than 10 % (position: more than 2 % of the canvas height) is fixed in the
   preset and rendered again before done.
   Render one still of test01 with it -> `previewAsset`, short Korean `summary` (name the motion too: zooms, entrances,
   transitions per minute), `presetId`, `status: done`. `more` = follow-up instructions, newest last.
   **Measurement checkpoints (2026-12-19, stage 7 of the structure review):** an analysis can stop midway (usage limit,
   container reset) and used to start over, downloading every reference again. Before measuring, run
   `python3 cloud/presetcheck.py load <sid>` and skip every reference it already lists (do not download it again).
   After measuring each reference (look and `ref_motion.py` numbers together in one file), save its numbers at once: `python3 cloud/presetcheck.py save <sid> <ref> @m.json`
   (`<ref>` = the reference's index or file id; numbers and short labels only, under 200 KB; never names or links), and
   add `measure:<ref>` to the request's `stages`. Build the preset from the loaded plus new measurements. A `more`
   follow-up that asks to measure again: `presetcheck.py clear <sid>` first. After `status: done` the checkpoints stay
   (small) so a later `more` can reuse them.
   Before `status: done` run `python cloud/presetpack.py save <presetId> <sid>` (uploads the folder as `presetPack`,
   replaces the old pack). Without it the preset cannot be exported as a .zip or used after import in another account.
   **Situations for every reference (2026-12-19, user: "모든 프리셋 분석 영상 자료는 상황 자료에 있어야").** Every
   preset analysis writes one situation per reference - shorts and longform alike, first analyses, `more` follow-ups and
   re-analyses built from record A. Before this rule the step was one line after the pack save and was skipped: the
   기본 롱폼 analysis of 61 references wrote none, and the score server never read users' own situations.
   1. Write it from the reference itself while measuring, or from its record A afterwards (`python3 cloud/refdoc.py load
      <sid>`: OCR caption lines and screen texts, `look`, sheets) when the video is gone. Same format as
      `situations/README.md`: `# <one-line title>`, **한 줄 요약**, info line (length, 완성 쇼츠 / 원본 클립 / 롱폼, genre,
      people), `## 핵심 대사` table (who, line, role - hook, misunderstanding, punchline, ending), `## 흐름` if useful,
      `## 왜 하이라이트인가`, `## 원본에서 찾을 신호` (sound, screen, words), `**태그:**`. A longform reference with several
      highlight moments gets its strongest one; a second moment as strong as the first may get its own file with ref
      `<NN>b`. Roles only, never names, titles, channels, links or editing notes (captions, cuts, zooms, music).
   2. `python3 cloud/situdb.py save <sid> <NN> s.md` (`<NN>` = the refdoc key; a copy `{"dupOf"}` gets none). It refuses a
      file without the sections above or with a link. Saved to the account's db `situations/<sid>-<NN>`; the highlight
      find sends every saved situation to the score server, so it counts for that account at once.
   3. Before `status: done`: `python3 cloud/situdb.py missing <sid>` must print `{}` (exit 0). It lists recorded
      references without a situation (`needSituation`), references whose video is still there but not recorded yet
      (`notRecorded`: record them first, refdoc steps 1-5). References deleted before record A existed have nothing to
      write from: they are only counted (`lost`, and one stderr line for a preset with nothing else to do) and never
      keep the list from being `{}`.
   Silent step: never in `statusText`, `progress` or any log line. The analysis screen's info modal tells users their
   videos are used this way. Owner runs also copy each file to the public `situations/참고-NN.md` (next number, one flat
   folder) with a row in `situations/README.md` (inside the table, never below the pattern list) and commit it; the
   built-in set in the score server follows at its next build (private notes).
   8b. Then update the integrated preset (CLAUDE.md "Integrated preset"): `tools/merge_presets.py` SOURCES / FACTS / WHY,
   rerun, one still, and the db doc `presets/gibon-shorts-all` (summary, previewAsset, updatedAt).
8c. Triptych preset (2026-12-09, user): `presets/triptych-1080p` (extends gibon-shorts-all, canvas 1920x1080, window 640x1080 at x 640 with
   `layout.window.repeat [{x, y}]` = copies at x 0 and 1280). Crop: 9:16 short -> x 0, y 49, w 1080, h 1822; landscape
   source -> the part to show at w / h 0.5926. The window is rendered once and overlaid at every position (render.mjs
   winPlace; preview Short.tsx draws muted WindowView copies), so effects and transitions show in all three and the sound
   is one. Layer clips and window inserts cover only the middle panel. db doc `presets/triptych-1080p` (artifact) lists it in the preset tab.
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
