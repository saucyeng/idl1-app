# Tasks

Open work only; finished work is in `CHANGELOG.md` and git. Specs are in [docs/specs/](docs/specs/).

## Finish line

A rider who has never met us gets an IDL1, installs the app, records a ride, and gets a useful lap comparison without
messaging anyone. Work that moves this goes first.

- [ ] Try a sync started on the phone, on real devices: it delivers the ride data in tests.
- [ ] Every ride names its bike. Most old rides don't; Isaac will label them if given a quick one-off screen for it.
- [ ] A setup guide for a rider: install, connect, record, download, compare laps.
- [ ] Walk the whole test on the desktop app with an empty library, and list here what breaks.
- [ ] Check on a phone: setting up a logger with a blank SD card, and the four-tab layout.

## Phone

- [ ] Try Chat on a phone with a real key and a real ride, then tune the primer ([analysis-agent.md](docs/specs/analysis-agent.md)).
- [ ] Sync chats with the library (a new file class in C4), after the sync fixes below.
- [ ] "Ask about this" on a workbook section.
- [ ] Logger screen without a logger: prepare a config to send later.
- [ ] Android export of a session: the save dialog returns a content URI.
- [ ] A locked phone answers nothing. Say "unlock the phone and open idl1" on the desktop, or keep the server reachable.
- [ ] The type scale in `tokens.css` (`text-label-2`, `text-body-2` and the like) reaches no screen: `@theme` doesn't list
      it, so about 90 labels draw at 16 px instead of 11 or 12. Listing it shrinks them everywhere, desktop included.
- [ ] "idl1 closed unexpectedly" shows after an update over USB; it is probably not a crash.

## Sync and library

- [ ] Resume an interrupted sync at the next launch, and retry with backoff while the peer is reachable.
- [ ] Install `session.json` only after its `data.parquet`. An interrupted sync left 107 sessions without data.
- [ ] End of sync says what was not sent, on both sides. Linked videos once failed to arrive between two desktops
      with no message.
- [ ] One-way reachability (a firewall on one side): say "start the sync from the other device".
- [ ] Browse says "differs" after a pull because it compares `session.json` by bytes. Compare the user's fields.
- [ ] The Data page's Sync button only opens the panel.
- [ ] A failed import can leave a `session.json` with no data; the library check should list such sessions.
- [ ] `data.parquet` is over twice the raw log, mostly time columns. `DELTA_BINARY_PACKED` plus zstd would roughly halve
      it. Changes C1 and rebuilds every ride, so it needs Isaac. Measure decode speed and phone import first.
- [ ] Phone clean-up once the desktop confirms a copy by checksum, as a setting.
- [ ] Library tiers phase 2 ([library-tiers.md](docs/specs/library-tiers.md)).
- [ ] Fill empty venues once, from the tracks each ride crossed.
- [ ] Show the GPS settings a session was recorded with. The `.idl1` file has them; `Session` has no field (C1/C4).

## Tracks and laps

- [ ] A missed start/finish crossing makes one double lap; flag it.
- [ ] Track editor: import a GPX as a track, edit neutral zones, cap the map-tile cache, warn when a gate is crossed more
      than once a lap.
- [ ] A CLI verb that proposes a track or writes gates.
- [ ] Lap labels a rider can override.

## Workbooks and engine

- [ ] Charts draw 640 px wide while the cursor uses the whole panel, so they misalign in a wider panel.
- [ ] Changing the selection, or closing an editor pane, within 400 ms of an edit can lose the edit.
- [ ] `"t:lap"` reductions (`mean(x, "t:lap")`).
- [ ] Per-lap definitions in lap rows.
- [ ] Events from a condition: `runs(cond)` with start, end and duration; then jumps and stops.
- [ ] Average a signal around events: `align(x, events, before, after)`; previous-sample reads: `lag(x, n)`.
- [ ] Position along the lap in metres, by projecting GPS on the reference line.
- [ ] Windows from a time range, for rides without laps ("before the fork change").
- [ ] Per-sector windows on the command line.
- [ ] Session sets phase 2 ([session-sets.md](docs/specs/session-sets.md)); "use selection as set" in Data.
- [ ] Two-input transfer: one-input coherence undersells both wheels above 2–3 Hz.
- [ ] `resample` low-passes before going to a lower rate.
- [ ] Import measures how regular each channel's sampling is, so jittery CSV channels are treated as events.
- [ ] `[GPS_SpeedKmh] / 3.6` keeps the unit km/h.
- [ ] Evaluation memory: reuse buffers, spill to disk, evaluate in chunks. Whole-session evaluation of a long ride still
      holds every intermediate at once.
- [ ] Fetch single-number definitions from the evaluation result, not one request each.
- [ ] A `js` cell can define a helper another cell uses; `channel()` options can use constants.
- [ ] The notebook stuck on "Recomputing" after its file changed on disk (seen once).
- [ ] A benchmark in CI of time and peak memory against the Python analysis it replaced.
- [ ] CSV export from the app: needs a channel and rate choice first.
- [ ] Report formatting fit for PDF.

## Estimator

- [ ] Check the solver on real rides now that the old filter is gone
      ([one-model-estimator.md](docs/specs/one-model-estimator.md) §8), and solve again every ride worth keeping.
- [ ] Estimates for a bike that is missing a pod (§6 of the same spec).
- [ ] Calibration session on the bike, about 15 minutes, flat hard floor, pressures noted, o-rings at the seals, three
      top-tube knocks between segments.
      Bike alone: lifted 3 s; both-wheel drops from 5, 10 and 15 cm, three each; front-only and rear-only drops from
      10 cm, three each; lifted 3 s.
      Rider in kit: standing 10 s, seated 10 s, five slow bounces, still 5 s. Read the o-rings and weigh the rider.
- [ ] Force model ([force-model.md](docs/specs/force-model.md)): low-speed fork damping collapses on real rides. Identify
      fork, shock and tyres from the calibration session first, then tie both wheels to one ground, then a delay per pod.
- [ ] Check the fitted lever arms with a tape measure: fork pod −0.834, −0.043, −0.245 m and swingarm pod
      0.35, −0.087, −0.42 m from the frame sensor (x rearward, y right, z up).
- [ ] Find the calibration segments automatically, and run the calibration from the app.
- [ ] Channels for frame acceleration at the axles (`frame_az_front`, `frame_az_rear`).
- [ ] Calibration with the bars free ([calibration-bars-free.md](docs/specs/calibration-bars-free.md)).
- [ ] Plain commands wait over a minute during a whole-ride solve; find what the main thread waits on.
- [ ] A learned version of the solver that runs on an NPU.

## Simulation

- [ ] Try the loop on a real change: `sim run --set`, `bike predict`, ride it, `bike check`
      ([whole-bike-sim-loop.md](docs/specs/whole-bike-sim-loop.md)).
- [ ] Measurements for the chain model ([drivetrain-sim.md](docs/specs/drivetrain-sim.md) §11), and a check against video.
- [ ] Sag tests: 220 and 75 psi, then with 10 kg more.
- [ ] Damping per click is a placeholder (8 % a click); identify it from rides.
- [ ] Tyre: measure load against deflection.
- [ ] Rider model, terrain from a recorded ride, frame pitch and the front end.
- [ ] Linkage templates beyond Horst: single pivot, high pivot with idler, VPP, DW-link; and the lower idler.
- [ ] Setting a bike on an older ride should re-divide the log entries already attached to newer rides.
- [ ] Replay reuses the ride's solved travel instead of solving again for each bike.
- [ ] Linkage photo tool in the app: photograph a bike, place the pivots, register it to the geometry table.
- [ ] The geometry-table screenshot test is ignored: Windows OCR misreads the row labels.

## Video

- [ ] Head angles relative to the bike from the camera, and a helmet notebook template.
- [ ] A CLI verb to link, re-align and list videos.
- [ ] Preview the 5 s before and 3 s after a lap, as the export has.
- [ ] Charts on the overlay canvas; fields for `trace`, `spectrogram`, `zones`, `smooth_s` and `vertical` in Properties.
- [ ] Crop a 4:3 clip to its box.
- [ ] Vertical g in the ground frame.
- [ ] Opening an overlay evaluates every definition over the whole ride: minutes on a long one.
- [ ] Playback floods the console with ResizeObserver errors and blanks the maths graph.
- [ ] Start and stop a GoPro with the logger.

## Logger and firmware

- [ ] Bench-measure the highest sustained sample rate (estimated 20,000 samples/s) and set `LOAD_LIMIT_SPS` and
      `LOAD_LIMIT_MEASURED` in `app/src/routes/pages/Device/loggerLoad.ts`.
- [ ] Bench-check `.idl1` timing: one tap seen by all three sensors within 50 µs
      ([idl1-file-format.md](docs/specs/idl1-file-format.md) §7).
- [ ] A logger with no config looks like a failed read on Windows, where the refusal code never arrives. Needs a line in
      the status text.
- [ ] Log each fix's speed accuracy and vertical velocity: the reference for slip and for the estimator. Format change.
- [ ] The rear wheel sensor counts about 7.4 of 12 pulses a turn; the front's pickups alternate by ±4.5 %. Check the
      magnets and air gap.
- [ ] The pods' low-g sensor clips at 16 g on 0.18 % of samples; record high-g there.
- [ ] A WiFi password per logger.
- [ ] Overwrite the oldest session when the card is full, as an option.
