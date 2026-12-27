# Changelog

What changed for someone using the app or the `idl-rs` command. Git has the detail.

Add a line under `Unreleased`; rename that heading to `## [x.y.z]` before tagging. The release page shows the section
for its version, or `Unreleased` when there is none.

## [Unreleased]

### Added

- **Phone layout:** four tabs (Device, Data, Chat, Workbook), one menu per screen, and a ride opens on its laps
  with two buttons: open its workbook, or ask about it. Settings opens as a list.
- **Chat:** ask about your rides in plain words. Claude measures the answer with the `idl-rs` commands on the phone or
  computer and puts its charts in a workbook. It needs your own Claude API key, in Settings.
- **A track lists its laps across rides,** fastest or newest first; tick some to compare them in the workbook. Also
  `idl-rs track laps`. A ride's laps name their track.
- **Bikes:** a file per bike with its setup sheet, change log, variants, masses, geometry and springs. Geometry can be
  read from a screenshot. Notes made since the last ride attach to the next one.
- **Set up a new logger from the phone,** including one with a blank SD card.
- **The app keeps every paired logger connected,** shows when Bluetooth is off, and can power the logger off.
- **Pick what to sync:** browse another device's library, and pull or push a selection. Pair a phone by QR code.
- **Track editor:** gates on a satellite map. Tracks are matched by position; out and in laps are marked and never
  fastest, and so are laps made long by a missed crossing.
- **Session sets:** one workbook compares many rides (`sessions:` in its front matter).
- **Workbooks save themselves,** update when their file changes, can start from an empty canvas, and can open on a
  chosen ride (`opens_on`).
- **Maths:** `coherence` and transfer functions, `keep`, `deglitch_pulses`, `resample`.
- **Travel and steering from the physics solver,** by hand or automatically for each lap. Orientation and the force
  model are experimental.
- **Simulate tab:** chain growth, chain slap and suspension, with bikes side by side, replaying a recorded ride.
- **Video:** link a clip to a ride, play it in step with the charts, add gauges and traces, and export the result. Clips
  align by GPS, by the camera's motion sensor or by hand.
- **Export rides to FIT,** one or several at once.
- **Desktop builds update themselves.** Crash reports stay on the device unless shared. "Send feedback" opens an issue.
- **`idl-rs` is on crates.io:** `cargo install idl-rs-cli`. It gained `bike` commands, `session calibrate`,
  `session estimate-physics`, and a time window and chosen definitions for `workbook data`.
- **IDL1 GPS settings:** constellations, filters and rates up to 18 Hz.

- **`idl-rs sim`:** sag, linkage curves and a run over bumps for a saved bike, with a setup change beside the bike as it
  is.
- **`idl-rs bike predict` and `bike check`:** write down what a setup change should do, then compare it with the laps
  ridden after, against how much laps vary anyway.
- **`idl-rs session set-bikes`** names the bike of many rides from a file.

### Changed

- **The physics solver is the only source of lean, pitch, heading and acceleration.** A ride needs a solve first, and a
  calibrated bike with both pods. Rides solved before this need solving again.
- `attitude()`, `body_accel()`, `wheel_travel()` and `wheel_velocity()` are gone: read `[Roll (deg)]`,
  `[Front travel (mm)]` and the solver's other channels.
- `idl-rs math --workbook` and `.idl0wb` workbooks are gone.
- The How-tos describe the app as it is.
- **Automatic download is off by default.**
- **Track files are `.idl1t`.** Existing `.idl0t` files are renamed once and still read.
- **A table row reads the ride and lap it names,** not the open ride.
- **Every list updates by itself** after an import, a sync or a save.
- `idl-rs import`, `sessions`, `verify`, `rescan` and `table` are gone. Use `session import`, `session list`,
  `catalog verify`, `track detect`, and `workbook eval`, `cells` and `check`.

### Fixed

- A sync started from the phone delivers the ride data, and says so when something was refused.
- **Devices find each other again:** the phone hears the computer announce itself, every address is tried, and a paired
  device is found where it was last time, also on a network that hides devices from each other.
- A sync that fails is tried again by itself, and what it had moved is kept.
- Pairing needs only the code, can be repeated if it is interrupted, and keeps the automatic sync setting.
- A synced workbook keeps its name, and a ride's notes no longer arrive without the ride.
- Pairing is remembered on both devices, and a sync ends when the other device goes silent.
- The logger reconnects and downloads through one queue, so a screen can't start a second transfer or undo a disconnect.
- Changing a setting no longer gets undone by the Workbook tab.
- Every kind of chart says when its data failed to load, and switching layouts opens the right panels.
- Long rides import, evaluate and sync without running out of memory.
- A sync notices when the other device drops off, and names any ride that arrived without its data.
- Rebuild repairs a ride whose import never finished.
- Charts of GPS and other event channels show the whole ride, and keep their spikes when zoomed out.

## [0.1.0-beta.3]

2026-10-18.

- **`.idl1` files:** the IDL1 logger's own format, timed by each sensor's clock, with the high-g sensor merged in.
- **Ride form and bike log:** facts are filled in after a download, and notes go to the bike.
- Choose which rides to download. Downloads resume.
- `idl-rs bike` commands, and a primer for analysis agents.

## [0.1.0-beta.2]

2026-10-15.

- A rebuild of beta.1.

## [0.1.0-beta.1]

2026-10-15.

- **Logger dashboard:** module tiles and settings, one-tap download and import, and a check for new rides over
  Bluetooth.
- **Both loggers are supported,** each with its own valid settings.
- Update banner, and nightly, beta and stable channels.

## [0.1.0-alpha.4]

2026-10-06.

- The Device tab fits one phone screen.

## [0.1.0-alpha.3]

2026-09-28.

- **Android:** Bluetooth and WiFi to the logger.

## [0.1.0-alpha.2]

2026-09-25.

- **Notebook** as a tiling workspace, with a ribbon, a welcome panel, and errors and evaluation state on every cell.
- Lap tables, lap progressions, maps and spectrograms.
- **Rigid-body sensor calibration** and a synthetic ride generator.
- Every sample keeps its recorded time. Rides imported before this need a rebuild.
- Builds for Android, Windows and Linux.

## [0.1.0-alpha.1]

2026-09-11.

- First release: the ride library, workbooks with maths, tables and charts, LAN sync, firmware updates, and the
  `idl-rs` command.
