# C3 — IPC surface

**Status:** signed (lead) 2026-09-02 · **Date:** 2026-09-03 · **Owner:** lead

**Revisions:**
- 2026-12-05: §3.2 adds the `catalog_changed` event (every committed
  change to the live catalog, debounced); `save_session_metadata` re-indexes
  the session's catalog rows instead of leaving them to `rebuild_catalog`;
  §3.14 adds `suggest_venue(lat_deg, lon_deg, exclude_track_id)`.
- 2026-11-15: video overlay step 2 (spec-first) — §3.7.1 adds
  `open_readout`, `read_readout`, `close_readout` (prepared per-frame
  readouts); §4's principle reworded to "nothing on the interaction path
  waits on IPC". No existing command changes shape.
- 2026-09-05: wave-2 write amendment (lead ruling R59) — 17 commands added
  (Catalog: `save_session_metadata`, `delete_session`; Workbook: `read_workbook`,
  `create_workbook`, `fetch_host_channel`; Rasters and DSP: `fetch_fft`;
  Device: `connect_device`, `disconnect_device`, `device_status`,
  `device_control`, `pull_config`, `preview_channel_registry`; new §3.10 App
  group: `get_settings`, `set_settings`, `get_data_dir`, `set_data_dir`,
  `list_profiles`, `save_profile`, `delete_profile`); `eval_workbook` (§3.4)
  amended with a `lap_context` argument; new §2 cross-cutting kind
  `device_rejected`; one clarifying sentence added to §3.5's tile entry.
  Quarantine commands, `save_track`/`delete_track`, `rescan_track_visits`,
  `fetch_histogram` and `fetch_scatter_points` considered and deferred to
  wave 3 — see §6. Also (lead ruling R60): `import_file` (§3.3) now
  resolves with `ImportOutcome { session, warnings }` instead of a bare
  `SessionSummary`; new §2 kind `import_collision`.
- 2026-09-06: `rescan_tracks(session_id)` added to §3.2 (L2b Task 8, PLAN Q8)
  — the engine gap the wave-2 amendment's deferred `rescan_track_visits`
  named (§6) is now landed (`store::lap_index`, L2b Tasks 1–2), so this is
  the read-only "re-run visit/lap detection" half of that deferred item;
  `save_track`/`delete_track` (track *writes*) remain deferred to wave 3.
  New `not_found`/`io` rows in §2.
- 2026-09-06: L8x — `save_track`, `delete_track`, `list_quarantine`,
  `resolve_quarantine`, `verify_data_dir` added; §6's `TrackDetail` open
  question 10 closed and the four `unknown` fields typed; §6's quarantine
  and track-write deferrals struck.
- 2026-09-06: `list_math_builtins` added to §3.4 (lead-added L8w Task 12b,
  spec-during, lead ruling R64.2) — a thin catalog dump for the notebook
  editor's function reference to verify itself against at startup. No
  `unit_rule` field: R64.2 drops it (no source defines its vocabulary);
  `status` is `"implemented" | "not_implemented"` instead.
- 2026-09-06: L11 Task 1 (spec-first, lead ruling R88) — §3.9 gains
  `start_pairing()` and `unpair_peer(peer_id)`; `PeerStatus` gains
  `protocol_version`/`paired_at_ms`; a `peer_appeared` event is added;
  `sync_now`'s `phase` union is stated explicitly. New §2 rows: `sync`
  gains `start_pairing`/`unpair_peer`, `not_found` gains `unpair_peer`.
- 2026-09-07: L11 Task 10 review (lead ruling R102) — §3.9's `SyncResult`
  gains `sessions_updated`, `tracks_updated`, `profiles_updated`, matching
  the transport-internal `SyncRunResult` shape the client already returned;
  a sync run that only moved a session or a track was reporting "0 blobs,
  0 workbooks" under the old three-field shape. Task 12 applies this.
- 2026-09-07: L11 Task 13 (spec-during, lead ruling R105 item 1) — §3.9
  gains `set_sync_device_name(name)`. This device's own `peer_id`/`name`
  now persist in `identity.json` (`app_config_dir()`, beside `peers.json`,
  never under `<data>`), minted once on first read; a corrupt or unreadable
  `identity.json` is a typed `sync` error, never a silently re-minted id
  (which would orphan every existing pairing).
- 2026-09-07: S1 selection lane (ruling R117) — §3.4 gains
  `eval_workbook_v2(id, windows)` and `fetch_host_channel_v2(workbook_id,
  window, def_name, budget)`; §3.6 gains `fetch_fft_v2(window, channel,
  params, averaging)`. All three take C1 §6.1's `Window` (`{ session_id,
  span, colour }`) in place of a `session_id`/`lap`/`lap_context` pair.
  `eval_workbook`, `fetch_host_channel`, `fetch_fft`, `fetch_raster` and
  `fetch_raster_meta` were deprecated then and removed on 2026-11-13 (§5);
  `fetch_tile`, `cursor_readout` and the session-entity CRUD commands are
  unchanged.
- 2026-09-11: chart tier B lane (ruling R217, spec-first) — §3.5 gains
  `fetch_gps_trace_v2` (new `IDLG` v1 binary layout) and
  `fetch_gps_trace_meta`; §3.6 gains `fetch_raster_v2` and
  `fetch_raster_meta_v2`, deprecating the two `session_id` forms (removal in
  the next revision); §3.4's `IDLH` layout goes to **version 2**, adding
  `axis_kind: u16` in two of version 1's reserved bytes — the header length
  and every payload offset are unchanged, and no command signature moves.
  `list_math_builtins`' stated catalog size moves from 72 to 75 (69
  implemented, 6 not) for C2 §3.3's three new lap-row scalars.
- 2026-09-10: async-cmds lane (ruling R201, spec-during) — §1 gains the
  "nothing blocks the main thread" rule and every command that touches the
  filesystem beyond a stat or computes over a session is now
  `#[tauri::command(async)]`; §3.3's `scan_folder` no longer hashes, so
  `ScanEntry.already_imported` becomes `boolean | null` and is always `null`
  from this command. Neither is a wire-shape change for any other command.
- 2026-09-09: scipy-alignment lane (ledger R151 item 9, R157) — `WorkbookSource`
  (`read_workbook`) gains `pending_migrations: RenamedFunction[]`; `SaveResult`
  (`save_workbook`) gains `migrations: RenamedFunction[]`; `MathBuiltinDto`
  (`list_math_builtins`) gains `renamed_from: string[]` and the catalog's
  stated size moves from 69 (63 implemented, 6 not) to 72 (66 implemented, 6
  not). All three are additive — no existing field changes shape.

Consumes: design doc §4 (IPC, data path for a chart, the reactive DAG), §6
(interaction rules), §9 row C3, §10 (lanes); Task 5's M0 smoke commands
(`engine_version`, `smoke_tile` — both superseded here); `TransportError` /
`TransportErrorKind` (`rust/transport/src/error.rs`); core error enums under
`rust/core/src` (`ParseError`, `MathEvalErrorKind`, `ConfigErrorKind`,
`ExportError`, `FitExportError`); the existing tile decimation
(`rust/core/src/chart_decimation.rs`).

---

## 1. Conventions

**Naming.** Every command is a `snake_case` verb-first name registered in
`idl-rs-tauri`'s `handler()` (`rust/tauri/src/lib.rs`), e.g. `fetch_tile`,
`list_sessions`, `push_config`. Arguments are passed as named Tauri command
parameters (Rust `fn foo(a: A, b: B) -> ...`), not one wrapped object — this
is the pattern Task 5 already shipped (`engine_version()`, `smoke_tile(n:
u32)`) and this contract keeps it.

**Nothing blocks the main thread (ruling R201).** Tauri v2 runs a
non-`async` `#[tauri::command]` on the main thread, where its whole duration
is a frozen webview. Every command that touches the filesystem beyond a
`stat`, talks to a device or the network, or computes over a session is
therefore declared `#[tauri::command(async)]`; the body may stay synchronous,
since that attribute alone moves it to Tauri's thread pool. Only commands
that read managed state or return constants stay non-`async` — today
`engine_version`, `list_importers`, `list_math_builtins`,
`preview_channel_registry`, `ota_state` and `unwatch_workbook`. A long
command reports progress over a `Channel` (below) rather than making the
caller wait in silence.

**Transport per payload shape:**
- **Control and metadata** (small structs, lists, status) cross as JSON:
  Rust `Result<T, IpcError>` where `T: Serialize`; Tauri's default IPC
  serializes `Ok`/`Err` to the frontend, which sees a resolved or rejected
  `Promise`.
- **Heavy arrays** (tiles, rasters) cross as raw bytes via
  `tauri::ipc::Response`, never as a JSON array of numbers. The frontend
  receives an `ArrayBuffer` and views it with a typed array
  (`Float32Array`/`Uint8Array`) with no copy — the pattern proven in Task 5's
  `decodeTile`. Because a `Response`-returning command cannot also return a
  typed `Err`, every binary command validates its arguments and existence
  checks *before* choosing to return `Response`; on failure it must still
  reject with the JSON `IpcError` shape (Tauri supports `Result<Response,
  IpcError>` — the `Ok` arm is binary, the `Err` arm is JSON, exactly as
  `Result<T, E>` normally works. This is not a special case; it only reads
  like one because `T` happens to be `Response`.)
- **Progress and event streams** cross over `tauri::ipc::Channel<Progress>`
  (or another named payload type — `DeviceDiscovered`, `WorkbookEvent`, both
  §3). The frontend passes a `Channel` object as a command argument; the
  backend calls `channel.send(payload)` zero or more times before the
  command's own `Result` resolves once, at the end.

**Wire goldens (ruling R236).** Every binary format has a committed golden
fixture generated by the engine and decoded in the app's tests
(`app/src/ipc/golden/`, `core/src/wire_golden.rs`, `idl-rs docs wire`) — a
cross-language check that the Rust encoder and the TS decoder still agree on
every field, not just that each side's own unit tests still pass.

**`Progress` (defined once, referenced everywhere below):**
```ts
interface Progress {
  /** Units completed so far. Meaning is phase-specific: bytes for a file
   *  download, records for an import, cells for a workbook (re)evaluation. */
  done: number;   // u64 on the Rust side
  /** Units expected in total, or null when not known ahead of time (e.g. a
   *  BLE transfer whose size the device hasn't reported yet). Same unit as `done`. */
  total: number | null;   // u64 | None
  /** Short machine-readable phase name, e.g. "reading", "decoding", "indexing". Not localized. */
  phase: string;
}
```

**JSON field naming.** All JSON payload fields (requests, responses,
`IpcError`) are `snake_case`, matching the Rust struct field names verbatim —
no camelCase rename layer. This is the precedent `TransportError` already
set (`{"kind":"wifi","message":"timeout"}`, `rust/transport/src/error.rs`
tests); TS interfaces below use the same keys so there is nothing to
translate at the boundary.

**Frontend wrapper modules.** One TS module per command group under
`app/src/ipc/`: `engine.ts`, `catalog.ts`, `import.ts`, `workbook.ts`,
`tiles.ts`, `rasters.ts`, `cursor.ts`, `device.ts`, `sync.ts`. Each wraps
`invoke()` (and `Channel` construction where relevant) behind the typed
function signatures in §3. These modules are the *only* place in `app/src`
allowed to import `@tauri-apps/api/core` (CLAUDE.md's "the frontend never
imports anything that isn't `idl-rs-tauri` commands or bundled JS libraries"
— the wrapper is how that rule is enforced in one place).

---

## 2. Error shape

One JSON error crosses every command that can fail:

```ts
interface IpcError {
  /** Machine-readable failure class. Frontend code routes on this string,
   *  never on `message`. See the kind table below for the full vocabulary. */
  kind: string;
  /** Human-readable text. No stack traces (CLAUDE.md §5). */
  message: string;
  /** Optional structured detail, shape depends on `kind` (e.g. `{ "channel":
   *  "fork_travel" }` for `not_found` from a missing channel). Absent when
   *  there is nothing structured to add. */
  detail?: Record<string, unknown>;
}
```

Rust side: `IpcError { kind: IpcErrorKind, message: String, detail: Option<serde_json::Value> }`,
`#[derive(Serialize)]`, and `IpcErrorKind` is a `#[serde(rename_all =
"snake_case")]` enum whose variants are exactly the rows of the table below.
Every fallible command returns `Result<T, IpcError>`; there is no
`Err(String)` anywhere on the IPC boundary (CLAUDE.md §5).

**Folding rule.** Several core enums carry an `Io(...)` (or equivalent)
variant meaning "the filesystem read/write failed." These are folded into
one generic `io` kind rather than duplicated per source enum — the frontend
does not need to know *which* Rust module hit the I/O error, only that it
did. `ExportError::Json` (a serialization bug, not a user-actionable
condition) is folded into `internal` for the same reason. This is stated
once here rather than repeated per row.

**Kind vocabulary** — the union of every core error enum's non-folded
variants (`snake_case`) plus two fixed, unprefixed groups. The naming rule
is applied uniformly, not case-by-case:
- Every variant sourced from a **core error enum** is prefixed with that
  enum's domain (`parse_*` from `ParseError`, `math_*` from
  `MathEvalErrorKind`, `config_*` from `ConfigErrorKind`, `export_*` from
  `ExportError`/`FitExportError`) — always, including variants that do not
  currently collide with anything (`math_unknown_function`,
  `parse_invalid_magic_bytes`, …). A stable, predictable prefix per source
  means a *new* enum, or a new variant on an existing one, can never force
  a rename of an existing kind to avoid a collision — the alternative
  (prefix only where a collision exists today) would make the vocabulary's
  spelling depend on which enums happen to coexist at a given moment.
- The four **`TransportErrorKind`** values (`ble`, `wifi`, `config`,
  `sync`) are unprefixed by design: they are already domain-named nouns,
  and Task 2 shipped and tested their exact JSON spelling
  (`{"kind":"wifi",...}`) before this contract existed — prefixing them
  would break a committed contract for no benefit.
- The four **cross-cutting kinds** (`not_found`, `invalid_argument`, `io`,
  `internal`) are unprefixed by design: they are not sourced from any one
  enum, so there is no domain to prefix with.
- **`conflict`** — *added post-sign (2026-09-04, lead ruling R44).* A fifth
  cross-cutting kind, raised when an optimistic concurrency check fails:
  `store::atomic`'s `RenameConflict`, i.e. the file on disk is no longer the
  version the caller based its edit on. It is deliberately not folded into
  `invalid_argument`, which means "the caller made a programming error": a
  conflict is neither the caller's fault nor a bug, it is a recoverable
  condition the UI must present differently ("this file changed elsewhere —
  reload?" rather than an error toast). `detail` carries `{ expected, found }`.
- **`unsupported_platform`** — *added 2026-09-10, ruling R183.* A sixth
  cross-cutting kind: the command exists in the contract but this build
  has no implementation of it on the platform it is running on. First
  use: every BLE command on Android until the Kotlin BLE plugin lands
  (design D5, wave 3). It is not `internal` (nothing went wrong) and not
  `invalid_argument` (the caller did nothing wrong): the UI presents it
  by greying the feature out, never as a failure toast. `detail` carries
  `{ platform: "android" | "ios" | "linux" | "macos" | "windows" }`.
- **`resource_exhausted`** — *added 2026-09-10, ruling R203.* A seventh
  cross-cutting kind: the command was refused before allocating because the
  work would not fit the app's memory budget (a session too large to
  decode, a raster too large to render). Not `internal`: nothing failed, the
  app declined to try. `detail` carries `{ needed_bytes, budget_bytes, hint }`
  and the UI presents it as a toast with both numbers; the notebook keeps
  running. The app never aborts on allocation failure (CLAUDE.md §5).
  The estimate is a ceiling derived from `data.parquet`'s footer (row count
  × per-column width) or, for an import, from the source file's size; a
  25 % margin is added before it is compared with the budget, so a command
  is refused slightly early rather than aborting slightly late.
  `budget_bytes` is `min(2 GiB, 25 % of physical RAM)`, read once at
  startup — the same number the session cache evicts against, because a
  decode the cache could not hold is a decode the app should not attempt.
  Raised by: Import (`import_file`); Chart (`fetch_tile`); Cursor
  (`cursor_readout`); Raster (`fetch_raster`, `fetch_raster_meta`,
  `fetch_fft`, `fetch_fft_v2`); and every command that loads a whole
  session, including Workbook (`eval_workbook`, `save_workbook`).
- **`device_rejected`** — *added post-sign (2026-09-05, lead ruling R59,
  wave-2 write lane).* A sixth cross-cutting kind, raised when a device
  refuses a control transition (SPEC §7.2 `AckCode` non-success value)
  rather than the transport itself failing. Deliberately not folded into
  `config` (which means a config document was rejected or malformed on the
  wire) or `invalid_argument` (a caller programming error): a
  busy/precondition/write-not-permitted/not-implemented refusal is a
  recoverable condition the UI must present differently ("stop the
  recording first"). `detail` carries `{ ack: "busy" | "precondition" |
  "write_not_permitted" | "not_implemented" }`. Raised by: Device
  (`device_control`).

| `kind` | Source | Raised by (command group) |
|---|---|---|
| `ble` | `TransportErrorKind::Ble` | Device: `ble_scan`, `ble_connect`, `list_device_files`, `download_file`, `push_config` |
| `wifi` | `TransportErrorKind::Wifi` | Device: `list_device_files`, `download_file`, `push_config` |
| `config` | `TransportErrorKind::Config` | Device: `push_config` (device rejected or malformed the pushed config over the wire) |
| `sync` | `TransportErrorKind::Sync` | Sync: `sync_status`, `sync_now`, `pair_peer`, `start_pairing`, `unpair_peer`, `set_sync_device_name` |
| `parse_invalid_magic_bytes` | `ParseError::InvalidMagicBytes` | Import: `import_file` (`.idl0` source) |
| `parse_unsupported_schema_version` | `ParseError::UnsupportedSchemaVersion` | Import: `import_file` (`.idl0` source) |
| `parse_truncated_record` | `ParseError::TruncatedRecord` | Import: `import_file` (`.idl0` source, corrupt/incomplete file — recover what's readable per CLAUDE.md §5, surface as a warning in the returned `SessionSummary` rather than always rejecting; see open question 6.2) |
| `import_fit_malformed` | `ImporterError::FitMalformed` | Import: `import_file` (`.fit` source — CRC failure, no usable `record` messages, or `fitparser` rejected the stream) |
| `import_gpx_malformed_xml` | `ImporterError::GpxMalformedXml` | Import: `import_file` (`.gpx` source, not well-formed XML) |
| `import_gpx_no_trackpoints` | `ImporterError::GpxNoTrackpoints` | Import: `import_file` (`.gpx` source, no `<trkpt>` elements) |
| `import_gpx_missing_lat_lon` | `ImporterError::GpxMissingLatLon` | Import: `import_file` (`.gpx` source, a `<trkpt>` missing `lat`/`lon`) |
| `import_gpx_unparseable_lat_lon` | `ImporterError::GpxUnparseableLatLon` | Import: `import_file` (`.gpx` source, a `<trkpt>`'s `lat`/`lon` isn't a parseable number) |
| `import_csv_malformed` | `ImporterError::CsvMalformed` | Import: `import_file` (`.csv` source, missing/malformed header or no data rows) |
| `import_not_utf8` | `ImporterError::NotUtf8` | Import: `import_file` (`.gpx`/`.csv` source, bytes aren't valid UTF-8 — never raised for `.fit`, which is binary) |
| `import_collision` | `ImporterError::Collision` | Import: `import_file` (re-import of a different blob under an existing session id — see the R60 note below) |
| `workbook_missing_front_matter_id` | `WorkbookErrorKind::MissingFrontMatterId` | Workbook: `open_workbook`, `eval_workbook` (fatal — no `WorkbookDoc` is constructable without a valid `id`, C2 §3.5.A) |
| `workbook_unsupported_version` | `WorkbookErrorKind::UnsupportedWorkbookVersion` | Workbook: `open_workbook`, `eval_workbook` (fatal — explicit `version` ≠ `3`, C2 §1) |
| `workbook_invalid_front_matter` | `WorkbookErrorKind::InvalidFrontMatter` | Workbook: `open_workbook`, `eval_workbook` (fatal — the front-matter block is not valid YAML, C2 §3.5.A) |
| `workbook_invalid_cell_id` | `WorkbookErrorKind::InvalidCellId` | Workbook: `open_workbook`, `eval_workbook` (fatal — a fence's `id=` value doesn't match `hex8`, C2 §2.2/§3.5.A) |
| `workbook_invalid_table_json` | `WorkbookErrorKind::InvalidTableJson` | Workbook: `eval_workbook` — surfaced **per cell** in `CellOutput.error`, not as the command's own rejection (same per-cell rule as `math_*` above, C2 §3.5.A) |
| `workbook_duplicate_set_member` | `WorkbookErrorKind::DuplicateSetMember` | Workbook: `eval_session_set` — a session listed twice in the front-matter `sessions` set (C2 §1). *Added 2026-10-28.* |
| `workbook_invalid_session_set` | `WorkbookErrorKind::InvalidSessionSet` | Workbook: `eval_session_set` — a malformed `sessions` key (C2 §1). *Added 2026-10-28.* |
| `workbook_duplicate_cell_id`, `workbook_duplicate_definition`, `workbook_duplicate_constant`, `workbook_invalid_identifier`, `workbook_reserved_name` | `WorkbookErrorKind::{DuplicateCellId, DuplicateDefinition, DuplicateConstant, InvalidIdentifier, ReservedName}` | Workbook: `eval_workbook` — **per cell only**, in `CellOutput.errors`; never a command rejection (C2 §3.5.A, R7/R22) |
| `math_parse` | `MathEvalErrorKind::Parse` | Workbook: `eval_workbook` — surfaced **per cell** in `CellOutput.error`, not as the command's own rejection (CLAUDE.md §5: "missing math channel reference → inline validation error, don't block other channels") |
| `math_unknown_function` | `MathEvalErrorKind::UnknownFunction` | Workbook: `eval_workbook` (per cell) |
| `math_unknown_channel` | `MathEvalErrorKind::UnknownChannel` | Workbook: `eval_workbook` (per cell) |
| `math_arg_count` | `MathEvalErrorKind::ArgCount` | Workbook: `eval_workbook` (per cell) |
| `math_type` | `MathEvalErrorKind::Type` | Workbook: `eval_workbook` (per cell) |
| `math_division_by_zero` | `MathEvalErrorKind::DivisionByZero` | Workbook: `eval_workbook` (per cell) |
| `math_no_lap_context` | `MathEvalErrorKind::NoLapContext` | Workbook: `eval_workbook` (per cell) |
| `math_not_implemented` | `MathEvalErrorKind::NotImplemented` | Workbook: `eval_workbook` (per cell) |
| `math_runtime` | `MathEvalErrorKind::Runtime` | Workbook: `eval_workbook` (per cell) |
| `config_parse` | `ConfigErrorKind::Parse` | Device: `push_config` (local validation of the config JSON before transmission) |
| `config_unsupported_version` | `ConfigErrorKind::UnsupportedVersion` | Device: `push_config` |
| `export_unknown_channel` | `ExportError::UnknownChannel` | none in C3 v1 — see open question 6.1 |
| `export_no_gps_data` | `FitExportError::NoGpsData` | none in C3 v1 — see open question 6.1 |
| `not_found` | cross-cutting | Catalog: `get_session`, `list_laps`, `rescan_tracks`, `save_track` (a string `track_id` naming no existing track), `delete_track`, `resolve_quarantine` (unknown `entry_id`); Workbook: `open_workbook`, `eval_workbook`, `save_workbook`, `watch_workbook`; Tiles: `fetch_tile`; Rasters: `fetch_raster`; Cursor: `cursor_readout`; Device: `download_file`; Sync: `sync_now`, `pair_peer`, `unpair_peer` (unknown `peer_id`); Import: `import_file` (source path missing) |
| `invalid_argument` | cross-cutting | Import: `import_file` (unknown `importer_id`); Workbook: `save_workbook` (malformed markdown/front matter); Tiles: `fetch_tile` (`tier` outside the engine's configured tier set); Rasters: `fetch_raster` (bad `width`/`height`/`kind`); Cursor: `cursor_readout` (unknown channel in the list); Sync: `pair_peer` (malformed code), `set_sync_device_name` (blank/whitespace-only name); Catalog: `save_track` (failed draft validation — empty name, non-finite/out-of-range gate coordinate, empty sector/neutral-zone name, or a zero-length gate), `resolve_quarantine` (`"restore"` whose `original_path` is occupied, or an `action` that is neither `"restore"` nor `"discard"`) |
| `io` | cross-cutting (also folds `ParseError::Io`, `ConfigErrorKind::Io`, `ExportError::Io`, `FitExportError::Io`, `LapIndexErrorKind::Io`) | any command that touches the filesystem: Catalog (`list_sessions`, `get_session`, `list_laps`, `rebuild_catalog`, `list_workbooks`, `list_tracks`, `get_track`, `rescan_tracks`, `save_track`, `delete_track`, `list_quarantine`, `resolve_quarantine`), Import: `import_file`, Workbook (`open_workbook`, `save_workbook`, `watch_workbook`), Tiles: `fetch_tile`, Rasters: `fetch_raster`, Device: `download_file`, Sync: `sync_status`, App: `verify_data_dir` |
| `internal` | cross-cutting (also folds `ExportError::Json`, `LapIndexErrorKind::Track` — currently unreached, see the variant's own doc comment) | any command — unexpected/programmer-error conditions that are not the caller's fault |
| `device_rejected` | cross-cutting | Device: `device_control` (a refused control transition — see the R59 note above) |

**Added post-sign (2026-09-03, lead ruling R7, wave-1 L2).** The seven
`import_*` rows above are new: `ImporterError` (`rust/core/src/import/error.rs`,
L2) is a new core error enum for the FIT/GPX/CSV importers, prefixed
`import_*` per this section's own naming rule — matching the `import_file`
command group's name (§3.3), distinct from `parse_*` (`ParseError`,
`.idl0`-only, unchanged). §2's original table had no rows for these variants
because L2 hadn't been drafted when C3 was signed.

**Added post-sign (2026-09-05, lead ruling R60).** `import_collision`
(`ImporterError::Collision`) is a new `import_*` row: a re-import of a
different blob under a session id the catalog already holds. It is kept
distinct from the cross-cutting `conflict` kind rather than folded into it —
the same precedent ruling R44 set for `conflict` itself — because a blob
collision on import is a different recoverable condition than an
optimistic-concurrency failure on a file write, and folding the two would
make `conflict` mean two unrelated things the UI cannot tell apart without
reading `message` (§2 forbids that).

**Added post-sign (2026-09-04, lead ruling R21, wave-1 L3).** The five
`workbook_*` rows above are new: `WorkbookErrorKind`
(`rust/core/src/workbook/v3/error.rs`, C2 §3.5.A) is workbook v3's
parse-time/structural error enum, prefixed `workbook_*` per this section's
own naming rule — matching the `open_workbook`/`eval_workbook` command
names, distinct from `math_*` (`MathEvalErrorKind`, evaluation-time,
unchanged). Only these five of C2 §3.5.A's ten structural kinds get a row
here: `MissingFrontMatterId`, `UnsupportedWorkbookVersion`,
`InvalidFrontMatter` and `InvalidCellId` are document-fatal (no
`WorkbookDoc` at all); `InvalidTableJson` is per-cell but new this batch.
The other five (`DuplicateCellId`, `DuplicateDefinition`,
`DuplicateConstant`, `InvalidIdentifier`, `ReservedName`) have
`IpcErrorKind` variants too (one row above) so a per-cell
`CellOutput.errors` entry is always a real serializable kind; they are
never a command-level rejection (R22).

`VideoErrorKind` (`rust/core/src/video/mod.rs`) is **excluded** from this
vocabulary: `core/src/video/` and `core/src/overlay/` are deleted on the
idl1 line (design doc D9, M0 Task 2 Step 4) and no command in §3 exposes
video/overlay functionality. If reels return (D9's "later"), that work adds
its own command group and its own contract revision (§5); it does not
resurrect this kind silently.

---

## 3. Commands

### 3.1 Engine

**`engine_version()`**
Args: none. Return: `string` — `idl_rs::VERSION`. Never fails (no `Result`).
Implemented: M0 Task 5 (already shipped; unchanged by this contract).

### 3.2 Catalog (L1)

**`list_sessions()`**
Args: none.
Return: `SessionSummary[]` — mirrors the catalog `sessions` table (C4 §5)
column for column; nullable columns are `T | null`. Two fields the previous
draft carried (`duration_s`, `channel_count`) had no catalog column to
source them from and are dropped here — see §6 item 3's resolution note.
```ts
interface SessionSummary {
  session_id: string;
  blob_sha256: string;             // hex-encoded, lowercase, 64 chars (C4 §5 sessions.blob_sha256)
  source_format: "idl0" | "fit" | "gpx" | "csv";   // file-level: which importer produced this
                                                     // session — C1 §2 `Session.source_format`,
                                                     // C4 §5 sessions.source_format (post-sign
                                                     // rename from `source_kind`, which C1 reserves
                                                     // for the channel-level field — see `ChannelSummary`)
  device_id: string | null;        // null for FIT/GPX/CSV sources (no device) — C1 §2
  config_checksum: string | null;  // null for FIT/GPX/CSV sources — C1 §2
  importer_version: string;        // SemVer 2.0.0, e.g. "0.1.0" (C1 §4.3)
  seam_correction_version: string; // e.g. "v1", §3.3's algorithm version (C1 §4.3)
  engine_version: string;          // SemVer 2.0.0, `idl-rs` core `CARGO_PKG_VERSION` (C1 §4.3)
  timestamp_utc_ms: number;        // i64, session start, Unix epoch milliseconds; 0 = unknown (C1 §3.1)
  created_at_ms: number;           // i64, catalog row insert time (import time)
  rider: string;                   // "" = not set (C4 §5 sessions.rider default)
  bike: string;
  venue_name: string;
  event_name: string;
  event_session: string;
  short_comment: string;
  tag: string;
  lap_count: number | null;        // u32 | null — null until laps are indexed for this session;
                                    // counts the same rows `list_laps` returns (round 2)
  duration_ms: number | null;      // i64 milliseconds | null — RENAMED from `duration_s` (was f64
                                    // seconds); the catalog column is nullable integer milliseconds
}
```
Errors: `io`, `internal`.

**`get_session(session_id: string)`**
Return: `SessionDetail` — C1 `Session` metadata (§2) plus `session.json`
content (§6). This does **not** extend `SessionSummary`: the catalog row is
a fast, possibly-stale cache of a subset of these same values (C4 §5,
"nothing reads the catalog for truth" — `get_session` reads the canonical
files directly, not the catalog). `importer_version`/`seam_correction_version`/
`engine_version` are catalog facts about `data.parquet` (C1 §4.3), not part of
`Session` or `session.json` — they live on `SessionSummary` only; `get_session`
reads canonical files, not file metadata, so `SessionDetail` does not carry them.
```ts
interface SessionDetail {
  // --- C1 §2 `Session` ---
  session_id: string;
  device_id: string | null;        // null for FIT/GPX/CSV sources — C1 §2
  timestamp_utc_ms: number;        // i64, session start, Unix epoch ms; 0 = unknown — C1 §3.1
  config_checksum: string | null;  // null for FIT/GPX/CSV sources — C1 §2
  source_format: "idl0" | "fit" | "gpx" | "csv";   // C1 `SourceFormat`, lowercase — C1 §2/§4.3;
                                                     // file-level, same field as `SessionSummary.source_format`
  blob_sha256: string;             // hex-encoded, lowercase, 64 chars — C1 §2
  channels: ChannelSummary[];

  // --- session.json (C1 §6) — SessionMetadata carry-forward ---
  rider: string;                   // "" = not set, no null representation (C1 §6)
  bike: string;
  bike_comment: string;
  venue_name: string;
  event_name: string;
  event_session: string;
  short_comment: string;
  long_comment: string;
  tag: string;
  bike_profile_snapshot: Record<string, unknown> | null;   // verbatim BikeProfile.config at
                                                              // recording time (C1 §6)

  // --- session.json (C1 §6) — laps, track visits, lap flags ---
  laps: LapDetail[];                     // session.json's own laps[] — see `LapDetail` below;
                                          // NOT `LapSummary` (that is the catalog's cached shape,
                                          // returned only by `list_laps` — round 2 correction)
  track_visits: TrackVisitSummary[];
  reference_lap_number: number | null;   // null/omitted = "use fastest lap" (C1 §6)
  ignored_lap_numbers: number[];         // sorted ascending (C1 §6)
  main_lap_number: number | null;
  overlay_lap_key: { session_id: string; lap_number: number } | null;
  starred_lap_number: number | null;
  track_visits_library_hash: string | null;   // opaque, do not parse (C1 §6) — NEW (round 2)
}
/** Mirrors C1 §6 `session.json`'s `laps[]` object field for field — the
 *  file-native lap shape, distinct from `LapSummary`'s catalog shape. */
interface LapDetail {
  lap_number: number;              // int, 1-based (C1 §6 laps[].lap_number)
  kind: "normal" | "out" | "in";   // C1 §6 laps[].kind (2026-11-13); always present here, "normal"
                                    // when session.json omits it. Out/in laps: listed, never "fastest"
  start_timestamp_ms: number;      // i64, UTC ms
  end_timestamp_ms: number;        // i64, UTC ms
  raw_elapsed_ms: number;          // i64, ms — end_timestamp_ms - start_timestamp_ms
  lap_time_ms: number;             // i64, ms — raw_elapsed_ms minus neutral-zone time
  start_time_secs: number;         // f64, seconds, recording-time (t=0-anchored)
  end_time_secs: number;           // f64, seconds
  sectors: LapSector[];              // present when sector_gates is non-empty — pinned (§6 item 11,
                                      // closed): the landed session_json::SectorJson shape, not
                                      // IDL0_SPEC §15.2's illustrative sector_name/sector_time_ms
  neutral_zone_visits: LapNeutralZoneVisit[];   // pinned (§6 item 11, closed)
}
/** `LapDetail.sectors` element — C1 §6 `laps[].sectors[]` (§6 item 11). */
interface LapSector {
  name: string;
  start_ms: number;                // i64, UTC ms
  end_ms: number;                  // i64, UTC ms
  start_time_secs: number;         // f64, seconds, recording-time (t=0-anchored)
  end_time_secs: number;           // f64, seconds
}
/** `LapDetail.neutral_zone_visits` element — C1 §6 `laps[].neutral_zone_visits[]`
 *  (§6 item 11). */
interface LapNeutralZoneVisit {
  name: string;
  enter_ms: number;                // i64, UTC ms
  exit_ms: number;                 // i64, UTC ms
}
interface TrackVisitSummary {
  visit_id: string;                // UUID (C1 §6 track_visits[].visit_id)
  track_id: string;                // UUID
  start_timestamp_ms: number;      // i64, UTC ms
  end_timestamp_ms: number;        // i64, UTC ms, always >= start_timestamp_ms
  laps: LapDetail[];                // C1 §6 track_visits[].laps, "same shape as top-level laps,
                                     // omitted when empty" — NEW (round 2); `[]` when C1's
                                     // session.json omits the key
}
interface ChannelSummary {
  channel_id: string;
  nominal_rate_hz: number;         // f64, metadata only — never used to synthesize time (C1 §3.5)
  unit: string;                    // C1 §4.1's per-channel unit
  source_kind: string;             // channel-level: which sensor this channel came from — C1 §4.2
                                    // token, e.g. "imu0", "gps", "fit", "gpx" — NEW. Distinct from
                                    // the file-level `source_format` (`SessionSummary`/`SessionDetail`)
  channel_kind: "fixed-rate" | "event";   // C1 §4.2; "event" iff nominal_rate_hz == 0.0 — NEW
  sample_count: number;            // u64
}
```
`channels` lists the recorded channels in file order, then the engine's base
channels a workbook can also reference: `Time` (unit `s`), and `Distance`
(unit `m`) when the session has a fixed-rate `GPS_SpeedKmh`. Those two carry
`source_kind: "synthesized"` and the rate and sample count of the channel
`Time` is built on. Core decides them from the file's metadata by the same
rule the engine builds them by (`session::synthesis::plan_base_channels`), so
nothing is decoded. A name the file records itself is not listed twice.
Amended 2026-11-05: before this, `Time` was missing and the notebook blocked
every cell that read `[Time]`.
Errors: `not_found`, `io`, `internal`.

**`list_laps(session_id: string)`** — NEW (round 2). Catalog-backed (lane
L1): mirrors C4 §5's `laps` + `lap_summary` tables, column for column, per
`SessionDetail.laps`/`LapDetail` above being sourced from `session.json`
instead. `SessionSummary.lap_count` counts the same rows this command
returns.
Return: `LapSummary[]`
```ts
interface LapSummary {
  lap_number: number;              // i32, 1-based — RENAMED from `lap_index` (was u32, 0-based);
                                    // matches C1 §6 session.json laps[].lap_number and C4 §5 laps.lap_number
  lap_time_ms: number;             // i64 ms (C4 §5 laps.lap_time_ms)
  track_id: string | null;         // C4 §5 laps.track_id — null if this lap isn't attributed to a track
  channel_stats: LapChannelStat[]; // C4 §5 lap_summary rows for this (session, lap) — NEW; replaces
                                    // the previous draft's `start_t_us`/`end_t_us`/`distance_m`, none
                                    // of which the catalog stores (see §6 item 3's resolution note)
}
interface LapChannelStat {
  channel_id: string;              // materialised channel name (C4 §5 lap_summary.channel_id)
  derived_hash: string;            // 64-hex — which derived/<hash>.parquet this was computed from
  min_value: number;
  max_value: number;
  mean_value: number;
}
```
Errors: `not_found`, `io`, `internal`.

**`rebuild_catalog()`**
Args: none.
Return:
```ts
interface RebuildReport {
  sessions_indexed: number;   // u32
  workbooks_indexed: number;  // u32
  tracks_indexed: number;     // u32
  duration_ms: number;        // u64, wall-clock time the rebuild took
}
```
Errors: `io`, `internal`.

*Amended 2026-09-11 (ruling R219).* Step 1 of the scan is now incremental
(C4 §5), so this command no longer re-hashes the whole blob store. No UI
route calls it any more: a rebuild the user can see is
`start_rebuild_job`/`rebuild_status` (§3.2 below), which nothing waits on.

**`list_workbooks()`**
Args: none.
Return: `WorkbookSummary[]` — mirrors the catalog `workbooks` table (C4 §5)
column for column.
Before reading, the command brings the `workbooks` rows up to date with the
`workbooks/` folder (idl-library `refresh_workbooks`, 2026-12-20): new or changed
files (by mtime and size) are indexed and rows whose file is gone are removed,
so a workbook written outside the app lists without a rebuild. A failed refresh
still returns what the catalog has.
```ts
interface WorkbookSummary {
  workbook_id: string;    // stable id from front matter (C2) — RENAMED from `id`
  file_name: string;       // RENAMED from `path`. C4 §5 workbooks.file_name: the bare,
                            // filesystem-sanitised display name used as `workbooks/<file_name>.idl1wb`
                            // (C4 §2) — not a path relative to `workbooks/` as the previous draft said
  name: string;             // display name from front matter (C2)
  updated_at_ms: number;    // i64, file mtime — RENAMED from `updated_utc_ms`
  size_bytes: number;       // u64 — NEW (C4 §5 workbooks.size_bytes)
}
```
Errors: `io`, `internal`.

**`list_tracks()`**
Args: none.
Return: `TrackSummary[]` — the catalog `tracks` table's (C4 §5) scalar
columns only, excluding `full_json` (§6 item 7: a list command does not
ship the full per-track artifact on every row; `get_track` below returns
it). `length_m` (the previous draft's only field beyond `track_id`/`name`)
is **dropped**: no Track field (IDL0_SPEC §16.2) or catalog column stores a
track length, so it had no source to reconcile against — see §6 item 3's
resolution note.
```ts
interface TrackSummary {
  track_id: string;
  name: string;
  venue_name: string;    // NEW (C4 §5 tracks.venue_name)
  created_at_ms: number; // i64 — NEW
  updated_at_ms: number; // i64 — NEW
}
```
Errors: `io`, `internal`.

**`get_track(track_id: string)`**
Return: `TrackDetail` — the full `.idl0t` artifact content, the engine's
`track_artifact::model::Track` (`idl-rs` core) serialised. Never on a hot
path (§4) — called on explicit track-detail open, settle-bound like
`get_session`. **REVISED (2026-09-06, L8x, ruling R86)** — §6 open question
10's four `unknown`/`unknown[]` fields are now typed; see `TrackDetail`
below `rescan_tracks`, shared with `save_track`/`delete_track`.
Errors: `not_found`, `io`, `internal`.

**`save_session_metadata(session_id: string, metadata: SessionMetadataPatch)`**
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane).* Satisfies
wave-2 need L7-1.

```ts
/** The nine editable `session.json` fields (C1 §6). "" is the only
 *  not-set representation — C1 §6 defines no null for these. Whole-block
 *  replace, not a sparse patch: every field is required, so a concurrent
 *  editor cannot half-apply one. */
interface SessionMetadataPatch {
  rider: string; bike: string; bike_comment: string;
  venue_name: string; event_name: string; event_session: string;
  short_comment: string; long_comment: string; tag: string;
}
```
Return: `SessionDetail` (above).

Reads `session.json`, replaces exactly those nine fields, leaves every other
key (`laps`, `track_visits`, the lap-flag fields, `bike_profile_snapshot`,
`schema_version`) untouched, writes through
`store::session_json::write_session_json` (C4 §4 atomic write), then re-reads
and returns `catalog_read::get_session`'s `SessionDetail` so the pane redraws
from canonical truth rather than from what it hoped it wrote. Unknown keys in
`metadata` are ignored, not rejected. The session's catalog rows are then
re-indexed from the written file (2026-12-05; before, `rebuild_catalog` had
to reconcile them), so lists and filters show the saved values; a re-index
failure is logged and does not fail the save, which already succeeded.

The command computes the optimistic-concurrency check internally (read,
hash, write) rather than taking a `based_on_hash` argument — last-write-wins
inside the command, no `conflict` kind raised (ruling R59 Q1(a); revisit
when L11 LAN sync makes concurrent edits real).

Errors: `not_found` (unknown `session_id`), `invalid_argument` (a field that
is not a string), `io`, `internal`.

**`delete_session(session_id: string, delete_blob: boolean)`**
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane).* Satisfies
wave-2 need L7-3.

Return: `void`.

Removes `<data>/sessions/<session_id>/` recursively and the catalog rows for
that session. `delete_blob: true` additionally removes the blob at
`blobs/sha256/<2>/<62>` named by the session's `blob_sha256`; `false` keeps
it (idl0's "Forget session"). A blob still referenced by another session is
never removed even when `delete_blob: true` — blobs are content-addressed
and shared by construction (C4 §3).

Errors: `not_found` (unknown `session_id`), `io`, `internal`.

**`rescan_tracks(session_id: string)`**
*Added post-sign (2026-09-06, L2b Task 8, PLAN Q8).* The read-only half of
the wave-2 amendment's deferred `rescan_track_visits` (§6) — at the time
this command landed, track *write* commands (`save_track`/`delete_track`)
were still deferred to wave 3, but rescan only reads the existing track
library, so it landed with lap indexing itself (`store::lap_index`, L2b
Tasks 1–2) rather than waiting on that. **`save_track`/`delete_track` have
since landed too (2026-09-06, L8x, below)** — this command remains the
UI's own trigger; neither write command calls it (see below).

```ts
interface RescanReport {
  session_id: string;
  visits_indexed: number;
  laps_indexed: number;
  /** Lap-flag fields cleared because their lap number no longer exists
   *  after renumbering (PLAN Q3): any of "main_lap_number",
   *  "reference_lap_number", "starred_lap_number", "ignored_lap_numbers".
   *  `overlay_lap_key` is never in this list — it names a lap in *another*
   *  session, which this session's own renumbering cannot invalidate. The
   *  UI warns the rider a starred/ignored lap was dropped. */
  flags_cleared: string[];
  warnings: string[];
  elapsed_ms: number;
}
```
Return: `RescanReport`.

Is IDL0_SPEC §17.4's "Rescan Tracks": re-runs visit and lap detection for
one session against the *current* track library
(`idl_rs::store::lap_index::reindex_laps`, which always recomputes rather
than trusting the cache stamp — the point of an explicit rescan is
confirming a newly-added or newly-edited track took effect) and rewrites
`session.json`'s `laps`/`track_visits`/stamp fields. When `catalog.sqlite`
already exists, also re-indexes that session's catalog rows
(`store::catalog::index_session`), matching `import_file`'s own incremental-
catalog rule (C4 §5); a bare data root that has never had `rebuild_catalog`
run is left catalog-less, same as import. A catalog-indexing failure is
folded into `warnings` rather than failing the call — the lap rescan itself
already succeeded, and `rebuild_catalog` remains the recovery path.

This is the only C3 command that writes `session.json` outside the
workbook/metadata paths (`save_session_metadata`, workbook cell edits); it
is a *read* of the track library, not a track edit, so it never conflicted
with the (now-landed, see `save_track`/`delete_track` below) track-write
commands.

Errors: `not_found` (unknown `session_id`), `io`, `internal` (see §2's
`LapIndexErrorKind::Track` note — currently unreached).

**`save_track(track: TrackDraft) -> SaveTrackResult`** /
**`delete_track(track_id: string) -> DeleteTrackReport`**
*Added post-sign (2026-09-06, L8x, ruling R86).* Close the track-write half
of the wave-2 amendment's deferral (§6's "Wave-2 amendment (R59)" block):
`open_workbook`/§6 item 10's blocker — `track_artifact::model::Track` had
no fixed serde shape — is closed by the types below, which pin
`TrackDetail`'s four previously-`unknown` fields.

```ts
/** Decimal degrees. The `.idl0t` file stores degrees x1e7 (SPEC §17b.1);
 *  that scaling is a wire detail of the file, never of the IPC surface —
 *  core's `laps::model::Gate` is already decimal degrees (R27). */
interface Gate { lat1: number; lon1: number; lat2: number; lon2: number; }
interface SectorGate { name: string; gate: Gate; }
interface NeutralZone { name: string; enter: Gate; exit: Gate; }
interface GpsFix { timestamp_ms: number; lat: number; lon: number; }
/** A circuit's `out_lap_gate` (pit exit) and `in_lap_gate` (pit entry),
 *  2026-11-13: optional gates, `null` = none. Always present in a
 *  `TrackDetail`; `save_track` also accepts them absent (read as `null`). */
type LapTiming =
  | { kind: "circuit"; start_finish: Gate; out_lap_gate: Gate | null; in_lap_gate: Gate | null }
  | { kind: "point_to_point"; start: Gate; finish: Gate };

/** REVISED — the four fields §6 item 10 left `unknown` are now typed. */
interface TrackDetail {
  track_id: string; name: string; venue_name: string;
  created_at_ms: number; updated_at_ms: number;
  lap_timing: LapTiming | null;
  neutral_zones: NeutralZone[]; sector_gates: SectorGate[];
  reference_polyline: GpsFix[];
}

/** `save_track(track)` is one command for create and edit. `track_id: null`
 *  creates (the command mints a UUID v4 and both timestamps); a string
 *  edits, preserving `created_at_ms` and bumping `updated_at_ms` to now. */
interface TrackDraft {
  track_id: string | null; name: string; venue_name: string;
  lap_timing: LapTiming | null;
  neutral_zones: NeutralZone[]; sector_gates: SectorGate[];
  reference_polyline: GpsFix[];
}
interface SaveTrackResult {
  track: TrackDetail;
  /** Sessions whose `track_visits_library_hash` no longer matches the
   *  library. The UI offers "Rescan N sessions" over `rescan_tracks`. */
  stale_session_ids: string[];
  warnings: string[];
}
interface DeleteTrackReport {
  track_id: string; stale_session_ids: string[]; warnings: string[];
}
```

`save_track` validates the draft (non-empty trimmed `name`; every gate
coordinate finite and within ±90/±180 decimal degrees; no empty sector or
neutral-zone name; a `Circuit`/`PointToPoint` gate whose two endpoints are
identical, since a zero-length gate can never be crossed) before writing —
a failure is `invalid_argument`, never a partial write. A valid draft
writes through the already-landed `write_track` (`tmp/<uuid>` → fsync →
rename, C4 §4's atomic-write primitive); no new atomicity primitive is
added. After the file lands, the command upserts the one `tracks` catalog
row **only when `catalog.sqlite` already exists** — the same
`import_file`/`rescan_tracks` rule (a data root that has never had
`rebuild_catalog` run stays catalog-less). A catalog-upsert failure is
folded into `warnings`, never fails the write. Neither `save_track` nor
`delete_track` calls `rescan_tracks`: a track edit stales every visiting
session's `track_visits_library_hash` stamp, and both commands instead
return `stale_session_ids` — the sessions whose stamp no longer matches —
for the UI to offer "Rescan N sessions" over the existing `rescan_tracks`
per id, keeping a name/venue edit bounded regardless of library size.
`delete_track` removes the `tracks` catalog row; `laps.track_id` is already
`REFERENCES tracks(track_id) ON DELETE SET NULL` (C4 §5), so lap rows
survive unattributed and `session.json` is not rewritten. Duplicate sector
or neutral-zone names are allowed (display labels, not keys, matching
idl0's own behaviour); only an empty name is an error. There is no
`conflict` kind on `save_track`: like `save_session_metadata` above, this
is last-write-wins.

Errors (`save_track`): `invalid_argument` (failed validation, above),
`not_found` (a string `track_id` naming no existing track), `io`,
`internal`.
Errors (`delete_track`): `not_found` (unknown `track_id`), `io`, `internal`.

**`list_quarantine() -> QuarantineEntry[]`** /
**`resolve_quarantine(entry_id: string, action: "restore" | "discard") -> void`**
*Added post-sign (2026-09-06, L8x, ruling R86 Q1/Q2).* Close the
quarantine deferral (§6's "Wave-2 amendment (R59)" block, ruling R59 Q2(a)):
the empty-command objection that deferral raised is resolved by
`verify_data_dir` (§3.10) landing in the same lane as the C4 §7 repair
producer that files entries here, so the pair is never permanently empty in
a signed contract.

```ts
interface QuarantineEntry {
  entry_id: string;            // the uuid in the filename
  path: string;                // absolute, under <data>/tmp/quarantine/
  original_path: string;       // where it was pulled from, "" if unknown
  reason: string;              // C4 §7 finding text
  quarantined_at_ms: number;   // i64
}
```

A quarantined entry is a file already inside `<data>` whose bytes failed
their own content-address check (C4 §7 findings #1/#5) and was moved,
never deleted, to `tmp/quarantine/<uuid>-<original-name>` by
`verify_data_dir(repair: true)` — the sole caller (C4 §7). `list_quarantine`
reads the C4 §2 sidecar (`tmp/quarantine/<uuid>.json`) next to each payload
for `original_path`/`reason`/`quarantined_at_ms`; a payload with no sidecar
is still listed with `reason: "unknown (no sidecar)"`, and an orphaned
sidecar with no payload is skipped. `resolve_quarantine` renamed the
stub's `"retry"` action to **`"restore"`** (ruling R86 Q2): these are
corrupt bytes already inside the store, not a rejected import, so there is
nothing to re-run. `"restore"` moves the payload back to `original_path`
when that path is free — occupied is `invalid_argument` — and `"discard"`
deletes the payload outright; both then delete the sidecar. Nothing under
`tmp/` is ever read as truth (C4 §2), so a resolve never touches the
catalog.

Errors (`list_quarantine`): `io`, `internal`.
Errors (`resolve_quarantine`): `not_found` (unknown `entry_id`),
`invalid_argument` (`"restore"` whose `original_path` is occupied, or an
`action` that is neither `"restore"` nor `"discard"`), `io`, `internal`.

**`start_index_job() -> boolean`** /
**`index_status() -> IndexStatus`** /
**`cancel_index_job() -> boolean`** (removed 2026-11-13: nothing called it) and the **`index_progress`** event.
*Added post-sign (2026-09-11, rulings R207/R208 item 1).*

```ts
type IndexPhase = "tracks" | "laps";

interface IndexProgressEvent {   // the `index_progress` event payload
  done: number;                  // sessions finished before this one
  total: number;                 // sessions this run is working through
  current_session_id: string;    // "" on the terminal observation
  phase: IndexPhase;
}

interface IndexRunSummary {
  indexed: number;
  skipped_up_to_date: number;
  failed: number;
  cancelled: boolean;
}

interface IndexStatus {
  running: boolean;
  done: number;
  total: number;
  current_session_id: string | null;   // null when idle
  phase: IndexPhase | null;            // null when idle
  last_run: IndexRunSummary | null;    // null before the first run
  last_error: IpcError | null;         // null when the last run started
}
```

Library-wide lap/track indexing — detecting every session's track visits
and laps and refreshing its `laps`/`lap_summary` rows — is a **background
job**, never something a command that opens a workbook or a session waits
on (ruling R207 item 1). Opening one session needs only that session's
index: `list_laps` indexes that one session first when its stamps are
stale, which is a `session.json` read in the common case.

`start_index_job` starts the job and returns immediately: `true` when it
started, `false` when a run was already in flight (a second call is a no-op,
not an error). It **never rejects** — the job outlives the call, so a
failure it hits later has no promise left to reject. The app calls it on
launch; `rebuild_catalog` calls it
itself after a successful rebuild, since a freshly rebuilt catalog has no
laps to copy until the job has run. The job runs on a pool of
`physical cores − 1` workers, each reserving its decode's bytes against the
same process-wide budget every other command's decode reserves against
(ruling R211.2), so N workers can never exceed one ceiling; a worker
**waits** for memory rather than failing.

Progress arrives as `index_progress` as each session enters each phase —
`"tracks"` (detect visits and laps, write `session.json`) then `"laps"`
(write that session's catalog rows). `done` counts sessions *finished*, so
`done + 1` is the one being worked on. A terminal observation with
`done === total` and an empty `current_session_id` marks the run over.
`index_status()` reports the same state on demand, so a UI mounting
mid-run sees the run already in progress.

Each session commits its own work as it finishes (C4 §5), so
`cancel_index_job` — which sets a flag the job polls between sessions —
loses nothing already done, and the next run resumes by skipping every
session whose stamps are current.

Errors: none of these three commands rejects. A run that could not start at
all — `io` (`<data>/sessions/` or `<data>/tracks/` unreadable) or `internal`
(`catalog.sqlite` will not open) — surfaces as `IndexStatus.last_error`,
which is where the status chip reads it; a background job has no promise to
reject, and silence on a broken data root is the one outcome this must not
produce (CLAUDE.md §5). A *per-session* failure is not that: it is counted
in `IndexRunSummary.failed` and the run continues.
`index_status` and `cancel_index_job` read managed state only.

**The `decode_progress` event.**
*Added post-sign (2026-09-11, ruling R221 item 1).*

```ts
interface DecodeProgressEvent {   // the `decode_progress` event payload
  session_id: string;
  channel: string;
  done_rows: number;              // rows decoded so far, this decode
  total_rows: number;             // rows this decode has to get through; never 0
  finished: boolean;              // true on this decode's one terminal observation
}
```

Decoding one channel out of a multi-million-row `data.parquet` takes about a
second, and a notebook binding nine of them takes long enough that a user
reads the silence as a hang. Every decode that has been running **more than
about 200 ms** therefore reports itself: no command is added and no call
changes shape — the engine's one decode path (`SessionCache::channel`, the
function every tile, cursor, raster and workbook evaluation goes through)
emits this event as it streams.

`done_rows`/`total_rows` count rows, not bytes or seconds: the row count is
the one quantity known before the decode starts. A decode that makes more
than one pass over the file — a synthesized `Distance`, which reads its
`Time` source and `GPS_SpeedKmh` — counts every pass in both numbers, so the
fraction is monotonic and never returns to zero part-way.

Three rules a consumer can rely on:

- **A fast decode reports nothing at all.** Nothing is emitted until the
  decode has already been running ~200 ms, so a hover or a pan that hits a
  resident channel is silent. Absence of events means nothing slow is
  happening, never that nothing is happening.
- **At most ten events a second per decode.** The reader yields a batch every
  thousand rows or so; sending each one would flood IPC for no visible gain.
- **Exactly one `finished: true` per decode that reported at all**, emitted
  whether the decode succeeded or failed. A decode that fails part-way sends
  it with the counts it had reached, so a determinate ring always has a last
  frame.

A cache *hit* decodes nothing and therefore reports nothing — the event
stream describes work, not requests.

Errors: none. This is an event, and a failure to deliver it (a webview that
has gone away) is not a decode failure.

**`start_rebuild_job() -> boolean`** /
**`rebuild_status() -> RebuildStatus`** and the **`rebuild_progress`** event.
*Added post-sign (2026-09-11, ruling R219).*

```ts
type RebuildPhase = "blobs" | "tracks" | "sessions" | "laps" | "workbooks";

interface RebuildProgressEvent {  // the `rebuild_progress` event payload
  done: number;                   // entities finished in this phase
  total: number;                  // entities this phase has to get through
  phase: RebuildPhase;
  finished: boolean;              // true on the post-swap observation, and on nothing else
}

interface RebuildRunSummary {
  sessions_indexed: number;       // u32
  workbooks_indexed: number;      // u32
  tracks_indexed: number;         // u32
  blobs_carried: number;          // u32 — carried from the previous catalog, not re-hashed
  blobs_hashed: number;           // u32 — actually read and hashed this run
  duration_ms: number;            // u64, wall-clock time the run took
}

interface RebuildStatus {
  running: boolean;
  done: number;
  total: number;
  phase: RebuildPhase | null;          // null when idle
  last_run: RebuildRunSummary | null;  // null before the first run
  last_error: IpcError | null;         // null when the last run finished
}
```

Rebuilding `catalog.sqlite` is a **background job**, never something a route
waits on (ruling R219 item 3). The rebuild's only commit is its final atomic
swap (C4 §5), so every reader keeps seeing the old catalog until the new one
lands — which is exactly why nothing has to wait: the notebook's
empty-state trigger (R81), the Data tab's maintenance panel and the rescan
button all **start** a rebuild, render whatever the catalog already has, and
re-list when the run's completion event arrives.

`start_rebuild_job` starts it and returns immediately: `true` when it
started, `false` when a run was already in flight (a second call is a no-op,
not an error). It **never rejects** — the job outlives the call, so a failure
it hits later has no promise left to reject. A successful run starts the
library-wide index job itself afterwards, for the same reason
`rebuild_catalog` does: a freshly rebuilt catalog has no laps to copy until
that job has run.

Progress arrives as `rebuild_progress` as each entity in each C4 §5 phase is
finished, in scan order — `blobs`, `tracks`, `sessions`, then a single
`laps` observation carrying the lap count (laps are inserted inside the
per-session body and have no walk of their own), then `workbooks`. `done`
counts entities *finished*, so `done + 1` is the one being worked on.

Every phase ends at `done === total`, including the last workbook of the
last phase — which is reached **before** the staged database swaps in — so
that shape cannot mean "the run is over". The one terminal observation is
the one carrying `finished: true`: emitted once, after the swap and after
`rebuild_status()` has been updated, so a listener that acts on it reads
this run's own `last_run` rather than the previous run's. Every other
observation carries `finished: false`. `rebuild_status()` reports the same
state on demand, so a UI mounting mid-run sees the run already in progress.

`blobs_carried`/`blobs_hashed` are C4 §5 step 1's incremental split (ruling
R219 item 1): a blob whose `(sha256, size_bytes, mtime_ms)` still match its
row in the previous catalog is carried across without re-reading its bytes.
A second rebuild with nothing changed therefore reports `blobs_hashed: 0`.
Re-hashing every blob is `verify_data_dir`'s job (§3.10, C4 §7 #1), not the
rebuild's.

There is no cancel: the index job commits per session, so stopping it keeps
what it has, whereas stopping a rebuild would throw away the whole run.

Errors: neither command rejects. A run that failed outright — `io` (an
unreadable `<data>`) or `internal` (a staging database that will not open) —
surfaces as `RebuildStatus.last_error`, where the status chip reads it; a
background job has no promise to reject, and silence on a broken data root
is the one outcome this must not produce (CLAUDE.md §5).

`rebuild_catalog()` above remains the synchronous form, unchanged in shape
and now incremental in step 1 like every other caller. It is what the CLI
and the tests use; no UI route calls it.

**The `catalog_changed` event.**
*Added 2026-12-05.* Payload: `null`.

Fires when the library's index changed, whoever changed it: an import, a LAN
sync install, the index job, a rebuild, a delete or forget, a metadata,
track or workbook save, a rescan. Its source is the catalog itself
(`idl_library::catalog::set_change_listener`, called on every committed
transaction on the live `catalog.sqlite` that changed a row, and after a
rebuild swaps a new file in), so no command has to remember to send it. A
burst of commits is one event: it fires once the catalog has been quiet for
~200 ms, and at least every ~1 s while writes continue. A transaction that
changes no row (a read, a no-op update) sends nothing, so a consumer that
refetches on the event cannot set off another one.

Consumers refetch what they list (`state/catalogRevision.ts`'s
`useCatalogRevision`; one subscription serves the app). Writes made by
another process (the `idl-rs` CLI) while the app is open are not seen.

### 3.3 Import (L2)

**`import_file(path: string, importer_id: string | null, progress: Channel<Progress>)`**
`importer_id` is `null` for extension-based auto-detection, or one of the
ids `list_importers` returns to force a specific importer.
Streams `Progress` (`phase` values e.g. `"reading"`, `"decoding"`,
`"materializing"`) then resolves with:
Return: `ImportOutcome` — *changed post-sign (2026-09-05, lead ruling R60)*
from a bare `SessionSummary`:
```ts
interface ImportOutcome {
  session: SessionSummary;   // §3.2, unchanged shape
  warnings: string[];        // the importer's recovered warnings, e.g. a
                              // truncated-record recovery; empty on a clean import
}
```
A catalog row (`SessionSummary`) must not carry per-import state, and
dropping the importer's recovered warnings — including truncation — would
violate CLAUDE.md §5's "recover what's readable, surface a warning." This
resolves open question 6.2 below: `parse_truncated_record` recovery
surfaces here, on `warnings`, rather than as a command rejection.
Errors: `not_found` (path missing), `invalid_argument` (unrecognised
`importer_id`), `parse_invalid_magic_bytes`, `parse_unsupported_schema_version`,
`parse_truncated_record` (`.idl0` sources only), `import_collision`
(*added post-sign, 2026-09-05, lead ruling R60* — `ImporterError::Collision`,
re-import of a different blob under an existing session id, §2), `io`,
`internal`.

**`list_importers()`**
Args: none.
Return: `ImporterInfo[]`
```ts
interface ImporterInfo {
  id: string;             // e.g. "idl0", "fit", "gpx", "csv"
  label: string;           // human-readable, e.g. "IDL0 log"
  extensions: string[];    // e.g. [".idl0"]
}
```

**Library commands (added 2026-09-10, ruling R191).** Four commands and one
status query for the M4c library; none runs on the interaction path.

**`set_session_start(session_id: string, timestamp_utc_ms: number): SessionDetail`**
Writes a user-supplied wall-clock start into `session.json` with
`timestamp_source: "user"` (C1 §3.1, §6) and updates the catalog row so
sorting and listing see it. Returns the re-read `SessionDetail` (§3.2),
the shape `save_session_metadata` returns for the same reason.
Errors: `not_found`, `invalid_argument` (`timestamp_utc_ms <= 0`), `io`,
`conflict`, `internal`.

**`scan_folder(path: string): ScanEntry[]`**
Lists importable files directly inside `path` (non-recursive), cheaply: no
import runs, nothing is hashed, and no file body is read. It answers from
directory metadata plus, for `.idl0` only, a 4 KiB header peek, so it
returns effectively instantly however large the folder is (*changed
post-sign, 2026-09-10, ruling R201 item 2* — the previous definition hashed
every file to decide `already_imported`, which on a 6.9 GB folder was
minutes of a frozen picker). Desktop only.
```ts
interface ScanEntry {
  path: string;
  file_name: string;
  size_bytes: number;                 // u64
  importer_id: string | null;         // by extension via list_importers; null = not importable
  /** null = not checked; import de-duplicates by content hash regardless.
   *  Always null from this command, which never hashes. */
  already_imported: boolean | null;
  /** i64 UTC ms from a header peek where the importer offers one (.idl0
   *  header `Session start UTC`, else 0 = unknown); null when no peek exists. */
  session_start_utc_ms: number | null;
}
```
The preview shows "checked on import" for a `null`. The app enqueues
`import_file` per chosen entry; there is no bulk import command, so progress
and errors stay per file, a partial selection is just a shorter list of
`import_file` calls, and stopping a bulk import is a queue-level decision the
app makes without the engine. Errors: `not_found`, `io`, `internal`.

**`list_stale_sessions(): StaleSession[]`**
Every catalogued session whose stored `importer_version` differs from the
running build's constant for its importer. Cheap: a catalog query.
```ts
interface StaleSession {
  session_id: string;
  importer_id: string;
  stored_version: string;    // SemVer as the importer stamps it, e.g. "0.1.0" (catalog column is TEXT)
  current_version: string;   // the running build's constant for importer_id
}
```
Errors: `io`, `internal`.

**`reimport_sessions(session_ids: string[], progress: Channel<Progress>): ReimportReport`**
Rebuilds `data.parquet` for each session from its blob with the current
importer, keeping every human-owned field of `session.json` (`venue_name`,
notes, tags, `timestamp_source: "user"` values, track visits) and
re-deriving the rest; `derived/` for the session is dropped, since its
inputs changed. `Progress.phase` is `"sessions"`, `done` counts sessions.
A session with a `session.json` but no `data.parquet` (an import that never
finished) is rebuilt too: its blob is the logger blob whose header names the
session (2026-12-20). An imported GPX, CSV or FIT session cannot be found that way
and fails with `io`.
```ts
interface ReimportReport { rebuilt: string[]; failed: { session_id: string; error: IpcError }[] }
```
A session that fails stays on its old `data.parquet`, never half-rebuilt
(atomic replace, C4 §4). Errors: `internal` only; per-session errors are
in the report.

**`inbox_status(): InboxStatus`**
```ts
interface InboxStatus {
  path: string;                       // <data>/inbox, C4 §2
  imported_since_launch: number;      // u32
  failed: { file_name: string; error: IpcError }[];   // contents of inbox/failed
}
```
Desktop only; on mobile returns `unsupported_platform`. Errors: `io`, `internal`.
Errors: `internal`.

### 3.4 Workbook (L3)

**`open_workbook(id_or_path: string)`**
Return:
```ts
interface WorkbookHandle {
  id: string;
  name: string;
  path: string;
  cell_count: number;   // u32
  // C2 §1 `opens_on` (2026-11-24): only when this library has that ride
  // (and that lap); null otherwise. lap_number null = the whole ride.
  opens_on: { session_id: string; lap_number: number | null } | null;
}
```
Errors: `not_found`, `io`, `internal`, `workbook_missing_front_matter_id`,
`workbook_unsupported_version`, `workbook_invalid_front_matter`,
`workbook_invalid_cell_id` — *added post-sign (2026-09-04, lead ruling
R21)*: opening a document whose front matter or cell ids are malformed
enough that no `WorkbookDoc` can be built now rejects with the specific
`workbook_*` kind (§2) instead of failing some other, less informative way.

**`read_workbook(id_or_path: string)`**
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane).* Satisfies
wave-2 need L6-N1 — closes the gap that made `save_workbook` unusable as
specified: no command let the editor read the file it was about to save
`based_on_hash` against.

```ts
interface RenamedFunction {          // added 2026-09-09 (scipy-alignment lane, R151 item 9)
  cell_id: string;
  line: number;                      // u32, 0-based within cell_id
  old: string;                       // the retired spelling
  new: string;                       // what it was (or would be) rewritten to
}

interface WorkbookSource {
  markdown: string;   // the file's UTF-8 text, verbatim
  hash: string;       // sha256 of those bytes, hex — the `based_on_hash` a later save passes
  path: string;       // absolute, under <data>/workbooks/
  pending_migrations: RenamedFunction[];  // added 2026-09-09, R151 item 9 — see below
}
```
Return: `WorkbookSource`.

Returns bytes and **does not parse**. Deliberately does not raise the four
document-fatal `workbook_*` kinds: a document whose front matter is
malformed must still be readable in order to be repaired in the editor.
That separation from `open_workbook` is the entire point of the command.

**`pending_migrations`** *(added 2026-09-09, scipy-alignment lane, ledger
R151 item 9)*: retired math-builtin names (C2 §3.8) this document would be
rewritten to on the next save — `[]` when `markdown` carries none,
including every `version: 4` document. Computed by running
`idl_rs::math::migrate_document` read-only (it never fails a malformed
front matter, it just reports no migrations, so it cannot regress this
command's "read anyway" contract above). Nothing is written and nothing
here changes `hash` — decision 75: opening a workbook is not consent to
modify it. The editor renders this as a passive, dismissable-only-by-saving
strip; the actual rewrite happens only inside `save_workbook`, below.

Errors: `not_found`, `io`, `internal`.

**`create_workbook(name: string)`**
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane).* Satisfies
wave-2 need L6-N8.

Return: `WorkbookHandle` (above).

Mints a UUIDv4 id, writes a minimal valid v3 document (front matter with
`id`, `name` and `version: 3`; no cells), and returns the existing
`WorkbookHandle`. The file name derives from `name`, filesystem-sanitised —
not from the id. A `file_name` collision on create follows the
`session_filename.dart` convention (SPEC §15.1) and appends `-2`, `-3`, …
(C4 §2) — not an error.

Errors: `invalid_argument` (empty `name`, or a name that sanitises to an
empty filename), `io`, `internal`.
*Note (L8w Task 14 wrap-up, 2026-09-06):* the sanitises-to-empty branch is
unreachable with the landed shared sanitiser, which falls back to
`"workbook"` rather than returning empty; the check and its error stay as
defence against a future sanitiser change, per Task 10's implementer note.

**`eval_workbook(id: string, session_id: string | null, lap_context: LapContext | null)`**
*Removed 2026-11-13; use `eval_workbook_v2`.*
*`session_id` added post-sign (2026-09-04, lead ruling R41).* `eval_cells`
requires a channel lookup and a lap context; the original signature supplied
neither, and C2 deliberately has no front-matter session binding — the active
session is a UI selection, not a property of the file ("the workbook is a file;
the app is a live viewer of it"). `null` means no session is bound: the command
evaluates against an empty `SessionHandle` and `MathLapContext::empty()`, so
`[Channel]` references surface as per-cell `math_unknown_channel` rather than
the whole command failing. When a session IS bound, wave-1 lap context comes
from that session's `session.json` `laps[]`.

**`lap_context` added post-sign (2026-09-05, lead ruling R59, wave-2 write
lane, ruling R52 Q5).**
```ts
interface LapContext {
  main_lap: number | null;    // 1-based, matching §3.2 LapSummary.lap_number
  overlay_laps: number[];     // 1-based, may be empty
}
```
`null` keeps today's behaviour exactly (`MathLapContext::empty()`), so the
argument is additive and no existing caller changes. Six `Implemented`
functions in C2 §3.3 read `MathLapContext` and are unreachable without it:
`current_lap()`, `sector_number()`, `lap_start_time(n)`,
`lap_start_distance(n)`, `variance_time(ch)` and `variance_dist(ch)`. The
Main/Overlay designation is a UI selection, not a property of the file (R41)
and is written by `state/AppState.tsx`'s `selection.lapContext = { mainLap,
overlayLaps }` (R53 Data Q3), passed through unchanged.

An `Option`-typed trailing argument that Tauri deserialises to `None` when
absent, and whose `None` reproduces today's behaviour bit for bit, is not a
breaking change under §5 — R41 (`session_id`) and R43 (`column_count`) set
that precedent post-sign on this same contract.

*Added post-sign (2026-09-05, lead ruling R64.1).* `overlay_laps` names laps
of `session_id`'s own session in wave 2 — `variance_time`/`variance_dist`
compare the main lap against other laps of the same recorded session, not a
different one; cross-session overlay is a wave-3 amendment carrying a
`{ session_id, lap }[]` shape instead.

*Amended post-sign (2026-09-06, R73 closed, L2b Task 7).* `overlay_laps`
drives every one of its entries, not just the first: each named lap becomes
one overlay window, and `variance_time(ch)`/`variance_dist(ch)` evaluate
`ch` against every overlay lap independently, then take the elementwise
mean of the resulting delta series (a rider comparing against several ghost
laps at once gets the average deviation across all of them, not just the
first ghost's). `current_lap()`, `sector_number()`, `lap_start_time(n)`, and
`lap_start_distance(n)` are unaffected — they read `main_lap`, not
`overlay_laps`.

Return: `CellOutput[]`, one entry per cell, in document order.
```ts
interface CellOutput {
  cell_id: string;                          // C2 fence-string id
  kind: "math" | "table" | "js";             // "prose" removed — added post-sign (2026-09-04, lead ruling R21): prose has no fence id (C2 §2.1) and never gets its own CellOutput entry; it travels as prose_before/prose_after (C2 §2.4) on the fenced cell it's attached to
  value: unknown | null;                     // present when evaluation succeeded; shape depends on `kind` — see the `table` note below
  defs: CellDefResult[];                     // added post-sign (2026-09-04, lead ruling R21) — math cells only: one entry per definition (C2 §5.1's "one JS host variable per math definition"), in def_line source order; empty for table/js cells
  errors: IpcError[];                        // added post-sign (2026-09-04, lead ruling R22): plural — a cell may carry several structural problems (e.g. two duplicate definitions); empty on success; each kind is a structural (workbook_*) or evaluation (math_*) kind — see §2
  prose_before_html: string | null;          // added post-sign (2026-09-05, lead ruling R70, R69 item 4) — rendered HTML of this cell's CellDoc.prose_before (C2 §2.4); null when there is none. This is the first time CellOutput has actually carried a prose field — closing a gap R21's own comment above claimed was already true but wasn't implemented: prose reached the frontend by a separate client-side re-scan of read_workbook's raw markdown until this task. ${...} spans (C2 §5.2) appear as <span data-span-id="{id}"></span> placeholders (see prose_spans below) for the sandbox (L6 Task 13b) to fill; raw HTML the author typed is escaped, never passed through (R69's sandbox security boundary)
  prose_after_html: string | null;           // same, CellDoc.prose_after — non-null only on the last cell in the document (C2 §2.4)
  prose_spans: ProseSpan[];                  // added post-sign (2026-09-05, lead ruling R70) — every ${...} span across prose_before_html then prose_after_html, in document order, found by core's find_inline_exprs (the only ${...} scanner) — lets the sandbox consumer fill each placeholder without its own re-scan of the raw prose text
}

// Added post-sign (2026-09-05, lead ruling R70).
interface ProseSpan {
  id: string;    // matches a prose_before_html/prose_after_html placeholder's data-span-id attribute exactly, e.g. "{cell_id}-before:0"
  expr: string;  // the JavaScript expression text between ${ and }, verbatim (C2 §5.2)
}

// Added post-sign (2026-09-04, lead ruling R21).
interface CellDefResult {
  name: string;
  label: string | null;
  value: HostChannelRef | null;   // added post-sign (2026-09-04, lead ruling R22): the light wire marker { length: number /* u32 */, has_t: boolean } — the full {length, t, v} HostChannel stays in-process (core); sample bytes cross via the binary command assigned to L5 in the host-channel byte-path note below §3.4
  sample_rate_hz: number | null;  // added post-sign (2026-09-08, lead ruling R144, amended R152) — this definition's sample rate, Hz, on success; null means genuinely not applicable (a scalar reduction has no rate), never "unknown", and is also null on failure. R144 originally asked for a `unit` field alongside this one; ruling R152 drops that half — no unit is tracked anywhere in the engine's math value type today, C2 §3.3 states output units only for named functions (not for `+ - * /` between two differently-unitted channels), and shipping a partial/guessed unit would be worse than shipping none (a reader stops checking a labelled-but-wrong number). A `unit` field is deferred to its own spec-first task.
  error: IpcError | null;      // math_* kind only — a structural problem on this definition (e.g. ReservedName) keeps it out of `defs` entirely and is reported, if anywhere, on the cell's own `error` above (R22)
}
interface HostChannelRef { length: number; has_t: boolean; axis_kind: 0 | 1 | 2 | 3; scalar?: number; }  // scalar: added 2026-10-28 (session-sets spec §5.2) — the value of a rank-0 definition, absent for every other shape; axis_kind: added 2026-12-20 — the recorded axis as the IDLH `axis_kind` code below (0 none, 1 seconds, 2 hertz, 3 lap), always 0 when has_t is false, so a math cell says "bins (f)" for a spectrum
```
A `table` cell's `value` on success is
`{ model: TableModel, results: CellResult[][] }` (added post-sign,
2026-09-04, lead ruling R21) — `model` is the parsed `TableModel` (§4) and
`results` is `idl_rs::table::eval::evaluate_table`'s `Vec<Vec<CellResult>>`
grid verbatim (`CellResult = { value: number | null, error: string | null
}`), indexed `results[r][c]` exactly as C2 §4's `cells[r][c]`. This closes
the gap where a successful table cell and a silently-skipped one
serialized identically (`value: null` either way).

*Amended 2026-09-13 (ruling R233), implemented.* Two things this note left
open are now settled.

**`model` is the model as evaluated, not the model as written.** Under C2
§4's `rowSource: "windowLaps"` the rows are derived from the selection, so
`model.rows` is the derived row set and `model.cells` is the blank grid those
rows carry. `results` is indexed against it. Returning the authored model
instead would hand a reader two halves that disagree about how many rows
there are. Under the default `rowSource: "authored"` the model is the parsed
one, byte for byte, as before.

**Each row is evaluated in its own window.** Wave 1 passed
`row_windows = [None; rows.len()]`, so C2 §4's per-row `context { sessionId,
lapNumber }` binding was parsed and ignored — every row aggregated the whole
session. It needed no new argument in the end: the laps of the caller's
selection already reach the evaluation on its lap context, so a row bound to
lap 3 now reads lap 3's samples. `mainRowId` resolves to the baseline row
`main({col[]})` reads, including the reserved `"fastest"`.

**One derived table per selected window.** `eval_workbook_v2` evaluates once
per window and returns one `CellOutput[]` for each, so a two-window selection
yields two derived tables, each over its own window's laps. This is C2 §4's
"No new wire" paragraph, unchanged: no argument is added to any command.

A per-cell failure (`math_*` or `workbook_*` kind) never rejects the
command — it appears in that cell's `errors` list, or in a specific
definition's own `defs[i].error` for a per-definition evaluation problem.
The command itself only rejects for a condition that makes *no* cell
evaluable: an unknown workbook id, an I/O failure reading the file, or —
added post-sign — a document-fatal structural problem (`workbook_missing_
front_matter_id`, `workbook_unsupported_version`, `workbook_invalid_front_
matter`, `workbook_invalid_cell_id`, §2) that means no `WorkbookDoc` exists
to produce any `CellOutput` at all.
Errors (command-level): `not_found`, `io`, `internal`,
`workbook_missing_front_matter_id`, `workbook_unsupported_version`,
`workbook_invalid_front_matter`, `workbook_invalid_cell_id`, and — *added
post-sign (2026-09-05, lead ruling R59)* — `invalid_argument` when a named
lap in `lap_context` does not exist on `session_id`, with `detail { lap }`.

**`eval_workbook_v2(id: string, windows: Window[])`**
*Added post-sign (2026-09-07, S1 selection lane, ruling R117).* Replaces
`session_id` + `lap_context` with an ordered list of `Window` (C1 §6.1) —
R111 forbids selection having two live representations in the app, so this
is a `_v2` rename rather than an additive argument (§5, ruling R117 item 3).
```ts
interface Window {
  session_id: string;
  span: { kind: "session" }
      | { kind: "lap"; lap_number: number }        // 1-based, matches §3.2 LapSummary.lap_number
      | { kind: "range"; t0_us: number; t1_us: number }; // i64, session-relative, t0_us < t1_us
  colour: string;   // a `--chart-1` … `--chart-8` token name, never a hex literal (C1 §6.1)
}
```
Evaluates workbook `id` once per entry of `windows`, in order, returning one
`CellOutput[]` per window in the same order. `windows: []` evaluates once
against no session — byte-identical to `eval_workbook(id, null, null)`, the
"nothing selected" result (decision 48), and returns `[[…]]` (one element,
not zero) so a caller always has a result array to render.

Two windows over the same `session_id` with different spans are legal and
are the normal case — lap-to-lap comparison (C1 §6.1, ruling R117 item 2);
uniqueness is on the whole window, never on `session_id`.

Return: one entry per `windows` entry, same order, each entry **either**
that window's `CellOutput[]` **or** that window's error:

```
WindowEval = { ok: CellOutput[] } | { error: IpcError }
```

**Errors are split by attribution (ruling R121).** An error that is a
property of *one* window fails only that entry; the other windows still
return their outputs:

| Failure | Kind | Where it lands |
|---|---|---|
| Unresolvable `session_id` | `not_found` | that window's entry |
| Unknown lap number | `invalid_argument`, `detail: { "lap": n }` | that window's entry |
| Range with no overlap (R119) | `invalid_argument`, `detail: { session_id, t0_us, t1_us, session_span_us }` | that window's entry |
| Range with `t0_us >= t1_us` (R120) | `invalid_argument`, same `detail` shape | that window's entry |
| Unknown or unparseable workbook `id` | `not_found` / `invalid_argument` | **the call** (`Err`) — no window has a meaningful answer |

Each per-window error still names its index in `detail: { "window": i }`.
Per-cell evaluation errors keep their existing home in
`CellOutput.errors`.

> *Revision note.* Before R121 this paragraph read "Errors are per call,
> not per window" and listed only the first two rows. It was drafted before
> R119/R120 added the two range failures and was never reconciled with C1
> §6.1's "fails only that window". C1 was right; this section was not.
> Blanking every selected window's charts because one range is degenerate
> contradicts decision 61 and section D's in-place error presentation.

**`eval_workbook(id, session_id, lap_context)` was removed on 2026-11-13.**

**`save_workbook(id: string, markdown: string, based_on_hash: string | null)`**
*`based_on_hash` added post-sign (2026-09-04, lead ruling R44).* C4 §4 steps
3-4 mandate an optimistic concurrency check on `workbooks/*.idl1wb`, and
`store::atomic::write_atomic(data_root, target, bytes, based_on_hash)` already
implements exactly it — the original signature gave the backend no `H0` to pass.
`null` means "creating a new workbook" (the target must not exist, `write_atomic`'s
own `None` semantics); a non-null value is the hash the editor last read. Note
`None` against an existing file *errors* rather than clobbering, so omitting the
argument was never a silent-overwrite option — it would have made every save of
an existing workbook fail. A `RenameConflict` maps to the `conflict` kind (§2).
Return:
```ts
interface SaveResult {
  hash: string;          // sha256 of the written bytes, hex
  saved_utc_ms: number;  // i64
  migrations: RenamedFunction[];  // added 2026-09-09, R151 item 9 — see below
}
```
Errors: `not_found`, `invalid_argument` (front matter fails to parse, or a
fence is malformed enough that cell ids cannot be assigned — C2), `io`, `internal`.

**`migrations`** *(added 2026-09-09, scipy-alignment lane, ledger R151 item
9, `RenamedFunction` shape above)*: every retired math-builtin name (C2
§3.8) this save rewrote to its current spelling — `[]` when the document
carried none. This is the **only** place a rewrite happens — `save_workbook`
runs `idl_rs::math::migrate_document` on `markdown` before writing, hashing,
and returning; `hash` above is the hash of the **migrated** bytes, never the
caller's original text with a retired name still in it. The editor renders
this list as a dismissable report ("N retired function names were updated
in this workbook"), reusing the same banner slot `ConflictBanner`/
`VersionBanner` already occupy rather than a second mechanism.

**`watch_workbook(id: string, channel: Channel<WorkbookEvent>)`**
Subscribes to the file watcher (design §7) for one workbook; the command's
own `Promise` resolves once subscription is established, then the channel
carries events until `unwatch_workbook(id)` stops it.
Return: `void` (the subscription's events are carried on `channel`, not on
the resolved value).

*Corrected 2026-09-09 (ruling R98).* This paragraph previously said
unsubscribing was "closing the channel from the frontend side". **It is
not** — Tauri v2 gives the Rust side no observable channel-close signal, so
dropping the frontend callback left the OS file watch running for the life
of the app: one `notify` handle per workbook opened. `unwatch_workbook`
below is the actual mechanism. Re-subscribing to the same `id` also
replaces (and so stops) the previous watch, which remains the backstop for
a frontend that never calls unwatch.
```ts
interface WorkbookEvent {
  kind: "changed" | "conflict";
  cell_ids: string[];   // cells affected by this event
  hash: string;         // sha256 of the file's bytes after this change, hex --
                         // equals SaveResult.hash when this event reflects
                         // the app's own successful save (added post-sign,
                         // 2026-09-05, lead ruling R67)
}
```
Errors (on the initial `Promise` only): `not_found`, `io`, `internal`.

**`unwatch_workbook(id: string)`**
*Added 2026-09-09 (ruling R98).* Stops the watch `watch_workbook` started
for `id`, releasing its OS file handle. Return: `void`.

**No error case.** Unwatching an id that is not currently watched — never
subscribed, already unwatched, or already replaced by a later
`watch_workbook` for the same id — resolves `Ok`, deliberately. The
frontend calls this on close/unmount, a path that must be idempotent and
must not depend on whether a watch was ever established (a workbook closed
before `watch_workbook` resolved, a double unmount in React strict mode, an
unwatch racing a re-subscribe). An error here would make correct frontend
code log spurious failures. The absence of `not_found` in this command's
error list is therefore deliberate, not an omission.

**`fetch_host_channel(workbook_id: string, session_id: string | null, def_name: string, budget: number)`**
*Removed 2026-11-13; use `fetch_host_channel_v2`.*
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane, ruling
R52 Q6).* Satisfies wave-2 need L6-N3; closes the "host-channel byte path"
open item below, which R45 deferred to wave 2.

`budget`: `u32`, max points, validated `1..=65536`. Returns raw bytes via
`tauri::ipc::Response` (`Result<Response, IpcError>`), so arguments and
existence are validated before any byte is produced (§1).

**Binary layout `IDLH`, version 1.** Little-endian throughout.

| Field | Type | Byte offset | Notes |
|---|---|---|---|
| `magic` | `[u8; 4]` | 0 | ASCII `"IDLH"` |
| `version` | `u16` | 4 | `2` — was `1` until 2026-09-11 (ruling R217 item 5); see below |
| `flags` | `u16` | 6 | bit 0 = `has_t`; all other bits reserved, zero |
| `length` | `u32` | 8 | number of `f64` values in `v` |
| `t_length` | `u32` | 12 | number of `f64` values in `t`; `0` when the source has no recorded axis |
| `axis_kind` | `u16` | 16 | *New in version 2.* What the `t` array's values **are**: `0` none, `1` time (seconds), `2` frequency (Hz), `3` lap (ordinal lap number). `0` exactly when `t_length == 0`. |
| `reserved` | `[u8; 6]` | 18 | zero-filled |

**Version 2 — `axis_kind`** *(added 2026-09-11, ruling R217 item 5, chart
tier B).* Version 1 carried only `flags` bit 0 = `has_t`, which says a
recorded axis exists but not what it measures. A `[lap]` definition's axis
is ordinal lap numbers and C2 §5.1 binds it under the key `lap`, not `t`;
a `[f]` definition's is Hz. A reader that cannot tell them apart binds
every rank-1 value as time and draws lap 3 at three seconds.

**A layout bump, not a new command.** `axis_kind` occupies the first two of
version 1's eight reserved bytes, so the header stays 24 bytes, both
payload arrays stay 8-byte aligned, and every offset below is unchanged —
a version-1 reader handed version-2 bytes reads the same samples at the
same offsets. The arguments are unchanged too, and C3 §5 governs command
signatures, so `fetch_host_channel_v2`'s signature does not move (the tile
header set this precedent). A reader that needs the axis checks `version >=
2` before trusting the field; on a version-1 payload it is absent, not
zero-by-accident, because version 1 wrote zeros there.

*Amended 2026-09-13 (ruling R233), engine side implemented.* The kind is no
longer chosen by the calling command: `HostChannel` carries the axis of the
value it was built from, `encode_host_channel_idlh` reads it, and both
`fetch_host_channel` call sites lose their `AxisKind::Time` argument — each
had answered "time" because time was the only shape that existed, which is
what a per-call-site question gets you. A `[lap]` definition (C2 §3.6) now
serialises with `axis_kind = 3` and its lap numbers in `t`.

**Version 1 is no longer accepted.** The engine has emitted version 2 since
2026-09-11 and nothing emits version 1; the app's decoder still required
exactly 1 until 2026-09-13, so every `fetch_host_channel` response was in
fact rejected. The decoder now requires exactly 2. Accepting 1 as well would
mean reading its zeroed reserved bytes as `axis_kind = 0` ("no axis") for a
payload that does have one — the failure this field exists to prevent,
arrived at from the other side.

Header ends at byte offset **24**, padded so both payload arrays start on an
8-byte boundary (ruling R59 Q3(a)). Then `t` as `t_length` × `f64` at offset
24 (in `axis_kind`'s own unit — seconds on a `time` axis, matching
`to_host_channel`'s µs→s conversion, and 1-based lap numbers on a `lap` axis,
which that function carries across without converting), then `v` as
`length` × `f64` at offset `24 + t_length*8`. Total length
`24 + t_length*8 + length*8`.

`t` is empty (`t_length == 0`, `has_t` clear) when the source has no recorded
axis — a scalar or table-column result (C1's "time is recorded, not
assumed"). Decimation to `budget` happens before these bytes are produced,
so `length` is always ≤ `budget`.

Errors: `not_found` (unknown workbook or definition), `invalid_argument`
(`budget` outside range), the `math_*` kinds when the definition itself
fails to evaluate, `io`, `internal`.

**`fetch_host_channel_v2(workbook_id: string, window: Window | null, def_name: string, budget: number)`**
*Added post-sign (2026-09-07, S1 selection lane, ruling R117).* Replaces
`session_id` with a single `Window | null` (§3.4's `eval_workbook_v2`
shape, C1 §6.1); `null` reproduces today's session-less behaviour. Same
binary layout, `budget` validation and error set as `fetch_host_channel`
above.

*Amended 2026-11-05: `view` and envelope decimation.* An optional fifth
argument `view: { t0_us: number, t1_us: number } | null` (µs on the window's
session clock, `t0_us < t1_us`) slices the evaluated definition to
`t0_us <= t < t1_us` before decimating; `null` or absent sends the whole
value, as before. The definition is still **evaluated** over `window`: `view`
chooses what is sent, never what is computed, so a definition that reads data
outside the view is unchanged. A value with no time axis (rank 0, a `[lap]`
value) ignores `view`. Decimation, when the sliced value has more than
`budget` points, is now a min/max envelope over `budget / 2` equal time
buckets (each bucket's lowest and highest sample, in time order), the same
rule a tile follows, replacing the earlier every-Nth stride, which dropped
any spike that fell between kept samples. A value within budget is sent
whole, unchanged. `invalid_argument` for `t0_us >= t1_us`.

This closes a live gap: `fetch_host_channel`'s backend
(`fetch_host_channel_via`) passes `None` for the lap selection today, so a
host channel is evaluated session-wide while the matching `eval_workbook`
result is evaluated lap-aware — the two disagree whenever a lap is
selected (ruling R117 item 7). `fetch_host_channel_v2` uses the same
per-window resolution `eval_workbook_v2` uses, so the two always agree.

**`fetch_host_channel(workbook_id, session_id, def_name, budget)` was
removed on 2026-11-13.**

**Host-channel byte path — open item, owner L5 (added post-sign,
2026-09-04, lead ruling R21).** `CellDefResult.value` above and C2 §5.1's
per-definition JS host variables both carry a `HostChannel`
(`{length, t, v}`, `idl_rs::workbook::v3::to_host_channel`, L3): **full,
undecimated** arrays — `t` is `t_us[i] as f64 / 1e6` over the source's
recorded axis, and is **empty** when the source has no recorded axis (a
scalar or table-column result, C1's "time is recorded, not assumed").
Decimating a `HostChannel` to the current tile budget before it reaches
the sandboxed iframe is the **host's** job (L5/L6, design §6) — it is not
something `to_host_channel` does, and it is **not** represented in
`CellOutput`'s JSON: `HostChannel`'s `t`/`v` arrays are exactly the heavy,
per-sample data CLAUDE.md §2 requires to cross IPC as raw bytes, never
JSON, so `CellDefResult.value`'s actual wire representation is the
`HostChannelRef` marker (§3.4, R22), never the full `{length, t, v}`
object serialized as JSON numbers. **This contract does not specify that
byte layout.** It is
assigned to L5's workbook-command task to design, following the
`tauri::ipc::Response` pattern §3.5/§3.6 already establish for
tiles/rasters (magic/version header, little-endian, self-describing
lengths) — a new contract revision (§5) when L5 writes it, not invented
here.

**`list_math_builtins()`**
*Added post-sign (2026-09-06, lead-added L8w Task 12b, spec-during, lead
ruling R64.2).* A thin catalog dump over `idl_rs::math::math_builtin_catalog()`
(`rust/core/src/math/catalog.rs`, hand transcribed from C2 §3.3's Builtin
catalog table) so the notebook editor's `functionCatalog.ts` function
reference can verify itself against the engine once at startup and log a
mismatch (a lead shell task, not this command). Never fails — no
device/session/file dependency, matching `engine_version`'s "no `Result`"
pattern (§3.1).

Return:
```ts
interface MathBuiltinDto {
  name: string;
  arity: number[];   // valid argument counts for this name — more than
                      // one entry when C2 §3.3's signature documents more
                      // than one call form, e.g. rms(ch) | rms(ch, w) -> [1, 2]
  status: "implemented" | "not_implemented";
  renamed_from: string[];  // added 2026-09-09, R151 item 9 — see below
}
type MathBuiltins = MathBuiltinDto[];  // 75 entries (69 implemented, 6 not) — revised
                                        // 2026-09-11, chart tier B lane (R217 item 2),
                                        // from 72: lap_number, lap_time, sector_time; was
                                        // 2026-09-09, scipy-alignment lane, from 69
                                        // (63 implemented, 6 not); see C2 §3.3's own
                                        // count paragraph for the +3 breakdown and a
                                        // recorded disagreement over the split
```

**`renamed_from`** *(added 2026-09-09, scipy-alignment lane, ledger R151
item 9)*: retired names that now migrate to this one (C2 §3.8), drawn from
`idl_rs::math::math_name_migrations()` — e.g. `["variance_time"]` for
`lap_delta_time`, `["p"]` for `percentile`. `[]` for every function nothing
was ever renamed from. Lets the notebook's function reference and
completion catalog show "was `X`" beside a renamed builtin, rather than the
old name simply vanishing from view.

No `unit_rule` field — an earlier draft of this task proposed one, but C2
§3.3 has no "units" column and no other Rust or TS artifact names a
per-builtin unit-propagation vocabulary; R64.2 drops it rather than ship a
placeholder taxonomy in a signed contract. A `unit_rule`-equivalent field
is a future additive amendment once C2 states real unit-propagation rules
per builtin.

Excludes `main(col[])` (table-cell only, C2 §4) and the grammar keywords
`and`/`or`/`not` (parsed as operators, never reach the function-call
dispatch) — the same three exclusions L6's `functionCatalog.ts`
transcription already made.

Errors: none (see above).

**`eval_session_set(workbook_id: string, on_progress: Channel<SetProgress>) -> SessionSetResult`**
*Added 2026-10-28 (session-sets spec §5.2, phase 1).* Async. Evaluates the
workbook's front-matter `sessions` set (C2 §1): every `rowSource: "sessions"`
table (C2 §4), each member **one at a time** in set order, each through its
own channel source (never the session cache the per-window commands share, so
a set run never evicts the session on screen), keeping only reduced results.
Results are cached locally under `<data>/cache/eval/` (C4 §2), keyed by the
maths text, the member's data identity (the `data.parquet` footer whenever
the file is here; the catalog row only for a member whose data is
elsewhere), its laps and the engine identity (C4 §2.x); a member whose cache
rows hold every definition the run asks for opens no `data.parquet`, and a
partial hit is evaluated again. Each member is admitted against the memory
budget before it decodes and evaluated with the planner, keeping no
full-rate value. The result is a function of the file and
the library, never of the selection.
```ts
interface SetProgress { done: number; total: number; session_id: string; phase: "cached" | "decoding" | "evaluating" }
interface SessionSetResult {
  set_key: string;                                   // sha256 hex of the resolved set + maths text
  groups: { name: string | null }[];                 // null: the one unnamed group
  members: {
    session_id: string; label: string; group: number; start_utc_ms: number | null;
    status: "computed" | "cached" | "cached_data_elsewhere" | "missing" | "not_found" | "error";
    error?: IpcError;                                // status "error": io | resource_exhausted for this member
  }[];
  tables: { cell_id: string; model: TableModel; results: CellResult[][]; row_members: number[] }[];
  warnings: { cell_id: string | null; missing: string[]; message: string }[];  // ruling Q3
  cancelled: boolean;
}
```
A member whose data is not on this device and has nothing cached is
`"missing"` and its rows say so; a `{col[]}` aggregate is computed over the
rows that have a value and a warning names every row it left out, with the
reason (ruling Q3, 2026-10-28). A warning's `missing` lists only the members
not on this device, for the UI's offer to fetch them. A member whose demanded
definitions read no channel (lap and sector statistics) is computed from
`session.json` alone. A newer call for the same workbook supersedes the
running one at its next member boundary; the superseded call resolves with
`cancelled: true`. Errors (command-level): `not_found`, `io`, the fatal
workbook kinds, `workbook_duplicate_set_member`,
`workbook_invalid_session_set`, and `invalid_argument` for a workbook that
declares no `sessions`. Everything per member is in `members`.

A `rowSource: "sessions"` table's `CellOutput.value` from `eval_workbook_v2`
is `null`: it is served here. Every other table's `[name]` now resolves to a
definition first (C2 §4 item 6).

### 3.5 Tiles (L3)

**`fetch_tile(session_id: string, channel: string, tier: number, tile_index: number, column_count: number)`**
*`column_count` added post-sign (2026-09-04, lead ruling R43).* The per-column
region exists so hover never needs IPC at the chart's own pixel width, and only
the frontend knows that width; the original signature had no argument to carry
it, which would have pinned the column region to a constant that can never match
the chart. `column_count: u32`, validated `1..=4096` (`invalid_argument`
outside). Request-only change — the binary layout is unchanged, its header
already carries `column_count`.
`tier`: `u32`, `0` = raw (bucket size 1), `k` = bucket size `TIER_BASE.pow(k)`
(`TIER_BASE = 8`, `rust/core/src/chart_decimation.rs`). `tile_index`: `u32`.
Return: raw bytes via `tauri::ipc::Response` (`Result<Response, IpcError>`),
decoded frontend-side into the layout below.
Errors: `not_found` (unknown `session_id` or `channel`), `invalid_argument`
(`tier` outside the engine's configured range), `io`, `internal`.
`MAX_TIER = 10` (`idl_rs::chart_decimation::MAX_TIER`, the largest tier
`k` for which `TIER_BASE.pow(k)` fits `u32` — *added post-sign, 2026-09-04,
lead ruling R25, wave-1 L3*) **is** "the engine's configured range" above:
L5 rejects `tier > MAX_TIER` with `invalid_argument` before producing any
bytes. The request stays `u32`; the header's `tier` field below stays
`u16` — narrowing is safe under that bound (`MAX_TIER = 10` fits a `u16`
with room to spare).

**Binary layout.** Little-endian throughout. Three regions after a fixed
32-byte header: a **sample region** (the existing bucket min/max pairs —
`decimate_channel`'s output, made self-describing), a **column region**
(coarser per-pixel-column `min, max, mean` stats, shipped so hover reads
never need IPC — design §6, "Hover reads the per-pixel-column stats shipped
with each tile"), and a **column time region** (*added post-sign,
2026-09-04, lead ruling R25, wave-1 L3* — see below; places each column on
the session's real time axis, C1 §2/§3.1: "time is recorded, not
assumed").

*Header (32 bytes, fixed):*

| Field | Type | Byte offset | Notes |
|---|---|---|---|
| `magic` | `[u8; 4]` | 0 | ASCII `"IDLT"` |
| `version` | `u16` | 4 | Layout version, `2` for this contract — *bumped post-sign, 2026-09-04, lead ruling R25, wave-1 L3, for the new column time region below.* Version 1 (index-space only, no column time region) was never shipped. |
| `tier` | `u16` | 6 | Echoes the request |
| `tile_index` | `u32` | 8 | Echoes the request |
| `sample_count` | `u32` | 12 | Number of `(min, max)` bucket pairs that follow. Today `decimate_channel` always fills `TILE_SIZE_BUCKETS = 1024` (right-edge-padded with NaN); `sample_count` makes the tile self-describing so a shorter final tile or a future tile-size change never requires a layout bump. |
| `column_count` | `u32` | 16 | Number of pixel columns in the stats table that follows, and in the column time region below (same count for both). Independent of `sample_count` — chosen by the caller/L3 to match the rendered chart width (design §6 point budget), not tied to the bucket grid. |
| `flags` | `u32` | 20 | Reserved, `0` in this contract — see open question 6.5 |
| `reserved` | `[u8; 8]` | 24 | Zero-filled, reserved |

Header ends at byte offset **32**.

*Sample region — offset formula:*
- Start: `sample_region_offset = 32` (fixed, right after the header).
- Length: `sample_region_len = sample_count * 8` bytes (2 × `f32` × 4 bytes per bucket).
- Pair `i` (0-indexed, `0 <= i < sample_count`): `min` at byte
  `32 + i*8`, `max` at byte `32 + i*8 + 4`.

*Column region — offset formula:*
- Start: `column_region_offset = 32 + sample_count*8` (immediately after the sample region).
- Length: `column_region_len = column_count * 12` bytes (3 × `f32` × 4 bytes per column).
- Column `j` (0-indexed, `0 <= j < column_count`): `min` at byte
  `(32 + sample_count*8) + j*12`, `max` at `+4`, `mean` at `+8`.

*Column time region — offset formula (added post-sign, 2026-09-04, lead
ruling R25, wave-1 L3):*
- Start: `column_time_region_offset = 32 + sample_count*8 + column_count*12` (immediately after the column region).
- Length: `column_time_region_len = column_count * 8` bytes (`i64` × 8 bytes per column).
- Column `j` (0-indexed, `0 <= j < column_count`): `t_us` at byte
  `(32 + sample_count*8 + column_count*12) + j*8`.
- Value: the recorded `t_us` of the **first sample** in column `j`'s
  bucket range — exact, no interpolation, no `nominal_rate_hz` (C1
  §2/§3.1: "time is recorded, not assumed"). When that bucket range
  contains a sample but every stat in the column region is `NaN` (the
  sample's own value is `NaN`), the column still carries that sample's
  real `t_us`. When the bucket range contains **no** sample at all (past
  the end of the source data, or `column_count` overruns `sample_count`'s
  coverage), the sentinel `i64::MIN` is written instead.

*Total tile length:* `32 + sample_count*8 + column_count*12 + column_count*8`
bytes (added post-sign, 2026-09-04, lead ruling R25, wave-1 L3 — was
`32 + sample_count*8 + column_count*12`).

*Added post-sign (2026-09-05, lead ruling R59, wave-2 write amendment,
Q3).* Regions are not alignment-padded; decoders copy through a DataView,
they do not view the buffer in place. A zero-copy decoder is a
layout-version bump.

**Worked example — tier 3, 512 samples, 256 columns:**
```
header:                 offset    0, length 32     → header occupies [0, 32)
sample region:          offset   32, length 512*8  = 4096   → [32, 4128)
column region:          offset 4128, length 256*12 = 3072   → [4128, 7200)
column time region:     offset 7200, length 256*8  = 2048   → [7200, 9248)
total tile length:      32 + 4096 + 3072 + 2048 = 9248 bytes
```
Check: `4128 = 32 + 4096` ✓. `7200 = 4128 + 3072` ✓. `9248 = 7200 + 2048` ✓.
`9248 = 32 + 4096 + 3072 + 2048` ✓.

*Deferred, not part of this contract (added post-sign, 2026-09-04, lead
ruling R25, wave-1 L3):* design §4's L3 row lists a **tier cache**
alongside these tile endpoints. No such cache exists yet — recorded here
so this section is not read as claiming one.

**`fetch_scatter(window: Window, x_channel: string, y_channel: string, point_budget: number)`**
*Added post-sign (2026-09-11, chart-port lane, ruling R215 item 3.)* Two
channels paired against each other over `window` — idl0's G-G diagram
(`scatter_chart.dart`), ported onto the engine's existing
`core/src/scatter.rs`. `point_budget`: `u32`, `1..=65536`, the caller's own
cap on how many points it will draw; the engine decimates to it by uniform
stride.

Return: `IDLS` v1 bytes, little-endian throughout.
```
offset  0, length  4   magic "IDLS"
offset  4, length  2   version (u16, always 1)
offset  6, length  2   reserved (zero)
offset  8, length  4   point_count (u32)
offset 12, length  4   reserved (zero) — pads the f64 block to 8-byte alignment
offset 16, length 32   x_min, x_max, y_min, y_max (f64 ×4)
offset 48, length n*8  x values (f64 × point_count)
offset 48+n*8, n*8     y values (f64 × point_count)
total: 48 + point_count * 16
```

**`f64` on the wire, unlike `IDLF`'s `f32`.** A spectrum magnitude is a
displayed quantity with no downstream arithmetic, so `fetch_fft` drops to
`f32`. A scatter cloud's axes are the channels' own values, and the G-G
diagram's whole point is an **equal-aspect** comparison against a reference
friction circle — a wire-precision drop shows up as a visibly non-circular
circle at small radii. The cost is bounded by `point_budget`.

**The bounds are the pre-decimation extent** of the finite cloud over the
window, not the extent of the thinned cloud that follows them. An
equal-aspect caller squares its axes from this one result and never makes a
second call for bounds.

**Decimation happens in the engine.** The sandbox draws the points it is
given and computes nothing (design §4, CLAUDE.md §2). Pairing is by sample
index over the two channels' common length after both are sliced to the
window, and a pair with a non-finite `x` or `y` is dropped before the extent
is taken.

**Window resolution is `fetch_fft_v2`'s, unchanged** (rulings R85, R123):
the span resolves first, then both channels are sliced to it. A scatter
consumes the time axis — it plots one channel against another, not against
`t` — so the window is its slicing domain. Both channels are read one column
at a time through the byte-budgeted session cache (R203.1, R211).

**Both channel ids are validated before any pairing.** An absent channel
would otherwise slice to nothing and pair to an empty cloud,
indistinguishable from "these two genuinely never overlap"; a typo must say
so.

Settle-bound only (§4): never a hover/pan/zoom handler.

Errors: `not_found` (unknown `session_id`, `x_channel` or `y_channel`),
`invalid_argument` (an unresolvable window span, or a `point_budget` outside
`1..=65536`), `resource_exhausted` (the session cache refused a column),
`io`, `internal`.

*Not in this revision:* idl0's scatter chart also had a **density** mode
(`scatter_density`, a 2-D count grid) and an optional **colour-by-third-
channel** on the point cloud. `core/src/scatter.rs` implements both; neither
is reachable from a v3 cell yet, because C2 §5.3's `scatter_call` has no slot
for either. Stated here as a parity gap rather than left to be inferred from
the command's argument list.

**`fetch_gps_trace_v2(workbook_id: string, window: Window, colour_by: string | null, budget: number)`**
*Added 2026-09-11 (chart tier B lane, ruling R217 item 1.)* One window's GPS
trace, **already projected in `core`** into a local ENU frame — idl0's
`gpsMap` (`chart_workspace.dart:607-615`) without a tile basemap, which
design's offline-first rule forbids. `budget`: `u32`, `1..=65536`, the
caller's own cap on points per window.

Named `_v2` from birth, deliberately: there is no `fetch_gps_trace`. The
suffix marks the `Window` argument shape every command added after ruling
R117 carries, so a reader does not have to check whether this one predates
it.

`workbook_id` is present for the same reason `fetch_host_channel_v2` carries
it — `colour_by` may name a workbook definition, not only a session channel.

Return: `IDLG` v1 bytes, little-endian throughout.
```
offset  0, length  4   magic "IDLG"
offset  4, length  2   version (u16, always 1)
offset  6, length  2   flags (u16; bit 0 = has_c, all other bits zero)
offset  8, length  4   point_count (u32)
offset 12, length  4   reserved (zero) — pads the f64 block to 8-byte alignment
offset 16, n*8         x values (f64 × point_count), metres east of the origin
offset 16+n*8,  n*8    y values (f64 × point_count), metres north of the origin
offset 16+2n*8, n*8    t values (f64 × point_count), seconds, session-relative
offset 16+3n*8, n*8    c values (f64 × point_count) — present only when bit 0 is set
total: 16 + point_count * (24 or 32)
```

**Projection is this command's whole point.** Latitude and longitude never
reach the app: `core` converts to metres east/north of one origin (the mean
of the window's own fixes), so the sandbox draws a plane and computes
nothing (CLAUDE.md §2). The frame is shared with `fetch_gps_trace_meta`
below — two origins would draw the trace beside the track rather than on
it.

**Decimation is perpendicular-distance (Douglas–Peucker), not stride.** A
path is geometric: a uniform stride drops whichever fixes fall between its
steps, and a hairpin taken slowly is exactly where fixes are dense. The
engine raises the tolerance until the retained count is within `budget`,
so the result is the shape, not a sample of it. §4's "2 points per pixel
column" rule does not apply — a two-dimensional path has no pixel columns.

**`c` is the colour-by channel resampled onto the fix times**, `NaN` where
the channel has no sample near a fix; `has_c` is clear when `colour_by` is
`null`, and the `c` block is then absent rather than a run of `NaN`s.

**One window per call** (unlike `fetch_scatter`): the caller fetches each
selected window and the host concatenates them with R127's `w` column and a
`NaN` break row between adjacent windows (C2 §5.1), exactly as
`combineChannelWindows` does. A path is a connected mark, so the break row
matters here as it does not for a histogram or a scatter.

Settle-bound only (§4): never a hover/pan/zoom handler.

Errors: `not_found` (unknown `workbook_id`, `session_id`, or a `colour_by`
naming neither a channel nor a definition), `invalid_argument` (an
unresolvable window span, or a `budget` outside `1..=65536`),
`resource_exhausted` (the session cache refused a column), `io`, `internal`.

**A session with no GPS fixes is not an error.** It returns
`point_count: 0` — a bike ridden indoors has no trace, which is a true
answer, not a failure.

**`fetch_gps_trace_meta(session_id: string, track_id: string | null)`**
*Added 2026-09-11 (chart tier B lane, ruling R217 item 1.)* The map cell's
underlay and axis domains — a sibling JSON command to the binary one above,
the same split `fetch_raster_meta` makes, so a chart draws axes and a track
outline without decoding pixel or sample bytes.

Return:
```ts
interface GpsTraceMeta {
  origin: { lat: number; lon: number };   // the ENU frame's origin, decimal degrees
  x_domain: [number, number];             // metres east, over polyline ∪ trace
  y_domain: [number, number];             // metres north
  /** The track's reference polyline, projected into the same frame. Empty
   *  when `track_id` is null or the track has no polyline. */
  polyline: { x: number; y: number }[];
  /** The track's gates, each projected into the same frame as a segment.
   *  `kind` is `"start_finish" | "sector" | "neutral_zone"`. */
  gates: { name: string; kind: string; x1: number; y1: number; x2: number; y2: number }[];
}
```

**The origin is the session's, not the track's**, and both are projected
into it. A track outlives any one session and a session may run only part of
it; anchoring on the session keeps the trace centred and the underlay
wherever it falls.

**`track_id: null` is the no-track case**, returning empty `polyline` and
`gates` with domains taken from the trace alone. A map is still a map
without a track; C2 §5.1's `trackGeometry` is `null` for such a cell.

Errors: `not_found` (unknown `session_id` or `track_id`), `io`, `internal`.

**`fetch_seams(session_id: string, channel: string)`**
*Added post-sign (2026-09-14, seams lane, ruling R237).* One channel's
burst-seam boundary spans (C1 §3.3): the correction re-spaces every burst
onto a monotonic, uniformly-spaced axis and leaves no sentinel behind, so
the app cannot tell where a seam fell without this command — the same gap
this section's `fetch_tile` column-time region closes for missing samples,
but a seam has samples on both sides, so no tile field can carry it.

**A small JSON sibling command, not a `fetch_tile` field — the cheaper of
the two shapes ruling R237 asked to choose between.** A channel's seam
spans are the same set regardless of tier or tile index (a property of the
channel's whole burst structure, not of any one tile's window), so a
`fetch_tile` field would resend the same handful of pairs on every
tier/tile/pan/zoom request. Following `fetch_raster_meta`/
`fetch_gps_trace_meta`'s existing split (a binary per-window/per-tile
payload beside a small JSON one fetched and cached once), the app calls
this once per `session_id`/`channel` pair and caches the result, never per
tile.

Return:
```ts
interface SeamsResult {
  /** `[t0_us, t1_us]` pairs, ascending, one per burst-seam boundary, on the
   *  channel's corrected time axis (the same axis `fetch_tile`'s column
   *  time region reports). Empty for a channel never burst-corrected (C1
   *  §3.3: every non-burst source, or a burst source whose bursts were
   *  already exactly nominal-spaced) — a true "no seams" answer, not an
   *  error. */
  spans: [number, number][];
}
```

**`t0_us`/`t1_us` bound one seam**: the corrected time of the last sample
before the boundary and of the first sample after it — re-detected by
re-running C1 §3.3's step-1 burst detection against the channel's verbatim
`t_recorded_us` (never the corrected stamps, whose within-burst spacing is
now uniform and would hide the seam), then reporting each boundary's extent
on the corrected axis
(`idl_rs::session::seam_correction::seam_spans`).

The app hatches a seam span the same soft way it already hatches a gap
span (`GapSpan`, tile no-sample sentinel), a second tone — a seam is
corrected data, not missing data.

Errors: `not_found` (unknown `session_id` or `channel`), `io`, `internal`.

### 3.6 Rasters (L3)

**`fetch_raster(session_id: string, channel: string, kind: "spectrogram" | "histogram2d", width: number, height: number, params: SpectrogramParams | Histogram2dParams)`**
*Removed 2026-11-13; use `fetch_raster_v2`.*
`width`/`height`: `u16`, output pixel dimensions. `params` is one of the
two typed shapes below, matching `kind` — *replaces the interim
`Record<string, number>` bag, added post-sign 2026-09-04, lead ruling R25,
wave-1 L3, closes open question 6.4*:
```ts
interface SpectrogramParams {
  window_size: number;   // nperseg, samples
  hop_size: number;      // samples; hop = nperseg − noverlap (idl_rs::fft's own noverlap parameter)
  window: "rectangular" | "hann" | "hamming";   // idl_rs::fft::FftWindow, snake_case
  detrend: "none" | "mean" | "linear";          // idl_rs::fft::Detrend, snake_case
  scaling: "density" | "spectrum" | "raw_magnitude";  // idl_rs::fft::Scaling
                                               // "magnitude" is accepted as a
                                               // back-compat alias for
                                               // "raw_magnitude" (R167)
}
interface Histogram2dParams {
  y_channel: string;   // the second channel; `channel` above is the x channel
  x_bins: number;       // u32 — must equal `width` in wave 1, see below
  y_bins: number;       // u32 — must equal `height` in wave 1, see below
}
```
*`x_bins`/`y_bins` constrained post-sign (2026-09-04, lead ruling R42).* The
landed encoder (`core/src/raster.rs`, `build_histogram2d_raster_bytes`) builds
exactly one bin per pixel — unlike the spectrogram path, it does not rebin,
because rebinning counts would misrepresent them. So the two argument pairs
describe one grid: `fetch_raster`/`fetch_raster_meta` reject `x_bins != width ||
y_bins != height` with `invalid_argument` and `detail { x_bins, y_bins, width,
height }`, rather than silently preferring one. The fields are kept rather than
removed because bins < pixels (an upsampled display of a coarse histogram) is
the intended future extension, and this reserves the space for it.
Return: raw bytes via `tauri::ipc::Response`.
Errors: `not_found`, `invalid_argument` (bad `width`/`height`/`kind`/`params`), `io`, `internal`.

**`fetch_raster_meta(session_id: string, channel: string, kind: "spectrogram" | "histogram2d", width: number, height: number, params: SpectrogramParams | Histogram2dParams)`**
*Removed 2026-11-13; use `fetch_raster_meta_v2`.*
*Added post-sign (2026-09-04, lead ruling R25, wave-1 L3).* Same arguments
as `fetch_raster` above — a sibling JSON command, not a variant of the
binary path — so the chart can draw axes and a legend without decoding
pixel bytes to find their extents.
Return:
```ts
interface RasterMeta {
  x_domain: [number, number];
  y_domain: [number, number];
  x_label: string;
  y_label: string;
  scale: { vmin: number; vmax: number; kind: "linear" };
  transparent_zero: boolean;
  /** The unit of a spectral raster's magnitude axis, from C2 §3.3.1's
   *  `SelectByLiteral` rule for `periodogram`/`welch` — the same
   *  three-state `UnitLabel` a `CellDefResult.unit` carries. `null` for a
   *  raster with no spectral magnitude (`kind: "histogram2d"`). Metadata
   *  only: R165 keeps `fetch_raster`/`fetch_fft`'s byte payload to samples
   *  and framing. */
  magnitude_unit: UnitLabel | null;
  /** The colour ramp this raster's pixels were encoded with, sampled at
   *  evenly spaced `t` including both endpoints: stop `i` of `n` is the
   *  ramp at `t = i / (n - 1)`, and `n >= 16`. Each stop is opaque RGBA8
   *  `[r, g, b, a]`; the ramp's transparent-NaN case is not a stop (see
   *  `transparent_zero`). The app builds a legend gradient from these
   *  stops and never reimplements the ramp (ruling R177): one Turbo, in
   *  `core::colormap`, is the only definition. Carried per raster rather
   *  than by a one-time command so a legend can only ever describe the
   *  encoder that produced the pixels beside it. */
  ramp_stops: [number, number, number, number][];
}
```
**Colour-bar legend (amended 2026-09-10, ruling R177).** `scale.vmin`/
`vmax` label the ends of a bar drawn from `ramp_stops`; `vmin` maps to
stop 0 and `vmax` to the last stop, `kind: "linear"` in between.
Sampling the ramp from a fetched raster's pixels is not an acceptable
substitute: it makes the legend depend on whatever data is on screen.

**Scaling names (amended 2026-09-09, ruling R167).** These are the same
three the maths language uses — `density`, `spectrum`, `raw_magnitude` —
because they name the same computations. The wire previously exposed only
`"magnitude"` and `"density"`, which meant a chart offered a scaling the
language had no word for while a `spectrum`-scaled definition had no chart
counterpart. `"magnitude"` was never scipy's `spectrum`: it is
un-normalised `sqrt(avg_power)` (`core/src/fft.rs`), i.e. `raw_magnitude`,
so it is kept as a **serde alias** and every stored `js` cell naming it
deserialises to the identical computation. No workbook's numbers or
renderings change (R151).

Errors: `not_found`, `invalid_argument`, `io`, `internal` (same conditions
as `fetch_raster` above).

**`fetch_raster_v2(window: Window, channel: string, kind: "spectrogram" | "histogram2d", width: number, height: number, params: SpectrogramParams | Histogram2dParams)`**
**`fetch_raster_meta_v2(window: Window, channel: string, kind: "spectrogram" | "histogram2d", width: number, height: number, params: SpectrogramParams | Histogram2dParams)`**
*Added 2026-09-11 (chart tier B lane, ruling R217 item 4.)* Replace
`session_id` with a single `Window` (§3.4's `eval_workbook_v2` shape, C1
§6.1) — the same gap ruling R117 closed for evaluation and R123 for the
FFT, reaching the raster path last. Everything else is identical to the two
commands above: the same `params` shapes, the same `x_bins`/`y_bins`
constraint, the same `IDLR` pixel layout, the same `RasterMeta`.

**Without them a spectrogram of one lap is unreachable.** C2 §5.3's
spectrogram cell fetches one raster per *selected window* and facets them;
a `session_id` argument can only ever ask for the whole session, so two
selected laps would draw the same whole-session heatmap twice.

**Window resolution is `fetch_fft_v2`'s, unchanged** (rulings R85, R123):
the span resolves first — an unknown lap, or a range failing R119/R120, is
`invalid_argument` before any sample is read — then the channel is sliced
to it.

**`width`/`height` are clamped, not refused** (C2 §5.3's spectrogram
budget): a request above 2048 × 1024 renders at the clamp. A window wider
than the screen is a coarser picture, not an error. A `width` or `height`
of `0` is still `invalid_argument`.

**`fetch_raster(session_id, …)` and `fetch_raster_meta(session_id, …)` were
removed on 2026-11-13.**

Errors: as `fetch_raster`/`fetch_raster_meta` above, plus
`invalid_argument` for an unresolvable window span and `resource_exhausted`
when the session cache refuses a column.

**Binary layout.** Little-endian throughout, header then row-major top-down
pixel data. Unchanged by this batch — pixel layout stays at header
`version = 1`; axis extents and the colour scale travel via
`fetch_raster_meta` above, not a header revision.

| Field | Type | Byte offset | Notes |
|---|---|---|---|
| `magic` | `[u8; 4]` | 0 | ASCII `"IDLR"` |
| `version` | `u16` | 4 | Layout version, `1` |
| `width` | `u16` | 6 | Pixel columns |
| `height` | `u16` | 8 | Pixel rows |
| `format` | `u16` | 10 | `0` = RGBA8 (only defined value in this contract) |
| `reserved` | `[u8; 4]` | 12 | Zero-filled, pads the header to 16 bytes |

Header ends at byte offset **16**. Pixel data starts at offset 16, length
`width * height * 4` bytes (one `u8` per RGBA channel, no padding between
rows), row 0 first (top), each row left-to-right.

*Worked example — 64×32, format 0:* pixel data length `64*32*4 = 8192`
bytes → pixel region `[16, 8208)`, total raster length `16 + 8192 = 8208` bytes.

**`fetch_fft(session_id: string, channel: string, lap: number | null, params: SpectrogramParams, averaging: "none" | "mean" | "max" | "median")`**
*Removed 2026-11-13; use `fetch_fft_v2`.*
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane, ruling
R52 Q7).* Satisfies wave-2 need L6-N5.

`params` reuses `SpectrogramParams` (above) verbatim — the same window, hop,
detrend and scaling vocabulary over the same `idl_rs::fft` types.
`averaging` is `idl_rs::fft::Averaging`, extended to all four wire tokens
(ruling R63 (3), L8w Task 12) — `"none"`/`"mean"`/`"median"`/`"max"` each
map directly to an `Averaging` variant, none rejected. Returns raw bytes via
`tauri::ipc::Response`. `"none"` requires the request's segmentation to
produce exactly one segment (ruling R76) — more is `invalid_argument` with
`detail: { "segments": n }`, not a silent first-segment result.

**Binary layout `IDLF`, version 1.** Little-endian throughout.

| Field | Type | Byte offset | Notes |
|---|---|---|---|
| `magic` | `[u8; 4]` | 0 | ASCII `"IDLF"` |
| `version` | `u16` | 4 | `1` |
| `reserved` | `[u8; 2]` | 6 | zero-filled |
| `bin_count` | `u32` | 8 | number of `f32` magnitudes that follow |
| `sample_rate_hz` | `f32` | 12 | the real rate derived from the request's own `t_us` axis: the whole channel's for `lap: null`, that lap's sliced window's for `lap: n` (ruling R85) |

Header ends at byte offset **16**, padded so the magnitude array starts on
a 4-byte boundary (ruling R59 Q3(a)); magnitudes are `bin_count` × `f32`
from offset 16. Total `16 + bin_count*4`. Bin `k`'s frequency is
`k * sample_rate_hz / (2 * bin_count)`, derived frontend-side from the two
header fields, so no second array crosses.

This is a wrapper over the `idl_rs::fft` the spectrogram raster already
uses, not new DSP. The math catalog's `fft(ch, window)` is not a
substitute: its result is a bin-indexed channel with no frequency axis
attached, so a chart built on it would synthesise the axis in JavaScript,
which CLAUDE.md §2 forbids.

`lap: null` takes the whole channel. `lap: n` selects that lap's
recording-time window from `session.json`'s `laps[]` (ruling R83) and takes
only the samples inside it — an unknown lap number is `invalid_argument`
with `detail: { "lap": n }`. Both of R76's core guards then run against
that lap window, not the whole channel (ruling R85): a window too short
for the requested FFT parameters fails the same `"none"`-averaging segment
check above (`detail: { "segments": n }`), and a window with too few
samples or duplicate timestamps to derive a rate (e.g. a 1–2-sample
degenerate lap boundary) is `invalid_argument` rather than a spectrum full
of `NaN`.

Errors: `not_found`, `invalid_argument` (bad `params`, an unknown `lap`, a
lap window that fails the `"none"`-averaging segment check, or a window too
short/degenerate to derive a sample rate), `io`, `internal`.

- 2026-09-05: fetch_fft's averaging union closed against
  idl_rs::fft::Averaging (ruling R63 (3), L8w Task 12) — "none" and "max"
  now implemented, not rejected.
- 2026-09-06: `lap` accepts a real lap number, resolved against
  `session.json`'s `laps[]` (ruling R83, L2b Task 6) — no longer rejected
  unconditionally.
- 2026-09-06: "none" requires exactly one segment; more is invalid_argument
  with detail: { "segments": n } instead of silently keeping the first
  segment's power (ruling R76, L8w Task 12 fix).
- 2026-09-06: R76's segment/rate guards run against the lap window's own
  t_us/sample count, not the whole channel's, closing a gap where a
  1-2-sample degenerate lap window bypassed both guards (ruling R85, L2b
  Task 6 fix).

**`fetch_fft_v2(window: Window, channel: string, params: SpectrogramParams, averaging: "none" | "mean" | "max" | "median")`**
*Added post-sign (2026-09-07, S1 selection lane, ruling R117).* Replaces
`session_id` + `lap: number | null` with a single `Window` (§3.4's
`eval_workbook_v2` shape, C1 §6.1): `lap: null` becomes `{ kind: "session"
}`, `lap: n` becomes `{ kind: "lap", lap_number: n }`, and `{ kind: "range"
}` makes an FFT over a dragged range expressible for the first time. Same
binary layout (`IDLF`, version 1), the same `"none"`-averaging
exactly-one-segment rule, and the same R76 guards as `fetch_fft` above —
ruling R85's order stands: slice to the window first, then apply R76's
guards to the window's own samples.

Errors: `not_found`, `invalid_argument` (bad `params`, an unresolvable
window span, a window that fails the `"none"`-averaging segment check, or a
window too short/degenerate to derive a sample rate), `io`, `internal`.

**`fetch_fft(session_id, channel, lap, params, averaging)` was removed on
2026-11-13.**

**`fetch_histogram(window: Window, channel: string, params: HistogramParams)`**
*Added post-sign (2026-09-11, chart-port lane, ruling R215 item 2.)* One
channel's value distribution over `window` — idl0's histogram chart
(`chart_workspace.dart:600-606`), ported onto the engine's existing
`core/src/histogram.rs` binner.
```ts
interface HistogramParams {
  bin_mode: "count" | "width";  // how `bin_value` is read
  bin_value: number;            // a bin count (integer, 1..=4096) under "count";
                                // a bin width in the channel's own unit under "width"
  symmetric: boolean;           // widen the auto range to [-m, m] so zero sits on a bin edge
  normalise: "counts" | "fraction";
}
```
Return (JSON, not binary — see below):
```ts
interface HistogramResponse {
  bin_edges: number[];  // ascending, length counts.length + 1; bin i spans [i, i+1), last bin closed on the right
  counts: number[];     // u32 finite-sample count per bin; sums to `total`
  values: number[];     // what the chart plots: counts[i] under "counts", counts[i] / total under "fraction"
  total: number;        // u32 finite samples binned over the window
  bins: number;         // u32 bin count actually used — under "width" this is what the engine derived
}
```

**JSON, not `IDLx` bytes.** §1's binary rule exists for arrays big enough
that JSON encoding dominates the call. A histogram is a few hundred numbers
at most (`bins` is capped at **4096**, a bar per bin into a chart a few
hundred CSS pixels wide), so a binary layout here would buy nothing and cost
a decoder. `fetch_tile`/`fetch_fft` stay binary for the opposite reason.

**`values` is computed in the engine**, not derived app-side from
`counts`/`total`: no number the picture depends on is computed in JavaScript
(CLAUDE.md §2). `counts` is always the raw count regardless of `normalise`,
so a reader can always recover the sample count behind a bar. A `"fraction"`
result with `total == 0` is all zeros, never `NaN` — a chart must never be
handed a `NaN` it would draw as a gap in real data.

**Window resolution is `fetch_fft_v2`'s, unchanged** (rulings R85, R123): the
span resolves first (an unknown `lap`, or a `range` failing R119/R120, is
`invalid_argument` before any sample is read), then the channel is sliced to
it, then the *sliced* window is binned — never the whole channel. A
histogram consumes the time axis, so it is an aggregation over the window,
exactly as a single-spectrum FFT is. The channel is read one column at a
time through the byte-budgeted session cache (R203.1, R211).

**Degenerate data is an empty result, not an error.** A window with no
finite sample, a constant channel (zero-width range), or a `bin_mode:
"width"` too wide to resolve a bin all return
`{ bin_edges: [], counts: [], values: [], total: 0, bins: 0 }` — the chart
shows an empty state. A bad `bin_value` under `bin_mode: "count"` (not an
integer, or outside `1..=4096`) *is* `invalid_argument`, with `detail:
{ bin_value, max_bins }`, never silently rounded or clamped: a
silently-changed bin count changes the picture without changing the document
that states it.

Settle-bound only (§4): never a hover/pan/zoom handler.

Errors: `not_found` (unknown `session_id` or `channel`), `invalid_argument`
(an unresolvable window span, or a `bin_value` failing the `"count"`-mode
check), `io`, `internal`.

**Unchanged commands, stated so no lane guesses (ruling R117).**
`fetch_tile` (§3.5) stays session-scoped: tiles are a resolution pyramid
over the whole session and the host clips by viewport — putting a window
in the tile key would fragment the cache for no gain. `cursor_readout`
(§3.7) stays `(session_id, channels, t_us)`: a cursor is a point, and the
caller already knows which window it is in. `fetch_raster` /
`fetch_raster_meta` (above) keep no window in **this** lane — the
spectrogram's own time axis is a separate question, deferred to the T lane,
and noted here so it is not silently assumed done. `get_session`,
`list_laps`, `save_session_metadata`, `delete_session`, `rescan_tracks`
(§3.2) are session-entity CRUD and are untouched.

### 3.7 Cursor (L3)

**`cursor_readout(session_id: string, channels: string[], t_us: number)`**
`t_us`: `i64`, a point on the session's `t` axis (C1 §3.1). Called once on
cursor settle (debounced), never per pointer move (design §6).
Return:
```ts
interface CursorReadout {
  t_us: number;                          // echoes the request
  values: Record<string, number | null>; // channel_id → nearest recorded sample by t_us, null outside its recorded span — see below
}
```
*Amended post-sign (2026-09-04, lead ruling R25, wave-1 L3, closes open
question Q4).* Each channel's value is the sample **nearest** `t_us` on
that channel's own recorded `t_us` axis — the engine's existing
nearest-sample rule (`idl_rs::session::handle`) — **but only while `t_us`
lies inside that channel's recorded span.** *Amended again post-sign
(2026-09-04, ruling R31, Isaac): the clamp is removed.* When `t_us <
first` or `t_us > last` for a channel, its value is `null`: a channel
that stops (an HR strap that drops out at minute 40) must not read as a
live value for the rest of the session — "if the data stops, it stops".
Inside the span the nearest rule is unchanged. A tie (the cursor sits exactly between two samples) resolves to
the **earlier** sample. `null` therefore in exactly three cases: `t_us`
outside the recorded span (above), the channel has no samples at all, or
the channel has no recorded time axis (an empty `t_us` — a scalar or
table-column result, L3-R12/L3-R21). This replaces the original "no
sample **near** `t_us`" wording, which implied an unspecified proximity
bound; there is none.
Errors: `not_found` (unknown `session_id`), `invalid_argument` (a channel in
`channels` doesn't exist on this session — reported via `detail.channel`,
the rest of the readout is not partially returned; CLAUDE.md's
"don't block other channels" rule is about math cells, not this: a cursor
readout is one atomic answer for one instant), `io`, `internal`.

#### 3.7.1 Prepared readouts (new 2026-11-15, video overlay spec §7b, Isaac)

A readout (C2 §5.3 `Readout.*`) reads the nearest recorded sample at the
cursor on every presented frame. Rather than re-reading and re-parsing the
workbook per call, the notebook **opens** a handle once and **reads** it per
frame. Both commands are `#[tauri::command(async)]`.

**`open_readout(workbook_id: string, window: Window, names: string[])`**
Resolves each name in `names` once, by the same rule `channel(name)` uses
(C2 §5.1): a `math` definition of the workbook, else a channel of the
window's session. A definition reads the window's cached evaluation (the one
`eval_workbook_v2` and `fetch_host_channel_v2` share, keyed by the
workbook's contents and the window); if none is resident it is evaluated
here. The notebook calls this after its own `eval_workbook_v2` for the
window has finished, so in practice it is a cache hit, and it carries no
progress channel. The handle holds a reference to every resolved array, so
eviction cannot drop data under it.
`window` names the **primary** window's session (the cursor runs on its
clock, C2 §5.1 `cursor`) with `span: { kind: "session" }`, whatever span
is selected: a readout reads anywhere on the ride, and "whole ride"
(overlay spec §7a) means the ride, so `extent` is over the session.
Return:
```ts
interface ReadoutHandle {
  handle: number;                        // u32, opaque; valid until closed or replaced
  units: Record<string, string | null>;  // name -> unit label (C2 §3.3.1), null when unknown
  extent: Record<string, [number, number] | null>; // name -> exact [min, max] over the window, null with no finite sample
}
```
The bridge keeps at most 16 open handles; opening a 17th closes the oldest
(a reloaded webview cannot leak them).
Errors: `not_found` (unknown workbook or session), `invalid_argument` (a name
that resolves to nothing, or to a value with no time axis: a rank-0 scalar or
a lap or frequency axis; `detail.name`), the `workbook_*` parse kinds `fetch_host_channel_v2` raises (§2), `io`, `internal`.

**`read_readout(handle: number, t_us: number, tail?: { count: number, step_us: number })`**
`t_us`: `i64`, a point on the primary window's session clock.
Return:
```ts
interface ReadoutValues {
  t_us: number;                                // echoes the request
  values: Record<string, number | null>;       // name -> nearest recorded sample at t_us
  tail?: Record<string, (number | null)[]>;    // name -> [k-1] is the sample at t_us - k*step_us, k = 1..count
}
```
Each value follows §3.7's rule exactly: nearest recorded sample, a tie to
the earlier, `null` outside that name's recorded span. `tail` is present
only when asked for; `count` is `1..=1024` and `step_us` `> 0` (the overlay
asks for one video frame's spacing, so 2 s at 59.94 frames/s is 120). Pure
lookups on resident arrays: no file read, no parse, no evaluation.
Errors: `not_found` (a handle that was closed or replaced), `invalid_argument`
(`count` or `step_us` out of range).

**`close_readout(handle: number)`** Releases the handle. Closing an unknown
handle is not an error.

Call pattern (§4): `open_readout` on settle, when the notebook's readout
names, the primary window or the workbook's evaluation change.
`read_readout` per presented frame while playing and per pin or scrub step
while paused, under the reworded rule: never awaited by the drawing, at
most one call in flight, newest wins.

### 3.8 Device (L4)

**`ble_scan(timeout_ms: number, progress: Channel<DeviceDiscovered>)`**
`timeout_ms`: `u32`. Streams a `DeviceDiscovered` message per device found;
resolves (with no value) when the scan window ends.
```ts
interface DeviceDiscovered {
  device_id: string;      // platform BLE address/identifier
  name: string;
  rssi_dbm: number;       // i32
  service_uuids: string[]; // advertised service UUIDs, lowercase hyphenated
                            // form; [] if the advertisement carried none —
                            // added 2026-09-08 (device-status lane, R157),
                            // see "Device-status amendment" (§6)
}
```
Errors: `ble`.

**`ble_connect(device_id: string)`**
Return:
```ts
interface ConnectionInfo {
  device_id: string;
  firmware_version: string;
  connected: boolean;
}
```
Errors: `ble`.

**`list_device_files(device_id: string)`**
Return: `DeviceFile[]`
```ts
interface DeviceFile {
  name: string;
  size_bytes: number;          // u64
  session_id: string | null;   // null if the device hasn't assigned one yet
}
```
Errors: `ble`, `wifi`.

**`download_file(device_id: string, file_name: string, progress: Channel<Progress>, size_bytes?: number)`**
*Amended 2026-10-16:* with `size_bytes` (from the BLE file list) the WiFi `/files` list is skipped; the logger could fail to build it (500) on a card with many sessions.

`Progress.done`/`.total` are bytes transferred/expected.
Return:
```ts
interface DownloadResult {
  path: string;         // where the blob landed under <data>/blobs/sha256/
  sha256: string;
  size_bytes: number;   // u64
}
```
Errors: `ble`, `wifi`, `not_found` (file no longer on the device), `io`.
*Amended 2026-10-16:* `list_device_files` and `download_file` switch the
logger to WiFi over `device_id`'s managed connection when there is one,
held only for the switch and never disconnected (the same Android second-link
drop as `push_config`). `download_file` is resumable: bytes go to
`<data>/tmp/download-<device>-<session id or name>-<size>.part`, a failed or
interrupted download leaves the part, and the next call for the same file
continues it with a `Range` request. `Progress.done` counts the whole file,
resumed bytes included.

**`download_files(device_id: string, files: {name, size_bytes}[], events: Channel<TransferEvent>)`** *(added 2026-10-16)*
Downloads a batch over WiFi with SPEC §10.4's radio handoff: WiFi mode on
over Bluetooth (the managed connection; `not_found` without one), the WiFi
link verified, `POST /handoff` (the logger drops Bluetooth, and the managed
connection is retired), each file in turn by name (resumable `.part`, as
`download_file`), then `POST /wifi_off` over WiFi. A logger that refuses the
handoff is downloaded from with Bluetooth up and switched back over it.
`TransferEvent`, tagged by `kind`: `handed_off` | `started {name}` |
`progress {name, done, total}` | `done {name, result: DownloadResult}` |
`failed {name, error}` (a WiFi/Bluetooth failure fails the rest too).
Return: `{ handed_off, wifi_closed, cancelled }` — after a handoff the app
reconnects over Bluetooth; `wifi_closed: false` means the WiFi link went and
the logger leaves WiFi mode by itself within five minutes. Errors (before
any file): `ble`, `wifi`, `not_found`.

**Logger links** *(added 2026-10-19, logger link design
`2026-10-19-idl1-logger-link-DRAFT.md`)*. One Rust actor per paired logger
owns its Bluetooth link: connects, streams status, reconnects. Other
commands borrow its link through the managed connection map as before.

- **`link_watch(on_view: Channel<LinkView>)`** — every logger's current
  `LinkView` (`{device_id, info, phase, status, status_at_ms,
  pending_record, error}`; `phase`: `seeking | connecting | ready | wifi |
  handed_off | returning | forgotten`), then each change.
- **`link_pair(device_id)`** — the app wants this logger; its actor starts.
- **`link_forget(device_id)`** (removed 2026-11-13: nothing called it) — stops wanting it; the actor disconnects and
  sends `forgotten`.
- **`link_kick()`** — every actor not connected tries now.
- **`link_record(device_id, start: boolean)`** — start/stop recording in any
  phase: sent now when `ready`; during a handed-off download the session
  ends with `POST /record`; otherwise sent when the link is back. Errors:
  `not_found` (not paired), `ble`.
- **`connect_device`** now pairs and waits (≤ 20 s) for the actor's first
  connection; **`disconnect_device`** forgets. **`device_status`** reads the
  managed link only — `not_found` without one (the connect-read-close
  fallback is gone).

**`bluetooth_state()`** *(added 2026-10-19)* → `{ present, on, can_request }`:
whether the phone has Bluetooth and whether it is switched on; `can_request`
when the app can show the system's turn-on prompt (Android). Desktop reports
`on: true`.

**`request_bluetooth_on()`** *(added 2026-10-19)* → the same shape, after
Android's own "turn Bluetooth on?" prompt (asks for the Nearby devices
permission first). Errors: `permission_denied`, `ble`.

**`power_off_device(device_id: string)`** *(added 2026-10-19)* → `void`:
sends `CMD_POWER_OFF` (SPEC §7.2) over the managed connection and drops it.
The logger stops any session first; its button turns it back on. Errors:
`not_found` without a connection, `ble`.

**`cancel_wifi_transfer(device_id: string)`** *(added 2026-10-16)* → `boolean`:
stops a running `download_files` (the file in flight keeps its `.part`);
`true` when one was running.

**`push_config(device_id: string, config_json: string)`**
`config_json`: the config document as a JSON string (SPEC §8 fixes its
schema; this command validates it locally before transmission via the same
`parse_config` path core already has).
Return: `void` (resolves with no value on success).
Errors: `config_parse`, `config_unsupported_version` (local validation
failures, raised before anything is sent), `ble`, `wifi`, `config` (device
rejected the pushed config, or transport failed mid-push).
*Amended 2026-10-15:* sent over `device_id`'s managed connection when there
is one, never a second link (on Android a second link, once disconnected,
took the managed one down with it). The logger restarts to apply the config
(SPEC §7.2), so after a successful push the managed connection is removed,
as `push_firmware` does after an OTA. The app then reconnects with
`connect_device`. Without a managed connection: connect, push, disconnect.

**`connect_device(device_id: string)` / `disconnect_device(device_id: string)`**
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane, ruling
R53 Device Q4).* Satisfies wave-2 need L7-13.

`connect_device` returns `ConnectionInfo` (above) and leaves the BLE link
**open**, held in a new `state::Connections` map
(`Mutex<HashMap<String, ConnectedDevice>>`, registered in `app/src-tauri`'s
`.setup()` beside `DataDir`/`Hashes`/`Watchers`). `disconnect_device` tears
it down and returns `void`; disconnecting an unconnected device is a no-op,
not an error.

`ble_connect` above is **unchanged and stays registered**: it connects,
reads firmware, and disconnects inside its own call — this is an added
command, not a changed signature (§5). `device_status`, `device_control`
and `pull_config` below use the managed link when one exists for
`device_id` and otherwise connect-act-disconnect, so the Device tab works
either way and a dropped link degrades rather than fails.

Errors: `ble`, `not_found` (device not discoverable), `internal`.

**`device_status(device_id: string)`**
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane, ruling
R59 Q6).* Satisfies wave-2 need L7-8.

One read of SPEC §7.3's status characteristic, mirroring
`idl_transport::ble_status::DeviceStatus` field for field with
`#[serde(rename_all = "snake_case")]` on its three enums:

```ts
interface DeviceStatus {
  wifi_on: boolean | null;
  logging: boolean | null;                                 // true while recording
  battery_pct: number | null;                              // u8, percent — deprecated, see below
  sd: "ok" | "full" | "error" | "absent" | null;
  gps: "fix" | "no_fix" | "absent" | null;
  imu: "ok" | "partial" | "error" | "absent" | null;
  firmware: string | null;
  ota_pending_verify: boolean;                             // never null
  hr: string | null;                                       // raw §7.3 line value
  hr_battery_pct: number | null;                           // u8, percent
  // Added 2026-09-08 (device-status lane, R113/R157) — see "Device-status
  // amendment" (§6), resolving the wave-2 open question below.
  logging_elapsed_s: number | null;                        // u32, seconds; present only while logging === true
  battery_raw: number | null;                              // u32, unscaled ADC count; app scales itself
  battery_mv: number | null;                               // u32, mV, calibrated cell voltage (BatteryMv, firmware F9); preferred
  sd_free_mib: number | null;                              // u32, MiB; present only when sd is "ok" or "full"
  gps_fix_quality: number | null;                          // u8, raw NMEA GGA fix-quality (0-3); present when gps !== "absent"
  gps_sats: number | null;                                 // u32, satellites used; 0 is a real "searching" reading, distinct from null
  gps_hdop_x100: number | null;                            // u32, HDOP x100; optional even with a fix
  imu0: "ok" | "partial" | "error" | "absent" | "off" | null; // per-IMU state, IMU index 0
  imu1: "ok" | "partial" | "error" | "absent" | "off" | null; // per-IMU state, IMU index 1
  imu2: "ok" | "partial" | "error" | "absent" | "off" | null; // per-IMU state, IMU index 2
}
```
Every field except `ota_pending_verify` is nullable, and `null` means "the
device did not report this line" — never zero. `parse_status` already
guarantees that: unknown lines are ignored so the set may grow, and a
malformed value for a known key leaves that field `None` rather than
failing the parse. This rule extends to the fields added 2026-09-08 exactly
as written: `gps_sats: 0` is the device reporting "searching" (a real
`GPSSats: 0` line), never the same as `gps_sats: null` ("no such line" —
e.g. `gps` is `"absent"`). `battery_pct` (`Battery: NN%`) is deprecated on
the wire in favour of `battery_raw`; it stays one firmware revision for old
parsers and the app should prefer `battery_raw` (scaling it itself) whenever
both are present. `imu0`/`imu1`/`imu2` share `DeviceStatus.imu`'s enum
values plus `"off"` (disabled in the loaded config) — `"off"` never appears
on the aggregate `imu` field itself.

Errors: `ble`, `not_found`, `internal`.

**`device_control(device_id: string, command: "start_recording" | "stop_recording" | "wifi_on" | "wifi_off")`**
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane).*
Satisfies wave-2 need L7-9.

Return: `DeviceStatus` (above) — the post-transition status, so the UI
never has to guess whether the device took the instruction.

`command` maps onto `idl_transport::ble_control::ControlCommand`:
`start_recording` → `StartLogging` (0x03), `stop_recording` → `StopLogging`
(0x04), `wifi_on` → `WifiOn` (0x01), `wifi_off` → `WifiOff` (0x02). The
other five `ControlCommand` variants are **not** exposed: `CalibrateImu` is
wave 3 (SPEC §7.6), `OtaConfirm` belongs to the deferred firmware path, and
`ConfigBegin`/`ConfigCommit`/`ConfigReadBegin` are internal to
`push_config`/`pull_config`.

SPEC §7.2's ACK `0x00` means "accepted and dispatched", not "completed" —
completion is the FF04 status notify. The command therefore writes, then
polls status until the transition is observed or a bounded timeout
expires, the same pattern `list_device_files` already uses for `WifiOn` in
`commands/device.rs`. A timeout returns the last status read rather than
failing, so the UI shows what the device actually reports.

Errors: `ble`, `not_found`, `invalid_argument` (unknown `command` string),
`device_rejected` (the device returned a non-success `AckCode` — SPEC
§10.4 suspends BLE control in WiFi mode, and a reboot would abort a
recording; §2's new cross-cutting kind, ruling R59 Q4), and `internal`.

**`pull_config(device_id: string)`**
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane).*
Satisfies wave-2 need L7-10.

Return: `string` — the device's live `idl0_config.json` as a JSON string,
symmetric with `push_config`'s `config_json` argument. Drives
`ControlCommand::ConfigReadBegin` (0x09) and reassembles the chunks
through the landed `ble_config::reassemble_config_reads`;
`ble_config::configs_match` is what a caller uses for the verify half of a
push.

Errors: `ble`, `not_found`, `config` (the logger has no config file: SPEC
§7.2's `0x81` answer to READ_BEGIN, ruling R64.3; text corrected
2026-12-22), `internal` (the bytes are not UTF-8). The app answers `config`
by offering starting settings to send. Windows cannot read the ACK byte
(SPEC §14a), so there a logger with no config file rejects with `ble`.

**`list_recent_device_files(device_id: string)`**
*Added 2026-10-14 (Isaac: check for new sessions without WiFi; SPEC §7.2
`CMD_FILES_READ_BEGIN`).*

```ts
interface RecentDeviceFiles {
  total: number;        // u32, every file on the logger
  files: DeviceFile[];  // at most 10, newest first
}
```

Return: `RecentDeviceFiles`. Drives `ControlCommand::FilesReadBegin` (0x0A)
and the same FF06 read loop as `pull_config`, over the managed link when one
exists. Never switches the logger to WiFi.

Errors: `ble` (including firmware without the command, which the caller
treats as "list over WiFi instead"), `not_found`, `internal`.

**`preview_channel_registry(config_json: string)`**
*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane, ruling
R53 Device Q1).* Satisfies wave-2 need L7-12.

```ts
interface RegistryRow {
  channel_id: number;                          // u16, SPEC §5.2
  data_type: "i16" | "i32" | "u8" | "u16" | "u32";
  sample_rate_hz: number;                      // 0 = event-driven (SPEC §5.7)
  scale: number; offset: number;
  name: string; units: string;
}
```
Return: `RegistryRow[]` — a pure function of the config document, no
device I/O. It lives in the Device group because that is the only surface
that calls it; the implementation is in `core` (`scale = range / 32768` is
SPEC §3's own formula, already owned by `core::parse`, not restated in
TypeScript).

Errors: `config_parse`, `config_unsupported_version` (both already in §2's
table), `invalid_argument`, `internal`.

**Firmware / OTA** — *added post-sign (2026-09-10, lead rulings R197/R198,
firmware OTA lane).* Four commands and one event. They supersede the note
under `device_control` above that `OtaConfirm` "belongs to the deferred
firmware path": it is no longer deferred and is reached through
`confirm_firmware`, **not** through `device_control` (whose `command`
vocabulary is unchanged — the four transitions it already names).

The **state machine lives in Rust** (R198): `idl-rs-tauri` owns the push →
reboot → reconnect → confirm sequence including the reconnect retry loop,
and the app draws whatever state it is handed. Every transition is stored
(readable with `ota_state`) *and* emitted as `ota_state_changed`, so a UI
that mounts mid-flight and one that watched from the start agree.

```ts
type OtaState =
  | { phase: "idle" }
  | { phase: "downloading"; done_bytes: number; total_bytes: number | null; pct: number | null }
  | { phase: "pushing"; done_bytes: number; total_bytes: number; pct: number }
  | { phase: "rebooting" }
  | { phase: "reconnecting"; attempt: number; max_attempts: number }
  | { phase: "pending_verify"; auto_confirm_armed: boolean }
  | { phase: "confirmed" }
  | { phase: "rolled_back" }
  | { phase: "failed"; error: IpcError };
```
`downloading` occurs only for a `catalog` source, and its `total_bytes`/
`pct` are `null` until the server reports a length. `reconnecting` counts
R198's retry budget: every 3 s for 60 s, i.e. `max_attempts === 20`.
`pending_verify` means the device reports SPEC §7.3's `OTA: PENDING_VERIFY`
— the new image runs but reverts on the next reboot unless committed;
`auto_confirm_armed` is `true` only for a catalog push whose sha256
verified, in which case the state is passed through rather than waited in.
`rolled_back` means the device came back on a different version than the one
pushed. There is **no roll-back command**: rolling back is not confirming
and power-cycling the device, which the bootloader handles (R198, SPEC §4.6).

**`push_firmware(device_id: string, source: FirmwareSource, firmware_repo: string, channel: "stable" | "beta", progress: Channel<Progress>)`**
```ts
type FirmwareSource =
  | { kind: "file"; path: string }
  | { kind: "catalog"; version: string };

interface OtaOutcome {
  state: OtaState;                    // confirmed | pending_verify | rolled_back
  pushed_version: string | null;      // the catalog release's version; null for a .bin off disk
  device_version: string | null;      // SPEC §7.3 `Firmware:` after reconnecting
  auto_confirmed: boolean;            // whether this flow sent CMD_OTA_CONFIRM itself
  sha256_verified: boolean;           // always false for a .bin off disk
}
```
Return: `OtaOutcome`. `firmware_repo`/`channel` are read only for a
`catalog` source; a `file` source ignores them (they are still required
arguments — the command is a single entry point, not two). `Progress.done`/
`.total` are bytes, with `phase` `"download"` then `"ota_push"`.

Preconditions (R198): a **managed** BLE connection must exist for
`device_id` (`connect_device`), and the device must not be recording. A
device version that does not parse as semver is *not* a refusal — the app
says "unknown version" and a manual push is still allowed. The device is
driven into WiFi mode over the existing control path, exactly as
`list_device_files`/`download_file` already do.

Errors: `not_found` (no managed connection, or a `catalog` version the
repo does not publish, or a `file` path that does not exist),
`device_rejected` (the device is recording), `invalid_argument` (an empty
`.bin`), `io` (reading the `.bin`), `wifi` (the catalog fetch, the image
download, a sha256 mismatch, or `POST /ota` itself) and `ble` (the device
never came back inside the reconnect window). A `wifi` error raised by
`POST /ota` carries structured `detail`:
`{ ota_error: "rejected" | "device_error" | "transport", status_code: number | null, device_body: string }`
— SPEC §6.1's three response classes, with the firmware's own body text
verbatim so the UI quotes it rather than paraphrasing.

**`confirm_firmware(device_id: string)`**
Sends SPEC §7.2's `CMD_OTA_CONFIRM` over `device_id`'s managed link and
reports what the device says afterwards. Return: `OtaState` —
`{ phase: "confirmed" }`, or `{ phase: "pending_verify", auto_confirm_armed: false }`
if the device still reports `OTA: PENDING_VERIFY` (SPEC §7.2: the command is
a no-op in any other state, so an unchanged flag means it was not taken).
Errors: `not_found` (no managed connection), `ble`.

**`firmware_catalog(firmware_repo: string, channel: "stable" | "beta")`**
Return: `FirmwareRelease[]`, newest version first.
```ts
interface FirmwareRelease {
  version: string;            // semver, no leading "v"
  tag: string;                // the git tag verbatim, e.g. "v1.6.0-beta.1"
  name: string;               // display name, falling back to the tag
  notes: string;              // release body, markdown as authored
  prerelease: boolean;
  published_at: string;       // RFC 3339, "" if GitHub reported none
  image_url: string;
  image_size_bytes: number;   // u64
  sha256_url: string | null;  // null when the release publishes no sidecar
}
```
The public GitHub Releases API of `firmware_repo` (`"owner/name"`, from
Settings; empty by default = catalog disabled). Besides `check_app_update`
(§3.10, added 2026-10-15) **this is the only call the app makes to the
public internet**, and it runs only on "Check now" or on
opening the Firmware section with the catalog enabled — never on a timer
(R198). Only releases publishing an `idl1-firmware-<version>.bin` asset are
listed; drafts, non-semver tags and asset-less releases are omitted rather
than reported. `stable` keeps non-prereleases only, `beta` keeps everything.
Errors: `wifi` (unreachable, non-2xx, malformed body, or an empty
`firmware_repo` — refused without a round trip).

**`ota_state()`**
Args: none. Return: `OtaState` — the same value the most recent
`ota_state_changed` carried. Never fails.

**Event `ota_state_changed`** — payload `OtaState`, emitted on every
transition. Listened to with `listen()`, the same shape §3.9's
`peer_appeared` uses.

### 3.9 Sync (L11)

**`sync_status()`**
Args: none.
Return:
```ts
interface SyncStatus {
  paired_peers: PeerStatus[];
  last_sync_utc_ms: number | null;   // i64, null if never synced
  discovered_peers: DiscoveredPeer[];  // added post-sign 2026-09-09, L11 Task 14
  this_device: ThisDevice;           // added post-sign 2026-09-09, lead ruling R172
}
interface ThisDevice {
  peer_id: string;   // this device's stable wire id. Reported here, never
                     //   guessed by the app (R104): a user pairing two of
                     //   their own machines reads it off this screen
  name: string;      // this device's display name, as sent in outgoing
                     //   PairRequests and as last set by
                     //   set_sync_device_name
}
interface PeerStatus {
  peer_id: string;
  name: string;
  online: boolean;          // currently visible on the LAN via mDNS
  protocol_version: number; // u32, the peer's `/idl1/v1`-style mDNS `v=` value
                             // (added post-sign 2026-09-06, lead ruling R88,
                             // L11 Task 1) — a peer advertising a `v` this
                             // build does not speak is listed incompatible
                             // (PLAN §3) rather than omitted
  paired_at_ms: number;     // i64, ms since epoch when pairing completed
                             // (added post-sign 2026-09-06, lead ruling R88)
}
interface DiscoveredPeer {   // added post-sign 2026-09-09, L11 Task 14
  peer_id: string;
  name: string;
  protocol_version: number;  // u32, the peer's mDNS `v=` value
  address: string;
  port: number;
}
```

**`discovered_peers` (added 2026-09-09, L11 Task 14).** Peers currently
visible on the LAN via mDNS that are **not** in `paired_peers`. The two
lists are **disjoint by construction**: a paired peer appears in
`paired_peers` and only there. A peer in both would force every consumer to
decide which entry wins, and they would not all decide the same way.

It exists because ruling R104 forbids the app from *guessing* a peer id:
without this, pairing two of the user's own machines means reading a
32-character id off one screen and typing it into the other. `address` and
`port` are what the browse set already knows and what pairing needs; an
unpaired peer's row carries nothing token-adjacent.
Errors: `io`, `internal`, `sync` (a sync-layer failure while reading peer/pairing state — added post-sign 2026-09-05, lead ruling R57, to match the §2 kind table's row for `sync`).

**`this_device` (added 2026-09-09, ruling R172).** Both fields are
non-optional: `identity::load_or_create` mints the identity on first
launch, so there is no state in which it is absent, and an `Option` would
model one that cannot occur.

It rides on `sync_status` rather than a command of its own because what
peers see you as **is** sync status, and the pane that shows it already
polls this. The rename setter (`set_sync_device_name`, below) returns the
updated name, so a caller can render the new value immediately and let the
next poll reconcile.

**A rename is not retroactive.** `set_sync_device_name` changes this field
and future pairings; it does **not** change what an already-paired peer
displays for us — that name was copied into their peer file at pairing
time, and re-sending it would need a wire message this contract does not
define. A UI offering the rename must say so.

**`sync_now(peer_id: string, progress: Channel<Progress>)`**
`Progress.done`/`.total` are blobs+cells transferred/expected (a mixed unit;
`phase` disambiguates — stated explicitly, added post-sign 2026-09-06, lead
ruling R88, L11 Task 1, widened from the three named above; `app/src/ipc/sync.ts`
already documents `phase` as free-form, so this widening breaks no caller):
`"manifest" | "blobs" | "sessions" | "workbooks" | "tracks" | "profiles"`.
A run whose peer stops answering (3 items in a row fail and a TCP connect to
it fails too; 2026-12-20) stops early and rejects with `sync`, "lost contact
with <name> …", after indexing the sessions that did arrive; the last-sync time
is not moved. A retry resolves the peer's address afresh.
Return:
```ts
interface SyncResult {
  blobs_transferred: number;    // u32, successful `Blob` transfers this run,
                                 // pull and push combined. Content-addressed
                                 // session channels (`Derived`) and
                                 // `data.parquet` are counted under
                                 // `sessions_updated` instead — they are
                                 // always session-scoped, unlike a raw blob
                                 // (added post-sign 2026-09-07, lead ruling
                                 // R102, L11 Task 10 review)
  workbooks_merged: number;     // u32, workbooks installed locally by a
                                 // pull this run. A push of a workbook is
                                 // not counted: the merge it may cause
                                 // happens on the peer, whose outcome this
                                 // run never observes (the peer answers a
                                 // bare 200) (added post-sign 2026-09-07,
                                 // lead ruling R102, L11 Task 10 review)
  conflicts: number;            // u32, conflict cells created across every
                                 // workbook merge this run (design §7
                                 // per-cell merge)
  sessions_updated: number;     // u32, distinct session ids that had at
                                 // least one successful `data.parquet`,
                                 // derived-channel, or `session.json`
                                 // transfer this run (pull or push) (added
                                 // post-sign 2026-09-07, lead ruling R102,
                                 // L11 Task 10 review)
  tracks_updated: number;       // u32, successful `Track` transfers this
                                 // run, pull and push combined (added
                                 // post-sign 2026-09-07, lead ruling R102,
                                 // L11 Task 10 review)
  profiles_updated: number;     // u32, successful `Profile` transfers this
                                 // run, pull and push combined (added
                                 // post-sign 2026-09-07, lead ruling R102,
                                 // L11 Task 10 review)
  bike_log_updated: number;     // u32, bikes and bike-log entries
                                 // transferred, pull and push combined
                                 // (added 2026-10-16; progress phase
                                 // "bike_log" follows "profiles")
  sessions_decoded: number;     // u32, sessions decoded on this device from
                                 // their raw log because their `data.parquet`
                                 // did not arrive (added 2026-12-21)
  sessions_incomplete: IncompleteSession[]; // sessions this device should
                                 // have received and does not hold in full,
                                 // after decoding what it could (added
                                 // 2026-12-21)
}
interface IncompleteSession {
  session_id: string;
  start_utc_ms: number | null;  // recording start; null when the peer did
                                 // not say
  missing: ("raw_log" | "data" | "notes")[]; // "data" is `data.parquet`
  reason: string;               // from the last step that failed
}
```
**Phase `"videos"` (added 2026-10-18, lead ruling on the video lane's E2).**
A new last phase after `"bike_log"`. Video blobs (`kind: "video"`, C4 §6)
move only there, after every `session.json` has merged, so the
"not pulled when unlinked" and mobile rules can be decided against the
merged files. `done`/`total` are bytes in this phase. Video blob transfers
count in `blobs_transferred`. Blob transfers stream from and to disk (no
whole-file buffering). Video blobs have no size cap; other files keep
transport's 512 MiB cap (raised for some pulls 2026-12-21, below).

**Large sessions (added 2026-12-21).** A pulled raw log or `data.parquet`
streams to disk and may be up to 2 GiB. Derived channels, and every file
received by `PUT`, keep the 512 MiB cap. After the transfer, a session that
has a logger blob here and no `data.parquet` is decoded from that blob under a
last phase, `"decoding"` (`done`/`total` in sessions), as `import_file` would,
with its `session.json` kept. What is still missing is listed in
`sessions_incomplete`; it covers pulls only, since a device cannot see what a
peer did with a pushed file.
Errors: `sync`, `not_found` (unknown/unpaired `peer_id`).

**Added post-sign (2026-09-07, lead ruling R102, L11 Task 10 review).**
review-task10 found `SyncRunResult` (the transport-internal type
`sync_with_peer` returns) had grown three fields
(`sessions_updated`/`tracks_updated`/`profiles_updated`) past this
contract's `SyncResult`: a sync run whose only effect was a
`session.json` merge, or a track/profile last-write-wins transfer, showed
zero change under every field of the old three-field shape — a count the
UI needs and `SyncResult` lacked, which CLAUDE.md §1 pre-declares a STOP.
Ruled: the fields are right (a run that moved a session or a track and
reported "0 blobs, 0 workbooks" would be a lie to the user), so
`SyncResult` is amended to carry all six, each field's attribution
documented above exactly as `SyncRunResult`'s own doc comments define it.
Task 12 applies this amendment and the UI reads six numbers, not three.

**`pair_peer(peer_id: string, code: string)`** *Signature amended post-sign
(2026-09-07, lead ruling R104, L11 Task 12) — was `pair_peer(code: string)`
alone.* `peer_id`: the specific discovered peer (`sync_status`/
`peer_appeared`'s `PeerStatus.peer_id`) the user chose as the one currently
showing `code` on its own screen. This command never guesses which online
peer offered a code and never fans a pairing secret out to every unpaired
peer visible on the LAN — the caller names one. The UI may prefill
`peer_id` when exactly one unpaired peer is online, but always sends it
explicitly.
`code`: the 6-digit pairing code (design §7).
Return: `PeerStatus` (§3.9 above).
Errors: `sync`, `invalid_argument` (malformed code — wrong length/non-digit,
checked before `peer_id` is even resolved, so a malformed code never sends
a request), `not_found` (`peer_id` not currently visible on the LAN, or the
code that peer is offering does not recognise/has expired).

**`pairing_link()`** *Added 2026-10-16 (Isaac: QR pairing).* Starts a
pairing offer as `start_pairing` does and returns it as a QR link:
`{ link: string, code: string, expires_at_ms: number, addrs: string[] }`.
`link` is `idl1://pair?v=1&peer=<id>&name=<name>&code=<6 digits>&addr=<ip:port>…`
(`idl_transport::sync::pairing_link`), carrying this device's private
IPv4 LAN addresses and its sync server's port. Errors: `sync` (no LAN
address).

**`pair_with_link(link: string)`** *Added 2026-10-16.* Pairs using a QR
pairing link (the phone receives it from the camera through the
`idl1` deep-link scheme): tries each address in turn (5 s each) with the
same `POST /pair` as `pair_peer`, stores the peer, and remembers its
address as if discovered so `sync_now` reaches it without mDNS. Return:
`PeerStatus`. Errors: `sync` (bad link, no address answered, code refused).

**`start_pairing()`** *Added post-sign (2026-09-06, lead ruling R88, L11
Task 1).* Mints a single-use, short-lived pairing code on this side so the
other side can call `pair_peer(peer_id, code)` against it — pairing is
symmetric (PLAN §8 Q4): either side presses "Show code", the other types
it.
Args: none.
Return:
```ts
interface PairingCode {
  code: string;          // the 6-digit code to display, digits only
  expires_at_ms: number; // i64, ms since epoch (PLAN §8 Q3: 120 s lifetime,
                          // burnt after 5 failed `pair_peer` attempts)
}
```
Errors: `sync`, `internal`.

**`unpair_peer(peer_id: string)`** *Added post-sign (2026-09-06, lead ruling
R88, L11 Task 1).* Forgets a paired peer: discards its stored token and
drops it from `sync_status`'s `paired_peers` list.
Return: `void`.
Errors: `sync`, `not_found` (unknown `peer_id`).

**`set_sync_device_name(name: string)`** *Added post-sign (2026-09-07, lead
ruling R105 item 1, L11 Task 13).* Renames this device: persists `name` to
`identity.json` (keeping `peer_id` unchanged) and updates the running
`SyncState` so `pair_peer`'s outgoing request reflects it for the rest of
the process's life. Does not retroactively change what an already-paired
peer displays for us — that name was copied into their own peer file at
pairing time. `name` is trimmed; blank/whitespace-only is rejected before
anything is written.
Return: `string` — the name actually stored (trimmed).
Errors: `invalid_argument` (blank/whitespace-only name), `sync` (the
identity file could not be written).

**`peer_appeared` event.** *Added post-sign (2026-09-06, lead ruling R88,
L11 Task 1).* Not attached to any single command's `Channel` argument
(§1) — mDNS discovery runs continuously in background state (PLAN §2's
"discovery lifecycle in state"), independent of any one call's lifetime.
Emitted as a Tauri app event (`app.emit("peer_appeared", payload)`,
frontend `listen<PeerSighting>("peer_appeared", ...)`) for **any** sighting
on the LAN — paired or not — listed here the way §3.4 lists
`WorkbookEvent`'s payload shape:
```ts
type PeerSighting =              // widened 2026-09-09, L11 Task 14 / R175
  | ({ status: "paired" } & PeerStatus)
  | ({ status: "discovered" } & DiscoveredPeer);
```

**Tagged, not flagged (ruling R175).** A flat `paired: boolean` on one
widened struct was rejected: `PeerStatus.paired_at_ms` is a fact an
unpaired peer has not earned, so flattening would demote it to a nullable
field whose `null` really means "wrong variant". The tag makes the illegal
state unrepresentable and gives the frontend a discriminant to switch on.
Two separate events were also rejected — a consumer wanting "everything
that just changed" would have to subscribe to both and interleave them by
timestamp.

**Emission rule (ruling R176) — part of the contract, not an implementation
detail.** `peer_appeared` fires:

- on a **genuine appearance** — `peer_id` not currently in the discovered
  set; **or**
- when `name`, `protocol_version`, `address` or `port` **differs** from
  what is currently stored for that `peer_id`.

It **never** fires on a byte-identical re-resolve. Before this rule the
emission was level-triggered — once per underlying mDNS resolve — which was
survivable while it covered only the handful of paired peers and would have
become a per-tick firehose once widened to every device on a LAN. A plain
first-sighting-only rule was also rejected: a peer's address or port can
change while it stays continuously visible, and pairing needs the address,
so id-only edge-triggering would leave a consumer holding a stale address
with no event to tell it — trading a firehose for a silent staleness bug.

**A peer going offline emits nothing.** There is no disappearance event;
`sync_status()` polling is the only signal for a peer no longer being
visible. A consumer must not treat the absence of events as presence.

No error channel — a discovery-layer failure is not user-actionable per
event; it surfaces the next time `sync_status()` is polled.

**Library tiers Phase 1 (added 2026-10-27; spec
`2026-10-27-idl1-library-tiers-DRAFT.md` §4a).** `PeerStatus` gains
`auto_sync: "off" | "send_new" | "mirror"` (every pairing starts `"off"`);
`SyncResult` gains `blob_bytes`, `session_bytes`, `workbook_bytes`,
`track_bytes`, `profile_bytes`, `bike_log_bytes` (bytes moved per class) and
`elapsed_ms`. A second sync with a peer already syncing rejects `sync`
("a sync with <name> is already running"), for `sync_now`, `sync_selection`
and the automatic path alike.

**`peer_library(peer_id)`** (async). Return `PeerLibrary { schema_version,
sessions: PeerLibrarySession[], workbooks: PeerLibraryWorkbook[] }`; each
row carries the peer's summary fields (§4a) plus `here: "absent" | "same" |
"differs"` against this library (a local session without `data.parquet`
is `"differs"`). `not_found` if the peer isn't visible; `sync` with "the
other device is still indexing its library" on the peer's 503.

**`sync_selection(peer_id, selection, on_progress: Channel<Progress>)`**
(async). `selection = { direction: "both" | "pull" | "push", sessions?:
string[], workbooks?: string[], absent_only?: boolean }`; omitted lists
mean all. Returns `SyncResult`. `invalid_argument` names a bad direction or
a malformed id.

**`set_peer_auto_sync(peer_id, rule)`** (async). `rule: "off" | "send_new"
| "mirror"`; returns the updated `PeerStatus`, persisted atomically to
`peers.json`. `invalid_argument` for an unknown rule, `not_found` for an
unknown peer.

### 3.10 App

**`move_data_dir(new_root: string, progress: Channel<Progress>): DataDirInfo`**
*Added 2026-09-10, ruling R196; amended R197.* Moves the library to
`new_root` per C4 §1 "Moving the root" (per-file rename or
copy-verify-delete, catalog rebuilt, idempotent on rerun), then sets the
override and reopens the library. `Progress.phase` is `"move"` then
`"catalog"`; `done`/`total` count files.
Refuses if `new_root` is inside the current root, is not empty, or is on a
path the app cannot write. Desktop only. Errors: `invalid_argument`, `io`,
`unsupported_platform`, `internal`. Returns the same shape `set_data_dir`
returns.

**Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane).** New
group: `get_settings`/`set_settings`, `get_data_dir`/`set_data_dir` and the
three profile commands are app and profile state — not catalog rows, not
import, not workbook, not tiles/rasters/cursor, not device I/O, not sync.
`app/src/ipc/app.ts` is the wrapper module (§1's one-module-per-group
rule); the group's commands live in `rust/tauri/src/commands/app.rs`.

**`get_settings()` / `set_settings(settings: AppSettings)`**
Satisfies wave-2 need L7-6 (ruling R53 Settings Q1).

```ts
/** Exactly `idl_rs::store::settings::AppSettings` and C4 §1's settings.json
 *  keys — no translation layer. */
interface AppSettings {
  data_dir: string | null;
  rider_name: string;                  // "" = not set (C4 §1)
  unit_system: "imperial" | "metric";  // engine default "imperial"
}
```
Both return `AppSettings` (the state after the call).

`get_settings` calls `store::settings::load(app_config_dir()/settings.json)`,
which never fails — a missing or malformed file yields defaults (C4 §1).
`set_settings` calls `store::settings::save`, a whole-document replace
through C4 §4's primitive, staged in the file's own directory.

`set_settings` ignores the `data_dir` field of its argument and echoes the
current value in its response — `set_data_dir` below is the sole writer of
that key (ruling R59 Q5).

Errors: `io`, `internal` (`SettingsErrorKind::Encode` folds to `internal`
per §2's folding rule; `load` never fails).

**`get_data_dir()` / `set_data_dir(path: string | null)`**
Satisfies wave-2 need L7-7 (ruling R53 Settings Q4).

```ts
interface DataDirInfo {
  /** The <data> root in use for this process (C4 §1). */
  resolved_path: string;
  /** The override from settings.json, or null when the platform default is in use. */
  override_path: string | null;
  /** True when `resolved_path` differs from what `override_path` would give —
   *  the override changed and the app has not restarted. */
  restart_required: boolean;
}
```
Both return `DataDirInfo`.

`resolved_path` is the managed `state::DataDir`, resolved once at startup
and cached for the process lifetime (C4 §1) — which is precisely why
`restart_required` is a real condition and not defensive coding.
`set_data_dir` writes only the `data_dir` key, read-modify-write,
preserving `rider_name` and `unit_system` (ruling R59 Q5); it does **not**
move existing files, and C4 §1 requires the UI to state that before
committing a change ("old data left at `<old path>`").

Errors: `invalid_argument` (a relative path, or one the app cannot
create), `io`, `internal`.

**`list_profiles()` / `save_profile(profile: BikeProfile)` / `delete_profile(profile_id: string)`**
*`save_profile` and `delete_profile` were removed on 2026-11-13: nothing called them.*
Satisfies wave-2 need L7-11.

```ts
interface BikeProfile {
  profile_id: string; profile_name: string;
  created_at_ms: number; updated_at_ms: number;   // i64
  /** The SPEC §8 device-config document, stored and pushed verbatim. */
  config: Record<string, unknown>;
}
interface ProfileLoadReport {
  profiles: BikeProfile[];                        // sorted by profile_name ascending
  /** Files that failed to parse — never a failure of the whole load. */
  skipped: { path: string; reason: string }[];
}
```
`list_profiles` returns `ProfileLoadReport`; `save_profile` returns the
`BikeProfile` as written; `delete_profile` returns `void`. Thin over
`store::profile::{load_all, save, delete}` against `<data>/profiles/*.idl0p`
(C4 §2).

Core's `profile::delete` is idempotent — it no-ops on a missing file — but
the command layer raises `not_found` when the file is absent, so a delete
of a stale id doesn't silently succeed.

Errors: `not_found` (delete of an unknown id), `invalid_argument` (a
`config` that is not a JSON object), `io`, `internal`.

**`verify_data_dir(repair: boolean) -> VerifyReport`**
*Added post-sign (2026-09-06, L8x, ruling R86 Q8).* Runs whole-`<data>`-tree
maintenance (C4 §7's numbered check list), not a catalog read — it scans
every session, blob, workbook and track under `<data>`, none of which is a
single catalog row, which is why it sits here beside
`get_data_dir`/`set_data_dir` rather than in §3.2 Catalog.

```ts
interface VerifyReport {
  findings: { severity: "info"|"warning"|"error"; path: string; message: string }[];
  quarantined: QuarantineEntry[];   // empty unless repair === true
  elapsed_ms: number;
}
```

`repair: false` is `store::verify::verify` unchanged — read-only, returns
`findings` with an empty `quarantined`. `repair: true` additionally runs
the C4 §7 repair pass: findings #1 and #5 (a `blobs/` or `derived/`
file whose own SHA-256 disagrees with its path) are moved into
`tmp/quarantine/<uuid>-<original-name>` with a sidecar
`tmp/quarantine/<uuid>.json` (C4 §2 amendment) and appear in the returned
`quarantined` array; finding #9 (a stale catalog foreign key) still
auto-triggers the §5 rebuild as C4 §7 already specifies. `verify_data_dir`
is the **only** caller of the quarantine-producing repair path — the sole
route bytes take from "corrupt inside `<data>`" to `tmp/quarantine/`
(`list_quarantine`/`resolve_quarantine`, §3.2, only ever read or resolve
what this command filed).

Errors: `io`, `internal`.

**`check_app_update(current: CurrentBuild): AppUpdate | null`**
*Added 2026-10-15.* Checks the app's own release feed on GitHub
(`saucyeng/idl1-app`, public API, no token) for a release on
`current.channel` newer than the running build; `null` means up to date.
The channel is the build's own unless Settings ▸ About picked another.
Wrapper: `app/src/ipc/appUpdate.ts`; transport: `idl_transport::app_release`.

```ts
type AppChannel = "stable" | "beta" | "nightly";
interface CurrentBuild {
  channel: AppChannel;        // the channel to check
  build_channel: AppChannel;  // the channel the running build was made for
  version: string;      // the running build's semver (tauri.conf.json)
  build: number;        // u64, its CI run number (the APK versionCode); 0 = unknown
}
interface AppUpdate {
  channel: AppChannel;
  label: string;          // "0.2.0", or "build 19" on nightly
  build: number | null;   // u64, from the title's "(build <n>"; null if absent
  switch: boolean;        // channel != build_channel: a switch, not an update
  notes: string;          // release body, markdown as published
  published_at: string;   // RFC 3339, "" if GitHub reported none
  page_url: string;       // the release's web page
  apk_url: string | null; // the arm64 APK, null when the release carries none
}
```
`stable` takes the newest `vX.Y.Z` release; `beta` the newest semver tag
including prereleases (so beta also sees the stable release after it);
`nightly` reads the moving `nightly` release. A check of another channel
than `build_channel` is a **switch**, and that channel's latest release is
always returned, older or not; it installs because every APK carries the
same `versionCode` (docs/RELEASING.md). On the build's own channel, nightly is newer by build number,
the title's `(build <n>`, and beta/stable by semver. Drafts and non-semver tags are never offered.
Errors: `wifi` (unreachable, non-2xx, malformed feed, a nightly title with
no build number).

---

### 3.11 Bike log (added 2026-10-16)

Bike-log spec `2026-10-16-idl1-bike-log-DRAFT.md`; one file per bike holds
the bike and its log. Types are core's
`idl_rs::store::bikelog` serialised as is (`Bike`, `Entry`,
`EntryVersion`, `RunningSheet`, `SessionBikeLog`; `kind` is `"note"` or
`"sheet"`). All are `async`.

- **`list_bikes()`** → `Bike[]`, sorted by name.
- **`bike_for_name(name: string)`** → `Bike`: the bike with that name
  (trimmed, case ignored), created with a slug id when there is none. The
  logger's bike name goes through this.
- **`create_bike(naming: BikeNaming)`** → `Bike` (2026-11-20, whole-bike sim
  spec §12). `BikeNaming`: `{ initials, year: number | null, make, model,
  size: string | null, variant: string | null }`. Id `IA-23-GT-Force`, name
  "IA 23 GT Force"; a taken id gets `-2` (never overwrites); a new `uid`.
- **`copy_bike(from_id, naming: BikeNaming, kind: "variant" | "copy")`** →
  `Bike`: the source's linkage, drivetrain, photo and model under a new id
  (a variant adds ` - <variant>` / `--<variant>`), no log or calibrations.
  A variant sets `variant_of` (a variant of a variant points at the real
  bike); a copy sets `copied_from`.
- `Bike` gains `uid?`, `variant_of?`, `copied_from?`, `model?: { make,
  model, year?, size? }` and `model_updated_at_ms?`. Saving a bike whose
  `uid` differs from the file on disk is refused (`conflict`); sync keeps
  such an arrival alongside as `<id>-2`.
- **`get_bike_parameters(bike_id)`** → `{ specs: ParamSpec[], own, effective,
  masses: MassTable, variant }` (2026-11-20). `ParamSpec`: `{ key, label,
  unit, family, kind: "number" | "text", logged }`, the shared vocabulary
  (core `calibration::params`; the setup sheet's keys are among them).
  `own`: the bike file's `parameters`; `effective`: those with the log's
  running sheet now on top; `masses`: core `mass_table` of `effective`.
- **`set_bike_parameters(bike_id, values, note)`** → the same view. `null`
  clears a value. On a real bike the `logged` keys become one log note with
  `note` as its text; the rest, and every key on a variant, set `parameters`.
- **`save_bike(bike: Bike)`** (removed 2026-11-13: nothing called it) → `Bike`: merged with the copy on disk, per
  part.
- **`get_bike_log(bike_id: string)`** → `{ entries: { entry, current,
  in_conflict, heads, deleted }[], running_sheet, skipped: string[] }`. The
  running sheet is as of now; `heads` (newest first) are the texts to pick
  from when `in_conflict`.
- **`save_bike_log_entry(entry: Entry)`** → `Entry`: a new entry or new
  versions of one, into its bike's file (the bike must exist) (an edit is a new version naming its parent; a delete is
  a version with `deleted: true`). Merged with the copy on disk, so no
  version is lost.
- **`attach_bike_log(session_id: string, bike_id: string)`** →
  `SessionBikeLog`: sets the session's `bike_id`, `bike` and `bike_log`
  (C1 §6) from the bike's log, using the catalog's start and duration.
  Running it again re-attaches (the ride form, after a bike change).

Errors: `invalid_argument` (an id that isn't a safe file name, or no such
bike), `not_found` (session), `io`.

**`ride_summary(session_id: string)`** (§3.2, added 2026-10-16, `async`) →
`{ avg_hr_bpm, max_hr_bpm, distance_m }`, each `number | null`: the ride
form's totals, worked out in core (`session::summary`). Heart rate ignores
zero samples; distance leaves out GPS steps made below 2 km/h. Errors:
`not_found`, `io`.

**`export_sessions_fit(session_ids: string[], path: string)`** (§3.2,
added 2026-11-05 as `export_session_fit(session_id, path)`; several sessions
2026-12-01, `async`) → `{ path: string, bytes: number, laps: number,
skipped_session_ids: string[] }`. Writes the sessions as ONE Garmin FIT
activity to `path` (the app takes it from a save dialog): sport cycling, GPS
track, heart rate when present, records in time order, and each session's
`laps[]` as splits using each lap's effective `lap_time_ms` (a session with
no laps is one whole-session lap; `laps` counts lap messages written).
Distance accumulates across sessions without the gaps between them; elapsed
time is first fix to last, timer time the sum of the sessions' own spans; a
fix at or before the previous one's time (overlapping sessions) is dropped.
Sessions without GPS fixes are left out and listed in `skipped_session_ids`.
Engine: `idl_rs::export::write_fit_merged`. Writes `<path>.fit.part` and
renames, so a failure leaves no file under `path`. idl0's "Export .fit".
Errors: `not_found`, `invalid_argument` (no ids, or no session has GPS
fixes), `io`.

`get_session`'s `SessionDetail` (§3.2) gains `bike_id: string` (`""` = not
attached) and `bike_log: SessionBikeLog | null` (amended 2026-10-16), read
from `session.json` (C1 §6).

### 3.12 Video (added 2026-10-16)

Video spec `2026-10-16-idl1-video-DRAFT.md`, step 1. Types are core's
`idl_rs::video` serialised as is. `VideoLink` is one C1 `videos` entry.
Wrapper module `app/src/ipc/video.ts`. All are `async`.

- **`link_video(session_id: string, path: string, on_progress:
  Channel<Progress>)`** → `VideoLink`. Reads the container first (phase
  `"probing"`), so a file that isn't a readable MP4 or misses the session
  is refused before anything is copied; then streams the file into
  `blobs/` (phase `"copying"`, bytes; skipped when the blob already
  exists). Order amended 2026-10-18 (video lane self-ruling). Estimates the offset (GPMF GPS time,
  else container creation time, else `manual` at the session start;
  idl0's estimator, IDL0_SPEC §33.3) and appends the entry. Linking a
  file that is already linked, even if unlinked, returns that entry
  re-linked with its offset kept.
- **`match_videos(paths: string[])`** → `{ path, session_ids: string[],
  error: IpcError | null }[]`: the sessions each file's time span overlaps,
  for the drop and inbox flows. Reads only the container header.
- **`set_video_offset(session_id: string, blob_sha256: string, offset_s:
  number)`** → `VideoLink` with `sync_method: "manual"`.
- **`reestimate_video_offset(session_id: string, blob_sha256: string)`** →
  `VideoLink`. The only way a manual offset is replaced.
- **`unlink_video(session_id: string, blob_sha256: string, delete_file:
  boolean)`** → `VideoLink` (the tombstone). `delete_file` removes the
  blob on this device only, and only when no other session's live entry
  references it; otherwise it is ignored and the blob is kept.

**Playback bytes are not a command.** The app registers the URI scheme
`idl1-video`, which serves `GET <sha256>` with single-range `Range`
support and `Content-Type: video/mp4`. It serves only blobs referenced by
a live (not unlinked) `videos` entry, and answers `404` otherwise. The
request logic is a function in `idl-rs-tauri`, registered on the builder
in `app/src-tauri` (video spec §10 item 5). `ipc/video.ts` builds the URL
with `convertFileSrc(sha256, "idl1-video")`, which gives the right form
per platform (`http://idl1-video.localhost/…` on Windows and Android).
No video bytes cross IPC.

New error kinds (§2's vocabulary, prefix `video_` from core's
`VideoError`): `video_parse` (not an MP4 we can read; `detail.reason`),
`video_no_overlap` (`detail`: `{ video_start_utc_ms, video_end_utc_ms,
session_start_utc_ms, session_end_utc_ms }`, all i64 UTC ms),
`video_ambiguous` (`detail.session_ids`; from the inbox only),
`video_no_time` (no GPMF GPS time and no container creation time, so there
is nothing to match by; no detail. `match_videos` returns `session_ids: []`
with it and the inbox moves the file to `failed/`; `link_video` never
raises it, linking as `manual` at offset 0 instead. Added 2026-10-18,
lead ruling). Plus `not_found` (session or entry) and `io`.

`get_session`'s `SessionDetail` (§3.2) gains `videos: VideoLink[]`: live
entries only, in `session.json` order, each with `on_device: boolean`
(its blob is present here) and `other_links: number` (u32, how many other
sessions hold a live entry for the same `blob_sha256`; the unlink prompt
ticks "also delete the video file" only when it is 0. Added 2026-10-18,
lead ruling).

### 3.13 Crash reports (added 2026-10-21)

Local only; nothing leaves the device unless the user shares it
(`docs/superpowers/specs/2026-10-21-idl1-crash-reports.md`). Reports live
in `<app data dir>/crash/`, not `<data>`.

**`crash_reports() -> CrashReport[]`** (async). Pending reports, newest
first, at most 10. `CrashReport = { id: string, at_ms: number, text: string }`:
`id` is the report's file name, `at_ms` when it was written (ms since the
Unix epoch), `text` the report (at most 64 KiB). On Android it first collects
the last run's exit reasons into reports. Errors: `io`.

**`dismiss_crash_reports(ids: string[])`** (async). Moves those reports to
`crash/seen/`. Errors: `invalid_argument` (an id that is not a plain file
name), `io`. An id already gone is not an error.

**`note_app_exiting()`** (sync, added 2026-12-20). The app is about to exit on
purpose; the UI calls it right before an update's `install()`. A panic from
then on is shutdown noise (on Windows tao can panic while the updater exits the
process), so its report is written to `crash/seen/` and not listed at the next
launch. `RunEvent::Exit` does the same on the Rust side. Touches no file; no errors.

**`share_crash_report(text: string)`** (async). Android: opens the share
sheet with `text`. Errors: `unsupported_platform` off Android, `io`.

### 3.14 Track editor (added 2026-11-05)

The gate editor over a satellite map
(`docs/superpowers/specs/2026-11-05-idl1-track-editor.md`). Saving is
`save_track` (§3.2). Unlike the map cell (§3.5, C2 §5.3), these commands
carry latitude and longitude: the basemap is Web Mercator and gates are
stored in degrees.

**`fetch_session_fixes(window: Window, colour_by: string | null, budget: number)`**
(async) → raw bytes, `IDLL` v1: the `IDLG` v1 layout of §3.5 under magic
`"IDLL"`, with `x` the longitude and `y` the latitude (decimal degrees, `f64`),
`t` session seconds, `c` the colour-by channel at each fix when asked for.
Decimated exactly as `fetch_gps_trace_v2` is, so both maps keep the same
points. Errors as `fetch_gps_trace_v2`: `not_found` (session, colour channel),
`invalid_argument` (budget outside `1..=65536`, unresolvable window).

**`preview_track_runs(session_id: string, lap_timing: LapTiming | null, sector_gates: SectorGate[])`**
(async) → `{ runs: { start_secs, end_secs, duration_secs, kind }[], reference_polyline: GpsFix[] }`.
The runs lap detection finds on the whole session with these gates (seconds
on the session clock; `duration_secs` is the lap time; `kind` is `"normal"`,
`"out"` or `"in"`, as `LapDetail.kind`), and the reference run's fixes, every
one: the first normal run, else the first run of any kind. Empty when nothing
is caught or `lap_timing` is `null`. Errors: `not_found` (session).

**`fetch_map_tile(source: string, z: number, x: number, y: number)`** (async)
→ raw image bytes. `source` is `"esri_world_imagery"`. Served from
`<app cache>/map-tiles/` when cached, else fetched by `idl-transport` and
cached. Errors: `invalid_argument` (unknown source, `z > 19`, `x`/`y` outside
`0..2^z`), `not_found` (neither cached nor fetchable: offline, or no such
tile; the map draws it blank).

**`suggest_venue(lat_deg: number, lon_deg: number, exclude_track_id: string | null)`**
(async, added 2026-12-05) → `{ venue_name: string, track_id: string,
track_name: string, distance_m: number } | null`. The venue of the track
nearest the point among tracks that have one, when it comes within 2 km;
`null` otherwise. A track's distance is to its nearest recorded position: a
point of its reference line or an end of any of its gates (local east-north
plane at the point). `exclude_track_id` leaves out the track being edited.
The track forms pre-fill an empty venue with it. Errors: `invalid_argument`
(not a position: non-finite, |lat| > 90 or |lon| > 180), `io`.

### 3.15 Drivetrain simulator (added 2026-11-19)

The Simulate tab (`docs/superpowers/specs/2026-11-19-idl1-drivetrain-sim-DRAFT.md`).
The tab edits points on the bike's photo in **pixels**; every pixel ↔ metre
conversion is Rust's (`PhotoFrame`: the two axle centres clicked and the
wheelbase), so the metres the bike file keeps are never computed in
JavaScript. Results come back in metres with the frame, and the tab maps
them onto the photo to draw. Sim errors fold into `invalid_argument`
(a point missing, a linkage that locks before full travel, a chain that
can't close the loop, bumps out of range) and `not_found` / `io` (the bike
or its photo).

`SetupPx`: `{ photo_file: string | null, wheelbase_m, rear_travel_m, points:
{ [name]: [x, y] }, rollers: RollerPx[], surfaces: SurfacePx[], params:
DrivetrainParams }`. Point names: `rear_axle`, `front_axle`, `main_pivot`,
`horst`, `ss_rocker`, `rocker_frame`, `shock_frame`?, `shock_rocker`?,
`imu0`, `bb`, `cage_pivot`, `upper_jockey`, `lower_jockey`. `RollerPx`:
`{ name, body, centre_px, teeth: number | null, radius_mm, span: "top" |
"lower", side: "over" | "under", inertia_kgm2, enabled }`. `SurfacePx`:
`{ name, body, polyline_px, side: "above" | "below" }`. `body` is
`"front_triangle" | "chainstay" | "seatstay"`. `DrivetrainParams` carries
the drivetrain's numbers with their units in their names (Rust
`idl1_bridge::commands::simulate::DrivetrainParams`). The derailleur's
spring, pull and clutch free play are as measured at the lower jockey's
centre along the chain (`spring_force_n: [[deg, N], …]`, `pull_force_n`,
`clutch_free_play_mm`); the bridge turns them into the cage's torques and
play angle with the drawn cage (pivot to lower jockey) as the lever arm.

**`get_sim_setup(bike_id: string, frame: PhotoFrame | null)`** (async) →
`{ bike_id, has_linkage, has_drivetrain, frame, setup: SetupPx | null,
params, wheelbase_m, rear_travel_m, photo_file }`. The bike file's
`linkage` and `drivetrain` (a GT Force-shaped linkage and a typical
drivetrain when absent) in pixels of `frame`, or of the frame saved with
the photo when `frame` is null; `setup` is null with neither.

**`save_sim_setup(bike_id: string, setup: SetupPx)`** (async) → as
`get_sim_setup`. Converts to metres and saves the bike file's `linkage`
(keeping its fork travel and shock length) and `drivetrain` (with the photo
and its frame), each newer-wins.

**`set_bike_photo(bike_id: string, path: string)`** (async) → `string`,
the file name: the photo copied to `bikes/<bike_id>.photo.<ext>` (JPEG, PNG
or WebP), replacing an earlier one.

**`get_bike_photo(bike_id: string, file: string)`** (async) → raw bytes.

**`sim_kinematics(setup: SetupPx, gear: number, samples: number)`** (async)
→ `{ gears: GearCurves[], failed: [gear, why][], anti_squat_pct:
(number | null)[][], cog_height_m, snapshots: Snapshot[], unclosed:
[travel_mm, why][], drawn: Snapshot | null, chain_links, photo_links:
number | null, chain_fit: [lo, hi] | null, frame }`. With
`params.chain_from_photo` (default on, not saved) the chain's length is the
loop round the points as photographed (`photo_links`, fractional) to the
nearest even link, used for the kinematics, the run and the save. A placed
`centre_of_mass` point (saved in the linkage's points) sets `cog_height_m`
over `params.cog_height_m`. Travels where the chosen gear's loop doesn't
close are listed in `unclosed`, not silently left out. Every gear's growth (mm), kickback
(° of crank), cage angle (° forward; through travel it follows one branch
from the previous sample), loop change at a held cage (mm), top span (mm),
clearance to each surface (mm), roller contact and squat angle (° above the
ground, null where undefined) at `samples` travels (2–81), and gear `gear`
drawn at each (chain pin line, `pins` one per link, wheels, linkage points,
surfaces, and `squat`: `{ axle, ic, point, contact, front_contact,
angle_deg }`, metres; Cossalter §6.1.3). `anti_squat_pct` per gear and
sample, at `params.cog_height_m` (default 1.1 m, not saved). `drawn`: the
bike as photographed (topped out, the photo's gear, the cage at its drawn
angle, whatever the chain's length), for the setup view. `chain_fit`: the
chain lengths (links) that close the loop in every gear through travel.

**`sim_suspension(bike_id: string, setup: SetupPx)`** (async) →
`SuspensionView` (added 2026-11-20). The springs at the drawing `setup` with
the bike's parameters: `travel_mm[41]` and at each `shock_stroke_mm`,
`leverage` (wheel travel per shock stroke), `rear_force_n` and
`rear_force_fast_n` (the shock's force at the wheel, isothermal and
adiabatic); `fork_mm[41]` with `fork_force_n`, `fork_force_fast_n` (along the
legs); `mass_kg` (rider and bike, no pack), `sprung_load_n: [front, rear]`
(static, less unsprung weight, from the centre of mass point), `rear_pct`;
`rear_sag`, `fork_sag`: `{ stroke_mm, pct, wheel_mm | null } | null`;
`tests`: every log note that set `fork.sag_mm` or `shock.sag_mm`, as
`{ at_ms, end: "fork"|"shock", psi, carried_kg, measured_mm, predicted_mm,
fitted_mm | null }`, each with the parameters of its day; `fork_fit`,
`shock_fit`: `{ piston_area_cm2, positive_volume_cc, negative_volume_cc,
rms_mm, unknowns: 1|2, values }` (`values` ready for
`set_bike_parameters`) or null; `assumed`: the defaults standing in for
missing parameters, in words. Rear arrays are empty without both shock eyes.
Errors: `NotFound` (bike), `InvalidArgument` (drawing).

**`read_geometry_table(image: number[] | null, path: string | null)`**
(async) → `GeometryTable` (added 2026-11-20): a maker's geometry table in a
screenshot, given as encoded bytes (pasted) or a file (dropped). The
platform's OCR finds the words (Windows.Media.Ocr; elsewhere `Internal`),
`idl_rs::calibration::geometry_table::parse` reads them: `{ sizes: string[],
rows: [{ label, key: string | null, values: number[][] }] }`, `key` a
`geometry.*` parameter, `values` per size in mm or degrees, several where
the cell lists settings ("435 / 445"). Errors: `InvalidArgument` (no image,
not an image, no header of size names), `Io` (file).

**`run_drivetrain_sim(setup: SetupPx, gear: number, input: BumpTrain,
ride: RideRequest | null, replay: ReplayRequest | null, progress: Channel<Progress>)`** (async) → raw bytes, a **sim result**,
`IDLM` v1 (Isaac, 2026-11-19, whole-bike sim loop spec D1; replaces the
`IDLS` v1 run layout, whose magic collided with `fetch_scatter`'s).

```
"IDLM", u32 version (1), u32 header length, header (UTF-8 JSON),
zero padding to a multiple of 4, then f32 little-endian:
  frame times [frame] (s)
  each track's values [frame][count][dims], in header order
  (dims: xy 2, xyz 3, angle 1, scalar 1)
header: { "format": "sim-result", "frames": n,
          "components": { <name>: { ...the component's own metadata } },
          "tracks": [ { "name", "component", "kind": "xy"|"xyz"|"angle"|"scalar",
                        "count", "unit", "labels"? } ] }
```

`ride` (added 2026-11-20): `{ bike_id, bump_height_m, bump_length_m,
pedal_torque_nm? (0), cadence_rpm? (80) }`; with a torque the rider pedals
(`idl_rs::sim::ride::Pedalling`, anti-squat from the gear's kinematics).
Given, the bike's rear end (its masses, shock spring and pressure, clicks,
rear tyre pressure; `idl_rs::sim::ride`) rides over `count` bumps of that
shape at the train's speed, spacing and lead, and the chain runs on the
travel that gives; the train's sag, depth, times and jolt are unused, the
terrain track draws those bumps, and the drivetrain component gains the
scalar tracks "Tyre force" and "Shock force" (N) and "Tyre deflection" (mm,
2026-11-21) and the field `rim_strikes` (times the rim pinched the tyre;
the tyre is `idl_rs::sim::tyre`, from `rear_tyre.psi`, `.width_in`,
`.insert_height_mm` and a DH casing read from `.model`). Errors as below, plus
`NotFound` (bike) and `InvalidArgument` without shock eyes or for a bump
under 5 cm long.

`replay` (added 2026-11-21, sim spec §5): `{ session_id, from_s, to_s,
cutoff_hz? (100) }`, a stretch of a library session (s from its first
sample, at most 120 s) drives the run instead of the train, and `input`
and `ride` are unused. IMU0 is turned into the bike's side plane by the
calibration the session's bike had then and low-passed at `cutoff_hz`;
the rear travel is the physics estimator's (`idl_library::replay`, which
runs `estimate_physics` over the stretch and so writes the session's
physics derived file; a calibration with no current physics fit is fitted
on the whole session first, solving all of it once); speed is GPS. The
travel is held within this bike's travel, the ground is drawn flat, and
the drivetrain component gains the scalar track "Speed" (m/s) and the
field `travel_unsolved` (0-1: the share of the estimator's travel that was
unsolved or outside 0..travel, bridged; the travel is then low-passed at
40 Hz). Progress:
`"estimating travel"`, `"reading IMU0"` (no total), then `"simulating"`.
Errors: `NotFound` (session), `InvalidArgument` (no calibration, or one
without a forward direction; a stretch out of range; no solved travel or
GPS in it), `Internal` (the estimator's solve failed).

A new component adds tracks, not a version. A drivetrain run has one
component, `drivetrain`: `{ gear, nodes, wheels: [{ role, radius_m, teeth }],
summary, frame, input }`, and the tracks `chain` (xy × nodes, m), `points`
(xy, labelled with the moving points' names, m), `wheel_angle` (angle,
labelled with the wheels' roles, rad), then one `scalar` track per channel
under its name and unit ("Cage angle", deg; "Top span tension", N; …).
A second component, `terrain` (2026-11-19), is the ground the rear wheel
follows, for drawing it rolling over: `{ wheel_radius_m, window_m }` and the
tracks `ground` (xy × 301, m: the ground under a 3 m window centred on the
rear axle, in the bike's frame, so it scrolls past) and `distance` (scalar,
m travelled). The ground is the bump train's travel above sag laid out at
its speed (a rigid tyre on a level frame), not a terrain model; the tyre's
bottom touches it in every frame.
Encoder `idl1-bridge::sim_result_wire`, decoder `app/src/ipc/simResult.ts`;
wire golden `idlm-v1`. `BumpTrain`: `{ speed_mps, depth_m, sag_m,
compress_s, rebound_s, chassis_g, count, spacing_s, lead_s }`. Progress:
`phase` `"simulating"`, `done` of `total` 1000. Runs are at most 120 s of
simulated time.

### 3.16 Physics solver (added 2026-11-23)

The physics estimator over a stretch of a ride, from the app. Its outputs
land in the ride's derived files (C1 §5, `derived_kind` `"physics"`) and
every opener (this bridge's `load_lazy_session_handle`, the CLI's
`workbook eval`) hands them to the session under plain names through
`idl_library::estimated::apply_estimated_channels`: `Physics front travel (mm)`
on disk reads as `Front travel (mm)`. Several solves of one ride merge, the
newest winning where they overlap, with a `NaN` each side of a gap between
solved stretches. `wheel_travel` and `attitude("steer")` read these
channels and never the older filter (IEKF), whose own outputs are renamed
`IEKF front travel (mm)` etc. The evaluation cache key includes the ride's
derived file names, so a solve re-evaluates.

| Command | Args | Returns | Notes |
|---|---|---|---|
| `solve_physics` | `session_id`, `from_us: i64`, `to_us: i64`, `progress: Channel<Progress>` | `SolveSummary { session_id, solved_s, windows, failed_windows, front_median_mm, rear_median_mm, fitted_geometry, seconds }` | Async. µs since the ride's first sample. Progress phase `"solving"`, `done` of `total` windows: first `0` with no total, then `0` of `total` once the windows are planned (after a bike fit, before the force identification and the first window; 2026-12-20), then after each window. One at a time: `conflict` while another runs. A first solve of a bike fits its geometry from the whole ride first. Cancelled: `internal` with `detail.cancelled: true`, nothing written. |
| `cancel_solve_physics` | — | `bool` | Stops the running solve after the windows under way; `true` when one ran. |
| `physics_coverage` | `session_id` | `[i64, i64][]` | Async. The stretches solved, µs since the ride's first sample (the merged front travel's runs); empty when never solved. The app's "Solve automatically" setting reads it so a covered lap is not solved again. |

### 3.17 Overlay export (added 2026-11-23)

Video step 3. The webview draws each frame's readout layer (the canvas's
readout cells at their boxes) to a transparent PNG and streams it; the
person's own ffmpeg (never bundled, Isaac 2026-11-23; at least 6.0)
composites it over the linked clip: the clip trimmed, fitted into its box
on a black frame, the PNGs laid on top, with the clip's audio. The options
are ffmpeg's own (Isaac, 2026-11-23: no draft/full): the encoder (whichever
of `libx264`, `libx265`, `h264_nvenc`, `hevc_nvenc` the ffmpeg has),
constant quality 14–40 (`-crf`, or `-cq` on NVIDIA) and speed
`fast`/`medium`/`slow` (x264/x265 presets `veryfast`/`medium`/`slow`,
NVIDIA `p2`/`p4`/`p6`); the app picks the frame size (source, or a short
side of 1440, 1080 or 720).

| Command | Args | Returns | Notes |
|---|---|---|---|
| `ffmpeg_info` | `path: string \| null` | `FfmpegInfo { path, version, usable, problem, encoders }` | `null` runs `ffmpeg` on PATH. `version` `major.minor`; a git build (`N-…`) is usable with no version. |
| `start_overlay_export` | `request: { video_sha256, clip_from_s, duration_s, width, height, fps, video_box: {x,y,w,h}, encoder, quality, speed, out_path, ffmpeg }` | `u32` job id | Sizes even; the box inside the frame. `not_found` when the clip is not linked or ffmpeg is missing or too old (`detail.ffmpeg`, `detail.version`). |
| `push_overlay_frame` | raw body: one PNG; header `x-export: <id>` | — | Raw bytes, never JSON. `io` with ffmpeg's last stderr line when it stopped taking frames. |
| `finish_overlay_export` | `id` | `ExportDone { path, bytes, seconds }` | Closes the pipe and waits for the file. |
| `cancel_overlay_export` | `id` | `bool` | Kills ffmpeg and deletes the partial file. |

## 4. Interaction budget

From the principle "nothing on the interaction path waits on IPC" (design
§3, §6; reworded 2026-11-15 from "no IPC on the interaction path"). The one
command called per frame is `read_readout` (§3.7.1), never awaited by the
drawing, one call in flight, newest wins:

**Never called on a hot path** (every render frame, every pointer-move
event): `fetch_tile`, `fetch_raster`, `cursor_readout`, `eval_workbook`.

- **Hover** never calls `cursor_readout`. It reads the per-pixel-column
  `(min, max, mean)` stats already shipped in the tile's column region
  (§3.5) — that's what that region is *for*. `cursor_readout` fires once,
  on cursor **settle** (debounced), for the cross-channel numeric readout a
  hover panel shows once the pointer stops.
- **Zoom** is quantised to tiers. During a pinch/scroll gesture the current
  tile's picture scales via a canvas/CSS transform — no IPC. `fetch_tile` at
  the new tier is called once, on **settle**.
- **Pan** is translation: the picture slides locally; `fetch_tile` is called
  only for newly exposed edge tiles, on settle. Playback prefetches ahead of
  the playhead — also `fetch_tile`, but proactive and off the interaction
  path (it runs on a timer/lookahead, not in response to a gesture frame).
- **Density views** (`fetch_raster`) follow the same settle rule as
  `fetch_tile` — recomputing a spectrogram or 2-D histogram per pointer
  move would be strictly worse than the tile case, so it gets at least as
  strict a budget.
- **`eval_workbook`** runs on cell content change (debounced by the code
  editor — not per keystroke), on a `watch_workbook` file-change event, and
  once on workbook open. It is never called per animation frame.

**Fine to call any time, not gesture-bound** (cheap, or explicit user
action rather than a continuous gesture): `engine_version`, `list_sessions`,
`get_session`, `list_laps` (settle-bound alongside `get_session`, never a
hot path — round 2), `rebuild_catalog`, `list_workbooks`, `list_tracks`,
`get_track` (explicit track-detail open, settle-bound like `get_session`;
never on a hot path), `list_importers`, `import_file` (explicit user action on the Data tab —
picking a file to import is never a chart gesture), `open_workbook`,
`save_workbook` (explicit save action), `watch_workbook` (one-time
subscribe), `ble_scan`/`ble_connect`/`list_device_files`/`download_file`/
`push_config` (explicit user action on the Device tab, never triggered by
chart interaction), `sync_status` (periodic poll on a timer, not
per-frame), `sync_now`, `pair_peer`.

---

## 5. Versioning

A command's **signature** (args or return shape) is not changed in place.
A breaking change:
1. Adds a **new** command (new name, or the old name with a numeric suffix,
   e.g. `fetch_tile` → `fetch_tile_v2`) rather than mutating the existing
   one's Rust signature — CLAUDE.md §7's rule ("after changing an
   `idl-rs-tauri` command signature, update `app/src/ipc/` and the C3
   contract together") still applies to whichever command is actually
   edited; renaming avoids editing a signature every caller already
   depends on.
2. Keeps the old command registered and documented (marked **deprecated**
   in this file, with the revision it was deprecated in) for one contract
   revision's window — i.e. it is removed only in the *next* C3 revision
   after the one that deprecated it, giving every lane one full revision to
   migrate.
3. Is recorded as a dated revision line appended directly under this
   document's title (a running changelog inside the contract), e.g.
   `- 2026-09-10: fetch_tile v2 adds a per-tile checksum; fetch_tile
   (v1) deprecated, removal in the next revision.`
4. Updates the TS wrapper module for the affected group in the same change.

**`IpcError.kind` values are additive-only.** A `kind` is never renamed or
removed once shipped — frontend code routes on the string, and a removed
kind is a silent behaviour change no type system catches across the IPC
boundary. New kinds may be added freely (e.g. when export gets its own
command, per open question 6.1) and are appended to §2's table with a
revision note.

**Binary layouts (§3.5, §3.6) are versioned by their own `version` header
field**, independent of this document's revision line: a layout change
bumps `version`, the reader switches on it, and both the old and new
`version` values are documented here until the old one is retired from the
engine.

---

## 6. Open questions

1. **`export_unknown_channel` / `export_no_gps_data` have no command in C3
   v1.** `ExportError`/`FitExportError` exist in `idl-rs` core (CSV/JSON/FIT
   channel export, `core/src/export/`) but no lane in design §10 wires a
   CLI-only capability through IPC yet. Assigned: lead — either add an
   `export_channels`/`export_fit` command group in a future C3 revision
   when a lane picks up the work, or drop these two kinds from §2's table
   if export never gets IPC exposure (CLI keeps its own error path).
2. **`ParseError::TruncatedRecord` on `import_file` — reject or partial-succeed?**
   CLAUDE.md §5 says "corrupt/truncated log → recover what's readable,
   surface a warning," which argues `import_file` should still resolve with
   a `SessionSummary` (partial data) plus a warning field, not reject with
   `parse_truncated_record`. This contract lists the kind because the
   *engine's* `ParseError` enum has the variant, but whether `import_file`
   ever actually surfaces it as a command-level rejection (vs. a warning on
   a successful `SessionSummary`) is L2's call to make and document in its
   SPEC section. Assigned: L2.
3. **Resolved 2026-09-02 — §3.2/§3.4 reconciled against C1 (signed draft
   ddf9bd5+) and C4 (afde4e5).** `SessionSummary`, `SessionDetail`,
   `ChannelSummary`, `LapSummary`, `WorkbookSummary`, `TrackSummary` (§3.2)
   now match their C1/C4 sources field-for-field. This turned out **not**
   to be purely additive as originally hoped: `WorkbookSummary` renames
   `id`→`workbook_id`, `path`→`file_name` (and narrows its meaning to the
   bare file name, not a relative path), `updated_utc_ms`→`updated_at_ms`;
   `LapSummary` renames `lap_index`→`lap_number` (and 0-based becomes
   1-based) and replaces `start_t_us`/`end_t_us`/`distance_m` with
   `channel_stats` (none of the three had a catalog source); `SessionSummary`
   renames/retypes `duration_s` (f64 seconds) to `duration_ms` (i64 ms,
   nullable) and drops `channel_count` (no catalog column); `TrackSummary`
   drops `length_m` (no Track field or catalog column stores one).
   `SessionDetail` no longer `extends SessionSummary` — it now reads C1's
   `Session` plus `session.json` directly, decoupled from the catalog's
   cached, possibly-stale copy of the same values. **Controller ruling
   (2026-09-02): the reconciliation was not purely additive (6 renames, 2
   fields dropped outright with no C1/C4 source at all — `SessionSummary
   .channel_count`, `TrackSummary.length_m` — plus `LapSummary`'s
   `start_t_us`/`end_t_us`/`distance_m` consolidated into one new
   `channel_stats` field), and no §5 deprecation window applies — this is
   C3's first signed version, no command had been implemented against the
   prior draft field lists, so there is nothing for a deprecation window to
   protect.** **Round 2 (2026-09-02, controller ruling R27):** a scoped
   re-review found `get_session`'s `SessionDetail.laps` was still wrongly
   typed `LapSummary[]` (the catalog shape, sourced from `lap_summary` —
   `get_session` reads files, not the catalog) instead of C1 §6's own
   file-native `laps[]` shape; `TrackVisitSummary.laps` (C1 §6) had been
   silently dropped with no open question; and `session.json`'s top-level
   `track_visits_library_hash` (C1 §6) was omitted, undocumented. Fixed:
   `LapDetail` now mirrors C1 §6's `laps[]` object field for field and is
   what `SessionDetail.laps`/`TrackVisitSummary.laps` actually return;
   `LapSummary` (the catalog shape) is unchanged but is now returned only
   by the new `list_laps(session_id) -> LapSummary[]` command, not by
   `get_session`; `track_visits_library_hash: string | null` was added to
   `SessionDetail`. None of round 2's three fixes are new drops — they
   restore/correct fields round 1 mis-typed or missed; the drop count above
   (2 outright, 1 consolidation) is unchanged by round 2.
4. **Resolved 2026-09-04 (lead ruling R25, wave-1 L3, contract batch 3).**
   `fetch_raster`'s `params` is now the two typed shapes `SpectrogramParams`
   and `Histogram2dParams` (§3.6), replacing `Record<string, number>` and
   the ad hoc separate-string-arg workaround this item flagged for a second
   channel id. §3.6 also gains a `fetch_raster_meta` sibling command
   carrying axis extents and the colour-scale range, so the raster's pixel
   bytes don't need decoding just to draw axes or a legend.
5. **Tile `flags: u32` (§3.5 header) has no defined bits.** Reserved and
   zero in this contract. Assigned: lead/L3 — define bit 0 onward if/when a
   need appears (e.g. "this tile is provisional, a materialised channel is
   still computing"); until then callers must treat it as always `0`.
6. **Whether `ble_scan` is the right shape (stream-only, discovery events,
   no final list) vs. also returning a snapshot list on resolve** isn't
   settled by the design doc. Assigned: L4 — the transport crate's actual
   `btleplug` usage will make the natural shape obvious; revise §3.8 to
   match once L4 has working code, rather than guessing here.
7. **Resolved 2026-09-02 (controller ruling).** `TrackSummary.full_json` is
   dropped; `list_tracks` returns only `tracks`' scalar columns (C4 §5:
   `track_id`, `name`, `venue_name`, `created_at_ms`, `updated_at_ms` — the
   DDL has no gate/sector-count columns, so none are added here). A new
   command, `get_track(track_id) -> TrackDetail` (§3.2, lane L1), returns
   the full `.idl0t` artifact content instead. `TrackDetail`'s nested
   `lap_timing`/`neutral_zones`/`sector_gates`/`reference_polyline` fields
   are typed `unknown`/`unknown[]` pending L1's actual
   `track_artifact::model::Track` serde shape — see open question 10.
8. **Resolved 2026-09-02 (controller ruling).** `source_kind` and
   `source_format` are **not** the same enum: C1 owns the vocabulary —
   `source_format` is file-level (which importer produced the session);
   `source_kind` is channel-level (which sensor a channel came from). C4's
   `sessions.source_kind` column had the wrong name (it holds the file
   format) and has been renamed to `source_format` in C4 (post-sign
   revision, `docs/superpowers/specs/2026-09-03-idl1-c4-data-directory.md`,
   branch `c4`). C3 now uses `source_format` for the session-level field
   (`SessionSummary`, `SessionDetail`) and reserves `source_kind` for
   `ChannelSummary` (channel-level, unchanged meaning).
9. **`lap_gates`/`sector_gates` (C1 §6, C1's own open item 2) and
   `WorkbookHandle` (§3.4, not in item 3's assigned type list) were left
   untouched by this reconciliation.** The former because C1 §8 item 2 is
   itself still open — adding them here would guess at an unresolved
   upstream question; the latter because `open_workbook`'s `id`/`path`
   fields were not named in the reconciliation assignment, though they may
   deserve the same `workbook_id`/`file_name` treatment `WorkbookSummary`
   just got, for naming consistency. Assigned: lead.
10. **`TrackDetail`'s (§3.2, `get_track`) nested field shape — CLOSED
    2026-09-06 (L8x Task 1).** `track_artifact::model::Track` (`idl-rs`
    core) landed with a fixed serde shape; `lap_timing`, `neutral_zones`,
    `sector_gates` and `reference_polyline` are now typed `LapTiming |
    null`, `NeutralZone[]`, `SectorGate[]` and `GpsFix[]` respectively (§3.2,
    the `TrackDetail` block shared by `get_track`/`save_track`/
    `delete_track`) — no field is `unknown` any longer.
11. **`LapDetail.sectors`/`.neutral_zone_visits` (§3.2, round 2) element
    shape — CLOSED 2026-09-06 (L2b Task 5, R53 Q5).** Lap indexing landed
    (L2b Tasks 1–4) and with it `store::session_json`'s `SectorJson {
    name, start_ms, end_ms, start_time_secs, end_time_secs }` and
    `NeutralZoneVisitJson { name, enter_ms, exit_ms }` — the shapes
    `session.json` actually contains. This closes the guess this item
    originally recorded (IDL0_SPEC §15.2's illustrative
    `sector_name`/`sector_time_ms`, which the landed `SectorJson` does
    **not** match — the landed shape wins, per the ambiguity policy's rule
    that a signed contract is corrected to match landed truth rather than
    the reverse). `NeutralZoneVisitJson` does match §16.2b modulo naming.
    `LapDetail` above now types both as `LapSector[]`/
    `LapNeutralZoneVisit[]`. See C1 §6's `laps[]` block for the
    canonical field list.

### Wave-2 amendment (R59)

*Added post-sign (2026-09-05, lead ruling R59, wave-2 write lane.)* Five
needs from the batched wave-2 IPC-needs lists, considered in
`runs/2026-09-05/C3-WAVE2-AMENDMENT-DRAFT.md` and deferred to wave 3 rather
than added to §3:

- **`list_quarantine` / `resolve_quarantine`** — landed 2026-09-06 (L8x),
  alongside `verify_data_dir` (§3.10) as the repair pass that files entries
  here (ruling R86 Q1).
- **`save_track` / `delete_track`** — landed 2026-09-06 (L8x), once
  open question 10's `TrackDetail` blocker closed; ruling R54's drop of the
  Track *editor UI* from the Data tab for wave 2 is unaffected — these
  commands back only the name/venue/delete edits IDL0_SPEC §24.12 already
  described (R86 Q7).
- **`rescan_track_visits`** — not a command gap but an engine gap:
  track-visit detection over a session does not exist in core and no lane
  owns it yet. *Landed 2026-09-06:* the engine gap is closed
  (`store::lap_index`, L2b Tasks 1–2) and its read-only command shipped as
  `rescan_tracks` (§3.2, L2b Task 8, PLAN Q8); `save_track`/`delete_track`
  (track writes) also landed 2026-09-06 (L8x), above.
- **`fetch_histogram`** — ruling R52 Q7. The 1-D histogram is genuinely new
  binning code, not a wrapper like `fetch_fft` (§3.6) is over the existing
  `idl_rs::fft`.
- **`fetch_scatter_points`** — filed by its own lane as wave 3; the density
  mode the G-G diagram needs is already served by
  `fetch_raster(kind: "histogram2d")`.

**For Isaac (carried from ruling R59 Q6):** could the firmware report SD
free bytes, GPS fix quality, satellite count and battery millivolts in the
SPEC §7.3 status block? `device_status` (§3.8) mirrors the landed
`idl_transport::ble_status::DeviceStatus` exactly, which has no field to
source those four values from. If the firmware can add them, a SPEC §7.3
amendment lets `device_status` grow additively (§5); if not, they stay
absent from the contract.

**Resolved 2026-09-08** — see "Device-status amendment" immediately below.

### Device-status amendment (R113/R157)

*Added post-sign (2026-09-08, device-status lane.)* Isaac folded the
firmware delta into SPEC §7.3 (R113: `LoggingElapsed`, `BatteryRaw`,
`SDFreeMiB`, `GPSFix`, `GPSSats`, `GPSHDOP`, `IMU0`/`IMU1`/`IMU2`; R157),
answering the wave-2 open question above — with `BatteryRaw` (a raw ADC
count) standing in for the requested battery millivolts, since the device
cannot itself know the pack chemistry or board revision needed to produce a
voltage or percentage (SPEC §7.3's own reasoning for deprecating
`Battery: NN%`). Two Device-tab features (UI-DIRECTION-2 decisions 66, 68,
87 — per-IMU status, satellite count and recording duration in the live
status pane; an HRM search filtered to the heart-rate service by default)
were written and blocked on these wire fields; this lane threads them
through:

- `device_status` (§3.8) gains `logging_elapsed_s`, `battery_raw`,
  `sd_free_mib`, `gps_fix_quality`, `gps_sats`, `gps_hdop_x100`, `imu0`,
  `imu1`, `imu2` — additive, all nullable, `null` meaning "unknown" per
  SPEC §7.3's own rule for these lines (never a zero/false default). See
  the updated `DeviceStatus` interface above.
- `ble_scan`'s `DeviceDiscovered` (§3.8) gains `service_uuids: string[]` —
  the advertised service UUIDs, letting the UI filter a scan client-side
  (e.g. to the standard heart-rate service) without a second GATT round
  trip. See the updated `DeviceDiscovered` interface above.

No command signature changed — both additions are new fields on existing
return/stream payload shapes, so no `app/src/ipc/` call-site rewrite is
required, only new fields becoming available to read.

### Android transport amendment (SPEC §14b, step 1)

*Added post-sign (2026-09-25, L9 tasks 3–4).* Additive only (§5):

- New cross-cutting kind **`permission_denied`** — the OS refused a
  runtime permission the command needs (Android's Nearby devices /
  location grants for BLE). `detail` carries `{ permission: "ble" }`. The
  UI explains and points at the system settings page; never a failure
  toast. Raised by every BLE command on Android.
- `ConnectionInfo` (§3.8) gains **`name: string`**, the advertised name
  (e.g. `"IDL0-A3F2"`): the logger's SSID and the name `/ping` must report
  (SPEC §14b.3). Empty only if the platform reported none.
- `wifi` errors from `list_device_files`, `download_file` and
  `push_firmware` may carry `detail: { hint: "join_ap", ssid }` (the
  logger's AP never answered `/ping` — on desktop, the user has not joined
  it) or `{ hint: "firmware_update", proto }` (a WiFi protocol major this
  app does not speak).
- `unsupported_platform` no longer applies to BLE commands on Android:
  they run over the Kotlin `DevicePlugin`.

The link-state commands of SPEC §14b.5 (`device_link_state`,
`device_link_changed`, `device_link_retry`, `link_journal`) land with step
2 and are added here then.
