# Contributing

## Licensing of contributions

Contributions are accepted under the repository's license (AGPL-3.0-or-later
here and for `idl-rs`; GPL-3.0-or-later for firmware) **and** the [CLA](CLA.md),
which lets the project offer commercial/dual licenses. A bot (CLA Assistant)
records your agreement on your first pull request.

## Before you start

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): one job has one owner. Extend the owner rather than adding a second
way, and delete what you replace. Pick something from [TASKS.md](TASKS.md), or open an issue.

These need an agreed issue first, because other devices and old files depend on them: the log formats, the logger
protocol ([docs/LOGGER_SPEC.md](docs/LOGGER_SPEC.md)), the contracts C1–C6 ([docs/specs/](docs/specs/)) and the sync
model. Not sure about something? Ask in the issue.

The engine in `rust/` is its own repository, [idl-rs](https://github.com/saucyeng/idl-rs). An engine change is a pull
request there, then one here that moves the submodule.

## Test

| Where | Command |
|---|---|
| `rust/` | `cargo test -p idl-rs -p idl-library -p idl-rs-cli` |
| root | `cargo test -p idl1-bridge -p idl1-transport` |
| `app/src-tauri/` | `cargo check -p app` (CI does not; only release builds compile this crate) |
| `app/` | `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, `npm run build` |

Don't use `cargo test --workspace`. On Linux the app-side crates also need the Tauri prerequisites and `libdbus-1-dev`.
CI (`.github/workflows/ci.yml`) runs all of these except the `app` check on every push to `main`, plus a scan for import
cycles. Coverage and a debug APK are workflows you start by hand.

Test what this project owns: wiring, physics, round trips, merge rules. Name tests `thing — condition — result`, with
arrange, act and assert separated by blank lines. Rust tests sit in the module, TypeScript tests beside it. UI rendering
is not unit-tested.

## Generated files

CI fails when these are out of date. Run from the root and commit the result with your change.

| You changed | Run |
|---|---|
| a maths function, or `rust/docs/reference-src/` | `cargo run --manifest-path rust/Cargo.toml -p idl-rs-cli -- docs workbook --out rust/docs/WORKBOOK-REFERENCE.md --src rust/docs/reference-src` |
| a maths function | `cargo run --manifest-path rust/Cargo.toml -p idl-rs-cli -- docs workbook --json --out app/src/routes/pages/Notebook/model/functionCatalog.json` |
| an `idl-rs` command | `cargo run --manifest-path rust/Cargo.toml -p idl-rs-cli -- docs cli --out rust/docs/CLI-REFERENCE.md` and the same with `--json --out app/src/shell/cliTable.json` |
| a binary format sent to the UI | `cargo run -p idl1-bridge --bin wire-golden -- --out app/src/ipc/golden` |

## Style

- Rust is **not** formatted with rustfmt. Never run `cargo fmt`; match the code around you.
- Comments say what the code can't: a reason, a unit, a hardware fact, a source for the maths.
- Every number has a unit, in its name or its comment.
- Failures are typed errors. Bad data never crashes the app.
- A new window property goes in both `tauri.dev.conf.json` and `tauri.windows.conf.json`: overlays replace arrays whole.

## Pull requests

One change per pull request, with its tests, and a line in `CHANGELOG.md` when a user would notice. When behaviour in a
contract or spec changes, that file changes too.

## Firmware

The firmware is in its own repository.

- Zero processing while recording: read raw binary from the sensors and write it to the SD card.
- All structs use `__attribute__((packed))`; interrupt handlers are marked `IRAM_ATTR`.
- Give the datasheet section for every register read sequence.
