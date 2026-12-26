# CLAUDE.md

What an agent can't learn from the code. Start with [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (which part owns which
job); build, test and regenerate as [CONTRIBUTING.md](CONTRIBUTING.md) says; open work is in [TASKS.md](TASKS.md).

## Working with Isaac

- A wrong assumption costs more than a question. If a field, an edge case, a layer or a signature isn't settled by the
  code, a contract or a spec, ask. Don't take silence as a yes.
- Asking is not stopping. Look ahead for the questions, ask each as soon as you see it, and keep working on everything
  that doesn't depend on the answer.
- No change to the log formats, wire protocols, contracts (`docs/specs/c*.md`) or sync model without Isaac's yes.

## Where code goes

- Physics of the bike or bytes on disk: `rust/core`. The ride library: `rust/library`. Bytes on the wire:
  `crates/idl1-transport`. Pixels or clicks: `app/src`. `crates/idl1-bridge` is thin glue and the only crate the UI sees.
- Before anything lands in `rust/`: would someone using the command line, with no app, need it? If not, it belongs here.
- `rust/core` is pure: `std::fs`, and no Tauri, async runtime, network or SQLite.
- Extend the owner named in ARCHITECTURE.md. A replacement is done when the old thing is deleted.
- Changing a bridge command changes `app/src/ipc/` and `docs/specs/c3-ipc.md` in the same commit.

## Principles

- The workbook is a file; the app is a live viewer of it.
- Rust computes numbers, TypeScript draws pictures. Heavy arrays cross as raw bytes, never JSON.
- Sync sources; sync outputs only when they are addressed by the content of their inputs.
- The catalog is an index: deletable, rebuildable, never synced.
- Time is recorded, not assumed: every sample keeps its hardware timestamp.
- Log files and blobs are immutable. `data.parquet` is a function of (blob, importer version).
- Offline first means bundled: the shipped app never loads anything from a CDN.
- No parameter that only the renderer knows about.
- Nothing blocks the main thread. A command that reads files, talks to a device or the network, or computes over a
  session is `#[tauri::command(async)]` and reports progress over a `Channel`.
- Nothing on the interaction path waits on IPC. During a gesture or playback, at most one call is in flight per consumer
  and the newest wins; fetches that move data happen when the gesture settles.

## Code

- Tests: arrange, act, assert, with blank lines between; named `thing — condition — result`.
- Units on every number. Typed errors, never `Err(String)`; bad data never crashes.
- Comment what the code can't say: a reason, a unit, a hardware fact. No history, dates or names.
- Never run `cargo fmt`; the Rust is formatted by hand. Never run `cargo test --workspace`.
- A test run that reports zero passed is a failure, not a pass.

## Generated files

Regenerate in the same commit; CI compares them. Commands are in CONTRIBUTING.md: the workbook reference, the function
catalog, the CLI reference with its JSON copy, and the wire goldens.

## Git

- No AI attribution trailers in commits, ever.
- The lead pushes `main`, submodule first; other agents never push. Every push to `main` publishes the nightly build
  Isaac rides with, so fix a red push at once.
- User-visible changes get a line in `CHANGELOG.md`; finished tasks leave `TASKS.md`.
