# Cycling Workout Builder

Build structured indoor-trainer workouts in the browser and export them for a
Wahoo ELEMNT, Zwift, TrainerRoad or anything else that reads a common workout format.

**Live: https://lloydtripp.github.io/CyclePlanner/**

No build step, no server, no dependencies — a handful of static files.

## What it does

- **Drag-and-drop builder.** Warm Up, Steady, Ramp, Interval (reps/sets with editable
  work/rest steps), Free Ride and Cool Down blocks. Drop a block anywhere in the
  timeline and reorder by dragging.
- **Targets stay pinned to their unit.** Pick **% FTP**, **Watts** or **W/kg** under
  *Set power in*; values are stored in that unit, so changing your FTP or body weight
  rescales the whole ride instead of leaving it frozen at the watts it first worked out to.
- **Workout library.** Browse 55 ready-made workouts with a power preview, duration and
  TSS; click one to load it as an editable workout. 46 are from
  [cyclingintervals.com](https://cyclingintervals.com/); three warm-ups are adapted from
  [Garmin](https://www.garmin.com/en-US/blog/fitness/cycling/the-right-way-to-warm-up-for-a-cycling-race/),
  [Roadman](https://roadmancycling.com/blog/pre-race-warmup-protocol-cyclists) and
  [MyWhoosh](https://mywhoosh.com/warm-up-essentials-for-cycling-success-research-based-and-coach-approved-methods/),
  plus two FTP tests, each with and without a warm-up: a one-hour test, and a ramp test
  following [Zwift's](https://zwiftinsider.com/new-ramp-test/).
- **Live feedback.** Power profile coloured by zone with dashed zone-boundary and FTP
  lines, a per-block TSS estimate (intervals show per-set and total), and workout
  duration, kJ and TSS in the header.
- **Zone key** listing each zone's %FTP and watt range for your current FTP.

## Import and export

| Format | Export | Import | Notes |
| --- | --- | --- | --- |
| `.mrc` | yes | yes | Primary ELEMNT format. A flat power curve, so imported intervals come back unrolled. |
| `.zwo` | yes | yes | Zwift / TrainerRoad. Keeps interval sets. |
| `.fit` | yes | yes | Structured workout files only, not recorded rides. Keeps interval sets. |
| `.erg` | no | yes | Read like `.mrc`, but in watts. |

To get a workout onto a Wahoo ELEMNT: export `.mrc`, copy it over USB into
`USB storage\plans` (create the folder if it isn't there), then sync planned workouts
on the device.

> Confirmed working on a real Wahoo ELEMNT. Every format is also round-trip tested
> against this app (export, re-import, identical workout).

## Running locally

```
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Opening `index.html` directly works too, but a
server avoids stale-cache surprises.

## Developing

When you change `app.js`, bump the version in the script tag in `index.html`
(`app.js?v=12` → `v=13`); `style.css` and `workouts.js` are versioned the same way. Browsers cache the script aggressively, and a cached copy
running against newer markup silently breaks event wiring.

`JOURNAL.md` records what changed and why.
