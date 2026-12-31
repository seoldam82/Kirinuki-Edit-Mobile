# Cloud worker history (2026-11-28 to 2026-11-29)

Moved out of cloud/README.md on 2026-12-19 (word for word). Early tests and decisions; runs do not need it.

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
becomes a caption line (kind `kind`, source time s..e from look.chats). `capSplits [{id, k, texts: [a, b]}]` = split line `id` after word index `k` (both texts given), `capMerges [{ids: [x, y], text}]` = join line y into x with that text - `apply_mobile_edits.py` applies both to capLines by word range (the second half gets a new id and the first half's speaker / type edits) and writes them back to mobile_words.json, so run `mobile_look.py` and write capLines after it as usual. `capNotes [{id, part?, line, t, text}]` = feedback on one caption line (편집 자막 row swiped right -> 자막 피드백 tab; `line` = the row text as the user saw it, `t` = its output time, `part: 2` = the second half of a line split in the same round; id `C<i>` = chat or donation card i of `look.chats` / fx.json `chats`, `I<j>` = picture j of `look.images`, `T` = the episode title, fx.json `title`): handle each like the caption row of the re-edit scope table (that line and its cut only) and write what changed into the request's progress log. `chatEdits [{i, lines}]` = edited chat cards (index into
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
