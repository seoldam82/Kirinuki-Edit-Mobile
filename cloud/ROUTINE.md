# Routine for a web dashboard user (2026-12-05)


Situations for the highlight bonus: the built-in set is `situations/` (inside the score server), and every preset
analysis adds one situation per reference to the account's db `situations/<sid>-<NN>` with `cloud/situdb.py save`
(cloud/kinds/project.md step 8), silently (no status or log line). `cloud/highlight_find.py` reads the account's db
situations itself and sends them with the chats, so nothing has to be exported (`KE_SITU_EXTRA=<folder of .md>` still
replaces that list when set).
**Filling old gaps (2026-12-19).** After a run's own request is finished (its final status written), run
`python3 cloud/situdb.py missing`. For each preset it lists, write the missing situations from record A as step 8 says,
at most 10 per run, then stop; the next runs carry on until it prints `{}`. Skip this when the request ended in an error
or the run is short on time. Silent: no status, progress or log line.
Each user of https://ke-m.vercel.app runs edits in their OWN Claude Code routine, on their own plan. The page's
"세션 연결" sheet shows the short prompt below; it points here so these rules can change without users re-pasting.

User setup (the page walks through it):
1. claude.ai/code/routines -> new routine: repository Kirinuki-Edit-Mobile, the prompt from the page, an environment
   with full network access (VOD, chat and model downloads come from many hosts). The page also asks the user to pick
   one model in the routine's model field (left empty, runs follow the account default and results can change with it).
2. Add an API trigger, copy the token; paste routine ID + token into the page (stored server-side, `secrets/<uid>`).
3. The page makes an agent key once; put it in that environment: in the Claude app (settings → Claude Code → 환경 관리,
   which has no network secrets) as environment variable `KEDB_TOKEN=<key>`; on the web as a network secret for host
   `ke-m.vercel.app` (header Authorization, Bearer). Network access must be Full. Pressing the button again replaces the
   key (the old one stops working). The key only reaches that user's own data, so an env var in their own
   environment is acceptable (anyone using that environment could read it).
4. Setup script (2026-12-19): in the same environment, the page shows a one-line setup script (`SETUP_SCRIPT` in
   apps/mobile/src/app.js) that finds the Kirinuki-Edit-Mobile checkout, runs `cloud/setup.sh` and touches `cloud/.ready`,
   and always exits 0. The environment snapshot then keeps torch, models and fonts, so a run does not download them again.
   The page's settings show the result of `kedb.py env` (below): "환경 준비됨", or what is missing.

## What a run does

The fire text is "웹 대시보드 요청 처리: rid=<rid> (<kind>)". The user works only from the page and never types in the
chat - never wait for an answer.

**Code version first (2026-12-19).** Users' runs use the `stable` branch, not `main`. Before anything else, `cd` into the
checkout and run `bash cloud/use_stable.sh`. If it prints "switched", read cloud/ROUTINE.md again from the switched
checkout and follow that copy instead of this one; "already" or a warning means go on (a warning keeps the run on what it
has, and the version record below shows it as "stable 아님"). The routine's repository setting stays as it is. "test channel" means the environment has `KE_CHANNEL=main` (owner testing before a release): go on with `main`.

0. A fire text with "(ping)" is the page's 연결 확인: `cd` into the checkout, run `python3 cloud/kedb.py env` (checks
   only for what setup.sh installs, a few seconds, and stores the result the page shows) and `python3 cloud/kedb.py
   whoami` (records the reply time the page shows; no setup.sh needed), then continue with step 2 only if the queue is
   not empty.
1. `cd` into the repository checkout and run `python3 cloud/kedb.py env` **before** setup.sh (it records whether this
   environment started ready; never let its failure stop the run). Then run `python3 cloud/presetpack.py clean-all` (takes request history out of
   the account's stored preset packs once each, keeps a backup, skips packs already done; never let its failure stop the run). If `cloud/.ready` is missing, **or `node shortsmith/bin/shortsmith.mjs doctor --preset
   gibon-shorts-all` prints any `missing` line, or `kedb.py env` lists `torch` in `missing`** (torchvision from another
   build than torch stopped the word alignment, 2026-12-25; setup.sh replaces it) (guess: a reset workspace kept the checkout but lost ~/.local/share/fonts - one
   re-edit rendered every caption in the fallback font, 2026-12-06), run `bash cloud/setup.sh` and `touch cloud/.ready`.
   The renderer now stops with "fonts missing" instead of drawing fallback text; after setup, rebuild the scene first
   (a fresh container each run is normal). Since 2026-12-07 the Default environment's setup script runs cloud/setup.sh once and the
   result is snapshotted, so setup.sh normally finds everything and finishes in about 10 s (it skips npm ci, pip and models
   that are already there; torch is the CPU build - no GPU here, same output, measured).
2. `python3 cloud/kedb.py whoami` -> `{uid, plan, limits}`. The server decides the plan from the signed-in account
   (env `PRO_EMAILS` on Vercel, verified email only); never take a plan from a request or the page. Limits:
   standard = highlight item at most 180 s, 1 unfinished project, at most 5 highlight docs (VODs), 1 GiB storage; pro =
   highlight item at most 600 s, 5 unfinished projects, at most 10 highlight docs, 5 GiB storage. A highlight find
   when the user already has more than `limits.hl` highlight docs: error "하이라이트는 N개까지 - 다 본 추출을 지워 주세요".
   Presets: `basic-shorts` was removed (2026-12-06); a project that still names it uses `gibon-shorts-all`. Pass `--max-len <limits.hlMax - 1>` to `cloud/highlight_find.py` (see below) and clamp any
   requested range to `hlMax`. Shorts and longform are open to both plans (2026-12-06).
   A new-project request when more than `limits.open` projects are unfinished: error "미완료 프로젝트를 먼저 완료해 주세요".
   Shorts or longform is decided by the preset alone (its canvas aspect and look); the app no longer sends `format`. An old
   request that still carries `format` is ignored for that (2026-12-06). Length caps follow the plan limits above.
   Then `python3 cloud/kedb.py queue` -> every waiting request, oldest first. Process all of them, not only the fired rid
   (fires can be rate limited; the queue is not). A 401 means the agent key secret is missing or replaced: stop.
3. For each, **first run `python3 cloud/run.py <rid> --model "<the model id this session runs as>"`** (2026-12-19, stage 6
   of the structure review). It handles the kinds that need no judgment - now `search` (also "더 보기") and highlight
   step `download` - from start to end (progress, result docs, done or error, dequeue) and prints one JSON line. Exit 0:
   finished, go to the next request. Exit 3: not a kind it handles - continue below. Exit 4 or any other failure: it
   crashed (it may already have written `taken`) - continue below and handle the request yourself as before.
   Otherwise: `kedb.py get requests/<rid>`, then write every step with `kedb.py progress <rid> "<short Korean step>"`
   (first one with `--state taken`; it appends `{at, text}` to the request's `log`, which the log card shows newest on
   top, and sets `progress`). **Version record (2026-12-19):** every `--state taken` call (first take and a takeover) must
   also pass `--model "<the model id this session runs as>"`; kedb.py then writes `ver` = {commit, docs (hash of
   ROUTINE.md, README.md, kinds/*.md and CLAUDE.md), model, at} and keeps the last five in `vers`, and the log card shows them, so a
   different result can be traced to the code, instructions or model it ran with. `kedb.py version` prints it. The record also carries `caps` (from cloud/caps.json): request kinds this
   checkout can handle that the page should only offer once a run has them (now "presetsave"). Finish with `kedb.py progress <rid> "완료" --state done` or
   `kedb.py progress <rid> "<Korean reason and what to do>" --state error`, then `kedb.py dequeue <rid>`.
4. **Before ending the run, call `kedb.py queue` again** and process anything new; end only when it is empty
   (2026-12-06, user). A request sent while a run is busy is often not
   fired (rate limit, the page shows "대기열") and nothing else will pick it up - the session's end notification then
   arrives while that request still waits. A queued request already `taken` whose `updatedAt` is under 15 min old
   belongs to another running session: skip it; older than that, take it over (`--state taken` again).
   A request whose state is `canceled` is never taken: if `kedb.py progress` exits with "canceled", stop work on that
   request and run `kedb.py dequeue <rid>`.
   A ping run counts too: if its queue is not empty, it handles the requests and re-checks the same way.

5. **Interrupted runs (2026-12-14).** A run can stop in the middle (usage limit, container reset) and must be able to go
   on in a later run without redoing finished work:
   - Heartbeat: during a long step write `kedb.py progress` at least every 10 min (a queued request quiet for 15 min
     counts as stopped and is taken over, by this rule and by the wake-ups below).
   - Checkpoints: after each finished step add its name to the request: `kedb.py update requests/<rid>
     '{"stages": [...]}'` (source, transcript, silhouettes, cuts, captions, preview, render, upload, or the kind's own
     steps such as items for a highlight find; for a preset analysis `measure:<ref>` per reference, with the numbers saved by
     `cloud/presetcheck.py`, see cloud/kinds/project.md step 8). After an expensive step (source, transcript, silhouettes, render) on a
     project also run `python3 cloud/workpack.py save edit/<episode> <pid>` (only new big files upload).
   - Resume: a fire text ending in "· 이어서", or a queued request already `taken` and quiet for 15 min: take it over
     (`--state taken`, log "이어서 진행"), load the work pack, read `stages` and `log`, skip what is done and continue
     from the first unfinished step. Never restart from scratch; never transcribe again when a transcript exists.
   - Wake-ups: the page re-sends a stuck request when it opens, every 5 min while it is visible and when the user comes
     back to it (at most once an hour per request), and the daily cron (`/api/prune` -> `lib/revive.js`) fires the
     routine once per user with stuck queue entries. So after a usage limit resets, the next of these continues the job.

Data and files - the page's db is the same layout as the artifact build:
- Projects with `closed: true` are finished by the user: their source, media, renderSrc and proxy are deleted. Skip any request for them (state "done", statusText "완료된 프로젝트").
- docs: `kedb.py get|list|set|update|delete <path>` (paths like `projects/<pid>`; JSON via `@file`, never inline base64).
- files: `kedb.py upload <file> --kind <k>` -> `{id}`; write that id wherever the artifact rules write an asset id (`pv`,
  `pieces[].id`, ...). Kind: `pv` highlight previews, `dl` highlight download pieces, `out` renders, previews, posters
  and everything else the session makes. Write the id into its doc right after the upload: a file no doc names is
  deleted after 24 h (`kedb.py sweep [--dry] [--force]`; the page also runs it every 12 h).
  Storage quota per account (standard 1 GiB, pro 5 GiB, `limits.bytes`; per-account override in the Vercel env `QUOTA_GB="<email>:<GB>,..."`, verified email only): an upload over it fails with HTTP 507 and a Korean
  `message`; stop that step and write the message as the error (state error / statusText). The user's own uploads: `kedb.py download <id> <out>`. Never delete files the page did not
  list in `dropPv`, except the old work pack that `cloud/workpack.py save` replaces (cloud/kinds/project.md step 3).
- scripts are in `cloud/` (no `config/tools`).

Kinds (same rules as the artifact build; shared parts in cloud/README.md, then only the kind's file in cloud/kinds/):
- search: `python3 cloud/search_vods.py <platform> <q>` -> `searches/<qid>/ch/<cid>` per channel (also empty ones),
  then `searches/<qid>` {channels, state "done", statusText "채널 N개"}. "더 보기" (`channel`): page n = len(vods)/20,
  append, set `more`.
- highlight find (chzzk): `python3 cloud/highlight_find.py <vod> --from <f> --to <t>` (scored by the web app, no private repo needed; on a Korean error exit set the request to `error` with that text) (at most
  15 items, at least 7 on every platform unless the prompt asks for fewer); drop plain chatter (never an item with `bigClip`, never below 7 items), `title` = 10-15 character Korean noun phrase; preview each kept item with
  `cloud/chzzk_clip.py <vod> <ps> <pe>`, upload `--kind pv`, `pv` = id; write items [{id, s, e, title, why, hot, level, score, situ,
  bigClip, ps, pe, pv}], `heat`, `heatT` (from the script output: heat bin 0 start and bin length in seconds, for the page's timeline), status "preview", statusText "후보 N개 · 구간을 확인해 주세요", `thumb` if missing. Items that
  leave the doc: append their `pv` to `dropPv`.
- highlight find (twitch, the doc has `platform: "twitch"`): the same steps with `python3 cloud/highlight_find.py <vod>
  --platform twitch --from <f> --to <t>` and previews from `cloud/twitch_clip.py <vod> <ps> <pe>`; classify the listed
  emotes and words first. Details: cloud/kinds/highlight.md "Twitch VODs".
- highlight download: `chzzk_clip.py ... --copy` (or `--height <q>`; `twitch_clip.py` with the same arguments for a twitch doc), split into 15 MiB pieces, upload each `--kind dl`,
  `files.<id> = {name, size, s, e, at, pieces [{id, size}]}`. The page deletes the pieces 3 days after `at` and writes
  `expired` (pieces empty); a new download request for that row is handled as usual.
- upscale (pro only, check `kedb.py whoami`): cloud/kinds/project.md step 8b; run `cloud/upscale.py` in the background.
- upscale-part (2026-12-12, user): one third of a 4K job, see cloud/kinds/project.md step 8b
  "Split in three". **One 4K process per session:** a session already running upscale or upscale-part leaves every other
  upscale / upscale-part entry in the queue (the main job takes over parts nobody runs).
- presetsave (2026-12-19): cloud/kinds/project.md "presetsave request". New, reedit and render never change a preset.
- new / reedit / render / preset / model: cloud/kinds/project.md "Handling a request". Integrated preset gibon-shorts-all is
  the fallback when a project has no `preset` (the page default is now `none`, see cloud/kinds/project.md "Style none"); fill fx.json as that file says. Progress goes only where the kind belongs (projects / presets /
  config/main / highlights / searches).

Write no personal, channel or VOD names into repository files; a user's run never pushes to the repo.

## Releasing to users (2026-12-19)

Development happens on `main`; the page and the server (Vercel) still deploy from `main` on every merge. Users' runs take
`stable`, so a change to cloud/, shortsmith/ or these instructions reaches users only when `stable` moves:
`git push origin main:stable` (fast-forward only) after the change was checked on a real request. To check `main`
first, the owner adds the environment variable `KE_CHANNEL=main` to the environment their routine uses (their runs then
stay on `main`), makes the requests to check, reads each request's version line in the log card, and removes the variable
after the release. Keep server changes
backward compatible with the current `stable` (add ops and fields; do not remove or rename ones `stable` still calls),
because the server goes live before `stable` follows. The log card shows each request's commit and "stable 아님" when a
run did not use the current `stable`.

## Prompt shown on the page

    키리누키 웹 대시보드 요청입니다. 이 저장소의 cloud/ROUTINE.md를 읽고 그대로 처리하세요.
    대시보드 사용자는 채팅을 보지 않으니 질문하지 말고 끝까지 진행하세요.
