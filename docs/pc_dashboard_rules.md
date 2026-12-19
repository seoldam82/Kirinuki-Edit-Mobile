# PC dashboard rules (moved from CLAUDE.md, 2026-12-19)

Word for word from the "New episodes use the shortsmith CLI" section of the root CLAUDE.md. These rules are for the PC
dashboard (`dashboard/`, `server.py`, `tools/apply_review.py`) and its user edit timeline; cloud runs of the web app do
not need them unless a request uses those features.

- **Two buttons in the feedback flow (2026-09-18):** "Edit" = AI (save + `jobs/<time>_재편집.md`). "Render" = no AI -
  the server runs `tools/apply_review.py` (dashboard captions -> captions.csv, rewrites fx.json references to edited
  lines, and **applies restores and drops to the `edit.json` keep ranges with the same maths as the preview**
  (2026-09-29, previous version kept as edit.json.bak)) -> (`shortsmith cuts` if keep changed) -> `shortsmith build` ->
  `tools/export_shortsmith.py --keep-feedback` (keeps the prompt and notes).
  **So captions.csv may contain user edits - re-running the episode's caption script (make_captions.py etc.) during an
  AI edit wipes them.** Compare with captions.csv before running it.
- **Tracks and layer clips (2026-10-02, fourth round):** in the user edit timeline, video is above the centre line
  (Vn .. V2, V1 = original) and audio below (A1 = original, A2 .. An); each area scrolls vertically with the wheel.
  Captions sit on video tracks (see the fifth round below). Files dropped from the source pane become layer clips
  (video linked with its sound, image, sound) - `review.userLayers` -> `apply_review.py` writes `edit.json` `layers`
  (output time, absolute src path) -> `scene.layers` -> preview `src/parts/Layers.tsx` (Remotion Video, Img, Audio);
  render `lib/render.mjs` composites with ffmpeg above the window and below the React overlay (`layerGraph`), and
  `finish` mixes them with amix (own dB and fades, no normalisation).
  Inspector: position and size % (relative to the size fitted to the window), opacity, brightness, contrast,
  saturation (render uses eq + colorchannelmixer, close to the CSS), sound dB, mute, fade in / out. Original clips (A1)
  also have sound dB (`userClips.vol` -> keep `gainDb`).
  **Ripple moves layer clips and added captions too** (2026-10-03; before that they stayed where they were dropped and
  drifted against V1). If the AI changes the cuts, layer positions can still drift. Export loads `edit.json` layers
  back into `review.userLayers` (the files are canonical).
  After changing the preview bundle, rebuild with `NODE_PATH=<main checkout>/shortsmith/node_modules node <esbuild> preview/entry.tsx ...`
  and copy it to `dashboard/js/vendor` (worktrees have no node_modules, and E: does not support junctions).
- **Original colour and transitions (2026-10-02, fifth):** the V1 clip inspector has colour (brightness, contrast,
  saturation) and "transition (from previous clip)" - dissolve, through black, through white, wipe, slide - and
  duration. `userClips {color, tin:{type, d}}` -> `apply_review.py` puts `color` on every keep piece of the clip and
  `tin` on its first piece -> `cuts.mjs` passes them on -> `body.mjs`: colour is a piece filter (`colorVf`: eq +
  colorchannelmixer); a transition is a short piece of length d centred on the cut (handles = source outside both
  clips, ffmpeg xfade, `cache/tr_*.mkv`, `body.json` transitions) -> `render.mjs transGraph` lays it over the window
  (before zoom and shake). Durations and caption times do not change. Short handles (start / end of source) shorten
  the transition. On episodes with a camera path (dance, 2026-10-03) both handles of a transition piece are drawn with
  the camera path at that source time (`body.mjs camVf` = same cameraSpans and `pathVf` as the pieces). The audio
  crossfade stays at 0.15 s. The preview uses the same maths in `PlanWindow` (`src/parts/Window.tsx`) - with
  transitions it plays from the source copy even after baking (`window_preview` has no transitions). Export carries
  piece `color` and `tin` into `review.clips` so they survive a reopen.
- **Motion and viewer dragging (2026-10-03):** select a layer clip (video or image) with the playhead inside it and a
  box appears in the viewer - drag the middle to move, a corner to scale with fixed aspect (opposite corner fixed, Alt
  = centre fixed). With snap (N) on it snaps to the screen, window edges and centres. Inspector "motion (keyframes)":
  ◇ add key, ◆ delete key, ◀ ▶ previous / next key, smooth, clear motion. Once a key exists, every position or size
  change adds a key at the playhead (like Resolve).
  `userLayers[].keys [{t, x, y, w, h}]` (t = seconds inside the clip) and `ease` go into `edit.json` layers unchanged.
  Preview: `Layers.tsx boxAt`. Render: `render.mjs` scales once to the largest box, pads with transparency, then uses
  `perspective` (eval=frame, in / fps) for per-frame position and size - **overlay cannot take an image whose size
  changes** (scale eval=frame locks to the first frame size, tested 2026-10-03). Blade or Ctrl+B splits keys at the
  cut box; trimming the head shifts the keys too. Ctrl+B cuts only the selected layer clip if one is selected
  (otherwise V1).
  **Transitions between layer clips:** if the previous clip on the same track ends exactly where this one starts, the
  inspector offers the same five transitions and a duration (`userLayers[].tin {type, d}`). Dissolve, wipe and slide
  are centred on the cut and use the parts of both files outside the clips (in render, wipe and slide use transparent
  clips with ffmpeg xfade wipeleft / slideleft - only inside the box; slide pushes the previous clip out too).
  Through black / white do not use anything beyond the cut: the last h of the previous clip and the first h of the
  next fade to that colour (`fade color=`; **in rgba this turns transparent - convert to yuva444p first**).
  (For the three crossing types h = d/2; if a file is too short it gets shorter - the inspector says so; images always
  work.) Render `render.mjs withTrans` and preview `Layers.tsx withTrans` share the maths (previous clip extended by h,
  next clip starts h early with a 2h fade-in on top).
- **Timeline and inspector, fourth round (2026-10-03):** blade = C (not B), I / O = range (outside dimmed, Alt+X clears,
  Delete with nothing selected removes that range from V1).
  Wheel = vertical scroll of that area (video / audio), Ctrl = horizontal, Alt = zoom. Dragging empty space = box
  select. Link icon = linked (video and its sound are selected and moved together).
  Right-click = make group (name), ungroup, rename - clip `g` + `review.userGroups` (saved by server.py). Inspector
  values apply to the same kind (original / image / sound) in the same group (mates).
  Inspector: video / audio tabs, slider + number (X and Y numbers are read-only), three colour tabs (brightness /
  contrast / saturation; RGBW = lift, gamma, gain each with R G B W; curve graph), reset.
  Colour maths is **one file, `shortsmith/lib/color.mjs`** (render `body.mjs` and `render.mjs` use
  curves=interp=pchip with 33 points; the preview uses the same table as an SVG feComponentTransfer; types in
  `color.d.mts`).
  Transform: original clip `tf {x, y, z, r}` = move, zoom and rotate on top of the AI crop (`body.mjs tfCropVf`
  crops again from the source - full quality, black outside; camera episodes use `tfPostVf`). Original clips can be
  dragged as a box in the viewer too. Layer clips have `rot`; captions and label cards have `tf` (`captions.csv` column
  `tf` = "x y z r"; `Caption.tsx` renders it in both render and preview).
  **`server.py` matches caption edits by text (orig) and speaker** - matching only by start time let a label edit
  overwrite the caption next to it when both started at the same time.
- **Moving between tracks (2026-10-03):** drag a V1 clip onto V2.. or right-click "to upper track (V2)" = a layer video
  of the same source range and the same framing (AI crop window aspect + transform tf -> box and rot; colour and group
  follow) (`userLayers` kind video, path = `review.source`, `crop {x, y, w, h}` in source px, `w0 h0`). If that track
  is busy it goes to the next free one above. **Link on = the sound moves to A2.. too (dB includes the piece gain), V1 and
  A1 keep a gap**; link off = the sound stays on A1 and only the V1 picture is blanked (`userClips vhide` -> keep
  `vhide` -> `body.mjs` drawbox black, preview `PlanRange` transparent). Dropping a source layer video back on V1
  (drag or right-click) restores a blanked clip or becomes an original clip in the free space (overlaps within two
  frames snap to the neighbour). `review.source` and `srcSize` are written by `export_shortsmith.py` - old projects
  need a fresh export before clips can be moved.
  Render: `render.mjs` applies the layer `crop` before scale. Preview: `Layers.tsx` widens the video at the same ratio
  and shifts it inside the box.
  Captions under a clip moved up stay (they follow the source range to the layer; `PC` in `apply_review.py` and
  `feedback.js planScene`).
- **Effects tab (2026-10-03):** the left pane has two tabs, sources / effects. Three groups - screen effects (zoom,
  push in / out, shake, blur, mono, flash, vignette, horizontal flip - original clips on V1 only), colour (presets that
  replace the clip `color`; original and layer clips) and transitions (0.5 s). **No sound effects** (no audio filters).
  Drop onto a clip (onto a selected clip = every selected clip; groups always together) or click to apply to the
  selection. Screen effects are `userClips[].fx [{type, z | z0 z1 | amp | sigma | d k | angle}]` -> `apply_review.py`
  writes them to fx.json `"fx"` with `"user": true` and numeric times (clip edit time) (user entries are rewritten
  each time; AI effects stay) -> `scene.fx` -> render and preview use the normal window effects.
  The unbaked preview (`planScene`) drops user entries and re-adds them at the current clip positions. Export puts user
  effects back on the pieces they cover (`review.clips[].fx`). Inspector video tab "effects" = value slider and remove.
- **Render settings and aspect (2026-10-03):** user edit > render tab = file (work folder, output, base language) /
  video (codec H.264 or H.265, encoder auto or software, quality 12-32 (default 20), resolution = preset canvas aspect
  with short side 720 / 1080 / 1440 / 2160 - portrait only offers portrait sizes, frame rate) / audio (AAC bitrate,
  target LUFS = one fixed gain, no limiter - the peak ceiling can stop it short); the render button is at the bottom.
  `project.json render.opts` -> `apply_review.py` writes `edit.json` `output` -> `scene.output` -> `render.mjs
  outVideo`: pieces (cache) stay as they are; only when something differs from the pieces is the joined picture
  encoded once more at the end (`encoder.mjs outputEncoder`, tries hardware first, hevc gets the hvc1 tag). With
  defaults it stays `-c:v copy`.
  AI edit > style apply has an aspect picker (style default, 9:16, 16:9, 1:1, 4:5; `ai.aspect`) - written to the job as
  an "aspect" line.
- **The AI edit tab absorbed the old feedback tab (2026-10-03; user):**
  two tabs, AI edit and user edit. AI edit = style apply / analyse | video (note, region, line, arrow) + instructions
  (`review.prompt`, subtitle languages, AI policy) + note list. The log pane, the extra prompt pane and the unused
  "extra sources" pane were removed (extra sources and the old caption pane markup are hidden in `.fb-legacy` -
  feedback.js still references them). `showView('user')` goes to 'ai'.
  **Before the first edit (no final, no scene) it plays the first video dropped in "edit target"** (a browser file; it
  must be dropped again after a reload) and notes are drawn on it - note time = source time.
  The style-apply job carries the instructions, notes (source time, position as 0-1 of the frame) and aspect, and says
  "do not render (first edit included) - preview only with preview_update.py; framing and zoom as values the user can
  change through the original clip transform".
  The re-edit button (old "Edit") appears only once a scene exists. An episode never rendered has no body, so the
  preview background was empty - `shortsmith preview` now makes only `bg_preview.mp4` (540 wide, 30 fps).
  A freshly drawn note that is cancelled (cancel, X, Esc) is removed.
- **Timeline, fifth round (2026-10-03):** everything about using the screens is in `docs/대시보드_가이드.md` (the UI
  carries no explanatory text, single words only; every reset button is
  named "초기화").
  Tracks are shown only as far as used (original only = V1 and A1); while dragging, one empty track appears above
  (audio: below) and the area auto-scrolls at the edge. The ST track is gone - **captions sit on video tracks**
  (`review.capTracks` = text -> track; otherwise the first free track from V2; drag to move).
  Caption button = `review.userCaps [{id, at, d, text, speaker, kind, tf}]` (output time) -> `apply_review.py` writes
  captions.csv rows (and `edit.json` captions for an episode that had none) -> after export they are ordinary captions.
  In the final video captions always sit above layer clips (track order is not render order).
  Dragging A1 sound to A2.. makes a layer sound and sets `ahide` on the original clip (keep `ahide` -> `body.mjs`
  volume=0, preview vol 0). Dropping a layer sound on A1 restores it. With link on, picture and sound move together.
  Undo keeps the selection and covers caption tracks and new captions, also right after a slider (app.js `isTyping`
  ignores range inputs). A transition marker selects only the transition; dragging either end changes its length
  (centre fixed).
  Transition types live in one place, `shortsmith/lib/trans.mjs` (wipe and slide in four directions, circle; xfade
  directions measured with red -> blue test clips) - read by `body.mjs`, `render.mjs`, `Window.tsx` and `Layers.tsx`.
  Three more screen effects: flash (at clip start, eq brightness eval=frame), vignette, hflip (`render.mjs fxGraph`,
  `Window.tsx`). Files dropped from Explorer go through `/api/media/upload` into `projects/<id>/media` and
  `review.srcFiles` ("가져온 파일").
  **Autosave stopped after a reload:** when the folder time equalled the browser's, app.js returned without setting
  `diskAt`, so every save was skipped as "folder is newer".
- **Ripple keeps gaps (2026-10-03):** trimming, deleting or inserting with ripple on shifts only what follows the edit
  (`gapsOf` / `pack(G)` / `shiftRest` in `useredit.js`). It used to close every gap on the timeline, which also closed
  the gap left by a clip moved up to V2, so the layer ended up over a different scene.
- **Render once, at the end (2026-10-02; user).**
  First edits and AI feedback rounds **do not run `shortsmith build`.** Order: 1) `python tools/apply_review.py
  <episode> projects/<id>/project.json` (moves the user's dashboard cuts and captions into the episode folder - without
  it, the export in step 3 wipes the user edit tab cuts) 2) edit edit.json / captions.csv / fx.json
  3) `python tools/preview_update.py <episode> <id>` (= `shortsmith preview`, cuts + scene only, no video, about 1 s,
  + export_shortsmith.py). Skipping 1 makes 3 stop (it compares with the signature in applied_review.json; `--force`
  if the changes may be discarded).
  If scene.json is newer than the final, `review.unbaked` makes the feedback and user edit previews play the source
  copy with the current cuts ("not rendered" badge). The user renders the final from user edit > render.
  The four checks in "after rendering" below run once a final exists (after the last render). Before that, only check
  what source time can answer, like probe.py.
  Changing a caption's **source start / end** in the user edit inspector also changes the cut (earlier = restore,
  later = drop; the line is anchored at `os2 · oe2` source time - read by both `planScene` and `apply_review.py`).
  "Remove this line from the cut" (select a caption, Delete) removes its source range from the cut.
- The feedback preview uses light copies (`window_preview` 30 fps 720 wide, `bg_preview` 540 wide) - playing the 60 fps
  render masters freezes the browser.
- The preview is `dashboard/js/vendor/shortsmith-preview.js` (`cd shortsmith && npm run preview:build`, then copy).
- **Unbaked preview (2026-09-29):** when restores or drops exist, the preview plays the kept ranges from the source
  copy (`src_preview.mp4`, full frame 1280 wide 30 fps) (`scene.plan`, `PlanWindow` in `src/parts/Window.tsx`).
  The copy is made by `tools/src_preview.py <episode> [id]` - called automatically at the end of
  `export_shortsmith.py` (not rebuilt if the source is unchanged; 21 s for this episode). Piece crop and gain follow
  cuts.json (gain is baked up to the largest piece gain and lowered with `<Video volume>` - browser volume cannot exceed
  1). Difference from the render: no crossfade.
- **Ripple on / off (2026-09-30):** switch next to "source / edit" in the feedback view (`review.ripple`, default on).
  On = as before (dropped space is pulled in, restored time pushes later content). Off = later times do not move -
  dropped space becomes a gap and restored speech overwrites its neighbour. Gaps are keep `{ "gap": sec }` ->
  cuts.json `{gap:true, s:0, e:sec}` -> black window and silent piece (body.mjs). The keep computation in
  `feedback.js plan()` and `apply_review.py` is identical (300 random cases: ripple on = old maths, JS = Python).
  With ripple on, moving a caption end in the edit view also moves the following captions on that row (ripple trim).
- **User edit tab (2026-10-02, next to the feedback view, modelled on the DaVinci Resolve edit page):**
  `dashboard/js/useredit.js` and `css/useredit.css`. A clip = source range [s, e] placed at edit time `at`; the list is
  `review.userClips` (in the server.py save list). It starts from the current cut (the plan including feedback
  restores and drops). The render button (`apply_review.py`) uses userClips as the keep ranges when present and moves
  caption and effect times through source time (same path as ripple on; captions of removed clips are dropped).
  Episodes without captions still get their cuts rendered.
  The feedback preview also uses userClips as its plan (word drops and restores then have no effect - the badge says
  so). The preview is `D.Feedback.sceneFor(P)` (unbaked preview).
  Actions: select (does not move the playhead), drag ends (ripple on = pull following, off = gap), drag to move (ripple
  on = insert, off = only into free space), blade (C), Ctrl+B, Delete, Ctrl+Z, snap (N), Ctrl+wheel zoom, Shift+Z fit,
  up / down arrows = edit points. Dance episodes also show the camera path in the unbaked preview (2026-10-03,
  `src_preview.py` puts the keys in `srcPreview.camera` and `Window.tsx camBox` uses the same maths as body.mjs).
  **The right pane has three tabs (2026-10-02): inspector (clip, caption line - text, speaker, design, start, end; also
  label card text) / transcript (clicking a word cuts it out of the clip list or restores it - drops extend to the
  middle of the surrounding pauses, restores add 0.10 / 0.15 s) / render (render button, work folder, output, base
  language, progress).**
  Old episodes whose word times are off: word runs that are kept but outside (or half outside) the AI pieces are
  measured as if moved inside the nearest piece end (keep is canonical).
  The old feedback-tab caption list markup is still referenced by feedback.js and is hidden in `.fb-legacy` (remove the
  `fillSubs` side of feedback.js first if deleting it).
  **Third round (2026-10-02): one video for both tabs** - when the user edit tab is shown it borrows the feedback screen
  (`.fb-stage-wrap`) as its viewer and returns it on leave (same notes, caption edits and playhead).
  Left pane = source folders (`review.srcFolders`, server `/api/media/browse · list · poster`), V1 thumbnails
  (`/api/media/thumbs`, a 0.5 s grid jpg), A1 waveform (`review.wave` or `/api/media/wave`) - cached in the server temp
  folder `kirinuki_media`. Three resize gutters (`split.js .ue-grid`). The whole dashboard uses this tab's neutral grey
  (base.css tokens, on = orange `--on`).
- **Dashboard saves filter `review` by key** (`server.py save_project` - so an old tab cannot roll back pipeline
  output). A new review key must be added to that list, and checked in project.json after a save (2026-09-30: the word
  drop table, `e2`, `kind` and ripple were being dropped).
- The dashboard style list matches presets by `name`. When renaming, keep the old name in `aliases` - if no match is
  found the first style is picked and autosaved (happened once on 봉누도2 귀신 and was reverted).

- E: does not support hard links (`fs.linkSync` EISDIR).
- **Kdenlive export (2026-10-02, first version, not used in the current flow):** `python tools/export_kdenlive.py
  <episode>` -> `<episode>/kdenlive/<episode>.kdenlive` (+ `.kdenlive.ass` captions), run after `shortsmith build`.
  The dashboard does not call it and user edit tab changes (layers, colour, transitions, effects, new captions) are
  not carried. It carries source pieces (extendable), background, window crop, piece gain, overall fixed gain and
  Kdenlive captions (text edits included, an ASS style per kind). Missing: title, images, chat, effects, camera.
  **Kdenlive traps (measured):** without a profile name (`vertical_hd_60`) it renders 720x576 25 fps; Kdenlive fills
  use_profile=1 on the crop effect and reads the values in project size (source px values zoom in only in Kdenlive);
  the sequence tractor id is the uuid itself; never add kdenlive_id to the caption filter;
  **`kdenlive --render` always crashes on a project with captions** (also on projects Kdenlive saved itself - 26.08.1
  bug) - test renders without captions, open captions in melt or the UI.
  melt cannot open Korean file names (use an English copy).
