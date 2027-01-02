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

## Where each kind is described (2026-12-19)

Read this file (database, progress, web build) and then only the file for the request kind:

- highlight find / download: `cloud/kinds/highlight.md` (download is run by `cloud/run.py`)
- search (and "더 보기"): `cloud/kinds/search.md` (run by `cloud/run.py`; read the file only when run.py exits 3 or fails)
- new / reedit / render / preset / model / upscale / upscale-part / presetsave: `cloud/kinds/project.md`

Early test notes moved to `docs/cloud_history.md`.

**Screens (2026-12-04, user):** top tabs 홈 / 하이라이트 / 편집; 홈 = two choices; 분석 and 모델 are sub tabs of 편집
(프로젝트 / 새 편집 / 분석 / 모델). The highlight result is a list; each row has 구간 확인 (preview + range adjust,
saved in `edits {id: {s, e}}`) and two buttons, **편집** and **다운로드** (user).

**편집 (no highlight request)**: the page writes `projects/<pid>` with `preset` (the row's style picker), `prompt: ""`
and `source: {kind: "vod", platform, vod, s, e, hid, item}` and a normal `{kind: "new", pid}` request. Handle it as a new
edit whose source is VOD seconds s..e at the best quality (`cloud/chzzk_clip.py`; `cloud/twitch_clip.py` when the source platform is twitch): cut it (re-encode around the ends so the first frame is
exact), keep 2 s of handle on each side only for analysis, then continue with the usual first-edit flow (transcribe
once, captions, preview_update; no render). Write `"platform"` from the source into edit.json and the
VOD's broadcast date as fx.json `"date": "YYYY. MM. DD."` (the date is shown only for VOD sources or when the user gives one).
The integrated preset's title slab and the names take the main character's colours: fx.json `speakerColors` (hair) and
`pointColors` (point colour, the edge), `main` = whose colours the slab uses; without them the platform colour, then yellow. Put the group in fx.json `group` only when the
prompt names it; a logo file the user gives goes into the episode folder as fx.json `groupLogo`.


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
