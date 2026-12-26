# Syncing with one device

Drawn from `crates/idl1-bridge/src/sync/machine.rs`. After changing it, run
`UPDATE_DIAGRAMS=1 cargo test -p idl1-bridge sync::machine`.

`Unseen` means the device is not visible on the network, which the app shows as offline.

```mermaid
stateDiagram-v2
    [*] --> Offline
    Offline --> Idle: Seen
    Idle --> Offline: Departed
    Idle --> Running: Start
    Running --> RunningUnseen: Departed
    Running --> Idle: Finished
    Running --> Failed: Failed
    RunningUnseen --> Running: Seen
    RunningUnseen --> Offline: Finished
    RunningUnseen --> FailedUnseen: Failed
    Failed --> FailedUnseen: Departed
    Failed --> Running: Start
    FailedUnseen --> Failed: Seen
```
