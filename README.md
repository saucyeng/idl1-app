# idl1

Trackside suspension and ride analysis for the IDL0 and IDL1 bike data loggers. Record a ride, download it over WiFi,
and compare laps, setups and riders on a phone or a computer. No cloud and no account.

- **`idl-rs`** (`rust/`, a submodule and a product of its own): the Rust engine that parses logs, stores rides, runs
  workbooks and simulates bikes. It also works from the command line.
- **The app** (`app/`, `crates/`): Tauri v2 with a React interface, for Windows, Linux and Android.
- **Workbooks** are Markdown files with maths, tables and charts in them. The app is a live viewer of the file.

Prebuilt versions are on the [releases page](https://github.com/saucyeng/idl1-app/releases).

## Build

You need [Rust](https://rustup.rs), [Node.js](https://nodejs.org) and the
[Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform.

```
git clone --recurse-submodules https://github.com/saucyeng/idl1-app
cd idl1-app/app
npm install
npm run tauri dev
```

A development build keeps its library apart from an installed app's. You don't need a logger: from `rust/`,
`cargo run -p idl-rs-cli -- session synth --out ride.idl0` writes a made-up ride to import.

## Where things are

| | |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | which part of the code owns which job; read this first |
| [CONTRIBUTING.md](CONTRIBUTING.md) | tests, generated files, pull requests |
| [docs/DECISIONS.md](docs/DECISIONS.md) | what was chosen and why |
| [docs/LOGGER_SPEC.md](docs/LOGGER_SPEC.md) | the logger: hardware, file format, WiFi, Bluetooth, configuration |
| [docs/specs/](docs/specs/) | contracts C1–C6 and the designs behind open work |
| [TASKS.md](TASKS.md) | what to work on next |
| `rust/docs/WORKBOOK-REFERENCE.md`, `CLI-REFERENCE.md` | the workbook language and the `idl-rs` command |

## Licence

AGPL-3.0-or-later. See `LICENSE` and `CLA.md`.
