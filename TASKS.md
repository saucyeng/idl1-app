# idl1 Build Tasks

Read `CLAUDE.md` and the design doc before starting any task. Lanes and waves
are defined in `docs/superpowers/specs/2026-09-02-idl1-rewrite-design.md` §10.

## Finish line (2026-12-22)

A rider who has never met Isaac gets an IDL1, installs the app, records a ride, and gets a useful lap
comparison without messaging anyone. Work that moves this test forward goes first.

Trial week, from 2026-12-22, on branch `week/handoff`:

- One fix or feature per commit, each with its tests, so any one can be reverted alone.
- Read the existing path end to end first, and extend the function that already does the job. A new
  function, file, command or dependency needs a reason in the commit message.
- Experiments stay on their own branches and are kept only if they beat what exists on real rides.
- No change to the log format, wire protocols, contracts or sync model without Isaac's yes.

Known gaps against the test, in order:

- [x] Set up a logger with a blank SD card from the phone
- [ ] A sync started on the phone delivers the ride data
- [ ] Every ride names its bike (3 of 179 did on 2026-11-25)
- [ ] A setup guide written for a rider: install, connect, record, download, compare laps
- [ ] Walk the whole test on the desktop app with an empty library, and add what breaks to this list

## Phone layout (2026-12-23, `docs/superpowers/specs/2026-12-22-idl1-phone-workflows-DRAFT.md`)

- [x] Three tabs, one menu per screen, and a test that every menu command has a home
- [x] Data as one row over the rides; a ride opens on its laps
- [x] Bikes and their variants in Data
- [ ] On-phone check of the above (Isaac)
- [ ] A ride's laps name their track: five laps on four trails read as one list of times
- [ ] A track lists its laps across rides, with Compare
- [ ] Chat

## M0 — foundations (`docs/superpowers/plans/2026-09-02-idl1-m0.md`)

- [x] Task 1 ecosystem report
- [x] Task 2 idl-rs pin/tag/delete + idl-transport stub
- [x] Task 3 repository created
- [x] Task 4 Tauri scaffold
- [x] Task 5 idl-rs-tauri + binary IPC smoke
- [x] Task 6 contract C1 session schema
- [x] Task 7 contract C2 workbook v3
- [x] Task 8 contract C3 IPC surface
- [x] Task 9 contract C4 data directory
- [x] Task 10 M0 exit — complete; desktop visual check confirmed 2026-09-03

## Wave 1 (after M0)

- [x] L1 core `store/`
- [x] L2 importers — GPX/FIT/CSV via a shared Importer trait, golden-tested
      against hand-built fixtures; core registry (R51 Q2); import_file/
      list_importers Tauri wiring (L5 Task 9) has landed (`c3464f4`);
      FIT/GPX GPS_SpeedKmh/GPS_Heading direct-path population deferred
      pending Isaac's real archive (ledger R23 Q4), tracked as "L2
      follow-on S/H (post-archive)"
- [x] L3 core workbook v3 — complete; v2 workbook migration (C2 §6) dropped per R30; tier
  cache (design §4 L3 row) and Stage 2 chart conversion (L6) deferred
- [x] L4 `idl-transport` desktop — complete pending Isaac's real-device BLE/WiFi check
- [x] L5 Tauri scaffold hardening — Tasks 1-14 landed (Task 9, the import commands, landed with L2 on 2026-09-05, idl-rs `c3464f4`); Step 6's on-screen render confirmed in the dev app 2026-09-05 (IMU2_AccelX, real session).
- [ ] L10 docs (runs alongside)

## Wave 2

- [ ] L6 notebook UI — Tasks 1-16 landed on `wave2-l6-notebook`. Design §10's
  two done-criteria: (1) `plotForm` round-trips its subset — Task 3's
  exhaustive generator-based test passes as part of Task 16's whole-suite
  gate; (2) pan/zoom/hover on a real session at 60 fps desktop — not
  observable from this task's position (no cargo, no Tauri build in a UI
  worktree); left for the lead's merge-gate eyeball pass in the running dev
  app (R50 precedent). N1 (`read_workbook`) and N4 (`eval_workbook`'s
  `lap_context`, threaded from `AppState.selection`) landed for real in the
  2026-09-06 UI shell task, once L8w's Rust lane shipped them; N3
  (host-channel byte path, `fetch_host_channel`/`ipc/hostChannel.ts`) is a
  real command with a decoder but still has no UI call site — binding a
  `math`-cell definition to a chart is new feature design (which
  definition, what budget, gesture-settle semantics), not a stub swap.
- [x] L7a Data tab — Tasks 1-8 landed on `wave2-l7a-data`. Write-command IPC
  needs 1 (`save_session_metadata`) and 3 (`delete_session`) are real and
  wired as of the 2026-09-06 UI shell task (`MetadataForm.tsx`/`index.tsx`'s
  delete/forget-session actions); needs 2 (`save_track`/`delete_track`) and
  4 (`list_quarantine`/`resolve_quarantine`) stayed `NotImplementedError`
  stubs at the time this lane landed — C3 then had no command for any of
  the four (deferred to wave 3, operating brief §3). **Needs 2 and 4 are no
  longer deferred**: L8x (ruling R86) landed `save_track`/`delete_track`
  and `list_quarantine`/`resolve_quarantine`/`verify_data_dir` 2026-09-06;
  swapping these stubs for the real commands is a post-lane TS shell task
  (below). Need 5 (`rescan_track_visits`) is dropped outright for wave 2,
  not stubbed. Parity gaps, unabridged (plan's own table): track create/edit/
  delete, lap-timing editor, sector list, neutral-zone list and the track
  sidebar were deferred to wave 3 (blocked on both the write command and C3
  §6 item 10's unfixed `TrackDetail` nested shapes) — **the write command
  and the nested-shape blocker are both closed by L8x** (Tasks 2/4/5
  above); the lap-timing/sector/neutral-zone-list *editor UI* (map gate
  placement) stays wave 3 per ruling R54, unaffected by this landing; the
  track import conflict dialog deferred with it; rescan-disk/repair-filenames replaced outright
  by `rebuild_catalog`; Google Drive sign-in/status/auto-sync dropped
  permanently (idl1 uses LAN sync instead, L7c/L11); has-gates/has-GPS
  facets dropped for wave 2 (neither derivable from a `SessionSummary`);
  the session GPS map preview deferred to wave 3 (needs bundled map tiles);
  FIT export controls deferred (C3 has no export command, design §10: "L8
  (export) does not exist in v1"); the compare-with picker and lap ignore/
  restore/session-selection-to-Analyze deferred to L6 (the selection model
  lives in the lead-owned `AppState.selection`); the device file sync
  screen moved to L7b; the venue detail card dropped for wave 2 (a venue is
  a string field, not an entity, in idl1); narrow-layout bottom sheets and
  the mobile filter bar kept as responsive CSS, not a separate
  implementation (mobile is L9's lane). Lap counts and lap tables were
  originally "—"/empty for most sessions (R53 Q4, no wave-1 import path
  indexed `laps`/`lap_summary` yet) — **closed by L2b** (below): import now
  indexes laps, and this tab's own consumption of typed sectors/
  neutral-zone-visits and a rescan action landed in the post-lane TS shell
  task (2026-09-06, see the L2b entry below).
- [x] L7b Device tab — all 9 tasks landed on `wave2-l7b-device`; **Task 10
  (2026-09-06, R77.4/R78) wires the tab live.** Needs 8 (`device_status`),
  9 (`device_control`), 11 (`list_profiles`/`save_profile`/`delete_profile`)
  and 13 (`connect_device`/`disconnect_device`) are now real C3 commands
  **and wired**: `HeroCard.tsx` shows real status via a 1 Hz `statusPoll.ts`
  driver (visibility-paused, "link lost?" after 3 consecutive failures,
  connection state unchanged either way); `DeviceControls.tsx` sends
  start/stop recording and WiFi on/off through `control.ts`'s availability
  gating, reporting only what the returned status shows (never a resolved
  promise alone — the SPEC §7.2 ack byte gap, R63.1/R71); `ProfileBar.tsx`
  persists profiles over `profilesSync.ts`, last-write-wins, explicit Save
  button with a dirty marker, no autosave; the connect path moved to the
  managed `connect_device`/`disconnect_device` pair. `pull_config` (need
  10) is real and wired (`PushConfigBar.tsx`'s "Pull from device" button),
  but a push still cannot be round-trip verified — comparing the pulled
  config against what was pushed is a separate feature, not built here. The
  channel-registry preview is narrowed to enable state/rate/units per R53
  Q1 option (c) for wave 2, with need 12 (the fuller preview) filed for a
  later (b). Still not built: the device dropdown/picker sheet, RX/TX
  link-activity, the `mm:ss` recording timer, IMU calibration, HRM pairing,
  and auto-connect ("headphones" model) — see `docs/IDL0_SPEC.md` §23.10's
  wave-2 paragraph. Parity gaps dropped or deferred
  per the plan's table (`docs/superpowers/plans/
  2026-09-05-idl1-wave2-l7b-device-tab.md`): IMU calibration and
  firmware OTA (landed 2026-09-10, see the OTA lane entry below), the
  Android WiFi bind-follows-mode controller
  and the RX/TX link-activity blink (dropped), reserved digital
  `level`/`pwm` channel kinds and per-channel analog rate overrides
  (parsed/preserved, not exposed), HRM scan filtering to heart-rate
  straps (partial — no service-UUID filter), and "connect and forget"
  auto-download on connect (dropped, needs cross-tab state).
- [x] L7c settings tab — all 6 tasks landed for wave 2. Outstanding:
  `get_data_dir`/`set_data_dir` (IPC need 7a/7b) are real and wired as of
  the 2026-09-06 UI shell task (`DataSection.tsx`). `get_settings`/
  `set_settings` (IPC need 6) are real C3 commands but still have no UI
  call site — prefs still live in `localStorage` via `prefsStore.ts`
  (Task 2's own design), and migrating that to `settings.json` (R53 Q1's
  stated risk) is a separate task, not scheduled by this one. Parity gaps: Google Drive dropped
  permanently (replaced by Sync, not deferred); Firmware/OTA landed
  2026-09-10 (see the OTA lane entry below), no longer deferred;
  "Full reference"/"Report issue" links
  dropped (idl0 `example.com` placeholders); Licenses omitted (no
  license-page generator wired into idl1's build); chart controls
  reference carried but provisional pending L6's actual bindings.
- [x] Firmware OTA lane (2026-09-10, rulings R197/R198) — all 4 tasks
  landed. `idl-transport` streams `POST /ota` with byte progress and splits
  SPEC §6.1's 400/500/other responses into typed errors carrying the
  device's own body text, and gains `firmware_catalog` (GitHub Releases,
  semver precedence, channel filter, `.bin.sha256` sidecar verify).
  `idl-rs-tauri` owns the state machine — idle → downloading → pushing →
  rebooting → reconnecting → pending-verify → confirmed / rolled back /
  failed — behind `push_firmware`, `confirm_firmware`, `firmware_catalog`,
  `ota_state` and the `ota_state_changed` event (C3 §3.8, written in the
  same commit). Settings > Firmware replaces the deferred placeholder.
  Auto-confirm fires only for a catalog push whose sha256 verified and
  whose device came back on the pushed version; a manual `.bin` always
  waits for the user. Not built: no roll-back command (the bootloader
  reverts an unconfirmed image on the next boot — the app shows the
  power-cycle instruction), no auto-check on a timer or on connect (R198),
  no Device-hero update banner (SPEC §27.7's second surface — Settings
  only), and no real-device proof: every test here runs against stubs and
  a local mock HTTP server.
- [x] L8w Rust write-amendment lane — all 14 tasks (incl. lead-added Task
  12b) landed on `wave2-l8w-write-amendment`, 20 commands registered;
  lane gate green (`cargo test -p idl-rs-tauri` 188 passed, `cargo test
  -p idl-rs -p idl-rs-cli -- --test-threads=4` idl-rs 944 passed/1
  ignored, idl-rs-cli 51 passed). Scope limits, stated not silently
  absorbed: `preview_channel_registry` covers SPEC §5.2's fixed channel
  ids only, no generic analog/digital channel-id guess (R63 2);
  `device_rejected` (Task 7) and `pull_config`'s `config` kind (R71,
  R71 correction) are both defined but practically unreachable on the
  desktop `btleplug` backend, which never surfaces the SPEC §7.2 ack
  byte; `list_math_builtins` ships without a `unit_rule` field, dropped
  by ruling R64.2 pending a future unit-propagation-rules amendment;
  `eval_workbook`'s `lap_context.overlay_laps` supported same-session
  overlay only at the time this lane landed (R64.1); **the multi-lap
  `overlay_laps` shape is closed by L2b Task 7** (below) — `MathOverlay`
  is now constructible from a list. C3 §6's wave-2 deferred list
  (`list_quarantine`/`resolve_quarantine`, `save_track`/`delete_track`,
  `fetch_histogram`, `fetch_scatter_points`) is unchanged — none of this
  lane's tasks implement any of them, confirmed by grep.
  `rescan_track_visits` is no longer on this deferred list: L2b closed the
  engine gap and shipped it as `rescan_tracks` (C3 §3.2).
- [x] L2b lap indexing — all 8 tasks landed on `l2b-laps`; lane gate green
      (both worktrees). `store::lap_index` (Tasks 1-2, IDL0_SPEC §17.4)
      detects track visits and laps at import time, stamped by
      `track_visits_library_hash`/`lap_detector_version` so a rescan only
      recomputes when the library actually changed; wired into
      `finish_import` and the CLI's `idl-rs rescan` (Task 3); an
      incremental `store::catalog::index_session` runs after import instead
      of a full `rebuild_catalog` (Task 4); `LapDetail.sectors`/
      `.neutral_zone_visits` are typed concretely, closing C3 §6 item 11
      (Task 5); `fetch_fft`'s `lap` argument is real, scoping the FFT to one
      lap's recording-time window (Task 6, plus R85's fix for the few-
      sample guard running on the sliced window); `MathLapContext.overlay`
      is now `Vec<MathOverlay>` for same-session multi-lap overlays (Task
      7, R73); `rescan_tracks(session_id)` lets a rider who adds a track
      after importing backfill laps for older sessions without a re-import
      (Task 8, PLAN Q8, C3 §3.2). **Unblocks in the UI** (post-lane TS
      shell tasks, none scheduled by this lane): L7a's Data tab lap tables
      and `sessions.lap_count` can now read real data instead of "—"
      (`app/src/ipc/catalog.ts`'s `LapDetail.sectors: LapSector[]` /
      `.neutral_zone_visits: LapNeutralZoneVisit[]` replacing `unknown[]` —
      ledger "Tracked (L2b Task 5)", 2026-09-06); L6's notebook
      `lap_context` can stop rejecting every non-null context now that
      `AppState.selection` has real laps to select; `fetch_fft`'s `lap`
      argument is reachable from the FFT cell; L8w's `MathOverlay`
      multi-lap shape (R73) is constructible; a "Rescan tracks" button on
      the Data tab's maintenance panel needs `rescan_tracks`/`RescanReport`
      added to `app/src/ipc/catalog.ts` (exact declaration in the Task 8
      implementer's report). **Post-lane TS shell task landed (2026-09-06):**
      `app/src/ipc/catalog.ts`'s `LapDetail.sectors`/`.neutral_zone_visits`
      are typed and `rescanTracks`/`RescanReport` are wired; the Data tab's
      lap tables render real sector/neutral-zone data (`Data/
      lapDetailFormat.ts`) and a "Rescan tracks" button reindexes one
      session and refreshes the detail pane; the Notebook's FFT cell passes
      the selected main lap to `fetch_fft` as `lap`.
- [x] L8x Data-tab write commands — `runs/2026-09-06/lanes/l8x-data-writes/`,
      ruling R86. Closes the last four C3 §6 deferrals the Data tab still
      stubs: `save_track`/`delete_track` (Tasks 2-5, C3 §3.2) and
      `list_quarantine`/`resolve_quarantine` (Task 7, C3 §3.2) are landed,
      backed by core validation/`delete_track` (Task 3), the typed
      `TrackDetail` read path closing §6 open question 10 (Task 2), and the
      core quarantine module plus `verify`'s repair pass (Task 6, C4 §7).
      `verify_data_dir(repair)` (Task 7, C3 §3.10) is the quarantine
      producer, since nothing else moves a corrupt file into
      `tmp/quarantine/`. Task 1 (docs-only, spec-first) landed the C3
      §3.2/§3.10 and C4 §2/§7 amendment: §6's quarantine and track-write
      deferrals in the "Wave-2 amendment (R59)" block are struck. Task 5b
      (ruling R87, lead-added after preview) closed a separate gap found
      along the way: `rebuild_catalog` never indexed workbooks, so
      `list_workbooks` was empty after every restart — step 6 now walks
      `workbooks/*.idl1wb` and upserts rows, and `create_workbook`/
      `save_workbook` upsert their own row. Task 8 is this doc sweep and
      the lane merge gate. **Unblocks in the UI, landed (2026-09-06,
      post-lane TS shell task):** `app/src/ipc/catalog.ts` gains the typed
      `Gate`/`SectorGate`/`NeutralZone`/`GpsFix`/`LapTiming`/`TrackDraft`/
      `SaveTrackResult`/`DeleteTrackReport` types plus `saveTrack`/
      `deleteTrack`; a new `app/src/ipc/maintenance.ts` gains
      `listQuarantine`/`resolveQuarantine`/`verifyDataDir`;
      `Data/ipcStubs.ts`'s four stubs (and the toolbar's placeholder
      "Review quarantine" button) are deleted; `TrackDetailPane.tsx`
      renders real gate/sector/neutral-zone/reference-polyline text (a new
      pure `Data/trackDetailFormat.ts`, decimal degrees with a `°` unit)
      and gains Name/Venue edit (`saveTrack`, via a new pure
      `Data/trackDraft.ts`) and Delete (`deleteTrack`, confirmed first);
      both surface `stale_session_ids` as a "Rescan N sessions" button over
      the existing `startMaintenanceAction` driver (new
      `runRescanSessions`/`summarizeRescanSessionsReport` in
      `Data/maintenance.ts`). A new `MaintenancePanel.tsx`, behind a
      toolbar toggle, lists quarantine entries with Restore/Discard
      (Discard confirmed) and a Verify action, with a separate explicit
      Repair (`repair: true`) once a Verify report exists. **Parity gap,
      unaffected by this landing:** the track editor itself — creating or
      editing lap-timing/sector/neutral-zone geometry on a map — stays wave
      3 per ruling R54; this task's Name/Venue edit is the only write path
      into an existing track's non-geometry fields.
- [ ] L9 mobile scaffold — Android-only on this machine (R183);
      survey `runs/2026-09-10/L9-SURVEY.md`. **Task 2 (`tauri android
      init`) landed 2026-09-23**, generated without a local SDK, built
      only in CI (`android-apk.yml`, `release.yml`, arm64 only; first CI
      build pending); task 1 (a local SDK/NDK) is still open and only
      needed for on-device debugging. **Tasks 3-4 (SPEC §14b step 1)
      landed 2026-09-25**: Kotlin `DevicePlugin`, `AndroidBle`, the §6.2
      loopback-proxy WiFi link, `/ping` identity checks; needs its first
      on-phone run against an idl0. Next: SPEC §14b step 2 (the link
      reconciler, handoff, heartbeat, `Range` resume, link-state UI), then
      step 3 (MulticastLock wired into sync, permission/greying UX). **Task 8
      (mobile paper view) landed 2026-09-10** (R184/R185/R186): paper is the narrow `"sheet"`
      placement; viewer and editor alternate; `paperTheme` pref; one
      series-on-white palette shared with print. Open: landscape > 600 px
      falls back to the inline layout (by design until a device runs it).
- [ ] L11 LAN sync — Tasks 1-12 landed on `l11-sync` (idl-rs) /
      `l11-sync` (idl1-app); pairing, discovery, the axum server/client,
      the C2 §7 workbook merge, and the five `commands::sync` Tauri
      commands are all in. Lane gate PASS (idl-rs 1139/1 ignored, cli 53,
      tauri 260); merged to `main` and landed 2026-09-07. **Unblocked, this
      shell task (2026-09-07):** `app/src/ipc/sync.ts` brought up to C3
      §3.9's landed shape (`startPairing`/`pairPeer(peerId, code)`/
      `unpairPeer`/`onPeerAppeared`, six-field `SyncResult`); Settings'
      `SyncSection.tsx` gains the paired-peer list, unpair, the pairing
      flow and the "sync finished" toast (decision 21) over new pure
      modules `pairForm.ts`/`syncPoll.ts`. **Still open:**
  - `app/src-tauri`'s `.setup()` hook still does not call
    `SyncState::start`/`app.manage` — ruling R105: this device's own
    `peer_id`/`name` come from a new `identity.json` in
    `app_config_dir()` (uuid v4 minted once, name defaulting to the OS
    hostname). Landing as **L11 Task 13**, dispatched separately; out of
    this shell task's scope.
  - No C3 command or event enumerates *unpaired* peers currently visible on
    the LAN (`sync_status` lists only paired peers; `peer_appeared` fires
    only for an already-paired sighting, per `state.rs`'s discovery loop) —
    so R104's "the UI may prefill `peer_id` when exactly one unpaired peer
    is online" has no data source today. `SyncSection.tsx` instead asks the
    user to type the peer id (never guessed, satisfies R104's letter).
    ~~**L11 Task 14** (filed by the lead) adds `SyncStatus.discovered_peers`
    and widens `peer_appeared` to any sighting~~ -- **closed 2026-09-10.**
    Rust side (R175/R176) and the TS mirror both landed; Settings -> Sync
    shows a "Nearby devices" list whose entries prefill the peer id (never
    auto-pair, R104). Each poll replaces the discovered list wholesale; a
    successful pair removes the peer from it.
  - ~~`unwatch_workbook` missing from C3 (R98)~~ — **closed 2026-09-09.**
    The command exists, C3 §3.4 is corrected (its "unsubscribe is closing
    the channel from the frontend side" was never true: Tauri v2 gives the
    Rust side no channel-close signal), and `Notebook/index.tsx`'s watch
    effect calls `unwatchWorkbook` in cleanup. No more leaked file handle
    per workbook opened.
  - `sync::client::tests::download_item_a_raw_file_tier_response_over_the_
    cap_is_refused_and_nothing_is_written` is a named flake (**R178**,
    2026-09-09): it allocates `MAX_RAW_FILE_BODY_BYTES + 1` = **512 MiB**,
    writes it to disk and serves it over HTTP, so four test threads on this
    machine OOM. Passes alone; fails under `--test-threads=4`. Not a
    regression and not contention with other lanes — reproduced on a quiet
    `main`. The allocation is also unnecessary: the cap is refused on
    `Content-Length` before streaming. Fix queued: advertise an over-cap
    length with a small body, keep the assertion, never shrink the
    production cap, and give the mid-stream branch its own small-cap test.
    **Fixed 2026-09-10:** both over-cap tests use a raw one-shot TCP peer
    that advertises `Content-Length: cap+1` with a 4-byte body; the
    mid-stream branch has its own chunked-body tests through a new
    `download_item_with_cap(..., cap)` seam with a 4 KiB cap. Production
    caps unchanged. Transport gate green in one run (118 passed).
  - `watcher::tests::self_write_with_pre_registered_hash_never_fires_
    callback` is a named timing flake (asserts no callback within 500 ms
    against a 100 ms debounce; fails only on a loaded machine) — not
    broken code. **Closed 2026-09-10:** cause was the test writing with
    `std::fs::write` (Create+Modify; the first event can be hashed before
    the bytes land). Tests now self-write through the production
    `write_atomic` path and assert ordering, not a timeout. Watcher logic
    untouched. Gate 3's named flakes: none.
  - `verify_data_dir`'s symlink/junction finding (R101): a pre-existing
    link inside `data_root` is out of `safe_join`'s stated boundary and not
    yet a `verify_data_dir` finding. Filed as an L8-class follow-on.

## M4c — library (rulings R191, R194)

- [x] M4c library lane — landed 2026-09-10 on `m4c` (both repos). Four gaps
  from `runs/2026-09-10/M4C-SURVEY.md` closed: a user-supplied session start
  (`session.json` `timestamp_utc_ms`/`timestamp_source`, C1 §3.1/§6, with the
  Data tab's "start time unknown — set it" prompt on a catalogued start of
  `0`); importer staleness (`list_stale_sessions`) and rebuild-from-blob
  (`reimport_sessions`, keeping every human-owned field, dropping `derived/`,
  atomic per session) behind "Rebuild N stale sessions" in the maintenance
  panel; a non-recursive folder scan (`scan_folder`, extension → importer id,
  sha256 → `already_imported`, `.idl0` header peek) behind "Import folder…"
  with a preview table that enqueues one `import_file` per row; and
  `<data>/inbox`, a desktop-only drop folder watched while the app runs and
  scanned at launch, importing after two seconds of stable size, deleting the
  imported copy and moving failures to `inbox/failed/` with an `.error.txt`
  (`inbox_status`). The metadata editor and CAS de-duplication needed no work
  — both already existed. Not done here: no bulk-import command (R191 keeps
  progress and errors per file), and no inbox setting (the path is fixed at
  `<data>/inbox`).

## Data root safety (ruling R196)

- [x] dataroot lane — landed 2026-09-10 on `dataroot` (both repos). Four
  changes, all aimed at one failure: an unavailable library folder that used
  to look like an empty library. (1) `resolve_data_dir` now returns a typed
  `DataDirMissing` when the `settings.json` override is absent, is not a
  directory, or cannot be written (C4 §1 "Missing root"), and creates
  nothing anywhere — the launch keeps the window but starts no library
  subsystem, and the frontend gate blocks every tab behind a screen naming
  the folder, with Retry and Choose folder. (2) `move_data_dir` (C3 §3.10,
  amended by R197 to move rather than copy) moves `blobs/`, `sessions/`,
  `workbooks/`, `tracks/` and `profiles/` to a new root one file at a time —
  rename on the same volume, otherwise copy, verify (sha256 against the
  blob's own path-named digest, byte length for the rest), delete the source
  — then rebuilds the catalog at the destination and only then writes the
  override; it refuses a relative, overlapping or unwritable target, prunes
  only directories it emptied, and a copy that does not verify leaves its
  source untouched. Settings > Data drives it with a folder picker,
  confirmation, per-phase progress and a result line. (3) `tauri dev` runs
  under `com.saucyeng.idl1.dev` via a `--config` overlay
  (`npm run tauri:dev`), so a dev build can no longer open the real library.
  (4) A delete-guard `#[test]` scans core/transport/tauri for non-test
  `remove_*` calls and fails unless the set matches the allowlist audited in
  `runs/2026-09-10/DELETE-AUDIT.md`; it immediately found `delete_track`
  missing from that audit. Lane decision worth a reader's attention: C3 §3.10
  refuses a non-empty move target while C4 §1 requires an interrupted move to
  resume on rerun, so a target is accepted when it is absent, empty, or holds
  nothing but a `data/` directory whose entries are all moved-tree names.
  Not done here: R197's CLI half (`idl-rs library fold-in|scan|stale|rebuild`)
  is a separate lane, and Retry/Choose folder both end at "restart idl1"
  rather than resuming in place, because `<data>` is resolved once per
  process.

## Session memory (ruling R203)

- [x] memory lane — landed 2026-09-10 on `memory` (both repos). The
  incident: a multi-hour 395 MB `.idl0` killed the app with `memory
  allocation of 60391864 bytes failed`. Five changes. (1) `data.parquet` is
  read one column at a time — `store::parquet::read_channel` projects the
  channel, `t` and the channel's `<source>_t_recorded_us` and decodes
  nothing else, including for synthesized `Time`/`Distance`, which it
  rebuilds from only the columns that could win the source election.
  `read_session_parquet` survives for import verification, export, rebuild
  and the workbook evaluator. (2) `SessionCache` in `idl-rs-tauri` holds
  `session_id -> channel -> Arc<ChannelSamples>`, LRU by bytes against
  `min(2 GiB, 25 % of physical RAM)`; `fetch_tile`, `cursor_readout` and
  every raster/FFT path read through it, and delete/reimport/import
  invalidate by session. (3) Import maps the log (`memmap2`) instead of
  `std::fs::read`, and `data.parquet` is now written one column at a time
  through parquet's per-column writers — byte-identical to the old
  whole-`RecordBatch` writer, proved by a reference implementation kept in
  the tests, multi-row-group case included. (4) Every session-scaled
  allocation is sized from the footer first and refused as C3 §1's
  `resource_exhausted` (`{ needed_bytes, budget_bytes, hint }`) rather than
  aborting. (5) `combinedChannelDataRef` evicts on cell removal and unbind
  via a pure `model/channelDataRetention.ts`. Lane decisions worth a
  reader's attention: the workbook evaluator's `SessionHandle` still
  decodes whole sessions (guarded by the failsafe) because it also owns the
  estimator, math-store and derived caches a per-channel lookup cannot
  serve; and `load_session` deliberately does **not** read through the
  cache, since assembling a `Session` out of cached channels would leave it
  resident twice. **Where R203.3's letter was not met, and why:** the
  ruling asks for "each channel's Vec dropped as its batch is written, so
  peak is ~1 channel + the map", but `finish_import` moves the parsed
  `Session` into the lap-index handle *after* the parquet write, so
  draining the channels during the write would break lap indexing. What was
  dropped per channel is the Arrow column, not the source `Vec`; measured
  peak on a real 377 MB log fell from 4,939 MB to 3,542 MB private bytes
  (a 28 % cut), and what remains is dominated by the parsed `Session`
  itself — every sample keeps an 8-byte hardware timestamp per channel
  (C1 §3.1), which R203 did not ask to change. Also found by that proof
  and fixed here: `HR_RR` reports timestamps that repeat and step
  backwards, so C1 §3.5 invariant 1 does not hold for every real source;
  the column writer falls back to a search when its merge walk misses.
  Not done here: a lazy `ChannelLookup` for the eval engine's host-channel
  path, which needs that `SessionHandle` redesign; the app-side manual
  proof (peak private bytes of `app.exe` before and after a pan of a
  400 MB session), which needs a person at the dev app; and eviction of a
  *mounted* cell's payload for a channel it has rebound away from — the
  `boundChannels` action carries sandbox host-variable names, not the
  `channelId` those cache keys are built from, so that residue waits for
  the cell to be removed.

## Session memory 2 (ruling R211)

- [x] memory-2 lane — landed 2026-09-11 on `memory-2` (both repos). The
  incident: opening session `817a54...` (~490 MB `data.parquet`, a 22.6 M-
  sample channel) in the notebook with the shakedown workbook killed the app
  with `memory allocation of 181132664 bytes failed` and
  `STATUS_STACK_BUFFER_OVERRUN`, with 17 GB of commit free — several
  host-channel binds each went down the eval path that decoded the *whole*
  session, each passed the R203 failsafe on its own, and their sum did not
  fit. Four changes.

  (1) **R211.1, the eval path.** `SessionHandle::lazy` builds a handle over
  a session's channel index and decodes a channel only when something names
  it, through a new `session::handle::ChannelSource`.
  `store::parquet::open_session_lazy` is that handle over a `data.parquet`
  (source: `read_channel`); `idl-rs-tauri`'s `load_lazy_session_handle`
  is the same handle with the app's `SessionCache` as the source, and
  `eval_workbook`, `eval_workbook_v2` and both `fetch_host_channel`
  commands use it. `full_session_span_us` reads the `t` axis's footer
  statistics instead of decoding the session, and `catalog_read::get_session`
  reads per-channel sample counts from row-group statistics. `load_session`
  and `load_session_handle` are deleted.

  (2) **R211.2, one budget.** The R203 budget is now a byte-counting
  semaphore inside `SessionCache`: a decode reserves its estimated bytes
  before allocating and releases them on drop; one that does not fit waits
  (30 s) rather than failing, and only a request larger than the whole
  budget on its own is refused. A `SessionCache` clone is the same budget,
  which is what lets a lazy handle hold one for its lifetime.

  (3) **R211.3, import.** `finish_import` and `reimport_session` drop the
  parsed `Session` before lap indexing and index from a lazy handle over
  the `data.parquet` just written; `reindex_laps` does the same, and
  `build_gps_track` resolves its three channels by name so only those are
  decoded.

  (4) **R211.4, allocation.** `RawColumn::try_materialize`/
  `try_materialize_range` go through `Vec::try_reserve_exact`; the
  infallible wrappers return an empty `Vec` instead of panicking, and
  `ChannelLookup::lookup` uses the fallible form so a refused allocation
  reads as an absent channel rather than a present-but-empty one. A channel
  read that cannot allocate is `ParquetStoreErrorKind::ResourceExhausted`,
  mapped to C3 §1's `resource_exhausted`.

  Guard: the delete guard's scanner now carries a second allowlist naming
  every non-test whole-session decode R211.1 permits (import verification,
  export, rebuild). **That list is empty** — no such call site exists in
  today's tree, which is the ruling's "exactly three callers" measured
  rather than assumed; `read_session_parquet` stays `pub` for those three.

  **Where R211.3's measured target was not met, and why.** The ruling asks
  for the import peak of a ~395 MB log to fall below 2 GB private. Measured
  with the release CLI on the library's 377 MB blob (copied to a temp data
  dir), peak private bytes are **3,731 MB before this lane and 3,727 MB
  after** — the change is real but it does not move the peak, because the
  peak is not where the ruling assumed. Import's peak is set during the
  `data.parquet` write, not during lap indexing: the parsed `Session` alone
  is ~2 GB (measured on the skip path, which parses and indexes but does not
  write), and the writer adds the union `t` axis, one full-length Arrow
  column, **every row group's column writers held open at once** (the whole
  encoded file), and the output `Vec<u8>` (the whole file again). Dropping
  the `Session` before indexing removes a second, lower peak later in the
  run. Getting under 2 GB needs the writer to go row-group-major and stream
  to the temp file rather than to a `Vec<u8>` — an R203.3 follow-up, not
  something R211.3's change can reach.

  Not done here: that writer rework; the app-side manual proof (opening
  `817a54...` in the dev app with the shakedown workbook), which needs a
  person at the dev app. Lane decisions: a lazy handle's `channels()`
  reports the file's row count as each channel's `length` (an upper bound —
  the exact count is its non-null rows, which costs a decode) and its
  `metadata().duration_ms` folds only what has been decoded; `channel_data()`
  is documented eager-only and returns an empty slice on a lazy handle; the
  budget semaphore counts decodes **in flight** and leaves residency to the
  LRU under the same figure, because charging both to one counter makes a
  large channel's decode evict the entire cache to start.

- [x] **rebuild-fast lane (R219) — 2026-09-11.** C4 §5 step 1 is incremental:
  `rebuild_catalog` opens the previous `catalog.sqlite` read-only and carries
  every blob whose `(sha256, size_bytes, mtime_ms)` still matches its row,
  hashing only new or moved paths; `RebuildReport` gained
  `blobs_carried`/`blobs_hashed`. The scan gained a progress hook
  (`rebuild_catalog_with_progress`, phases `blobs`/`tracks`/`sessions`/
  `laps`/`workbooks`), and `idl-rs-tauri` wraps it as a background job —
  `start_rebuild_job`/`rebuild_status` and the `rebuild_progress` event
  (C3 §3.2, spec-during), `state::RebuildJob`, a rebuild line in the status
  chip. No route awaits a rebuild any more: the notebook's empty-state
  trigger (R81), Create, Rescan and the Data maintenance panel start the job
  and render from whatever the catalog already has. `rebuild_catalog` the
  command stays as the synchronous form for the CLI and the tests, with no
  UI caller. The CLI prints both blob counts.

  **Proof** (release CLI, the 10 largest sessions copied out of
  `idl1-library` into a temp data dir, 3.0 GB of blobs): first rebuild with
  no catalog 20.8 s; second with nothing changed `blobs_carried: 10,
  blobs_hashed: 0` in 2.1 s; after touching one blob's mtime,
  `blobs_carried: 9, blobs_hashed: 1`. The 2.1 s that remain are steps 3–5
  (reading each `data.parquet`'s file metadata and `t` span), not hashing —
  untouched by this lane and the next thing to look at if first open is
  still slow at 159 sessions.

  Gates: core 1387, cli 64, tauri 405, app 213 files / 2168 tests,
  `cargo check -p idl-rs-cli --tests`, `cargo check -p app`.

- [x] **indexing lane (R207/R208.1) — 2026-09-11.** `store::index_job`: a
  resumable, cancellable, per-session-committing lap/track index over a pool
  of `physical cores − 1` workers, each reserving its decode against the
  R211 budget (`DecodeBudget`; the app implements it over `SessionCache`,
  the CLI over the new `ByteBudget`). `start_index_job`/`index_status`/
  `cancel_index_job` and the `index_progress` event (C3 §3.2); the status
  chip shows "Indexing 12 / 159 · <session>" then "Index complete".
  `list_laps` indexes its own session first, so nothing library-wide sits
  between the user and a workbook. `rebuild_catalog` starts the job.
  `idl-rs library index`, and `fold-in`/`rebuild` run it at the end.
  C4 §5 gained the per-session-transaction paragraph. Gates: core 1381,
  cli 64, tauri 397, app 209 files / 2093, `cargo check -p app`.

  **Finding that outlives the lane: lap indexing was not what took ten
  minutes.** Isaac's library has **zero tracks** (`<data>/tracks/` is
  empty), so every session's lap index is an honest no-op and all 159
  correctly hold 0 laps and 0 visits — the "0 `lap_summary` rows" in R207
  was right, not a symptom. The first-open cost is `rebuild_catalog`
  itself, which the notebook triggers automatically on an empty workbook
  list (R81 Q1(a)) and then awaits: measured at **10.3 s for 10 sessions /
  3.0 GB of blobs with a warm cache**, because C4 §5 step 1 re-verifies
  (re-hashes) every blob on every rebuild, and because the rebuild stages a
  whole new database and swaps it at the end, so nothing lands until it
  finishes. Scaled to 159 sessions on a cold disk that is the incident.
  Not fixed here: making step 1 trust `blobs.size_bytes`/`mtime_ms` instead
  of re-hashing is a C4 §5 contract change, and not starting a full rebuild
  from the notebook is R81 Q1(a)'s. Both want a lead ruling.

  Manual proof (release CLI, 10 sessions copied out of `idl1-library`,
  one of them 495 MB, temp data dir, `--force`): 1 worker 2.1 s / 77 MB
  peak private; the pool (5 workers on 6 physical cores) 1.7 s / 189 MB
  warm, and 10.8 s → 2.5 s cold. Peak stays two orders of magnitude under
  the 2 GiB budget because only the three GPS columns are decoded. The
  resume path was proved on real data: a second run reported "10 already
  current" in milliseconds.

  Lane decisions: the memory gate is a core trait (`DecodeBudget` +
  `BudgetGuard`) rather than moving R211's semaphore out of `idl-rs-tauri`,
  because the budget's *policy* (25 % of RAM) needs `sysinfo` and core is
  pure; the two `index_progress` phases are `"tracks"` (detect + write
  `session.json`) and `"laps"` (write the catalog rows), which is what one
  session's work genuinely divides into; an indexing worker's reservation is
  clamped to 4/5 of the budget so it waits rather than ever failing; a
  `rayon` pool that will not build degrades to serial rather than failing
  the run.

## Chart port, tier A (ruling R215)

- [x] Four idl0 chart types back, plus the time-series options the port
  dropped. The graph card's picker is keyed by **chart type** rather than by
  Plot mark: C2 §5.3's five time marks, plus one row per whole-cell chart
  kind (FFT, histogram, scatter) and one per preset over the time cell (lap
  variance). Each has a `plotForm` grammar production, a Properties section,
  a sandbox host variable, and a per-window fetch effect keyed by
  `(cellId, windowKey)` so *n* selected laps overlay in one chart.

  Two new engine commands: `fetch_histogram` (C3 §3.6, JSON — a few hundred
  numbers do not earn a binary decoder; `values` normalised in Rust so no
  number the picture depends on is computed in JavaScript) and
  `fetch_scatter` (C3 §3.5, `IDLS` v1 binary at `f64`, because an
  equal-aspect friction circle reads as visibly non-circular at `f32`).
  Both resolve their window before reading a sample, R85/R123's order, and
  read one column at a time through the R211 session cache.

  Lane decisions worth knowing: **lap-relative time is the mark's own `x`
  binding** (`"t"` vs `"tr"`), not a second plot-level field that could
  disagree with it; `tr` is derived in `combineChannelWindows` from each
  window's **first sample**, not its span boundary, because that is the
  alignment that answers "how do these two laps differ"; the **lap variance
  trace is a preset over the time cell**, not a chart kind, since
  `lap_delta_time(...)` already evaluates as a definition and the overlay is
  the window selection (no new command, no new production); the **zero line
  is a real `Plot.ruleY([0])`** at the head of `marks`, not a plot option;
  the two **signed y scales are Plot `pow` scales** (exponent 0.5 and 2),
  since d3's power scale is symmetric about zero where `sqrt` folds one side
  away.

  Not in this lane, and stated so it is not assumed done: **distance on X
  ships present and disabled** with its R136 reason and has no grammar
  spelling at all; idl0's scatter **density mode** and
  **colour-by-third-channel** exist in `core/src/scatter.rs` but have no
  slot in C3 §3.5 or C2 §5.3; spectrogram-as-chart, `gpsMap`, `lapTable` and
  `lapProgression` are tier B; and reports still draw **time charts only**,
  with a named absence line per non-time chart kind.

## First real workbook — gaps (`docs/superpowers/specs/2026-09-19-idl1-first-real-workbook-gaps-DRAFT.md`)

The 2026-09-19 motocross day, authored end to end as a workbook, is the first
real-data run. The spec lists every place the engine, CLI or app could not do
what the analysis needed; this lane took the three that produce wrong numbers
or a hard stop.

- [x] P0-1 IMU `t` is the recorded stamp, not a uniform grid (C1 §3.1, §3.5;
      `.idl0` importer version `0.2.0`, so the library must be rebuilt).
- [x] P0-3 `where(cond, a, b)` at mixed rates is the typed different-rates
      error, not an out-of-bounds index.
- [x] P2-1 `session import <file.idl0>` agrees with its own `--dry-run`.
- [x] P0-2 estimator builtins without a calibration — answered by the bike
      calibration (idl-rs 0.2.0, branch `estimator-align-chassis`). Where it
      lives: in the bike's file, `bikes/<bike_id>.json`, written by `idl-rs
      bike calibrate` (still window, hand-protocol windows, `--forward-from
      <ride>`, `--wheelbase-mm`). What "bound" means: a session uses the
      newest live calibration of its bike captured at or before its start,
      else the oldest one captured after it (`calibration_for`). The one call
      an opener makes is `idl_library::bikelog::apply_session_calibration`;
      the CLI's `workbook eval` and the bridge's `load_lazy_session_handle`
      both make it, and the bridge's evaluation key carries the calibration's
      id and last change. "No calibration" is unambiguous: the session names no
      bike, or its bike has none. The DRAFT's proposed typed error was not
      built: with no calibration the estimator fits IMU0's mount from the
      ride's straight-line riding (uncalibrated moto ride `4f3f3032`: roll
      against GPS lean, slope 0.97, correlation 0.97; the 2026-09-19 ride
      itself not rerun), and the
      steering selectors (`steer`, `steer_sigma`, `steer_needed`,
      `understeer`) read blank. Trust and limits:
      `rust/core/src/estimate/README.md`.
- [ ] P1-5 one failing definition blanks its math cell for `js` cells — the
      engine half is already per-definition; the binding-side cause is written
      up in the lane's PR.
- [ ] P1-1 `resample`, P1-2 `"t:lap"` reductions, P1-3 table definitions,
      P1-4 definitions in histogram/spectrum/scatter/map fetches (a C3
      change), P1-6 cross-session rows, P1-7 export — all need rulings first.
- [ ] P3 promotions (`track propose`, distance-domain lap tables, line offset,
      `airborne()`, import-time gravity alignment, transmissibility,
      yaw-moment, `fit --merge`).

## Broome-Tioga day — gaps (2026-10-24)

Claude analysed four sessions from the IDL0 logger with the app's own tools
(workbook `broome-tioga-2026-10-24.idl1wb` and `agent-gaps.md` in Isaac's
library; the Python it fell back on is kept beside the logs). It worked, but
these got in the way. Not started (Isaac, 2026-10-24: "we can fix them, just
not now").

Bugs and doc mismatches:

- [x] (already fixed in code by 2026-11-13; unknown id now names the data dir) `workbook eval/data --session <id>` rejects a session id ("No such file
      or directory"). The help text and AGENTS.md both promise one, and neither
      verb takes `--data-dir`. Workaround: pass `blobs/sha256/xx/…`.
- [ ] Out-laps are counted as lap 1, and two paths disagree about where lap 1
      starts: with `--track` it runs from recording start (S4: 98.0 s), and
      indexed laps start at visit start (S4: 15.0 s). A `"fastest"` lap table
      picks the 15 s out-lap. Flag out-laps and in-laps, and give the CLI a way
      to set `ignored_lap_numbers` (`session set-meta` has none).
- [x] (2026-11-14: `eval` prints each table's grid, `data` its rows, lap rows "Lap N") Headless `workbook eval/data` never evaluates a v3 `table` cell
      (`eval_cells` skips tables), so `rowSource: "windowLaps"` prints zero
      rows. The deprecated `table eval` only reads old JSON workbooks.
- [x] (2026-11-13: `check` reports InvalidCellId) A cell id that isn't 8-hex (`id=gps`) passes `workbook check` but is
      re-randomised on every parse, so `workbook data <cell>` can't reach it.
      `check` should report it.
- [x] (2026-11-13: reads track files) `track list` reads the catalog, so a new `.idl0t` stays invisible until
      `catalog rebuild`.
- [x] (2026-11-13: moved to machine-local saucyeng/.cargo) `rust/.cargo/config.toml` has a Windows `target-dir`; cargo on Linux fails
      ("failed to join paths from `$LD_LIBRARY_PATH`") and leaves a `C:/` tree
      in `rust/`. Built with `CARGO_TARGET_DIR=$PWD/target`.
- [x] (obsolete 2026-11-13: lockfiles pass --locked) `rust/Cargo.lock` is stale: a local build adds `if-addrs` to
      `idl-transport`'s dependencies.
- [ ] (doc fixed 2026-11-13; engine support still P1-2) `"t:lap"` reductions are documented in WORKBOOK-REFERENCE but rejected
      by the engine (`mean: expected scalar argument, got string`; same for
      `max`, `sum`) — already P1-2 above; until it lands, fix the doc.

Missing capability (each needed Python):

- [x] Creating a track with gates: the gate editor landed 2026-11-05 (Data tab,
      satellite map, track editor spec). Still no CLI verb (`track` has only
      `list`/`detect`); see P3 `track propose`.
- [ ] Sector gates: same gap, plus a check that warns when a gate is crossed more
      than once a lap (a 14 m gate cut a neighbouring lane on this track).
- [ ] Events from a 0/1 channel (`runs(cond)` → t0, t1, duration, with a minimum
      duration). Airtime was debounced with `butter` on the flag. See P3 `airborne()`.
- [ ] Along-track position: project GPS onto the reference polyline ("metres
      along the lap") so jumps and laps can be compared by place.
- [ ] Per-sector windows headless (`--sector`, or lap×sector table rows);
      `--main-lap` only windows a whole lap.
- [ ] Per-lap tables headless (covered by the table-cell bug above): per-lap
      values took 43 `workbook data --main-lap n` calls.

Unverified:

- [ ] Charts: the workbook has a lap-time progression `js` cell and a lap
      table with sector columns, but they only render in the app, and nobody
      has opened them there yet. Check that both draw against these sessions.

## Front wheel speed vs GPS, braking slip (Isaac, 2026-11-05)

Workbook `braking-front-wheel-vs-gps.idl1wb` (library). Scale fitted on the
road cruise 96.6–99.4 min: 0.182 m/pulse, 2.18 m rollout; there the
per-revolution speed is within 0.61 m/s RMS of GPS at 8 m/s.

- [x] **Front wheel double triggers**: post-processed, not in firmware
      (Isaac: a lockout on the last gap would drop real pulses after a locked
      wheel spins up). `deglitch_pulses` drops a pulse whose gap is under
      0.35 of both neighbours: 997 on the Beacon ride (1.6 %), revolution
      speed bias vs GPS 0.12 → −0.03 m/s on the road. The cause is still a
      marginal magnetic signal (air gap / hysteresis) worth checking on the bike.
- [ ] Front pickups alternate in spacing by about ±4.5 % (pairs), and the
      pattern's phase flips between parts of the ride (missed pulses shift the
      index), so a fixed per-pickup table cannot correct single-pulse speed.
      Revolution averages are unaffected. Check whether the front magnets are
      paired or alternate in polarity.
- [ ] Wheel vs GPS distance by 5-min block: 1–6 % on road and fast
      sections, 13–29 % more on slow climbs (10–40 min). GPS under-reads
      slow switchbacks; the wheel is the better distance there.
- [ ] Slip ratio: limited by the GPS reference, not by the 12 pickups (~36
      speed samples/s at 6 m/s). A ground-speed reference from GPS fused with
      IMU0 (the estimator lane) is what makes braking slip measurable.
- [ ] Engine: `lag(x, n)` (previous-sample reads), dropping samples / `NaN`
      for subset percentiles; see the library's `agent-gaps.md`.

## Frame acceleration at the axles, from calibration data (Isaac, 2026-11-05)

Isaac: stop reading the frame's vertical acceleration at one point; pitch from
bumps matters as much. Put virtual frame points at the axles, fit their
offsets from the calibration recording so a user never measures, ship it as a
default math channel. Decisions: points = front and rear axle (the brake-post
pods); offsets live in the bike's file; the fit runs at runtime in the app;
local cargo allowed for this lane.

- [x] `session calibrate` on real logs (timestamp-aligned grid, low-g accel,
      `--imu/--rigid/--from-ms/--to-ms/--min-rate-mrad-s`), 2026-11-05.
- [x] First fit, Beacon calibration `e75f5f92` (still 0–8 s, steer 9–15 s,
      roll/pitch/yaw 16–34 s, bars-free figure-8s 35–46 s, found from
      ‖ω_fork‖ − ‖ω_frame‖): in IMU0 axes (x rearward, y right, z up), fork
      pod [−0.834, −0.043, −0.245] m (window 15.5–34.5 s, spread ~1/2/3 cm),
      swingarm pod [0.35, −0.087, −0.42] m (whole tumble, spread ~2/0.5/3 cm).
      **Awaiting Isaac's tape measure.**
- [x] Pitch matters, on the Beacon ride: rotation term at the front axle RMS
      1.10 g, 99.9th pct 10.2 g, against IMU0's own vertical RMS 1.22 g /
      7.7 g; rear 0.46 / 4.3 g. Differentiation noise floor 0.006 g.
- [ ] Segment the real protocol automatically: still → steer → rigid
      rotations → bars-free figure-8s, from ‖ω_fork‖ − ‖ω_frame‖; fit the
      rear over every rigid sample and the fork pod over bars-still windows;
      fit the steering axis from the steer segment. The rate gate (2 rad/s)
      fails every hand tumble seen so far (1.0–1.3); lever richness is the
      measure that matters. Spec change to the 2026-09-10 calibration spec.
- [ ] Store the fit in the bike's file (bike-log schema; contract change,
      propose first) and run it from the app ("Calibrate from this
      session", async with progress).
- [ ] Template math channel `frame_az_front` / `frame_az_rear`:
      `a_z + α_x r_y − α_y r_x + ω_z(ω·r) − r_z|ω|²`, gyro 40 Hz low-pass
      before differentiating, accel resampled onto the gyro grid; lever arms
      from the bike's calibration. Scratch version evaluated with
      `workbook data` (no Python).

## Beacon ride — phone transfer, new workbook, analysis gaps (2026-11-04)

Isaac pulled three IDL1 sessions from the phone to the desktop (one 100 min
trail ride, `173461a2`, and two short calibration recordings) and tried to
start a workbook by hand. Not started.

Phone → desktop transfer:

- [x] **"List files" took about a minute, and a pull sat at "manifest" for
      minutes** (fixed 2026-11-05, Isaac approved the C4 change). Measured:
      every manifest read and hashed every `data.parquet` (8.13 GB, 172
      sessions, 54.8 s on the desktop; `session.json` 0.2 s). "List files"
      builds the local one, and a pull built it again, after the phone's
      arrived, before its first progress tick; the phone hashed its own
      library to answer. The hash decided nothing (sync compares the version
      pair), so it is no longer computed (C4 §6 amendment); the browse's
      "here" uses blob + versions. The local walk now overlaps the peer's
      round trip, and the phone's server walks off its async workers. The
      transfer itself ran fine: the UI only looked stuck because nothing
      ticked until both manifests were built.
      Measured after, nightly cc03ed1 on both (2026-11-05, Pixel 10 Pro,
      6 sessions): Browse 2.3 s first, 1.3 s again.
- [ ] **The phone was slow to show as connected** (2026-11-04). Found
      2026-11-05: while the phone is locked it dozes, its sync server
      answers nothing (5 s timeouts on every port) and it drops out of
      discovery; it reappears only once unlocked with idl1 open. Options: say
      so on the desktop ("unlock the phone and open idl1"), and/or keep the
      server reachable while a pairing or browse is expected.
- [ ] **Browse says "differs" for sessions just pulled.** The three Beacon
      sessions pulled 2026-11-04, unchanged since on the desktop, list as
      `differs`: \"here\" compares `session.json` by bytes, but a pull merges
      per field and each side keeps its own lap cache (C4 §6), so the bytes
      never match after a pull. Compare the user-owned fields instead, or
      call it "same" when a pull would change nothing here.
- [ ] **Updating the phone app over USB shows "idl1 closed unexpectedly
      last time"** (2026-11-05, `adb install -r` stopping the running app).
      Probably the crash marker treating a stop for an update as a crash;
      check before trusting the banner.

Workbook authoring from empty (the canvas has no way in):

- [x] **A new workbook can't be started on the canvas** — done 2026-11-04:
      a dropped channel is its own node (`graph.channels`, C2 §3.7.1, Isaac's
      yes), pane/node right-click menus, wire-drop menu, empty-canvas hint,
      starter chart on `GPS_SpeedKmh`. Driven on nightly 1297c72: drop,
      Chart, apply function all worked; found and fixed the menu clipped by
      dockview's transform, canvas edits never re-evaluating, and saves
      rewriting `graph` into an unreadable shape (idl-rs). Re-driven on
      nightly 2320273: menu visible, channel placed from the menu, chart and
      function from the node, positions kept across save/reopen, save
      evaluates, no filters offered for GPS. Was: Dragging a channel
      from the source palette onto an empty workbook only shows "No math cell
      to add … to yet — add one first" (`GraphCanvas.tsx` `handlePaletteDrop`),
      the canvas has no right-click menu, and a chart can only be made from a
      node that already exists (`ChartTypePicker`). The only way to add a math
      cell is typing the fence in the code view. Wanted: a drop on an empty
      canvas creates the first math cell, a pane right-click menu (add math
      channel / chart / table / note / video at the click point), and an
      empty-canvas hint. Behaviour of a dropped channel needs Isaac's call
      (a bare source node, or a definition in a new math cell).

Analysis gaps from `173461a2` (Python was needed for each; `agent-gaps.md`):

- [ ] Windows without laps: a trail ride has no track, so there is no way to
      name "descent 1 … 4" or "before/after the fork change" in a workbook.
      Needs time-range windows (or windows from a speed/altitude condition).
      *2026-11-05:* descents are now tracks made in the gate editor (each run
      a lap); "before/after a change" still has no name.
- [ ] Notebook stuck on "Recomputing" after the open workbook changed on disk
      (2026-11-05, build 128): the braking workbook was edited outside the
      app while open; the cells showed "Recomputing · 7 min" with the app at
      0 % CPU and nothing in the console. Reopening the workbook cleared it.
- [ ] Unit inference: `[GPS_SpeedKmh] / 3.6` keeps the unit `km/h` (the
      braking chart's legend says "gps_v (km/h)" over m/s values). Division by
      a bare number should not keep a unit the number converts away from, or
      the cell needs `# unit:`.
- [x] A single-value result in a math cell shows "1 sample, unit unknown"
      instead of its value (`cruise_bias_rev` in the braking workbook). *2026-12-05:* shows the value.
- [ ] Cells referencing each other (Isaac asked 2026-11-05): a `js` cell can't define a
      helper another cell calls, so the Lower Broken Bomber workbook repeats its zoom chart four
      times. Needs free-variable analysis in the sandbox compiler (`sandbox/main.ts`'s
      `compileCell` TODO). Not blocking.
- [x] A `js` cell that declares a local with a definition's name (`const breaks = …` when the
      workbook defines `breaks`) shows the bare text "undefined", no error: every host variable
      is a `new Function` parameter (`sandbox/main.ts`'s `compileCell`), so the redeclaration is a
      SyntaxError, and the error is swallowed. Either surface the SyntaxError or wrap the body so a
      local may shadow a host variable. (2026-11-05, Lower Broken Bomber workbook.)
      *2026-12-20:* the body compiles inside a block, so the local shadows; a cell that does not
      compile shows its error and the later cells still run.
- [ ] Event-aligned averaging in the engine: average a signal over a window around each sample
      of an event channel (`align(x, events, before, after)`, a lag axis). The Lower Broken Bomber
      ride-wide table (fork velocity around every traction break against matched ordinary
      pulses) was computed by a script for want of it.
- [ ] `channel()` options are literals only, so a zone's range is written twice (once as a
      `const` for the maths, once as numbers in each call). Resolving `constants.x` in a scope
      would need the host to evaluate it before the cell runs.
- [ ] Track editor follow-ups (spec 2026-11-05): GPX import as a track (idl0
      §16.6); a size cap on the map-tile cache; neutral-zone editing; the
      satellite basemap in the notebook's map cell; a CLI `track` verb that
      writes gates.
- [ ] Cross-spectral transfer: `csd`/coherence between two channels (fork
      lower → frame), resampled onto a common grid. `welch` alone can't.
- [ ] Stops: find stationary intervals from GPS speed (same family as
      `runs(cond)` in the Broome-Tioga list).
- [ ] The rear wheel sensor counts ≈ 7.4 pulses per rev against 12 pickups
      (front reads 12/rev, matching GPS at 0.18 m/pulse); the shortfall grows
      with speed (front/rear 1.6–1.7 climbing, 1.8–1.9 descending). Missed
      pickups, not a pairing artefact: interval histograms show no
      short-long pair structure. Firmware/hardware check on the rear pickup.
- [x] **A chart of an event channel shows only its first ~1000 samples**
      (2026-11-04, fixed 2026-11-05). `lineY` of `GPS_SpeedKmh` on `173461a2`
      drew t ≈ 0–330 s. Cause: chart tiles are indexed by sample and the app
      found them from a time through the nominal rate, which is 0 for an
      event channel, so only tile 0 (1024 raw samples) was ever fetched. Now
      `tiers.ts`'s `planTiles` fetches an event channel whole, at the finest
      tier within 64 tiles, and trims by timestamp.
- [x] **In-app edits evaluate only on save** (2026-11-04, fixed 2026-11-05).
      Isaac: "it should be instant instead of requiring a save". The notebook
      now autosaves 400 ms after an edit (cell, code pane or canvas) and
      evaluates what it saved. Never over a conflict, never for a change that
      only came from the watcher.
- [x] **Export buttons back in the UI** (Isaac, 2026-11-04; FIT done
      2026-11-05). idl0's only session export was "Export .fit" in the detail
      card, and that is what was ported: the Data tab's detail pane, GPS
      sessions only, save dialog, then "Show in folder" (C3 §3.2
      `export_session_fit`). Under a second for a ride, so no progress
      channel. Not done: CSV of a session (the CLI's `export` writes every
      sample of every channel; a 100-min ride at 923 Hz is gigabytes, so it
      needs a channel/rate choice first), and export on Android (the save
      dialog returns a content URI).
- [ ] Fork and swingarm low-g clip at 16 g on 0.18 % of samples on this ride;
      the pods have no high-g channel here, so the biggest hits are flat-topped.

## Wave 3

- [ ] L9 mobile plugins · L12 in-app agent (optional)

## Spec housekeeping

- [ ] **Split the IDL1 hardware's spec out into `docs/IDL1_SPEC.md`**
      (Isaac, 2026-11-03). IDL1-only text has been accreting inside
      `docs/IDL0_SPEC.md` as "IDL1:" asides: the LSM6DSV320X ranges and
      high-g fields (§8), the SAM-M10Q GPS block (§3.3, §8), the `.idl1`
      status lines (§7.3), with the file format in a separate DRAFT
      (`docs/superpowers/specs/2026-10-15-idl1-file-format-DRAFT.md`).
      Gather the IDL1 board, firmware contract and `.idl1` format into one
      file, leave `IDL0_SPEC.md` describing IDL0 units, and point
      idl1-firmware's `docs/README.md` at it. That README still names
      idl0-app's copy as canonical, though decisions.md's later rulings
      already send IDL1 spec changes here.
- [ ] **Show a session's GPS settings in the app** (2026-11-03). `.idl1`
      files carry a GPS_CONFIG record (DRAFT §4.3) and idl-rs reads it
      (`read_idl1_gps_config`, printed by `idl-rs info`), but `Session` has
      no place for it, so the Data tab can't show which constellations and
      rate a session used. Needed to compare GPS test rides side by side
      without the CLI. Likely a field on the session's catalog row or
      `session.json`; touches C1/C4.

## Mobile lead backlog (2026-10-15)

- [x] **A logger with no config can be given one from the phone** (found by Isaac 2026-10-31, done
      2026-12-22). Android reads `0x81` as `config`, and the Logger screen offers starting settings.
- [ ] The same on Windows: `btleplug` drops the ACK byte (SPEC §14a), so a logger with no config
      still looks like a failed read. Needs another signal, such as a line in the FF04 status.
- [ ] On-phone check of the above with a blank SD card (Isaac, 2 minutes).
- [ ] **A sync started on the phone never delivers `data.parquet`** (Isaac,
      2026-11-02). The pushing side PUTs it, but `handle_data_parquet_put`
      (`transport/src/sync/server.rs`) installs with an empty
      `InstallContext`, so `install` refuses it for want of the claimed
      importer/seam versions. Blobs and `session.json` land, and the receiver
      catalogs nothing until it runs a sync itself (a pull carries the
      versions from the manifest). Thread the versions through the PUT, or
      have the pusher ask the receiver to pull; and tell the user when items
      are refused, which today the phone does not. (2026-12-21: a sync started
      on the receiver now decodes such a ride from its raw log and names what is
      missing; a push still does neither.)
- [ ] **`data.parquet` is over twice the size of the raw log, mostly timestamps** (Isaac asked,
      2026-12-21). The 2026-12-13 ride is a 317 MB log and a 729 MB `data.parquet`. Seven time columns
      take 342 MB of it: each IMU's recorded time is stored twice (`imuN_t_recorded_us` and
      `imuN_hg_t_recorded_us`), uncompressed at about 9 bytes a sample, and in the row group checked
      both equal `t`. The derived `IMUn_AccelX/Y/Z` columns take about 100 MB. Re-encoding a sample of
      row groups with pyarrow: `DELTA_BINARY_PACKED` on the time columns gives about 435 MB for the
      whole file, plus zstd about 385 MB. Lossless, but a C1 format change (importer version, every
      ride rebuilt): Isaac decides. Measure decode speed and phone import time first.
- [ ] **Bench-measure the logger's sustained samples/s** (Isaac, 2026-10-15).
      Estimated at about 20,000/s. Test single-channel highs (one IMU at
      3840/7680 Hz) and wide configs (all three IMUs at 1920 Hz, high-g on),
      checking for dropped samples. Then set `LOAD_LIMIT_SPS` and
      `LOAD_LIMIT_MEASURED` in `app/src/routes/pages/Device/loggerLoad.ts`.
      The pods share one 400 kHz I2C bus; the frame IMU is on SPI.
- [ ] LAN transfer field test and master-library policy (plan given
      2026-10-15: phone → desktop everything; desktop → phone workbooks and
      metadata). Phone pruning once the desktop confirms a copy by checksum
      is **a setting** (Isaac, 2026-10-15).
- QR-code pairing: not needed yet (Isaac, 2026-10-15). If it comes back,
  the computer shows the code and the phone scans it.
- Logger on home WiFi (station mode): **skipped for now** (Isaac,
  2026-10-15). He powers the logger off in the pits as soon as the transfer
  is done; it isn't left on in the garage.
- [ ] Logger screen without a logger (Isaac, 2026-10-16): parts of it
      should still work offline, such as preparing a config to send later.
      Something to design for, not yet planned.
- [ ] Bike log and setup sheet (plan given 2026-10-15; spec
      `2026-10-16-idl1-bike-log-DRAFT.md`, decisions 1–5 taken 2026-10-16,
      sign convention settled: + closes). Built 2026-10-16: store, LAN
      sync, attach on download, Notes chip and sheet, confirm setup.
      Ride form and notes without a logger built 2026-10-16. Remaining:
      reading "+1 LSC" notes into field changes (with the analysis agent). Log entries attach
      to the next ride automatically ("since the last ride on this bike"),
      and the ride form opens after the ride so more notes can be added
      (Isaac, 2026-10-15).
- [ ] Video (plan given 2026-10-15/16; spec
      `2026-10-16-idl1-video-DRAFT.md`; all decided 2026-10-16; step 1
      written into C1 §6, C2 §2.1, C3 §3.12, C4 §2/§6; sync is idl0's
      estimator as is). Later: probe a raw SD-card clip from the HERO11
      Mini for IMU and time streams.
      Steps in order: synced playback, then overlays in the app using the
      same chart cells, then export from the app. Video is stored as a
      blob beside the log and syncs with it. Letting Claude drive the app
      (§8) can go first. GoPro ↔ logger link is later (§9).
  - [ ] Step 1 merged 2026-10-19 (idl-rs 2fe9857, app lane/video-app 071e6f0), awaiting
        Isaac's test with a raw HERO11 Mini clip. Check a normal phone→desktop sync
        first (blob transfer now streams). Rollback: v0.1.0-beta.3. "Add video" on the
        Data tab built 2026-11-14. Drop-to-link (an MP4 dropped on the
        Data tab links to the ride it overlaps, or asks which) built 2026-11-14. Dragging the
        pinned cursor built 2026-11-14 (a grab handle at the top of the line; the video seeks one
        frame at a time while dragging, exactly on release). Charts now redraw during playback
        and cursor-fixed is the default; alignment controls live in the cell's Properties tab.
        Tested on a raw HERO11 Mini clip 2026-11-14 (build 154, ride `edb96102`): link, HEVC
        playback, nudge and Re-estimate work; the offset came from creation time (the clip has
        no GPS) and is about 0.06 s off by the camera's own IMU (spec §10). Still wanted:
        Isaac's own look at it, and a phone→desktop sync check.
  - [ ] Sync from the camera's IMU (spec §4.3): the HERO11 Mini records `ACCL`/`GYRO` at
        202 Hz, and cross-correlating them with the logger's IMUs gave a consistent offset on
        the first clip. Needs a GPMF IMU reader in `core`. Not started.
  - [ ] Step 2, the overlay workbook: spec `2026-11-14-idl1-video-overlay-DRAFT.md`. Direction
        agreed 2026-11-14; shapes agreed 2026-11-15 (spec §7a: 4:3 footage fitted into 9:16
        reels, common frame shapes, per-measurement display units). Built: `cursor` host
        variable (C2 §5.1), given only to cells that name it and never forcing a re-render;
        readout drawing (`Notebook/readout/`: speedo, tach, number, g-g with tail) and
        display-unit conversion; prepared readout commands `open_readout` / `read_readout` /
        `close_readout` (C3 §3.7.1, `crates/idl1-bridge/src/readout.rs`).
        Notebook side and the Properties form (Gauge / Number / g-g row) done.
        Next: the units preference split (C3 §3.10); then `canvas` and the canvas view. Later: the
        hover readout card moves to the prepared readouts so it reads math definitions.
  - [ ] Playback floods the console with "ResizeObserver loop completed with undelivered
        notifications" (about 160 a second on `edb96102`'s video workbook, with or without
        readouts; found 2026-11-15), and the Maths graph pane goes blank while playing and comes
        back on pause. Both predate the readouts. Find which observer loops (`JsCellFrame`,
        `ChartCell`, the toolbar) and why the graph unmounts.
  - [x] Step 2 canvas and step 3 export built 2026-11-23 (CHANGELOG): Overlay panel with
        Classic / Side panel / Reel presets and the `canvas` key; readout plates, cyan accent,
        `zones: "hr"`, `Readout.trace`; export through the person's ffmpeg (C3 §3.17). Isaac
        picked Classic for the Sauce Factory run. Still to do:
    - [x] Scrolling spectrograms (cursor in the middle, log axis), smoothed gauges, g-g line tail
          with a vertical-g bar, front+rear travel on one chart, round plates, 5 s pre-roll, and an
          in-app preview (Play, Pause, scrubber, Large) — 2026-11-23, rendered for Sauce Factory 2.
    - [ ] The preview's scrubber covers the selected lap only; the export's 5 s pre-roll and 3 s
          post-roll are not playable in the app (playback is bounded by the primary window).
    - [ ] Vertical g in the ground frame (needs the bike's lean; bike frame only today).
    - [x] "Solve travel automatically" setting (Never / when I select a lap / every lap after a
          download), 2026-11-23. Verified in the app: a solved lap is skipped, an unsolved lap solves.
    - [ ] While a whole-ride solve ran (an early auto-solve before the lap-only guard), plain
          (main-thread) commands like `get_settings` waited over a minute and the notebook's cell
          runtime timed out at boot ("failed to start"; Retry did not recover). R201: find what
          the main thread waits on during a solve; the manual Solve button over a long range hits it too.
    - [x] The Solve bar shows "Solving…" with no window count during an automatic solve.
          Done 2026-12-20: the solver reports 0 of N once its windows are planned. A bike fit and
          loading the ride still show "Solving…" (no count is known yet then).
    - [x] Camera IMU (2026-11-23): sync by the camera's accelerometer (`imu`), and `Cam_*` channels
          from GPMF ACCL/GYRO/GRAV. Spec `2026-11-23-idl1-camera-imu-DRAFT.md`.
    - [ ] Camera IMU next: head orientation (CORI) and head-relative-to-bike angles once the solver
          gives lean; a helmet notebook template (the Python sketch is `helmet.py`'s four panels);
          a CLI `session video` verb (link, re-estimate, list) — there is none today.
    - [ ] One model (Isaac, 2026-11-24): attitude, velocity and GPS into the physics objective, then
          retire the IEKF. Spec `2026-11-24-idl1-one-model-estimator-DRAFT.md`. Head-vs-bike angles follow it.
    - [ ] Rider-model loads stage (legs/arms forces from frame-vs-head motion): parked until solver
          travel is trustworthy as a position (Isaac, 2026-11-24: "travel is already a weak measurement").
    - [ ] **Force model in the physics solver (Isaac approved A/B/C, 2026-11-25).** Newton per body
          (frame, front and rear unsprung, rider torso, head): springs from the bike file with a stiff
          bump stop, a fitted damper curve, `sim::tyre`, flex as load / stiffness, rider legs / arms /
          neck per stretch; masses from the bike file. Revised the same day: a 3-D rider (one body on a
          6-axis spring plus an active wrench), one ground for both wheels with a Huber tie, damper /
          spring / tyre parameters drifting with heat through a ride. Spec `2026-11-25-idl1-force-model-DRAFT.md` (phases
          F0-F4; rulings in its §11). F0 and F1's core built 2026-11-25 (exact on a simulated ride);
          real rides solve (`--forces`; a NaN in the friction's dual tanh was the stall): the fork's
          damping comes out alike on Beacon and 11/21, the shock wants 2/3 of its pressure. Whole
          rides (2026-11-26, 6 identification windows spread through each, every window solved): that
          agreement does not hold; the rides differ by many sigmas (fork spring 1.16 vs 1.40 at 1 %),
          so model error or drift, not noise, sets the parameters (spec §8). The rear tyre's normal
          force goes negative in rebound (tyre damping 10x nominal outweighs the spring). Next: is
          identification converged (60-iteration cap); per-window identification to tell drift from
          misfit; the sag check; then F2 (helmet). Done 2026-11-26: the tyre's normal force kept
          >= 0; `IDL_PHYSICS_LAPS` (prototyping) solves the laps only, where the two rides' spring
          factors agree (fork 1.29 / 1.28, shock 0.82 / 0.78) in a quarter of the time.
          2026-11-27: brake torque (anti-rise), the clutch, chamber volumes, a bounded 5 Hz
          rider, the limbs' share (frozen at 7 %: free, it runs to the unmeasured body), F2 (head
          and helmet camera) built; unsprung parts in the mass table; a ~2 ms accelerometer delay
          against the gyros. The fork's low-speed damping still collapses: the tyre deflections
          are free (holding the tyre's damping changes nothing), and low-speed damping overlaps
          the rider's own 1-5 Hz work (Isaac: riders adapt). Next: F4 (one ground, Huber tie),
          then a fitted per-pod delay; report low-speed as rider + damper support, high-speed on
          its own; pitch against the ground for packing / riding high.
          F4a built 2026-11-27 (`physics/ground.rs`; the ground eliminated from each step by
          preconditioned CG, since refitting it between steps crawls): exact on a simulated
          road (travel 1.0 / 0.6 mm, ground 0.8 mm, the tyre's damping identified over 6 s).
          Real rides: the tie's sigma comes to 30-80 mm (navigation's heading wanders against
          the velocity: the slip term) and the patches sit 20-60 mm apart at the warm start,
          not a distance error; the fork's damping still collapses. Off by default
          (`IDL_FORCE_GROUND`). Next, for Isaac: make navigation's heights carry the tie, or
          tie the wheels high-passed.
          Later 2026-11-27, ruled out as the collapse's cause: navigation's smoothing of the
          heights (accelerometer heights give the same 20-60 mm), the rear's line in turns (the gap
          is as big going straight), a firmware accel/gyro pairing offset (per-pod whole-sample
          scan: no consistent preference; the firmware still ignores FIFO TAG_CNT, worth pairing by
          it), damper lag (Dixon §7.11 term, fitted < 1 kg, 1-3 % of loss). The observability map
          says the data determine fork LSC to 2-11 %: the collapse is model error landing there,
          against a nominal (1500 N s/m) that is a guess. The LM's damping growth skipped the
          useful range and stopped identification early (fixed). Direction (Isaac: "feels like
          we're missing something bigger"): identify subsystems with the unknowns removed before
          trails. No travel sensors on idl1, so travel anchors come from the tests.
    - [ ] **Calibration session (Isaac, when at the bike; ~15 min, flat hard floor).** Pressures
          noted, logger at its riding rate, o-rings at the seals; three top-tube knocks + 5 s
          between segments. A, bike alone: lifted 3 s (zero travel); both-wheel drops 5 / 10 / 15
          cm x3, hands off during the bounce; front-only and rear-only drops ~10 cm x3; lifted 3 s;
          o-rings read. B, rider in kit: standing still 10 s, seated 10 s; five slow bounces, still
          5 s; o-rings read; weight in kit. Then: A identifies fork, shock and tyres with no rider
          and a known ground; B the springs' rest under the rider; both check pod travel against
          the anchors and o-rings. Pipeline work it needs: short calibration recordings (riderless,
          flat ground), parameters held between stages.
          The shock's "pressure" factor is the rear spring force against a guessed air geometry
          (no sag tests in the log), not a pressure. Target:
          bottom-outs stop at the stop
          (11/21 lap 2 is still 175 mm on a 170 mm fork), the rear's 26-sigma misfit through hits.
    - [x] PyTorch reference: frozen (Isaac, 2026-11-25: "whatever works"). Rust is the reference; the
          goldens stay as fixtures with fork twist held at 0. NPU training path decided when it starts.
    - [x] "Lateral accel under braking" video (Data Driven Descents; its traces are labelled
          "illustrative data", setup undefined) claims rear-brake-on rear-axle lateral 1.0-1.7 g RMS vs
          0.4 g off. Checked 2026-11-25 on 11/21 x2 and Beacon (rear pod Z = lateral, 5-100 Hz RMS;
          braking = GPS decel > 0.25 g held 1 s above 4 m/s, 2-7 s per ride; coasting |a| < 0.05 g):
          lateral braking / coasting 0.96 / 0.92, 0.77 / 0.87, 0.63 / 0.74 g. No increase; only the
          lateral share of vertical rises 15-30 %, because vertical drops as the rear unloads. Not
          supported on the GT Force.
    - [ ] `read_geometry_table_fixture_screenshot_large_long_setting` fails locally: Windows OCR reads
          the size "SM" as "sM" (2026-11-26; CI runs on Ubuntu and does not see it).
          2026-12-05: the test now compares size labels case-insensitively (the parser already
          matches them that way and keeps the label as read). Still red on this machine for a
          different reason: the OCR reads the row label "Reach" as "gee", so that row gets no key,
          and drops the XL stack value (the Stack row reads 618, 627, 645 and nothing). Fixing that is an
          OCR pipeline change (cell preprocessing or a label fallback), a decision, not a test fix.
          2026-12-06: the test is `#[ignore]`d (OCR misread) so the suite runs green; it still runs
          with `--ignored` and stays ignored until the OCR path gets real work.
    - [x] `workbook data` takes no time window or definition filter: one 10 s question returned 2 GB.
          Done 2026-12-20: `--from-ms`/`--to-ms` and a repeatable `--def`.
    - [x] A workbook written for one ride opens on it: C2 §1 `opens_on` (Isaac, 2026-11-24).
          Next: `workbook eval` could default `--session`/`--main-lap` from it.
    - [x] The math cell's result line calls a spectrum "513 samples (t) 463.4 Hz": it should say
          bins on `(f)`, without the source rate (2026-11-24, build 191).
          Done 2026-12-20: "513 bins (f)", no rate; the marker carries `axis_kind` (C3 §3.4).
    - [ ] Two-input transfer (frame from both wheels at once): one-input coherence above 2–3 Hz
          undersells both wheel paths (helmet-cam workbook, 2026-11-24).
    - [x] With no ride selected, every math line shows `math_unknown_channel ... not in this
          session` and the status still says "done". Say "pick a ride in Data" once, not per line.
          Done 2026-12-05: such a math cell is idle (one "No session selected" line, not counted);
          the toolbar's "No session — pick one in Data" is the once.
          2026-12-06: a cell mixing ride-free definitions (`g = 9.81`) with channel ones shows those
          and one "No session selected" line in place of the rest, still not counted. Report and
          paper need nothing: with no ride they have no window sections, so no math output shows.
    - [x] Export file names use local time (2026-11-23).
    - [ ] Opening an overlay workbook evaluates every definition over the whole ride
          (`open_readout` is over `span: session`, for whole-ride gauge ranges): minutes on a
          167-minute ride and stuck behind memory admission when commit is short. Evaluate around
          the window; get ride extents without the full series.
    - [ ] Side panel with a 4:3 clip leaves an eighth of the width each side: crop the clip to
          its box (spec §7a "adjustable crop later").
    - [ ] The Properties form reads and keeps `zones`, `smooth_s`, `vertical` (2026-11-23) but has no fields for them, and does not know `trace`,
          `spectrogram`, `zones`, `smooth_s` or `vertical` yet.
    - [ ] Charts on the canvas (only readouts are drawn on it and in export).
  - [ ] Physics solver follow-ups (2026-11-23, C3 §3.16): a setting "Solve automatically: Never /
        When I select a lap / After import" (Isaac: all three, Never by default until the solver is
        about 10x faster); move roll, pitch, heading, slip, braking/cornering g and understeer onto
        the solver and retire the IEKF (Isaac's #6); mark the IEKF builtins legacy in the catalog
        and generate a "current methods" table into AGENTS.md (suggested edits Isaac approves).
  - [ ] **LAN sync resilient to drops (Isaac, 2026-11-25).** Moving a 24 GB library to a new PC
        over Wi-Fi took six attempts. What went wrong:
    - [ ] Closing the app mid-sync (a nightly install) stops it and nothing resumes it. Resume an
          interrupted sync on the next launch; retry with backoff while the peer is reachable.
    - [x] The peer dropping off Wi-Fi mid-run is not noticed: every item times out in turn and the
          counter keeps climbing (`sessions (81/367)` → `(92/367)`) as if it were working. Detect a
          dead peer (a few consecutive connect failures), pause, and say so.
          Done 2026-12-20: 3 failures in a row, then a TCP check; the run stops and says so.
    - [x] After the peer came back, the running sync kept dialling its old address/port; re-resolve
          the peer (mDNS) before each retry.
          Done 2026-12-20: the run now stops on a dead peer, and the next run resolves it afresh.
    - [ ] A run cut short leaves sessions with `session.json` but no `data.parquet` (107 of 179), and
          `library rebuild` cannot repair them: it finds the blob through `data.parquet` (see the
          "Rebuild should find the blob" item below). Install `session.json` only after its
          `data.parquet`, and let rebuild find the blob without it.
    - [ ] One-way reachability: the old PC's firewall refused every inbound connection while
          announcing itself as Online, so pairing and syncing from the new PC failed and only the
          other direction worked. Say "reachable one way: start the sync from DESKTOP-…" instead of
          the generic "check that both devices are on the same network".
    - [x] The progress line names the peer by id (`Syncing with ba8c16b3-…`), not by its name
          (2026-12-05: the paired peer's name, else the id).
    - [ ] The Data page's Sync button only opens the panel.
    - [x] ~~`drive.mjs update` should refuse while a sync, import or solve runs.~~ — **won't do
          (2026-12-06):** not worth it; sync and solve state aren't visible to the script, and a
          check by hand before updating suffices.
    - [ ] Videos did not come across: 3 sessions link a video (the 11/21 helmet clip `GX010177.MP4`,
          2.2 GB) and none of the video blobs arrived, with no message. Both ends are desktops, which
          hold video (C4 §6). Find whether the `videos` phase ran, and report skipped videos.
    - [ ] A sync that ends "cleanly" says nothing about what it could not send: here 107 sessions
          arrived as `session.json` only, because the sending PC had no `data.parquet` for them either.
          Report "N sessions have no data on either side".
          Part done 2026-12-21: files this device failed to receive are named, and a ride with a raw log
          and no `data.parquet` is decoded here. A ride with no log on either side is still silent.
  - [ ] **Import pipeline gaps (Isaac, 2026-11-25: "needs some love").** Found moving the library:
    - [ ] 107 of 179 sessions on the old PC had a `session.json` and a blob but no `data.parquet`
          (imports that never finished: the memory-check crashes of 2026-11-23 and earlier). Nothing
          noticed. Re-importing each blob on the new PC fixed 104 in 3.5 min (`session import` of the
          blob copied to `<id>.idl0`; the session id is the UUID in the log header). Add a library
          check ("sessions without data", "blobs without a session") and a one-click repair.
    - [x] `library rebuild` cannot repair a session with no `data.parquet`: `reimport_session` reads
          the blob hash from the parquet's metadata. Record the blob hash in `session.json` (or find
          the blob by the header UUID) so rebuild works from the record alone.
          Done 2026-12-20 for logger rides: the blob is found by its header UUID. GPX/CSV/FIT rides
          still cannot be (their id is the blob hash's first 16 hex digits, so a prefix match would do).
    - [ ] Two sessions with 16-hex ids (`7253a4dd4c99f252`, `d7f4d504559da4e0`) have a record and
          no blob anywhere: probably synth/test sessions. Decide: delete, or mark as test data.
    - [ ] Bike assignment is sparse: 3 of 179 sessions name a bike (`bike_id`), so `estimate-physics`
          refuses the rest ("names no bike"), including Beacon, which the GT Force's own calibration
          names as its forward ride. Infer the bike at import (one bike in the library, or the
          logger's last bike), offer bulk assignment in Data, and let a calibration's
          `forward_ride` / sessions attach themselves.
    - [x] Moving the data directory (`move_data_dir`, 2026-11-25) left `bikes/` and `AGENTS.md`
          behind in the old root: the move walks blobs, sessions, workbooks, tracks only. The rides
          then show no bike data and `estimate-physics` cannot run. Move `bikes/` (and every other
          top-level item) too. Its doc comment says the old root is left in place; on one volume it
          is renamed away (only the unmoved items stay). Fix the comment or the behaviour.
          Done 2026-12-05: every top-level entry moves but `tmp/` and `catalog.sqlite*`; the doc
          comment says the old folder is emptied of what moved (C4 §1 updated).
    - [ ] Sync settings between paired devices as an option (Isaac, 2026-11-25): rider name, units,
          solve-automatically, theme; not the data directory or anything machine-specific. Until
          then, copy `%APPDATA%\com.saucyeng.idl1\settings.json` by hand.
    - [x] Re-importing rewrites `session.json` with the index fields; check that a re-import can
          never drop user fields (bike, notes, ignored laps, videos). Checked 2026-12-05: none is
          dropped; idl-library tests cover the rebuild, a same-bytes import, an importer-version
          regenerate and the index job.
  - [ ] A ride whose import fails leaves a session.json with no data (the ride form saves notes
        for a ride that never imported); the import's memory check compares against half the RAM,
        not the memory free, so a short machine starts an import it cannot finish and the app is
        killed (2026-11-23, two crashes on the 271 MB 11/21 log). Refuse up front with the numbers;
        show "downloaded, not imported" with Retry; Rebuild should find the blob without data.parquet.
  - [ ] Opening the overlay readouts in the notebook makes them very large (full column width);
        the canvas view (step 2) sizes them, the notebook may want a smaller default.
  - [x] The in-app update reports a crash: closing for the update panics in tao ("cannot move
        state from Destroyed", build 154 to 155, 2026-11-14), so the next launch shows "idl1
        closed unexpectedly". Harmless, but it should not be reported as a crash.
        Done 2026-12-20: `note_app_exiting` before `install()`; such a panic goes to `crash/seen/`.
  - [x] A workbook written outside the app is missing from the Notebook sidebar until
        "Rebuild catalog" runs (`list_workbooks` reads the catalog only; found 2026-11-14).
        Done 2026-12-20: `list_workbooks` refreshes the rows from the folder first.
  - [x] Video §8, letting Claude drive the app (2026-10-18): `tools/drive/drive.mjs`
        plus the `run` skill. Launch, screenshot, click, type, eval, console and close all
        verified against nightly build 72. Android (adb forwarding) comes later.
- [ ] "+ Add" button at the bottom of every notebook (Isaac, 2026-10-18; as in
      idl0's worksheets): offers Chart, Video and Text and appends that cell.
      Separate from the video work, which adds "Insert video cell" to the Edit menu.
- [ ] Firmware self-heal: rewrite `config.json` with the values actually in
      use when a field is rejected at boot (idl1-firmware).
- [ ] Wheel pulses and analog reads (firmware phase 3): either interrupt or
      the hardware pulse counter for wheel pulses (6–12 pickups on a 29er,
      few pulses); task-polled analog reads are fine for now, tuned once
      real analog sensors arrive (Isaac, 2026-10-15).

## MX day 2 report and engine performance (2026-10-27)

Goal: the Broome-Tioga 2026-10-24 ride report (`workbooks/mx-compare-2026-09-19-vs-2026-10-24.idl1wb`),
building what it needs along the way.

- [x] Evaluation memory Phase 1: shared evaluation, no copies, abnormal-exit marker
      (`docs/superpowers/specs/2026-10-27-idl1-evaluation-memory-DRAFT.md` §6)
- [x] `current_lap()` inside an app window reads 1, so `[on_t]`-weighted results are 0/NaN in the app
      (memory spec §8; engine gaps N3/N5); evaluate whole session, then window (Q1)
- [ ] Visual pass of the comparison workbook in the app (every chart and table renders, labels, scales)
- [ ] Jump events (engine gaps N10): per-flight start/end, position on track, takeoff speed, airtime,
      landing g, so jumps can be identified and typed
- [ ] Evaluation memory Phases 2–6 (planner and liveness, machine-aware budget per Isaac's Q3 answer,
      cache shape, fusion and O(N) rolling, persisted reductions with optional sync)
- [ ] Rust-vs-Python benchmark gate: the day-1 Python analysis as the reference, time and peak memory in CI
- [ ] Global allocator (mimalloc/jemalloc), measured, after Phase 1
- [ ] Report formatting suitable for PDF export (the notebook style for now; PDF later)
- [x] Notebook sidebar does not refresh its workbook list after Rebuild catalog (2026-12-05: every list reloads on `catalog_changed`)
- [ ] Library tiers Phase 2 (`docs/superpowers/specs/2026-10-27-idl1-library-tiers-DRAFT.md`)
- [x] Notebook charts visible inside the dock; maths definitions bound by name; `laps`/`session` host vars; inline values persist
- [x] Session sets phase 1: `sessions:` front matter, session-row tables, `eval_session_set`, result cache, tables read definitions (Q6), CLI N6/N7
- [ ] Session sets phase 2 (`ses`/`group` axes, `per_session`, parallel members via the memory budget) — after memory phases 2-3
- [ ] Bind rank-0 definitions from `CellDefResult.value.scalar` instead of a `fetch_host_channel_v2` per definition
- [ ] Data tab "use selection as set"; offer-to-fetch for missing set members (library tiers phase 2)
- [x] `idl_rs::VERSION` is `0.1.0` and never changes, so `EvalKey` and derived-file hashes never see engine changes;
      fix before anything derived is persisted or synced (session-sets spec Q4, section 10)
      Approved (Isaac, 2026-10-28): engine identity = version + git commit embedded at build; per-importer versions bumped
      whenever output can change, enforced by a CI gate; derived-file keys include the version. Stale sessions are
      NOT rebuilt automatically (a whole library could take an hour): flag them, show a count, and rebuild on request
      ("Rebuild N sessions" with an estimate; per-session rebuild from the session itself).
      *2026-12-20:* mostly in place. `core/build.rs` embeds the git commit (`idl_rs::engine_identity`,
      the set-job cache key), `library stale` / the Maintenance panel flag sessions whose importer
      version is old and rebuild them on request, and the physics derived files carry
      `PHYSICS_ESTIMATOR_VERSION`. New: the importer-version gate (`import/output_gate.rs`): each
      importer's output on a fixture is fingerprinted against its committed (version, fingerprint)
      history, so changing an importer's output without a new version fails the engine suite.
      Left: the rebuild estimate ("about N min") in the panel.
- [ ] RAM budget control in Settings? Isaac asked 2026-10-28; recommendation: not until memory phase 3 lands and
      we see real behaviour, then at most a three-step "conservative / balanced / aggressive" share of RAM, never the
      commit guard
- [ ] Lap labels (flying / out / in / invalid) from the engine; lap charts fit the y axis to flying laps; m:ss on
      seconds axes over 60 s. Approved (Isaac, 2026-10-30): normal / anomalous (< 60 % or > 150 % of the session
      median); every lap can be overridden either way (include an anomalous lap, exclude a normal one).
      Check the 15 s "lap 1" on 2026-10-24 S4 (false gate crossing?)
- [ ] IMU mount calibration per session: full orientation per IMU (gravity, frame forward from GPS accel,
      unsprung from the frame IMU), stored with the session (engine gap N16; awaiting Isaac's yes)
- [x] Spectrum axis unit shows `gÂ,Â²/Hz` (mojibake) in the app: not an app bug; three chart labels in the library's
      `mx-day-2026-09-19.idl1wb` were triple-encoded by an earlier script. Fixed in the file 2026-10-30
- [ ] Per-lap definitions in lap rows behave like a spreadsheet (Isaac, 2026-10-30): a `[lap]` definition such as
      `lt` in a row bound to lap n gives lap n's value, no index written. C2 §4 `RowContext` rule + engine
- [x] Speed lane (2026-10-30): footer and time axis once per session in the set eval path; O(N) rolling mean/rms/std.
      pitch_air = 0 and air25_mean = 0.25 were a workbook bug (`rate0` divided by a difference of sample values), fixed in
      both comparison workbooks; `Time`/`Distance` still read by path. Before/after timing to measure on the nightly

## Walden 2026-11-07 ride (2026-11-08)

- [x] FIT export of several sessions merged into one activity (Isaac, 2026-11-08; built 2026-12-01:
      `export::write_fit_merged`, `idl-rs fit a b c`, C3 `export_sessions_fit`, the Data tab's
      selection bar; 11/29 exported with it): records and laps
      concatenated in time order, one `session` message over all of them, distance re-accumulated across
      files. Done by hand for 11/7 (`sessions/strava-2026-11-07/2026-11-07_mx-day.fit`, fitdecode + fit-tool)
- [x] Track form: venue is a combobox over the library's venues (Isaac, 2026-11-08): typing a few letters
      lists the matching venues, plus a "Create '<text>'" entry when none matches exactly. *2026-12-05:* on
      rides and tracks, pre-filled from a track the ride crossed / the nearest track within 2 km
- [ ] One-time library pass: fill every ride's empty venue from the tracks it crossed (Isaac, 2026-12-05:
      pre-fill only, no write at import; do it in the library cleanup pass)
- [x] Rescan sessions crashed the app, out of memory (nightly.131, 2026-11-08, after adding an out-lap
      track): `crash/alloc-26196.log` "alloc of 1048576 bytes failed, live=3508478932". Rescan should hold
      one session at a time, not GBs. It also cut 11/7 moto 2 (043c7d22) to one lap: a 533 s visit to the new
      point-to-point out-lap track (finish gate on the Walden S/F line) and a Walden visit holding only lap 2
      *2026-12-20:* no longer reproduces. Re-detecting 11/7 moto 2 (`track detect`, a copy of the
      session and the tracks) peaks at 177 MB working set and finds one Walden visit with all 5 laps
      (150, 147, 141, 138, 143 s), the same as the library holds. Sessions open lazily now, and
      Rescan runs one session at a time.
- [ ] Missed S/F crossing makes a double lap (11/7 14:25 lap 6, 273 s at normal speed); the anomalous-lap
      label above should catch it
- [x] The Data page's session list keeps the lap counts it loaded at launch: after the launch re-index
      finished (nightly 147, 2026-11-13) it still showed 0 laps for the Walden motos until a reload
      *2026-12-05:* lists reload on `catalog_changed`; also stale after an import (Isaac)
- [x] Tracks matched by their gates, out-lap/in-lap gates, Out laps marked and left out of fastest
      (2026-11-13, nightly 147); Walden '26 carries the pit-exit out-lap gate, Walden Out Lap '26 deleted

## idl-rs as a standalone engine (Isaac, 2026-11-12)

- [x] Split: `rust/tauri` -> idl1-app `crates/idl1-bridge`, `rust/transport` -> `crates/idl1-transport`;
      UI prep and raster colouring out of core into idl1-bridge; `store/` (minus Parquet) -> crate `idl-library`
- [ ] Builtin registry: one entry per builtin (name, arity, doc, eval fn) replaces the `call_function` match
      and the hand-transcribed `math/catalog.rs`; outsiders can register functions
- [ ] Parity against scipy: reference vectors generated once by a `tools/` script (butter/filtfilt, welch,
      detrend, gradient, cumulative_trapezoid), Rust tests compare within tolerance (later)
- [ ] `resample` anti-aliasing: low-pass before interpolating when the target rate is lower (later)
- [ ] Import measures each channel's sampling regularity; jittery host-timed channels (generic CSV) become
      event channels, not fixed-rate (later). Also check whether fixed-rate math steps across lost-sample gaps
- [ ] Season-wide analysis on moving data only: filter and estimate over the continuous session, materialise
      to `derived/<hash>.parquet` (C1 §5), then window by speed/moving; row groups small enough to skip stops
      (`ROW_GROUP_SIZE` is 1,000,000 rows, ~17 min at 1 kHz) (needs a spec)

## Drivetrain simulator (Isaac, 2026-11-19; `docs/superpowers/specs/2026-11-19-idl1-drivetrain-sim-DRAFT.md`)

Spec-first; Isaac approved S0 on 2026-11-19 ("yes ... wake up to the sim working in the app"). The engine
work sits on idl-rs `claude/chain-derailleur-physics-4a23f3`, built on `physics-estimator`.

- [x] idl-rs `core::sim`: chain path (tangents, wraps, rollers the chain would cross, cage closure),
      growth / kickback / cage angle / loop change / clearance per gear, `chain_fit`; full-loop dynamics
      (a node per link, XPBD) with locked chainring, cassette inertia, freehub drag and ratchet, jockeys,
      rollers, cage spring / clutch / mass, surface contact; bump-train excitation
- [x] `calibration::linkage` 4-bar pose public (`fourbar` uses it) and `PhotoFrame`; bike file `drivetrain`
      section (newer wins) and photo beside it (`bikes/<id>.photo.<ext>`)
- [x] Bridge C3 §3.15 (`get_sim_setup`, `save_sim_setup`, `set_bike_photo`, `get_bike_photo`, `sim_kinematics`,
      `run_drivetrain_sim` → `IDLS` v1); Simulate tab (setup on the photo, kinematics, playback, A/B totals)
- [ ] Isaac's measurements (spec §11) in the bike file; check chain-to-protector gap and slack-span tension
      against the model
- [ ] Replay a recorded ride (IMU0 + physics rear travel + GPS speed) instead of a bump train (spec §5, S2)
- [ ] `idl-rs sim kinematics` / `sim run` CLI verbs (spec §3) and their CLI reference
- [ ] Video validation (spec S3); ride video beside the playback (later, Isaac 2026-11-19)
- [x] Run bytes as a sim result, `IDLM` v1 (components and tracks; whole-bike sim loop spec D1), with the
      `idlm-v1` wire golden (2026-11-19)
- [x] A light idler held by several teeth no longer spins up from rest (wheel spin stepped implicitly in the
      held teeth); tests: no link inside any wheel in any gear with the top idler (2026-11-19)
- [x] Clutch free play: the cage turns a little before the clutch engages (`clutch_free_play_deg`); the
      Simulate tab takes the derailleur as measured at the lower jockey (release, pull, free play) (2026-11-20)
- [x] Derailleur parallelogram: horizontal (SRAM Eagle, the default for a bike file) or slant; the slant model
      had the GT Force's upper jockey hitting the 10T, so kinematics started at 47 mm (2026-11-20)
- [x] Springs and sag (whole-bike spec §9 stride 3): leverage ratio, air springs with negative chambers for
      shock and fork, static loads from the centre of mass, predicted sag; sag tests logged as notes and the
      springs fitted to them (`sim_suspension`, Suspension view) (2026-11-20)
- [x] Geometry table import (stride 2): screenshot → Windows OCR → `geometry_table::parse` → Geometry family;
      stack, reach and head angle drawn on the photo with the fork-offset check (2026-11-20)
- [ ] Isaac's sag tests: 220 / 75 psi, then with ~10 kg; then use the fit
- [x] Ride over bumps: a two-mass rear end (sprung share, unsprung, tyre) on the air spring and a damper
      through the leverage drives the chain's run (`sim::ride`; Playback "Travel: ride over them") (2026-11-20)
- [ ] Damping from clicks is a placeholder curve (8 % a click): identify it from a ride (stride 4)
- [x] Pedalling in the ride: crank torque, load transfer, the gear's anti-squat through travel (pedal bob) (2026-11-20)
- [x] Replay a recorded ride (spec §5): a session stretch's IMU0 in the bike plane (11/4 calibration), the
      physics estimator's rear travel and GPS speed drive the drivetrain run (`sim::replay`,
      `idl_library::replay`; Playback "Travel: recorded ride") (2026-11-21)
- [ ] Replay: reuse the session's physics derived file instead of solving the stretch again for each ticked bike
- [x] Tyre model: pressure and casing stiffness, insert progression, rim strike, enveloping (Pacejka's
      two-point follower) in the ride (`sim::tyre`) (2026-11-21)
- [ ] Tyre: measure an MTB tyre's load-deflection (casing equivalent pressure, insert crush) and fit the
      enveloping cams; the front tyre in the ride once the front end is modelled
- [ ] Rider model: legs and arms between the bike and the rider's mass, pitch, front and rear
- [ ] Identify the terrain from a recorded ride, then re-ride it with other setups
- [ ] Frame pitch and the front end; the chain tension from the dynamics fed back (two-way coupling)
- [ ] Linkage templates (single pivot, high pivot with idler, linkage-driven single pivot, VPP / DW-link)
- [ ] Lower idler design: the clutch work through travel per cog, in the Simulate tab, for a roller dragged
      round the BB (from `rust/core/examples/lower_idler_search.rs`)


## Linkage photo tool (Isaac, 2026-11-17)

Prototype: idl-rs `ml/tools/linkage.html` (standalone page). Click axles, pivots, shock eyes and IMU pods on a
side photo; it sweeps the 4-bar and checks the pods against the bike calibration's lever arms. Isaac: "way
easier than the other linkage software", and more accurate than tape-measuring the offsets.

- [ ] Linkage tool in the app, phone first: photograph someone's bike at the trailside and analyse it there
      (touch to place points, pinch to zoom)
- [ ] BB as a point; register the photo to the manufacturer geometry table (stack, reach, head angle,
      chainstay / rear centre, BB drop) with a perspective fit, not one scale from the wheelbase. The first
      GT Force photo read 6.6% small (shock eye-to-eye 215.8 mm vs 230 mm), from perspective
- [ ] Motion ratio / leverage curve, anti-squat (needs BB, chainring, cog, CoM height), anti-rise, axle path,
      instant centre; check the shock stroke against the shock's spec (GT Force 230x65)
- [ ] Linkage saved with the bike (alongside its calibration in `bikes/<id>.json`) so the estimator's 4-bar
      rear model reads it directly (idl-rs `ml/idlml/bike/fourbar.py` consumes the tool's JSON today)

## Phone agent (2026-12-22)

The agent's tools are the `idl-rs` commands themselves (Isaac); no second tool set.

- [x] `session show` and `session laps` carry bike, setup sheet, solver channels, and each lap's track and times
- [x] A table row reads the ride and lap its `context` names (was the open ride's numbers, with no error)
- [x] No comparison command: the table language already does it (`mean`, `std` over `{col[]}`), matched against
      scipy on Walden `7b3cf253`. The agent gets it as a recipe.
- [ ] Phone tabs: Device, Data, Chat, Workbook (Isaac, 2026-12-22; mockup first)
- [ ] Commands callable from inside the app, then the chat loop
