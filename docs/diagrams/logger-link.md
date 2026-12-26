# The link to a logger

Drawn from `crates/idl1-bridge/src/link/machine.rs`. After changing it, run
`UPDATE_DIAGRAMS=1 cargo test -p idl1-bridge link::machine`.

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Seeking: Want
    Seeking --> Closing: Stop
    Seeking --> Connecting: Due
    Returning --> Closing: Stop
    Returning --> Connecting: Due
    Connecting --> Closing: Stop
    Connecting --> Ready: Opened
    Connecting --> Seeking: OpenFailed
    Ready --> Closing: Stop
    Ready --> Seeking: Lost
    Ready --> Busy: Operation
    Ready --> Wifi: Session
    Busy --> Closing: Stop
    Busy --> Seeking: Lost
    Busy --> Ready: Finished
    Busy --> Returning: Left
    Wifi --> Closing: Stop
    Wifi --> Seeking: Lost
    Wifi --> HandedOff: HandOff
    Wifi --> Ready: Finished
    Wifi --> Returning: Left
    HandedOff --> Closing: Stop
    HandedOff --> Seeking: Lost
    HandedOff --> Returning: Finished
    HandedOff --> Returning: Left
    Closing --> Seeking: Want
    Closing --> Idle: Closed
```
