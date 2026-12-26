# Tools

For development only; nothing here ships.

- **`drive/`** runs the desktop app from a script: screenshots, clicks, JavaScript and the console.
- **`imu_drop_analysis.py <file.idl0>`** finds samples the IDL0 firmware lost, from the log's record stream.
  `imu_budget_model.py` models the sensor buffer behind it. One-off studies, kept for reference.
- **`estimator_sim/`** is a readable Python version of the old suspension filter ([its README](estimator_sim/README.md)).

To look inside a log, use the engine: `cargo run -p idl-rs-cli -- info <file>` from `rust/`.
