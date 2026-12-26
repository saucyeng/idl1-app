# Decisions

What was chosen and why, where the code alone doesn't say. One entry per decision still in force; when one changes,
edit it. How things work is in [ARCHITECTURE.md](ARCHITECTURE.md) and [specs/](specs/).

## Product

- **The workbook is a file.** Markdown with maths, tables and charts, so it can be read, diffed, merged and written by
  an agent. The app is a live viewer of it.
- **Offline first, no cloud, no account.** A track has no signal. Devices exchange rides over the local network.
- **Tauri, React and Rust instead of the earlier Flutter app.** Flutter charts had hit a ceiling, the old workbook was
  a private format nobody else could write, and the Dart layer between UI and engine did nothing useful.
- **The engine is its own product** (`idl-rs`), usable from the command line with no app. The app depends on it, never
  the other way round.
- **Agents use the `idl-rs` commands themselves.** No second set of agent tools to keep in step.
- **Licences:** AGPL-3.0-or-later for the app and engine, GPL-3.0-or-later for the firmware, with a CLA so commercial
  licences stay possible.

## Data

- **Every import becomes one wide Parquet file per session** with a time stamp on every sample. The original log is
  kept untouched, and the Parquet is a function of (log, importer version), so it can always be rebuilt.
- **A changed importer must raise its version;** a test compares its output and fails otherwise (`import/output_gate.rs`).
- **The catalog (SQLite) is an index:** deletable, rebuildable, never synced.
- **Derived files are named by a hash of their inputs,** which is what makes them safe to sync. Laps and cached results
  are recomputed locally instead.
- **Stale sessions are flagged, not rebuilt behind the user's back.** A rebuild can take minutes.
- **Gates belong to the track, not the session.** Per-session gates left new rides of the same track with no laps.
- **Lap timing is one of two named kinds,** circuit or point to point. A list of gates left its meaning to its length.
- **Tracks are found by position, never typed in:** at least 80 % of fixes within 30 m of the reference line; where
  tracks overlap, the closer one wins. Out and in laps never count as fastest.
- **A venue is a plain name** until it needs a second field.

## Sync

- **Plain HTTP on the local network.** Pairing uses a 6-digit code that lasts 120 s and is burnt after five wrong
  tries. There is no TLS; use a network you trust.
- **Workbooks merge cell by cell.** Tracks are last write wins. Bikes keep every version of every entry.
- **Deleting a file is per device.** Videos do not go to phones by default: a chapter is up to 4 GB.

## Bikes

- **One file per bike, with a log of changes.** The current setup sheet is worked out from the log, never stored, so
  the setup at any past ride is always known.
- **Clicks count from fully closed; "+" closes the adjuster one click** (more damping).
- **Notes made after a ride attach to the next one.**
- **Calibration belongs to the bike's file.** A ride uses the newest one captured at or before it.

## Engine

- **All engine values are metric;** display units are applied when drawing.
- **A maths function is declared once,** as a typed Rust function with its docs. The evaluator, the editor and the
  reference read that entry.
- **A definition is evaluated over the whole session, then cut to the window,** so filters do not start fresh at each
  lap and a number does not depend on what is selected.
- **Evaluation may use half of the machine's memory,** checked before each step. Out of memory is an error in a cell,
  not a crash.
- **FFT and Welch are built on `rustfft`** with one short-time transform underneath. The ready-made crates did not
  match scipy or were too narrow.
- **CSV export is long format:** channels have different rates, and padding them to one grid invents data.

## Physics

- **Physics everywhere; learning only for what is left over.** A network trained on the physics objective can only be
  as good as that objective.
- **One estimator.** Attitude, travel, velocity and GPS belong in one model, small enough to run on an NPU later.
- **The Rust estimator is the reference.** The PyTorch prototype under `rust/ml` is frozen.
- **Travel is anchored at top-out, not sag.** Top-out is a hard stop that every ride hits; sag depends on the rider.
- **Masses are measured or estimated, never fitted.** They trade off against stiffness and would absorb model error.
- **Without a calibration, the frame sensor's mount is fitted from straight-line riding.**
- **Linkages come from templates,** not a free-form graph: every bike so far fits one, and a template can be checked.

## Interface

- **Rust computes numbers, TypeScript draws pictures.** Large arrays cross as raw bytes, not JSON.
- **Nothing on the interaction path waits for the engine.** A drag or playback draws from what it has; at most one
  request is in flight and the newest wins.
- **One chart library** (Observable Plot over D3). Spectrograms and other dense rasters are computed in Rust.
- **Workbook JavaScript runs in a sandboxed iframe** without same-origin, because workbooks are shared.
- **The chart form edits only the subset of JavaScript it can write back exactly.** Anything else stays code.
- **Decimated tiles are made on demand,** not as a full pyramid at import, which cost time for zooms nobody opened.
- **Map imagery is data, fetched by Rust and cached outside the library.** It is Esri World Imagery, shown with
  attribution. The free tier is non-commercial, so a paid product needs a licence or another source.

## Video

- **The MP4 is stored like a log,** as an immutable blob linked from the session.
- **Sync is tried in order:** GPS time, creation time, matching the camera's IMU, then by hand. A manual offset is
  never overwritten.
- **An overlay is a workbook with a canvas,** using the same chart cells. Two sets of chart types would drift apart.
- **`ffmpeg` is a separate program the user installs.** It is never linked or shipped, for licence reasons.

## Logger

- **Raw capture only while recording.** Cycles spent computing are samples at risk.
- **IDL0's remote sensors use SPI, not I2C.** I2C was unreliable over 0.6 m of cable.
- **IDL0 uses the LSM6DSO32.** The earlier ±16 g part saturated on landings.
- **Four-layer board, Deutsch DTM connectors:** a better ground for the radio at little cost; sealed against mud.
- **Bluetooth is off during WiFi transfer.** The radio is unstable running both, and Bluetooth takes up to half of the
  airtime. The logger returns to Bluetooth by itself.
- **The phone is never bound to the logger's network as a whole.** A loopback proxy carries the logger's traffic, so
  the internet keeps working.
- **GPS settings go to the module's RAM at every boot, never its flash.** No reset pin is wired, so a bad saved
  setting could not be undone.
- **GPS static hold, odometer and power saving are not offered.** They change the data before it is recorded.
- **The logger accepts two phones, and drops one that stops sending keepalives.** A dead app must not lock the rider out.
- **The app keeps every paired logger connected;** automatic download is off by default. Config is never pushed
  without the user asking.
- **Sensor health never blocks recording.** A ride with a failed sensor beats no ride.

## Releases

- **GitHub Releases, with the git tag as the version,** for both app and firmware. Every push to `main` is a nightly.
- **Every Android build has the same `versionCode`,** so any channel installs over any other. Never lower it.
- **Development builds use another app identifier,** so they cannot touch the real library.
- **Crash reports stay on the device** unless the user shares one.
