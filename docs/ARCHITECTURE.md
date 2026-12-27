# Where things live

One job, one owner. Before adding code, find the job here and extend its owner; if the job is new, add a row.
A replacement is finished when the thing it replaces is deleted.

## Layers

```
rust/core        idl-rs          physics, parsing, workbook evaluation, file formats. Pure: std::fs, nothing else.
rust/library     idl-library     the ride library: catalog, imports, bikes, sync model
rust/cli         idl-rs-cli      the `idl-rs` command, for people and agents
crates/idl1-transport            bytes to and from a logger or another device
crates/idl1-bridge               Tauri commands over the above: thin
app/src/ipc                      one typed function per command
app/src/state, components        shared by every screen
app/src/shell                    the frame around the screens
app/src/routes/pages             the screens
```

Each layer uses only what is above it in this list. `npm run lint` enforces the app's half.

## Owners

| Job | Owner |
|---|---|
| Turn a log file into channels | `rust/core/src/parse`, `import` |
| A maths function a workbook can call | one entry in `rust/core/src/math/builtins` (evaluator, docs and editor read it) |
| A command an agent or a person can run | one row in `rust/cli/src/table.rs` (help, docs and the app read it) |
| Run an `idl-rs` command inside the app | `rust/cli/src/app.rs` |
| The agent behind the Chat tab: its account, tools, chats and loop | `crates/idl1-bridge/src/agent.rs` |
| Bikes, setup sheets and changes | `rust/library/src/bikelog.rs` |
| The Bluetooth link to a logger | `crates/idl1-bridge/src/link/owner.rs`, states in `machine.rs` ([diagram](diagrams/logger-link.md)) |
| Work over the whole library in the background | `crates/idl1-bridge/src/job.rs` |
| Syncing with another device | `crates/idl1-bridge/src/sync.rs` |
| Which files two devices exchange, and merging them | `rust/library/src/sync` |
| Sending those files | `crates/idl1-transport/src/sync` |
| Share a value between screens | `createStore` (`app/src/state/createStore.ts`) |
| Remember something on this device | `savedValue` (`app/src/state/savedValue.ts`) |
| Turn a failed command into an error value | `toIpcError` (`app/src/ipc/ipcError.ts`) |
| Put a failed command into words | `errorDescriber` (`app/src/ipc/ipcError.ts`), given the screen's own sentences |
| A setting the user picks | `prefsStore` (`app/src/state/prefs.ts`) |
| Which loggers are wanted, and their state on screen | `app/src/shell/links.ts` |
| Rides coming in from a logger | `app/src/shell/rideFlow.ts`, run by `Device/transfers.ts` |
| The chat on screen | `app/src/state/chat.ts` |
| Files being imported | `app/src/state/ImportQueue.ts` |
| Where a page puts its toolbar, timeline or sidebar in the shell | `app/src/shell/slots.ts` |

## Checks

`app/.oxlintrc.json` turns the rules above into errors. The file lists at its end are older violations: remove a file
from its list when you clean it, and never add one.

## More

Why things are this way: [DECISIONS.md](DECISIONS.md). The logger: [LOGGER_SPEC.md](LOGGER_SPEC.md).

| Contract | Covers |
|---|---|
| [C1](specs/c1-session-schema.md) | a session on disk: `data.parquet`, `session.json` |
| [C2](specs/c2-workbook.md) | the workbook file and its maths language |
| [C3](specs/c3-ipc.md) | the commands between the UI and Rust |
| [C4](specs/c4-data-directory.md) | the data folder, track files, the catalog and sync |
| [C6](specs/c6-cli.md) | the rules every `idl-rs` command follows |
| [.idl1](specs/idl1-file-format.md) | the IDL1 logger's file |

The other files in [specs/](specs/) are designs with work left in them; each says at the top what is built.
