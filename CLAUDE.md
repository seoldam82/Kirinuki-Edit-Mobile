# Working rules for this folder

Video editing for Korean stream clips (shorts and longform from VOD). The work log is `KE-M/PROGRESS.md` in the private repo seoldam82/Kirinuki-Edit-Secret (moved 2026-12-05; append new entries there, never here). Detailed change records for every commit also go there (`KE-M/COMMITS.md`); public commit messages stay short and neutral.
**No comments inside code** (user 2026-12-05). Every comment was moved out on
2026-12-05 into per-file notes in the private repo (`KE-M/code-notes/<path>.md`, anchored by the next code line). New
explanations, measurements and decisions go there or into `KE-M/PROGRESS.md`, never into the code (tool directives such
as `// @ts-` are the only exception). Situations, channel-specific presets, screenshots and secret notes live there too.
**Users' runs use the `stable` branch** (2026-12-19): a push to `main` reaches the web app and server at once, but users'
routine runs only after `git push origin main:stable` - see cloud/ROUTINE.md "Releasing to users".
**Talk to the user in Korean** (progress, reports, questions). Internal docs (this file, `PROGRESS.md`,
tool READMEs) are in English. User-facing docs (`README.md`, `docs/대시보드_가이드.md`) stay in Korean.

## Transcription: one pass by default, no re-runs

**The first edit always runs one transcription without asking** (user, 2026-09-13). Run it with `ALLOW_AI=1`.

**Transcribe at word level** (user, 2026-09-29):
`ALLOW_AI=1 python tools/transcribe_words.py <episode>` -> `word_level_words.json`, wired into `edit.json` as `"transcript"`.
Whisper word times swallow pauses and stretch (퍼리 취향: "거" lasted 2.7 s), so they are not used as is: speech runs are
split at short pauses and the characters are spread at an even rate (median gap to caption start 0.96 -> 0.52 s).
**Do not enable VAD** - on a quiet source it dropped soft speech entirely (90 -> 71 words). If a transcript already
exists, run only stage 2 with `--from <json>` (no AI).
For the dashboard: `python tools/export_shortsmith.py <episode> <id> --transcript-only` (leaves caption edits alone).

**After that, never run Whisper again.** If a transcript exists (`word_level_*.json`), use it.
Re-transcription costs the most time and tokens.

If another pass seems necessary, **say why first and ask.** State in one line what you want to check and
whether anything other than transcription could answer it.
`transcribe.py`, `transcribe2.py` and `verify_final.py` are blocked by `ai_budget.py`.
With permission, run them with `ALLOW_AI=1`.

**Questions the level meter answers without transcription:**
when speech starts and ends, whether a cut clipped a word, whether captions match the audio, where the
gaps are and how long. `plan_cuts.py` and `probe.py` do this.


## No filters on audio

**Nothing is applied to audio until the user asks.** That includes denoise (afftdn), high-pass, limiter
and loudnorm. Only **plain gain (`volume=NdB`)** is used to make quiet sources audible.

The final loudness (-16 LUFS) is also set with **one fixed gain**, not loudnorm, because loudnorm
compresses dynamics while it levels. `apply_captions.py` measures with ebur128 and raises by
`min(-16 - I, -1.5 - TP)`.

**Why:** in 마법의 날 (2026-09-07) the 봉누도불참 chain was inherited although the source had changed.
Measured, `afftdn` was cutting 3-6 kHz by 8.4 dB and 6-8 kHz by 11.4 dB **during speech** - where sibilance
and air live. `alimiter` was not catching overs; it squashed and raised the average by 0.7 dB. The user
said the unfiltered version was much better.

**Filters are decided per source, never inherited from a previous project.** If one really seems needed,
measure the per-band dB difference, show an A/B, and ask before applying it.

The band limit on `src_level.wav` for cut detection is the exception - that track is **only for measuring**
and never reaches the final video.

## Re-edit scope - how much to look at again

| Feedback | Look again at | Re-render |
|---|---|---|
| Caption word / translation fix | that line only | only pieces under that caption |
| "This cut is wrong" (spot given) | waveform ±2 s around it | that piece and the next |
| "Too much gap here" (spot given) | waveform of that span | that piece |
| Framing / zoom | that scene | pieces of that scene |
| **Same kind of complaint a second time** | **doubt the method itself; redo everything** | all |
| Style / length / tone for the whole video | everything | all |

The last two rows require a full pass. Even then, **say in one line why everything must be redone and ask
first** (`incremental-rework` memory). "I fixed only a part and the same complaint came back" is the most
common reason.

A full re-analysis is still **not re-transcription.** Re-scanning the whole waveform of a 105 s source takes
0.6 s and no tokens (`plan_cuts.py`). "Look at everything again" means re-scan the waveform, not run Whisper.
What is expensive is **dumping results into the conversation** and **re-rendering**, not the analysis.

## New episodes use the shortsmith CLI (2026-09-17)

`shortsmith/` is the public package (CLI + React render + Claude Code skill). Put `edit.json` in the episode folder:

    node shortsmith/bin/shortsmith.mjs build <episode>     # cuts -> body -> scene -> render
    ... doctor --preset <id> · presets · cuts · body · scene · render · still <dir> <sec> <png> · map

- **Per episode you write only `edit.json` (keep ranges, crop) and `fx.json`.** Never write ffmpeg filter strings,
  ASS or React per episode. If a look is missing, add it to the preset.
- **Presets are English JSON** (proper nouns may stay Korean). Private presets live in `presets/`
  (gitignored); public presets live in `shortsmith/presets/`. The old Korean style files are kept in
  `dashboard/styles/_legacy_ko/`. Measured values get `basis: "measured ..."`, guesses `"guess ..."`.
  `basis` says only what was measured, e.g. "measured on one reference".
  **No user instructions or history in a preset (user 2026-12-19: "프리셋에 사용자의 지시나 기록은 남기지마").** A
  preset holds design values and rules only: never the analysis prompt or follow-ups, feedback, who asked or when,
  "(user <date>)" notes, quoted user words, reedit rounds or request ids. Write a rule the user gave as a plain rule
  ("captions never cover the face"), and keep history in the private notes. `cloud/presetpack.py check <id>` lists
  such text; `save` and `load` take it out by themselves (setting values stay; the original preset.json is kept as a
  backup file in the db doc's `presetBackups`), and `clean-all` does the same once for every stored pack of the account. Record-keeping rules for reference
  material are in the private notes (`KE-M/RECORD_RULES.md`); read them before writing presets, comments or commits.
- All five private presets render with React (2026-09-17). Old episodes were ported and compared pixel by pixel
  with their old finals (solo, multi, donation, longform). Caption positions within 1-2 px. The port scripts were not kept (one-off).
  Presets with `renderer: "legacy-ass"` are rejected by the CLI.
- Cut computation is `shortsmith/lib/cuts.mjs` (port of the old audio.py; same 8 ranges as before on 봉누도2귀신).
- React draws only the transparent overlay (rendering the video too costs 12 s per frame). The window effect maths
  in `lib/render.mjs` and `src/parts/Window.tsx` must stay identical.
- Speed (봉누도2귀신, 28.75 s, measured): full build about 50 s, one caption fix 10 s. Rebundling after a `src/`
  change takes 40-80 s.
- **PC dashboard and user edit timeline** (feedback buttons, layers, transitions, motion, effects, render tab, user
  edit tab, ripple, server.py saving, Kdenlive export, Windows E: notes): moved to `docs/pc_dashboard_rules.md` on
  2026-12-19. Read it when working on `dashboard/`, `tools/apply_review.py` or a request that uses those features.
- **fx.json `shake` is the caption shake; the picture shake is `screenShake`** (2026-12-19: `shake` was always taken as a
  caption anim, so no screen shake ever rendered). Presets with `effects.auto` (measured motion, preset analysis
  cloud/kinds/project.md step 8) are checked with `cloud/fxcheck.py <episode>` before the preview.
- **Any new per-frame animated effect must be added to `overlaySig` in `lib/render.mjs`.** Frames with the same key
  reuse one overlay PNG - in 손질 (2026-09-25) spin was missing, so rotation froze in the final only (stills were fine).
- **Cuts only fall in pauses between speech runs.** Run boundaries found with the band-limited track
  (`src_level.wav`) threshold read soft syllables as pauses - draw a separate full-band speech map (-52/-60, 0.30 s)
  and cut between its runs. Re-measure run lengths in the final to confirm they are intact (프젝아 모캡 2026-09-27:
  "반팔이랑" was half cut although the caption check passed - the caption matched the audio that was left).
- **Dance shorts (2026-10-01): preset `Dance(C:S) Solo Shorts` (presets/dance-cs-shorts, the whole screen is
  the window).** `python tools/dance_camera.py <episode> [--sheet]` writes the camera to `edit.json camera.keys` -
  isnet-anime (~/.u2net) extracts the body box (every 0.2 s, cached in the episode's char_masks.npz, about 3 min per
  30 s); optical flow fills the gaps so the body is measured every 1/30 s. The camera never moves before the body (user). **Numbers are measured from the user's two answer pairs** (two pairs of
  original -> hand-edited clips: the frame box was found again in the source per frame with SIFT and compared with the body; 2026-10-01
  third round). The answers keep **scale and vertical position nearly fixed** (same
  value 87-91% and 84-86% of the time), body vertical centre = frame centre, median body height 0.78-0.87 of the frame.
  Only big jumps make it follow upwards while keeping a 0.04 top margin including hands, and only when the body
  overflows does it widen with a 1-2 s ramp. Horizontal follows the centre of mass with zero lag. Our camera kept
  rising and falling with the body and changing scale, which the user rejected.
  Stopping dead when vertical touches the margin line -> switching to body speed made it judder on every small jump or
  crouch - it now joins with a quadratic curve before the line (knee) and is lightly filtered.
  The scale is 5% wider than the answers (FILL0 0.82) so small crouches and hops stay inside the margin (vertical kinks
  in the compilation 51 -> 5).
  Silhouettes are extracted with `fps=5:round=up` (the default takes the last frame of each slot, so silhouettes were
  0.083 s in the future). Silhouettes are 480x270 whatever the source aspect, so x and y scale separately (on non-16:9
  sources the feet were cut off). Frames where a notification graphic was taken for the body are re-done cropped around
  the previous body (`check_masks`).
  The first version (hold, then move) was dropped as unnatural; it now tracks the character's centre
  continuously.
  **Motion -> camera, or motion == camera. Camera -> motion is strictly forbidden** (user). Zoom out only when the body
  exceeds the current frame, at the reference speed, slowly, **down to character : margin 8:2 at most** (the character
  fills at least 80% of the frame; inside a back-and-forth span the swept width counts as the character). In
  back-and-forth spans (alternating kicks) it widens to the width swept so far and does not tighten until the span ends;
  after that it tightens again.
  No look-ahead (forward-backward smoothing, previewing a whole span's width) - every time, the camera moved early.
  **Superseded for C:S by mode "margin" (2026-12-08, eight feedback rounds on one short):** zoom is decided from 3 s before and
  after so it is done before a limb leaves the frame; the pose-box margin stays constant; one-way moves hold the zoom. Rules and
  numbers in `shortsmith/presets/dance-cs-shorts` (camera.margin, guidance). Static props merged into the mask: `camera.ignore`.
  Camera pieces are cut by frame count (cutting with 3-decimal -t gave 1797 frames for 18 pieces - picture lagged sound
  by 50 ms). Numbers come from the user's reference clip (see the notes next to the tool constants).
  For a source with several dancers side by side, track one: `edit.json camera.region: [x0, x1]` (fraction of source
  width) - silhouettes are taken only in that band; choose the band so no other character enters it, measured with
  dark pixels etc. (가시나0 2026-10-02: only 하늘머리, [0.1, 0.45]).
  If the body touches a source edge (feet at the bottom edge), put the frame on that edge and pull the opposite margin
  down to a one-sided share - otherwise the whole bottom margin share goes above the head (가시나0: top 0.155, bottom
  0.004 -> too much margin, h 918 -> 843).
  `region` detects on the whole frame and picks the blob mostly inside the band (cropping to the band missed arms
  reaching out of it). Body horizontal extent uses the k-th point from the edge, not a percentile - a thin arm is less
  than 1%.
  **C:D is the second version (2026-10-02, mode "flow", `dance_beats.plan_flow`): no cuts, no punch-in zooms, no fixed
  close-ups - the scale always glides.** The first version (beat cut-ins, push, pulse) scored 3/10 (mechanical, artificial
  zooms, too tight on the key moves). The reference has no cut in
  the first 12 s (checked at 5 fps). Per bar, ranked by motion: wide (body 0.88; 0.74 left too much margin on the wide
  shot) down to above the thighs; the target changes on the bar's first beat; two springs (push 4 beats, pull 2) + a
  ±5% breath every 4 bars.
  **Camera kinks ("juddering") come from hard clamps after the filter** - hand inclusion, feet inclusion, source edges
  and hand-width scale all go into the target before the filter; after it only an acceleration limit remains (C:S A_XS
  3, C:D FLOW_A 2 h/s², follow snap=False). Head and raised hands use the highest point of the last 0.6 s (no following
  nods down). Kink check: more than 0.15 h/s change within 0.1 s.
  For challenges (~챌린지), look at several challenge videos and add punch-ins as `camera.punch: [{s, e, z}]` (upper-body
  cut in and out).
  keep is `{ "s", "e", "raw": true }` so waveform cuts do not cut the music. `body.mjs` splits pieces at each key time:
  holds use crop; consecutive moving keys are rendered as one piece of up to 3 s with a perspective path (sub-pixel
  position per frame). The unbaked preview shows the camera too (`srcPreview.camera` -> `plan.camera`, 2026-10-03 -
  before that it did not).
  **Run shortsmith from the shortsmith folder** - Remotion downloads Chrome (521 MB) into the working directory.
- **For a new source, check the audio start_time first** (`ffprobe -show_entries stream=codec_type,start_time`). OBS
  recordings have 0, but 2시.mp4 (Quick Share) had 0.450 - extracting the wav as is makes every transcript and level
  time early by that much, so sentence ends get cut and captions come early. Align the analysis wav to the video clock
  with `adelay=<ms>:all=1` (the sample count `S` is in the input sample rate and easy to get wrong). body.mjs warns.

## Never put text into images (user 2026-12-12)

Card backgrounds, icons and logos may be image
files; every letter on screen (chat, donation, captions, labels) stays live text drawn by the renderer, so it can be
edited and the 수정본 can show it. A new card design is a preset look (e.g. `chatLooks.<name>` in the preset, picked with
fx.json chats `"look"`), never a PNG with the text baked in (a reedit did that with PIL and the cards could not be edited).

## Cuts and caption grouping (프젝아 모캡 2026-09-27, rules that took ten rounds)

One episode needed nine re-edits. Almost all of them came from **misjudging where a word is audible** and from
**cuts splitting a caption line**. From the next episode on, do this from the start.

1. **One caption line = one scene.** Cut only where the caption changes. A cut through the middle of a line makes the
   viewer read the rest **as belonging to the next scene** (the user said this five rounds in a row). Even with a 1 s
   pause inside a line, one scene reads as one unit - **grouping is read by scene, not by pause.**
2. **Cut only between speech runs.** Draw runs on the full-band speech map (-52/-60, 0.30 s). Run boundaries from the
   band-limited track (`src_level.wav`) threshold read soft syllables as pauses and cut words in half.
3. **Unvoiced fricatives (ㅅ, ㅆ, 슈, ㅎ) do not show on the level.** Also look where the 3-7 kHz to 200-1500 Hz ratio rises
   above 0 dB. The 슈 of "슈트를" sat at -64 dB, was read as a pause, the caption was put 1 s early, and five rounds were
   spent looking in the wrong place.
4. **Do not trust Whisper word times around pauses** (up to 1.6 s off here). Line times come from spreading characters
   over the speech runs (`tools/edit_audit/align.py`).
5. **Mocap and full-body sources jump even when only 0.2 s is removed.** If something must go, use `cutmatch.py` to pick
   the spot where the picture jumps least, measured as the **maximum difference over an 8x8 grid** (a frame average
   misses one arm moving).
6. **After rendering, run four checks and finally grab frames and look** (`tools/edit_audit/README.md`):
   verify_runs (speech cut?), scenes (cut through a line?), pauses (groups match pauses?), check (caption over a gap or
   mid-word?).
   **Measure caption text with fit.py** (2026-09-30, all presets): whether a line fits without shrinking the font
   (same yardstick as the renderer - checked against browser canvas values) and whether a sentence split into two lines
   is lopsided like 8:2. Before writing, measure with `fit.py <episode> "text"`.
   **Never say "fixed" based on numbers alone.**
7. **Do not read the user's words narrowly.** A quoted word may be **the name of a caption line**, not a word ("'이게'
   moves to the next scene"), and "scene" means a cut. When unsure, ask - two rounds were lost to a misreading.
8. **Run `tools/speech_snap.py` on every edit** (2026-12-06): `--words` after forced alignment, then without flags after
   the caption script; `cuts still inside voice` must be 0. Aligned word ends are CTC spikes and sit 0.2-0.4 s before the
   voice ends, so cuts made from them clipped word tails (cloud/kinds/project.md "Timing step").
9. **Ask early when a word's position is disputed.** For spots the waveform cannot settle (a run missing from the
   transcript, telling fricatives apart), one question to the user is cheaper than five rounds.

## Rendering uses a piece cache (old pipeline)

`piece_cache.py` renders each piece separately and re-renders only what changed.

    build_edit.py       render pieces (layer 1) and join them into body.mkv
    apply_captions.py   burn captions per piece (layer 2) and join into the final

A full render of the main episode takes 1 min 48 s; with the cache, 3 s. Fixing one caption re-renders only the pieces
under it (usually 1-2). Joining is `-c copy`, no re-encode. Cache entries unused for 7 days are deleted automatically.

Moving a cut shifts every later caption's final time, so the later pieces are re-rendered too - unavoidable.

## Saving tokens

First edits and single feedback rounds used to cost about the same number of tokens. Causes and fixes:

1. **Do not dump raw tables into the conversation** (100 lines of waveform, a full transcript dump).
   Ask `probe.py` for just the spot you need - it prints sound, cuts, picture, captions and transcript in under ten lines
   (`python probe.py 26 29`, final time with `-o`). The waveform is cached in `level.json`, so later calls take 0.2 s.
2. **Do not rewrite whole files.** A new 200-line script costs 200 lines of tokens. Change only what changes.
3. **Images only when a judgement depends on them.** One contact sheet costs more than a waveform table. Grab one only
   when "what is visible here" is the real question.
4. **Scripts print conclusions.** Check scripts print "N problems" and those N only; passes collapse into one line.
5. **Write decisions into the code notes (`KE-M/code-notes`) and `PROGRESS.md`** (not code comments) so the next round does not need the explanation again -
   the conversation disappears, files stay.

## Separate what was measured from what was guessed

When writing code notes and `PROGRESS.md`, **state the basis.** "Measured 53.98 s" and "probably a viewer nickname" carry
different weight, but side by side in a comment both read as fact in the next round.

**Why:** a guess written into a comment as if it were fact was read as fact in the next rounds and ranked above the
user's own feedback; correcting it took three rounds.

**How to apply:** mark guesses with "(guess)" or "not verified". When it conflicts with user feedback the guess loses,
even if a reason was written down.

## Integrated preset - update it after every new preset (user 2026-12-03)

The integrated preset merges every preset so far, keeps only the most fitting parts, and is updated after each new preset.
`presets/gibon-shorts-all` (기본 쇼츠; the base `gibon-shorts` is now named 기본 쇼츠 1) is generated by `python tools/merge_presets.py`. **After every preset
analysis (new preset or re-analysis) update it in the same run:** add the preset to `SOURCES`, add its same-yardstick
numbers to `FACTS` (numbers move by median), decide per design slot whether the new look is better and write the
reason in `WHY`, rerun, render one still of `edit/gAtest` with it, update `docs/기본쇼츠_통합분석.md` and the
dashboard record of the integrated preset (`presets/gibon-shorts-all` doc: `summary`, `previewAsset`). Then tell the
user in one line what changed in the integrated preset. Presets of another format (the channel preset with its fixed log
and brand, dance with the camera) are not merged; a new preset of the gibon family is.
