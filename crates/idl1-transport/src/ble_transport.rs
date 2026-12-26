//! `BleTransport`: the trait L9's mobile plugins implement against, and
//! `BtleplugBle`, the `btleplug`-backed desktop implementation (SPEC §7).

use std::future::Future;
use std::time::Duration;

use btleplug::api::{
    BDAddr, Central, CentralEvent, Characteristic, Manager as _, Peripheral as _, ScanFilter,
    WriteType,
};
use btleplug::platform::{Adapter, Manager, Peripheral};
use futures::StreamExt;
use tokio::sync::{mpsc, Mutex};
use uuid::Uuid;

use crate::ble_config;
use crate::ble_control::ControlCommand;
use crate::ble_status::{self, DeviceStatus};
use crate::device::{ConnectionInfo, DiscoveredDevice};
use crate::{TransportError, TransportErrorKind};

/// SPEC §7.1 GATT service and characteristic UUIDs.
pub mod uuids {
    /// Service UUID scanned for (SPEC §7.4 step 1).
    pub const SERVICE: &str = "000000ff-0000-1000-8000-00805f9b34fb";
    /// IMU data characteristic (streamed samples, not parsed by this crate).
    pub const IMU_DATA: &str = "0000ff01-0000-1000-8000-00805f9b34fb";
    /// GPS data characteristic (streamed samples, not parsed by this crate).
    pub const GPS_DATA: &str = "0000ff02-0000-1000-8000-00805f9b34fb";
    /// Control characteristic (FF03) — single-byte commands (SPEC §7.2).
    pub const CONTROL: &str = "0000ff03-0000-1000-8000-00805f9b34fb";
    /// Status characteristic (FF04) — read/notify (SPEC §7.3).
    pub const STATUS: &str = "0000ff04-0000-1000-8000-00805f9b34fb";
    /// Config RX characteristic (FF05) — chunked config push (SPEC §7.2).
    pub const CONFIG_RX: &str = "0000ff05-0000-1000-8000-00805f9b34fb";
    /// Config TX characteristic (FF06) — chunked config read-back (SPEC §7.2).
    pub const CONFIG_TX: &str = "0000ff06-0000-1000-8000-00805f9b34fb";
}

/// The Bluetooth link to one logger (SPEC §7): `BtleplugBle` on desktop, the Kotlin-plugin-backed
/// `AndroidBle` in the bridge. Picked at compile time, so it need not be `dyn`-safe.
///
/// Every method may hang on a dead link: the caller bounds it. Dropping a `connect` part way leaves
/// something for [`Self::disconnect`] to close.
pub trait BleTransport: Send + Sync {
    /// Scans for `uuids::SERVICE` for up to `timeout`, sending each device as it is found.
    fn scan(
        &self,
        timeout: Duration,
    ) -> impl Future<Output = Result<mpsc::Receiver<DiscoveredDevice>, TransportError>> + Send;

    /// Connects, enables Status notifications and reads the first status (SPEC §7.4).
    fn connect(&self, device_id: &str) -> impl Future<Output = Result<ConnectionInfo, TransportError>> + Send;

    /// Closes the GATT link, if any (SPEC §7.4).
    fn disconnect(&self) -> impl Future<Output = Result<(), TransportError>> + Send;

    /// Reads Status (FF04) once.
    fn read_status(&self) -> impl Future<Output = Result<DeviceStatus, TransportError>> + Send;

    /// Each status the logger notifies, until the link closes.
    fn watch_status(&self) -> impl Future<Output = Result<mpsc::Receiver<DeviceStatus>, TransportError>> + Send;

    /// Writes one command byte to Control (FF03) and maps the ACK (SPEC §7.2). Any code but
    /// `AckCode::Success` is an error with the code in the message.
    fn send_command(&self, cmd: ControlCommand) -> impl Future<Output = Result<(), TransportError>> + Send;

    /// Pushes a config JSON over FF05 as BEGIN, chunks, COMMIT (SPEC §7.2). The logger then restarts.
    fn push_config(&self, config_json: &[u8]) -> impl Future<Output = Result<(), TransportError>> + Send;

    /// Starts a read-back with `begin` (`ConfigReadBegin` or `FilesReadBegin`) and reads FF06 until
    /// an empty read (SPEC §7.2).
    fn read_back(&self, begin: ControlCommand) -> impl Future<Output = Result<Vec<u8>, TransportError>> + Send;

    /// Reads the logger's config. `TransportErrorKind::Config` if it has no config file, on a
    /// backend that reports the ACK byte.
    fn read_config(&self) -> impl Future<Output = Result<Vec<u8>, TransportError>> + Send {
        self.read_back(ControlCommand::ConfigReadBegin)
    }

    /// Reads the logger's newest session files without switching it to WiFi.
    fn read_recent_files(&self) -> impl Future<Output = Result<crate::device::RecentFiles, TransportError>> + Send {
        async { crate::device::parse_recent_files(&self.read_back(ControlCommand::FilesReadBegin).await?) }
    }
}

/// Builds a `TransportErrorKind::Ble` error with `message`.
fn ble_error(message: impl Into<String>) -> TransportError {
    TransportError::new(TransportErrorKind::Ble, message)
}

/// Finds the characteristic `uuid` (one of the `uuids` module constants) on
/// `peripheral`'s already-discovered GATT table. Errors if
/// `discover_services` hasn't run (empty table) or the device doesn't
/// implement SPEC §7.1's expected characteristic set.
fn characteristic_by_uuid(
    peripheral: &Peripheral,
    uuid: &str,
) -> Result<Characteristic, TransportError> {
    let target = Uuid::parse_str(uuid).expect("uuids module constants are valid UUID strings");
    peripheral
        .characteristics()
        .into_iter()
        .find(|c| c.uuid == target)
        .ok_or_else(|| {
            ble_error(format!(
                "characteristic {uuid} not found on the connected device — was discover_services run?"
            ))
        })
}

/// `btleplug`-backed desktop `BleTransport`. Holds the platform `Adapter`
/// and, once connected, the `btleplug::platform::Peripheral`.
pub struct BtleplugBle {
    /// The Bluetooth adapter picked by `new()` (first one the platform
    /// reports). `btleplug`'s `Adapter` is cheaply `Clone` (an `Arc`
    /// handle), so this is shared with the background task `scan` spawns.
    adapter: Adapter,
    /// Set as `connect` starts, cleared by `disconnect`.
    peripheral: Mutex<Option<Peripheral>>,
}

/// The one `btleplug` `Manager` this process makes, built on first use.
///
/// On Linux every `Manager::new` opens its own system D-Bus connection and
/// detaches the task that drives it (btleplug 0.13 drops the `JoinHandle`
/// bluez-async hands back), so the connection is never closed, even after
/// the `Manager` and every `Adapter` from it are dropped. A `Manager` per
/// transport leaked one connection per link retry (two a second), and at
/// dbus-daemon's 256-per-user cap Bluetooth stopped working for the whole
/// desktop session (2026-11-02). One shared `Manager` holds one connection
/// for the life of the process. A failed build is not cached, so the next
/// call tries again.
static MANAGER: tokio::sync::OnceCell<Manager> = tokio::sync::OnceCell::const_new();

/// How many `scan`s are running in this process. Every transport now shares
/// one D-Bus connection, and BlueZ keeps one discovery session per
/// connection, so the first scan starts discovery and the last one to end
/// stops it; a scan ending early must not stop another one still running.
/// The lock is held across the start/stop calls so they reach BlueZ in
/// order.
static ACTIVE_SCANS: Mutex<usize> = Mutex::const_new(0);

/// Counts a scan in. `true` when it is the first, so it must start
/// discovery.
fn scan_begins(active: &mut usize) -> bool {
    *active += 1;
    *active == 1
}

/// Counts a scan out. `true` when it was the last, so it must stop
/// discovery.
fn scan_ends(active: &mut usize) -> bool {
    *active = active.saturating_sub(1);
    *active == 0
}

impl BtleplugBle {
    /// Picks the first available adapter of the process-wide [`MANAGER`].
    /// Returns `TransportErrorKind::Ble` if no Bluetooth adapter is present.
    pub async fn new() -> Result<Self, TransportError> {
        let manager = MANAGER
            .get_or_try_init(Manager::new)
            .await
            .map_err(|e| ble_error(format!("btleplug manager initialisation failed: {e}")))?;
        let adapters = manager
            .adapters()
            .await
            .map_err(|e| ble_error(format!("failed to list Bluetooth adapters: {e}")))?;
        let adapter = adapters
            .into_iter()
            .next()
            .ok_or_else(|| ble_error("no Bluetooth adapter available"))?;
        Ok(Self { adapter, peripheral: Mutex::new(None) })
    }

    /// Returns the currently-connected `Peripheral`, or a `Ble` error if
    /// `connect` hasn't succeeded (or `disconnect` has run since).
    async fn connected_peripheral(&self) -> Result<Peripheral, TransportError> {
        self.peripheral
            .lock()
            .await
            .clone()
            .ok_or_else(|| ble_error("not connected — call connect() first"))
    }
}

impl BleTransport for BtleplugBle {
    /// SPEC §7.4 step 1. `btleplug`'s scan surface is event-based
    /// (`Central::events`/`start_scan`, `CentralEvent::DeviceDiscovered`),
    /// which is exactly why the trait above returns a live channel instead
    /// of a batch `Vec` (Open question 6). This crate deliberately carries
    /// no owned tokio runtime (Task 1) — the way this method still feeds a
    /// channel *while* the scan is running, without blocking this call
    /// until `timeout` elapses, is a task spawned onto whichever runtime is
    /// already driving this call (the Tauri app's, at L5), never a runtime
    /// this crate creates itself. That's why Task 7 added tokio's `rt`
    /// feature to Cargo.toml — not present in Task 1's original list, and a
    /// genuine judgment call rather than something the plan fixed in
    /// advance (see the Cargo.toml comment and this task's report).
    async fn scan(
        &self,
        timeout: Duration,
    ) -> Result<mpsc::Receiver<DiscoveredDevice>, TransportError> {
        let service =
            Uuid::parse_str(uuids::SERVICE).expect("uuids::SERVICE is a valid UUID constant");
        let mut events = self
            .adapter
            .events()
            .await
            .map_err(|e| ble_error(format!("failed to subscribe to adapter events: {e}")))?;
        {
            let mut active = ACTIVE_SCANS.lock().await;
            if scan_begins(&mut active) {
                if let Err(e) = self.adapter.start_scan(ScanFilter { services: vec![service] }).await {
                    scan_ends(&mut active);
                    return Err(ble_error(format!("failed to start BLE scan: {e}")));
                }
            }
        }

        let (tx, rx) = mpsc::channel(32);
        let adapter = self.adapter.clone();
        tokio::spawn(async move {
            let deadline = tokio::time::Instant::now() + timeout;
            loop {
                let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
                if remaining.is_zero() {
                    break;
                }
                let event = match tokio::time::timeout(remaining, events.next()).await {
                    Ok(Some(event)) => event,
                    // Ok(None): the event stream ended. Err(_): timeout elapsed.
                    Ok(None) | Err(_) => break,
                };
                let id = match event {
                    CentralEvent::DeviceDiscovered(id) | CentralEvent::DeviceUpdated(id) => id,
                    _ => continue,
                };
                let Ok(peripheral) = adapter.peripheral(&id).await else { continue };
                let Ok(Some(props)) = peripheral.properties().await else { continue };
                let device = DiscoveredDevice {
                    // The Bluetooth address, not `PeripheralId`'s `Display`:
                    // the latter is a MAC on Windows, a bluez object path on
                    // Linux and a UUID on macOS, and `connect` needs one
                    // spelling it can look up on every platform (R193).
                    device_id: props.address.to_string(),
                    name: props.local_name.unwrap_or_default(),
                    // `props.rssi` is `None` on some backends until the
                    // first advertisement report lands; -127 dBm (the
                    // conventional BLE "RSSI not available" sentinel, e.g.
                    // HCI's own out-of-range value) rather than 0, since a
                    // real reading is always negative and 0 would read as
                    // an implausibly strong signal (judgment call — SPEC
                    // doesn't define a sentinel because DiscoveredDevice's
                    // rssi_dbm has no Option wrapper to express "unknown").
                    rssi_dbm: props.rssi.map(i32::from).unwrap_or(-127),
                    service_uuids: props.services.iter().map(Uuid::to_string).collect(),
                };
                if tx.send(device).await.is_err() {
                    break;
                }
            }
            let mut active = ACTIVE_SCANS.lock().await;
            if scan_ends(&mut active) {
                let _ = adapter.stop_scan().await;
            }
        });
        Ok(rx)
    }

    /// SPEC §7.4 steps 2–4: connect, discover services, subscribe to Status
    /// notifications, read the initial status for `ConnectionInfo::
    /// firmware_version`. `device_id` is whatever `scan` handed back: the
    /// device's Bluetooth address, colon-delimited — parsed back via
    /// `BDAddr`'s `FromStr` and looked up among the adapter's known
    /// peripherals by address (R193: `PeripheralId: From<BDAddr>` exists
    /// only on Windows), so the device must already be known to this
    /// adapter (from a prior `scan` call) or this errors.
    async fn connect(&self, device_id: &str) -> Result<ConnectionInfo, TransportError> {
        let addr: BDAddr = device_id
            .parse()
            .map_err(|e| ble_error(format!("device id {device_id:?} is not a BLE address: {e}")))?;
        let known = self
            .adapter
            .peripherals()
            .await
            .map_err(|e| ble_error(format!("listing known peripherals failed: {e}")))?;
        let mut found = None;
        let mut name = String::new();
        for candidate in known {
            if let Ok(Some(props)) = candidate.properties().await {
                if props.address == addr {
                    name = props.local_name.unwrap_or_default();
                    found = Some(candidate);
                    break;
                }
            }
        }
        let peripheral = found.ok_or_else(|| {
            ble_error(format!("device {device_id} not known to this adapter — scan for it first"))
        })?;
        *self.peripheral.lock().await = Some(peripheral.clone());
        peripheral
            .connect()
            .await
            .map_err(|e| ble_error(format!("connect to {device_id} failed: {e}")))?;
        peripheral
            .discover_services()
            .await
            .map_err(|e| ble_error(format!("service discovery on {device_id} failed: {e}")))?;

        let status_char = characteristic_by_uuid(&peripheral, uuids::STATUS)?;
        peripheral
            .subscribe(&status_char)
            .await
            .map_err(|e| ble_error(format!("subscribing to Status notifications failed: {e}")))?;
        let raw = peripheral
            .read(&status_char)
            .await
            .map_err(|e| ble_error(format!("initial Status read failed: {e}")))?;
        let status = ble_status::parse_status(&String::from_utf8_lossy(&raw));
        let firmware_version = status.firmware.unwrap_or_default();

        Ok(ConnectionInfo { device_id: device_id.to_string(), name, firmware_version, connected: true })
    }

    async fn disconnect(&self) -> Result<(), TransportError> {
        let maybe_peripheral = self.peripheral.lock().await.take();
        if let Some(peripheral) = maybe_peripheral {
            peripheral
                .disconnect()
                .await
                .map_err(|e| ble_error(format!("disconnect failed: {e}")))?;
        }
        Ok(())
    }

    async fn read_status(&self) -> Result<DeviceStatus, TransportError> {
        let peripheral = self.connected_peripheral().await?;
        let characteristic = characteristic_by_uuid(&peripheral, uuids::STATUS)?;
        let raw = peripheral
            .read(&characteristic)
            .await
            .map_err(|e| ble_error(format!("Status read failed: {e}")))?;
        Ok(ble_status::parse_status(&String::from_utf8_lossy(&raw)))
    }

    async fn watch_status(&self) -> Result<mpsc::Receiver<DeviceStatus>, TransportError> {
        let peripheral = self.connected_peripheral().await?;
        let status_uuid =
            Uuid::parse_str(uuids::STATUS).expect("uuids::STATUS is a valid UUID constant");
        let mut notifications = peripheral
            .notifications()
            .await
            .map_err(|e| ble_error(format!("failed to open the notification stream: {e}")))?;

        let (tx, rx) = mpsc::channel(32);
        tokio::spawn(async move {
            while let Some(notification) = notifications.next().await {
                if notification.uuid != status_uuid {
                    continue; // this peripheral's stream carries every subscribed characteristic
                }
                let text = String::from_utf8_lossy(&notification.value);
                let status = ble_status::parse_status(&text);
                if tx.send(status).await.is_err() {
                    break;
                }
            }
        });
        Ok(rx)
    }

    /// Writes one command byte to Control (FF03) with Write-with-Response.
    ///
    /// **Open question 8's real answer, found reading the pinned source:**
    /// `btleplug` 0.13.0's `Peripheral::write` returns `Result<()>`, not the
    /// ATT response byte — on Windows (`winrtble`), `write_value` calls
    /// `WriteValueWithOptionAsync` and only inspects the resulting
    /// `GattCommunicationStatus` (`Success`/`Unreachable`/`ProtocolError`/
    /// `AccessDenied`); the actual application error code SPEC §7.2 defines
    /// (`0x03`/`0x80`/`0x81`/`0x82`) is never read off the WinRT
    /// `GattWriteResult` and so never reaches this crate (see
    /// `winrtble/ble/characteristic.rs` in the pinned source, `write_value`).
    /// So `ble_control::AckCode::from_byte` (Task 3, pure and unit-tested)
    /// cannot be driven by a real byte here: `Ok(())` is the only signal we
    /// get for `AckCode::Success`, and every GATT-level failure — including
    /// SPEC's mutex refusals — surfaces as a `TransportErrorKind::Ble` whose
    /// message is `btleplug`'s own (coarser) error text, not a specific ACK
    /// code. This is a genuine platform-API limitation, not a design choice
    /// this crate could route around; flagged here for whoever reads
    /// SPEC §14a next (Task 8) and for L9's mobile plugins, who may find a
    /// richer readback on their own platform's BLE stack.
    async fn send_command(&self, cmd: ControlCommand) -> Result<(), TransportError> {
        let peripheral = self.connected_peripheral().await?;
        let characteristic = characteristic_by_uuid(&peripheral, uuids::CONTROL)?;
        peripheral
            .write(&characteristic, &[cmd.as_byte()], WriteType::WithResponse)
            .await
            .map_err(|e| ble_error(format!("Control write for {cmd:?} failed: {e}")))
    }

    async fn push_config(&self, config_json: &[u8]) -> Result<(), TransportError> {
        ble_config::validate_config_size(config_json)?;
        self.send_command(ControlCommand::ConfigBegin).await?;

        let peripheral = self.connected_peripheral().await?;
        let characteristic = characteristic_by_uuid(&peripheral, uuids::CONFIG_RX)?;
        // SPEC §7.2: "MTU-sized chunks". ATT write-request overhead is 3
        // bytes (1 opcode + 2 attribute handle). `Peripheral::mtu()` is a
        // *synchronous* readback (`btleplug::api::Peripheral::mtu`) of the
        // platform-negotiated MTU, defaulting to `DEFAULT_MTU_SIZE` (23)
        // until an exchange completes. On Windows the `winrtble` backend
        // updates this automatically on connect via a max-PDU-size callback
        // (see `winrtble/peripheral.rs::connect`) — no manual MTU-request
        // call exists or is needed on this platform, which resolves Open
        // question 7 for desktop: 23-3=20 is what actually ships whenever
        // this read races the callback, matching SPEC §14a's stated
        // fallback exactly (not a theoretical fallback path).
        let chunk_size_bytes = peripheral.mtu().saturating_sub(3).max(1) as usize;
        for chunk in ble_config::chunk_config(config_json, chunk_size_bytes) {
            peripheral
                .write(&characteristic, chunk, WriteType::WithResponse)
                .await
                .map_err(|e| ble_error(format!("Config RX chunk write failed: {e}")))?;
        }

        self.send_command(ControlCommand::ConfigCommit).await
    }

    async fn read_back(&self, begin: ControlCommand) -> Result<Vec<u8>, TransportError> {
        self.send_command(begin).await?;

        let peripheral = self.connected_peripheral().await?;
        let characteristic = characteristic_by_uuid(&peripheral, uuids::CONFIG_TX)?;

        // `ble_config::reassemble_config_reads` (Task 4, pure/tested) takes
        // a *synchronous* `FnMut` — real Config TX reads are async GATT
        // calls, so a sync closure can't drive them directly. Rather than
        // re-deriving the "concatenate chunks until an empty read" rule
        // here (Task 7's "no protocol decision gets made twice"), this
        // pre-fetches every chunk (including the terminating empty one)
        // through the real async read loop, then replays them through the
        // same pure concatenation logic — same GATT reads either way, just
        // decoupled from the concatenation step.
        let mut chunks = Vec::new();
        loop {
            let chunk = peripheral
                .read(&characteristic)
                .await
                .map_err(|e| ble_error(format!("Config TX read failed: {e}")))?;
            let is_eof = chunk.is_empty();
            chunks.push(chunk);
            if is_eof {
                break;
            }
        }
        let mut chunks = chunks.into_iter();
        ble_config::reassemble_config_reads(move || Ok(chunks.next().unwrap()))
    }
}

/// Task 8: the composed download+config *sequencing* — BLE `send_command`
/// entering WiFi mode, polled via `read_status`, followed by the WiFi calls
/// L5's `download_file`/`list_device_files` Tauri commands (C3 §3.8)
/// actually run in that order. Proved once here with a canned-response
/// `BleTransport` stub (not real `btleplug` — Open question 9: this crate
/// has no in-process fake GATT peripheral) plus Task 7's mock HTTP device
/// server, so L5's own tests can focus on the IPC glue rather than
/// re-deriving this ordering.
#[cfg(test)]
mod sequencing {
    use std::sync::Mutex as StdMutex;

    use super::{ble_error, BleTransport};
    use crate::ble_control::ControlCommand;
    use crate::ble_status::DeviceStatus;
    use crate::device::{ConnectionInfo, DiscoveredDevice};
    use crate::wifi_transport::integration::spawn_mock_server;
    use crate::wifi_transport::{verify_device_identity, ReqwestWifi, WifiTransport};
    use crate::TransportError;

    use std::time::Duration;
    use tokio::sync::mpsc;

    /// Canned `BleTransport`: `send_command(WifiOn)` flips an in-memory
    /// flag; `read_status` reports it back via `DeviceStatus::wifi_on`.
    /// Every other method is unused by this test and returns a `Ble` error
    /// rather than `unimplemented!()`, so an accidental call fails the test
    /// with a normal assertion instead of panicking the whole harness.
    struct StubBle {
        /// `true` once `send_command(WifiOn)` has been called.
        wifi_on: StdMutex<bool>,
    }

    impl StubBle {
        fn new() -> Self {
            Self { wifi_on: StdMutex::new(false) }
        }
    }

    impl BleTransport for StubBle {
        async fn scan(
            &self,
            _timeout: Duration,
        ) -> Result<mpsc::Receiver<DiscoveredDevice>, TransportError> {
            Err(ble_error("StubBle::scan is not exercised by this test"))
        }

        async fn connect(&self, _device_id: &str) -> Result<ConnectionInfo, TransportError> {
            Err(ble_error("StubBle::connect is not exercised by this test"))
        }

        async fn disconnect(&self) -> Result<(), TransportError> {
            Ok(())
        }

        async fn read_status(&self) -> Result<DeviceStatus, TransportError> {
            let wifi_on = *self.wifi_on.lock().expect("stub mutex is never poisoned");
            Ok(DeviceStatus { wifi_on: Some(wifi_on), ..DeviceStatus::default() })
        }

        async fn watch_status(&self) -> Result<mpsc::Receiver<DeviceStatus>, TransportError> {
            Err(ble_error("StubBle::watch_status is not exercised by this test"))
        }

        async fn send_command(&self, cmd: ControlCommand) -> Result<(), TransportError> {
            if cmd == ControlCommand::WifiOn {
                *self.wifi_on.lock().expect("stub mutex is never poisoned") = true;
            }
            Ok(())
        }

        async fn push_config(&self, _config_json: &[u8]) -> Result<(), TransportError> {
            Err(ble_error("StubBle::push_config is not exercised by this test"))
        }

        async fn read_back(&self, _begin: ControlCommand) -> Result<Vec<u8>, TransportError> {
            Err(ble_error("StubBle::read_back is not exercised by this test"))
        }
    }

    #[tokio::test]
    async fn wifi_on_then_status_poll_then_wifi_download_runs_in_expected_order() {
        // Arrange
        let ble = StubBle::new();
        const CONTENT: &[u8] = b"session bytes";
        let (addr, _server) = spawn_mock_server(|path, _headers, _body| {
            if path == "/ping" {
                let body = br#"{"device":"IDL0-A3F2","fw":"1.4.0","proto":1,"battery":80,"sd":"OK","mode":"wifi","ble":"on"}"#.to_vec();
                (
                    200,
                    "OK",
                    vec![("Content-Type".to_string(), "application/json".to_string())],
                    body,
                )
            } else if path == "/files" {
                let body = br#"[{"name":"session_001.idl0","size":13}]"#.to_vec();
                (
                    200,
                    "OK",
                    vec![("Content-Type".to_string(), "application/json".to_string())],
                    body,
                )
            } else {
                (200, "OK", Vec::new(), CONTENT.to_vec())
            }
        })
        .await;
        let wifi = ReqwestWifi::new(format!("http://{addr}"));

        // Act — the exact sequence L5's download-file command runs: BLE
        // WifiOn, poll status until wifi_on flips true, then the WiFi calls.
        ble.send_command(ControlCommand::WifiOn).await.unwrap();

        let mut wifi_on = false;
        for _ in 0..10 {
            let status = ble.read_status().await.unwrap();
            if status.wifi_on == Some(true) {
                wifi_on = true;
                break;
            }
        }
        assert!(wifi_on, "wifi_on never observed via read_status polling");

        let ping = wifi.ping().await.unwrap();
        verify_device_identity(&ping, "IDL0-A3F2").unwrap();
        let files = wifi.list_files().await.unwrap();

        let mut sink = Vec::new();
        let mut on_progress = |_: u64, _: Option<u64>| {};
        let bytes_written =
            wifi.download(&files[0].name, 0, &mut sink, &mut on_progress).await.unwrap();

        // Assert
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].name, "session_001.idl0");
        assert_eq!(bytes_written, CONTENT.len() as u64);
        assert_eq!(sink, CONTENT);
    }
}

/// The scan count behind the shared D-Bus connection's one discovery
/// session: only the first scan starts discovery and only the last one
/// stops it.
#[cfg(test)]
mod scan_count {
    use super::{scan_begins, scan_ends};

    #[test]
    fn scan_count_one_scan_starts_and_stops_discovery() {
        // Arrange
        let mut active = 0;

        // Act
        let starts = scan_begins(&mut active);
        let stops = scan_ends(&mut active);

        // Assert
        assert!(starts);
        assert!(stops);
        assert_eq!(active, 0);
    }

    #[test]
    fn scan_count_overlapping_scans_only_the_last_to_end_stops_discovery() {
        // Arrange
        let mut active = 0;
        scan_begins(&mut active);

        // Act
        let second_starts = scan_begins(&mut active);
        let first_end_stops = scan_ends(&mut active);
        let second_end_stops = scan_ends(&mut active);

        // Assert
        assert!(!second_starts);
        assert!(!first_end_stops);
        assert!(second_end_stops);
    }

    #[test]
    fn scan_count_extra_end_stays_at_zero() {
        // Arrange
        let mut active = 0;

        // Act
        let stops = scan_ends(&mut active);

        // Assert
        assert!(stops);
        assert_eq!(active, 0);
    }
}
