# Journal

## 2026-08-06

- Built initial version of the trainer workout planner as a static web app: `index.html`, `style.css`, `app.js` (no server/build needed, open `index.html` directly).
- Features: drag-and-drop workout builder (Warm Up, Steady, Ramp, Interval w/ sets/reps and editable Work/Rest sub-steps, Free Ride, Cool Down blocks); reorder via drag; inline duration/power editing; watts vs %FTP toggle; live power graph colored by zone; estimated duration/kJ/TSS.
- Added export to `.fit` (hand-built encoder against FIT SDK's documented workout/workout_step message layout) and `.zwo` (Zwift XML) formats.
- Verified `.fit` output by parsing it back: header/CRC, message definitions, field sizes, and repeat-step looping (step index + rep count) all correct. Not tested on real ELEMENT hardware — no device available.
- Open next steps: test exported `.fit` file on an actual Wahoo ELEMNT with a simple workout before trusting complex ones; user was offered `/init` to set up CLAUDE.md (not yet done as of this entry).


## 2026-09-30

- Fixed inputs losing focus while typing: field edits no longer rebuild the timeline (PRs #1, #2).
- User reports ELEMNT expects `.mrc` files in `USB storage\plans`. Added `.mrc` export (MINUTES PERCENT, two points per step; free ride written as 0%) and made it the primary export; updated footer instructions.
- Open next steps: confirm `.mrc` loads on the device; `.fit` path/folder instructions removed from footer since the device uses `plans`.
- Added `.fit` import (workout/workout_step messages) so prior workouts can be edited. Round-trip export→import→export is byte-identical for `.mrc`/`.zwo`. Third-party files: %FTP and watt targets, power zones (zone midpoint), big-endian and developer fields handled; non-power targets and non-time durations become Free Ride with a warning. Recorded-ride `.fit` files (no workout steps) are rejected.


## 2026-12-13

- Power targets are now **pinned to a unit** instead of baked to watts. `state.unit`
  (`watts` | `pct` | `wkg`) is one setting for the whole workout, and block values are
  stored in that unit; `toWatts()`/`fromWatts()` convert only at the edges (graph, TSS,
  all three exporters). Change FTP and every %FTP block rescales; change the new rider
  weight field and every W/kg block rescales. Switching units re-expresses every stored
  value so the workout itself doesn't move.
- Added **W/kg** as a target unit and a Weight (kg) field. W/kg stores at 2 dp, so a
  value round-trips to within ~0.25W — visible only as a ±0.001 wobble in .zwo fractions.
- Fixed `buildZWO()`: it read raw block fields as watts, which after the unit change
  exported a workout at ~0.4× intensity. Round-trip export→import now matches exactly
  (434 kJ / TSS 41 / 280W peak) for .mrc, .zwo and .fit.
- Zone Key now lists each zone's %FTP and watt range, recomputed as FTP changes.
  (W/kg was shown there too at first, then dropped as noise.)
  (A per-block zone meter was built and then dropped — the power graph already shows this.)
- **Import generalized** from .fit only to `.fit`, `.zwo`, `.mrc`, `.erg` via one
  `IMPORTERS` map; importers return watt-valued blocks and `blocksToUnit()` converts.
  ZWO maps Warmup/Cooldown/Ramp/SteadyState/FreeRide/IntervalsT (MaxEffort → Free Ride,
  unknown tags skipped with a warning). MRC/ERG reads the point polyline: each pair with a
  non-zero time gap is a step, equal endpoints steady / differing a ramp, 0% Free Ride;
  it has no repeat structure, so intervals come back unrolled (warned).
- **Drag & drop rewritten** around a single live `.drop-slot` element shared by palette
  drops and reordering: hovering inserts a real dashed slot at the pointer position so the
  blocks below physically bump down, and dropping inserts there. Previously a new block
  could only be appended to the end.
- Verified in headless Chromium: unit pinning, FTP/weight rescaling, export/import
  round-trip for all three formats, and insertion-point drag & drop. No console errors.
- Added a per-block **TSS badge** (`blockTSS()` reuses `estimateTSS()` on a one-block list,
  so a repeat block reports all of its sets). Updated in `refresh()` alongside the repeat
  total, so it tracks edits without re-rendering the timeline and losing input focus.
  Verified the per-block values sum to the workout total, follow power/reps edits live,
  and stay put when FTP changes (targets are %FTP-pinned, so only kJ moves).
- Interval badge now reads `TSS <per-set> /set · <total> total`, and Free Ride reads
  "TSS Not Defined" rather than 0 — it has no target, so its load isn't knowable up front
  (it still contributes 0 to the workout total, which is unchanged).
- Drops only landed just below the last block. The grid stretches `.timeline-panel` to match
  the (taller) palette column, and that extra height belonged to the panel, not to `#timeline`
  — ~172px of the outlined area ignored drags. Gave `#timeline` `flex: 1` inside a flex-column
  panel so the dropzone fills the outline, and moved the dragover/drop listeners from
  `#timeline` to `.timeline-panel` so its padding counts too. The panel border now highlights
  while a block is in flight. Script bumped to `app.js?v=3`.
- TSS badge restyled to plain white text (no pill outline or background), 12px to match the
  neighbouring field labels. Script bumped to `app.js?v=4`.
- Fixed squished/soft text in the power graph: the canvas had a fixed 900x240 backing store
  but is laid out at 100% width, so the browser stretched everything drawn in it. `sizeCanvas()`
  now matches the backing store to the displayed size times `devicePixelRatio` and draws in CSS
  pixels; redraws on window resize. Script bumped to `app.js?v=5`.
- Power graph now draws a dashed line at every zone boundary, each in its own zone colour at
  50% alpha and labelled `Z4 91%` at the right edge; the FTP line keeps its grey dash and its
  label stays on the left, since FTP (100%) and the Z5 boundary (106%) are too close for both
  labels on the same side. Lines are drawn before the bars, so a block that spans the full
  width hides them — acceptable for structured workouts, worth revisiting if it annoys.
  Script bumped to `app.js?v=7`.


## 2026-12-22

- Added `README.md`: what the app does, the live link, the import/export matrix, local
  serving, and the `?v=` cache-busting step for `app.js`.
- **User confirmed the exported files work on a real Wahoo ELEMNT.** This closes the open
  item carried since 2026-08-06 ("test exported `.fit` on actual hardware") and 2026-09-30
  ("confirm `.mrc` loads on the device"). README caveat updated from "not tested on real
  hardware" to confirmed. `.zwo` is a Zwift/TrainerRoad format and was not part of that
  device test.
- Default branch is now `main` (switched by the user).
- Added a **workout library** dialog: search, category filter, sort, and cards with an SVG power
  preview, duration and TSS at the current FTP. Clicking loads the entry as normal editable blocks.
  Data is in `workouts.js`, a script rather than JSON so it works from `file://`.
- Library data: 46 workouts from cyclingintervals.com (user request), read from the site's JS
  bundle. Every converted workout matches the site's own step expansion. Interval sets the site
  ends without a final rest are stored as N-1 sets plus a closing work step. Titles, headline and
  structure were taken; the site's prose descriptions were not. The site states no licence.
- Library window now grows from the button that opened it (iOS-style deceleration, 450 ms in,
  240 ms out, dimmed and blurred backdrop); reduced-motion users get a plain fade.
- Library category dropdown replaced by filter buttons (`LIBRARY_FILTERS` in `app.js`). "Endurance"
  is Zone 2 + LT1, "Sustained Power" is tempo/sweet spot/threshold, "Sprints" is all anaerobic work.
- Library: added a ramp test (Zwift-style, 100 W +20 W/min, steps up to 160% of current FTP) and
  three warm-ups (Garmin, Roadman, MyWhoosh). Steps were taken from search-result summaries, as the
  source pages were not reachable from the session. Entries can now be in watts, open-ended, or a
  function of FTP.
- Library filters regrouped so each workout sits in exactly one: Warm-ups, Recovery, Endurance,
  Tempo & Sweet Spot, Threshold, VO2 Max, Sprints & Anaerobic, Tests.
- Added a 1-hour FTP test (30 min warm-up, 60 min, cool-down). It must be ridden with ERG off:
  ERG would hold the 100% target and the result would just repeat the current FTP. Ramp test now
  opens with a 10 min Warm Up block and ends with a Cool Down.
- Test workouts are listed last in the library, whatever the sort order.
- Each FTP test now comes in two versions, alone and with a warm-up (four test entries).
- Added 40 and 60 min Recovery Waves (alternating 40% and 50% FTP, all Zone 1); our own design.
- Library cards show total time as hh:mm, rounded to the minute. The builder keeps mm:ss.
- Header total now uses hh:mm too, matching the library. Block times stay mm:ss.
- Total times (header and library) now carry units, e.g. `2h:30m` and `0h:40m`.
- Dropped the colon from total times: `2h30m`, `0h40m`.
