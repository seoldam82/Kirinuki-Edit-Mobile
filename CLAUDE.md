# Working rules for this folder

Video editing for Korean stream clips (shorts and longform from VOD).
- **Work log and commit records are private**: `KE-M/PROGRESS.md` and `KE-M/COMMITS.md` (every commit, in detail) in
  seoldam82/Kirinuki-Edit-Secret; append there, never here. Public commit messages stay short and neutral.
- **No comments inside code** (tool directives such as `// @ts-` excepted). Explanations, measurements and decisions go
  into `KE-M/code-notes/<path>.md` (anchored by the next code line) or `KE-M/PROGRESS.md`. Situations, channel-specific
  presets, screenshots and secret notes live there too.
- **Users' runs use the `stable` branch**: a push to `main` reaches the web app and server at once, users' routine runs
  only after `git push origin main:stable` (cloud/ROUTINE.md "Releasing to users").
- **Talk to the user in Korean.** Internal docs (this file, `PROGRESS.md`, tool READMEs) are English; user-facing docs
  (`README.md`, `docs/대시보드_가이드.md`) stay Korean.

**Read on demand:**
- `docs/pc_dashboard_rules.md` - PC dashboard, user edit timeline, layers, transitions, effects, render tab, ripple,
  server.py saving, Kdenlive export, Windows E: notes. Read before working on `dashboard/`, `tools/apply_review.py` or
  a request that uses those features.
- `docs/dance_camera_rules.md` (moved 2027-01-02, word for word) - dance shorts (C:S, C:D), `tools/dance_camera.py`,
  `edit.json camera`.

## Transcription: one pass, no re-runs

- The first edit runs one word-level transcription without asking:
  `ALLOW_AI=1 python tools/transcribe_words.py <episode>` -> `word_level_words.json`, wired into `edit.json` as
  `"transcript"`. Whisper word times are not used as is (they swallow pauses): runs are split at short pauses and
  characters spread evenly. **Never enable VAD** (it dropped soft speech, 90 -> 71 words). With an existing
  transcript run only stage 2: `--from <json>` (no AI).
- Dashboard: `python tools/export_shortsmith.py <episode> <id> --transcript-only` (leaves caption edits alone).
- **After that never run Whisper again**; use the existing `word_level_*.json`. If another pass seems needed, say in
  one line what you want to check and whether something else could answer it, and ask. `transcribe.py`,
  `transcribe2.py`, `verify_final.py` are blocked by `ai_budget.py` (with permission: `ALLOW_AI=1`).
- The level meter answers without transcription: where speech starts and ends, whether a cut clipped a word, whether
  captions match the audio, where gaps are (`plan_cuts.py`, `probe.py`).

## No filters on audio

**Nothing is applied to audio until the user asks** - no denoise (afftdn), high-pass, limiter or loudnorm. Only plain
gain (`volume=NdB`). Final loudness (-16 LUFS) is one fixed gain too: `apply_captions.py` measures with ebur128 and
raises by `min(-16 - I, -1.5 - TP)`.

Why (measured): an inherited `afftdn` cut 3-6 kHz by 8.4 dB and 6-8 kHz by 11.4 dB during speech; `alimiter` only
squashed. The user preferred unfiltered. **Filters are decided per source, never inherited.** If one seems needed:
measure per-band dB, show an A/B, ask first. Exception: the band limit on `src_level.wav` (measuring only, never in
the final).

## Re-edit scope

| Feedback | Look again at | Re-render |
|---|---|---|
| Caption word / translation fix | that line only | pieces under that caption |
| "This cut is wrong" (spot given) | waveform ±2 s | that piece and the next |
| "Too much gap here" (spot given) | waveform of that span | that piece |
| Framing / zoom | that scene | pieces of that scene |
| **Same kind of complaint a second time** | **doubt the method; redo everything** | all |
| Style / length / tone of the whole video | everything | all |

For the last two rows say in one line why everything must be redone and ask first. A full re-analysis is a waveform
re-scan (0.6 s, no tokens, `plan_cuts.py`), **never re-transcription**. The expensive parts are dumping results into
the conversation and re-rendering.

## shortsmith CLI (new episodes)

`shortsmith/` is the public package (CLI + React render + skill). Put `edit.json` in the episode folder:

    node shortsmith/bin/shortsmith.mjs build <episode>     # cuts -> body -> scene -> render
    ... doctor --preset <id> · presets · cuts · body · scene · render · still <dir> <sec> <png> · map

- **Run it from the shortsmith folder** (Remotion downloads Chrome, 521 MB, into the working directory).
- **Per episode write only `edit.json` (keep ranges, crop) and `fx.json`.** Never per-episode ffmpeg filter strings,
  ASS or React; a missing look goes into the preset.
- **Presets are English JSON** (proper nouns may stay Korean). Private: `presets/` (gitignored); public:
  `shortsmith/presets/`; old Korean style files: `dashboard/styles/_legacy_ko/`. Measured values get
  `basis: "measured ..."`, guesses `"guess ..."`; `basis` says only what was measured ("measured on one reference").
  `renderer: "legacy-ass"` presets are rejected.
- **No user instructions or history in a preset.** Design values and rules only: never the analysis prompt or
  follow-ups, feedback, who asked or when, "(user <date>)" notes, quoted user words, reedit rounds or request ids. A
  rule the user gave is written as a plain rule ("captions never cover the face"); history goes to the private notes.
  `cloud/presetpack.py check <id>` lists such text; `save` and `load` take it out (setting values stay, the original
  preset.json is backed up in the db doc's `presetBackups`); `clean-all` does it once for every stored pack of the
  account. Record-keeping rules for reference material: `KE-M/RECORD_RULES.md` - read before writing presets,
  comments or commits.
- Cuts: `shortsmith/lib/cuts.mjs`. React draws only the transparent overlay (video too costs 12 s per frame); the
  window effect maths in `lib/render.mjs` and `src/parts/Window.tsx` must stay identical.
- **fx.json `shake` is the caption shake; the picture shake is `screenShake`.** Presets with `effects.auto` are
  checked with `cloud/fxcheck.py <episode>` before the preview.
- **Any new per-frame animated effect goes into `overlaySig` in `lib/render.mjs`** (frames with the same key reuse one
  overlay PNG; a missing key froze spin in the final only, stills were fine).
- Speed (measured, 28.75 s episode): full build ~50 s, one caption fix 10 s, rebundle after a `src/` change 40-80 s.
- **New source: check audio start_time first** (`ffprobe -show_entries stream=codec_type,start_time`). If not 0
  (Quick Share file: 0.450), align the analysis wav with `adelay=<ms>:all=1` (the sample count `S` is in the input
  sample rate), otherwise every transcript and level time is early by that much. body.mjs warns.

## Never put text into images

Card backgrounds, icons and logos may be image files; every letter on screen (chat, donation, captions, labels) stays
live text drawn by the renderer, so it can be edited and the 수정본 can show it. A new card design is a preset look
(`chatLooks.<name>`, picked with fx.json chats `"look"`), never a PNG with the text baked in.

## Cuts and caption grouping

Nine re-edits on one episode came from misjudging where a word is audible and from cuts splitting a caption line.

1. **One caption line = one scene.** Cut only where the caption changes (the rest of a split line reads as the next
   scene); grouping is read by scene, not by pause, even with a 1 s pause inside a line.
2. **Cut only between speech runs**, drawn on the full-band speech map (-52/-60, 0.30 s). The band-limited
   `src_level.wav` reads soft syllables as pauses and halves words. Re-measure run lengths in the final (a caption
   check passes on a half-cut word: the caption matches the audio that was left).
3. **Unvoiced fricatives (ㅅ, ㅆ, 슈, ㅎ) do not show on the level** - also look where the 3-7 kHz to 200-1500 Hz ratio
   rises above 0 dB.
4. **Do not trust Whisper word times around pauses** (up to 1.6 s off). Line times come from spreading characters over
   the speech runs (`tools/edit_audit/align.py`).
5. **Mocap and full-body sources jump even when 0.2 s is removed** - pick the spot with `cutmatch.py` (maximum
   difference over an 8x8 grid, not a frame average).
6. **After rendering run the four checks and then grab frames and look** (`tools/edit_audit/README.md`):
   verify_runs, scenes, pauses, check. Measure caption text with `fit.py <episode> "text"` before writing (fits without
   shrinking; two-line split not lopsided). **Never say "fixed" on numbers alone.**
7. **Do not read the user's words narrowly.** A quoted word may name a caption line; "scene" means a cut. Ask when unsure.
8. **Run `tools/speech_snap.py` on every edit**: `--words` after forced alignment, then without flags after the caption
   script; `cuts still inside voice` must be 0 (aligned word ends sit 0.2-0.4 s before the voice ends;
   cloud/kinds/project.md "Timing step").
9. **Ask early when a word's position is disputed** - one question is cheaper than five rounds.

## Old pipeline (piece cache)

`build_edit.py` renders pieces and joins `body.mkv`; `apply_captions.py` burns captions per piece and joins the final
(`piece_cache.py`, join is `-c copy`, entries unused for 7 days are deleted). Only changed pieces re-render; moving a
cut re-renders every later piece.

## Saving tokens

1. No raw dumps in the conversation (waveform tables, full transcripts). Ask `probe.py` for the spot
   (`python probe.py 26 29`, final time with `-o`).
2. Do not rewrite whole files; change only what changes.
3. Images only when a judgement depends on what is visible.
4. Scripts print conclusions: "N problems" and those N; passes collapse into one line.
5. Write decisions into the code notes (`KE-M/code-notes`) and `PROGRESS.md`, not code comments - the conversation
   disappears, files stay.

## Measured vs guessed

In code notes and `PROGRESS.md` state the basis: mark guesses "(guess)" or "not verified". A guess written as fact once
outranked the user's own feedback for three rounds. **When a guess conflicts with user feedback, the guess loses.**

## Integrated preset - update it after every new preset

`presets/gibon-shorts-all` (기본 쇼츠; the base `gibon-shorts` is 기본 쇼츠 1) is generated by
`python tools/merge_presets.py`. **After every preset analysis (new or re-analysis), in the same run:** add the preset
to `SOURCES`, its same-yardstick numbers to `FACTS` (numbers move by median), decide per design slot whether the new
look is better and write the reason in `WHY`, rerun, render one still of `edit/gAtest` with it, update
`docs/기본쇼츠_통합분석.md` and the dashboard record (`presets/gibon-shorts-all` doc: `summary`, `previewAsset`), then
tell the user in one line what changed. Only gibon-family presets are merged (not the channel preset, not dance).
