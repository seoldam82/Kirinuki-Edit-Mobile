# Dance camera rules

Moved word for word out of `CLAUDE.md` on 2027-01-02. Read before working on dance shorts (C:S, C:D),
`tools/dance_camera.py`, `dance_beats` or `edit.json camera`.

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
