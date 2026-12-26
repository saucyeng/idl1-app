//! Device commands (C3 §3.8). Everything that reaches a logger goes through its link's owner
//! ([`crate::link`]).

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use idl_rs::store::atomic::sha256_hex;
use idl1_transport::ble_control::ControlCommand;
use idl1_transport::ble_transport::BleTransport;
use idl1_transport::wifi_transport::WifiTransport;

use crate::error::{IpcError, IpcErrorKind};
use crate::link::mode::{command, enter_wifi, over_wifi};
use crate::link::{self, After, LinkHandle, Links, BULK, QUICK};
use crate::platform;
use crate::state::DataDir;

/// One device found during a `ble_scan` (C3 §3.8).
#[derive(Debug, Clone, serde::Serialize)]
pub struct DeviceDiscovered {
    /// Platform BLE address/identifier — what `link_pair` takes.
    pub device_id: String,
    /// Advertised local name, e.g. `"IDL0-A3F2"`.
    pub name: String,
    /// Received signal strength, dBm.
    pub rssi_dbm: i32,
    /// Service UUIDs from the device's advertisement (lowercase hyphenated
    /// form), e.g. `["000000ff-0000-1000-8000-00805f9b34fb"]`. Lets the UI
    /// filter a scan to a specific service (e.g. an HRM search filtering to
    /// the standard heart-rate service by default, with a show-all toggle)
    /// without a second GATT round trip. Empty if the advertisement carried
    /// none.
    pub service_uuids: Vec<String>,
}

impl From<idl1_transport::DiscoveredDevice> for DeviceDiscovered {
    fn from(d: idl1_transport::DiscoveredDevice) -> Self {
        Self { device_id: d.device_id, name: d.name, rssi_dbm: d.rssi_dbm, service_uuids: d.service_uuids }
    }
}

/// What connecting to a logger reported (C3 §3.8).
#[derive(Debug, Clone, serde::Serialize)]
pub struct ConnectionInfo {
    pub device_id: String,
    /// Advertised name (SPEC §14b.5): the SSID and the `/ping` identity key.
    pub name: String,
    pub firmware_version: String,
    pub connected: bool,
}

impl From<idl1_transport::ConnectionInfo> for ConnectionInfo {
    fn from(c: idl1_transport::ConnectionInfo) -> Self {
        Self { device_id: c.device_id, name: c.name, firmware_version: c.firmware_version, connected: c.connected }
    }
}

/// SD card state (C3 §3.8's `device_status`), mirroring
/// `idl1_transport::ble_status::SdState` variant for variant.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SdState {
    /// Card present and writable.
    Ok,
    /// Card present but has no free space left.
    Full,
    /// Card present but unreadable/unwritable.
    Error,
    /// No card inserted.
    Absent,
}

impl From<idl1_transport::ble_status::SdState> for SdState {
    fn from(s: idl1_transport::ble_status::SdState) -> Self {
        match s {
            idl1_transport::ble_status::SdState::Ok => Self::Ok,
            idl1_transport::ble_status::SdState::Full => Self::Full,
            idl1_transport::ble_status::SdState::Error => Self::Error,
            idl1_transport::ble_status::SdState::Absent => Self::Absent,
        }
    }
}

/// GPS fix state (C3 §3.8's `device_status`), mirroring
/// `idl1_transport::ble_status::GpsState` variant for variant.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum GpsState {
    /// GPS module has a valid position fix.
    Fix,
    /// GPS module is powered but has not yet acquired a fix.
    NoFix,
    /// No GPS module detected.
    Absent,
}

impl From<idl1_transport::ble_status::GpsState> for GpsState {
    fn from(s: idl1_transport::ble_status::GpsState) -> Self {
        match s {
            idl1_transport::ble_status::GpsState::Fix => Self::Fix,
            idl1_transport::ble_status::GpsState::NoFix => Self::NoFix,
            idl1_transport::ble_status::GpsState::Absent => Self::Absent,
        }
    }
}

/// IMU health state (C3 §3.8's `device_status`), mirroring
/// `idl1_transport::ble_status::ImuState` variant for variant. `Off` only
/// appears on the per-sensor `imu0`/`imu1`/`imu2` fields (disabled in the
/// loaded config), never on the aggregate `imu` field.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ImuState {
    /// All configured IMU sensors are reporting.
    Ok,
    /// Some but not all configured IMU sensors are reporting.
    Partial,
    /// IMU present but reporting a fault.
    Error,
    /// No IMU detected.
    Absent,
    /// Per-sensor only: disabled in the loaded config.
    Off,
}

impl From<idl1_transport::ble_status::ImuState> for ImuState {
    fn from(s: idl1_transport::ble_status::ImuState) -> Self {
        match s {
            idl1_transport::ble_status::ImuState::Ok => Self::Ok,
            idl1_transport::ble_status::ImuState::Partial => Self::Partial,
            idl1_transport::ble_status::ImuState::Error => Self::Error,
            idl1_transport::ble_status::ImuState::Absent => Self::Absent,
            idl1_transport::ble_status::ImuState::Off => Self::Off,
        }
    }
}

/// `device_status`'s return (C3 §3.8): one read of SPEC §7.3's status
/// characteristic, mirroring `idl1_transport::ble_status::DeviceStatus` field
/// for field. Every field except `ota_pending_verify` is nullable — `None`
/// means "the device did not report this line", never a zero/false default.
#[derive(Debug, Clone, serde::Serialize)]
pub struct DeviceStatus {
    /// `true` when the WiFi radio is on, `None` if unreported.
    pub wifi_on: Option<bool>,
    /// `true` while a recording session is active, `None` if unreported.
    pub logging: Option<bool>,
    /// Main battery charge, percent. `None` if unreported.
    pub battery_pct: Option<u8>,
    /// SD card state. `None` if unreported.
    pub sd: Option<SdState>,
    /// GPS fix state. `None` if unreported.
    pub gps: Option<GpsState>,
    /// IMU health state. `None` if unreported.
    pub imu: Option<ImuState>,
    /// Running firmware version, e.g. `"1.5.0"`. `None` if unreported.
    pub firmware: Option<String>,
    /// `true` only while the device's `OTA: PENDING_VERIFY` line is present.
    /// Never nullable — the device either reports this state or does not.
    pub ota_pending_verify: bool,
    /// Raw heart-rate strap status line. `None` if unreported.
    pub hr: Option<String>,
    /// Heart-rate strap battery, percent. `None` if unreported.
    pub hr_battery_pct: Option<u8>,
    /// Seconds elapsed since the current logging session started, present
    /// only while `logging` is `Some(true)`; `None` otherwise, including
    /// while logging (older firmware, or the value simply not yet reported).
    pub logging_elapsed_s: Option<u32>,
    /// Unscaled main battery ADC count. `Battery: NN%` (`battery_pct`) is
    /// deprecated on the wire; the app scales this raw count itself and
    /// prefers it whenever both are present.
    pub battery_raw: Option<u32>,
    /// Battery cell voltage, millivolts (`BatteryMv` line). Preferred over
    /// `battery_raw` and `battery_pct` when present.
    pub battery_mv: Option<u32>,
    /// Free space on the mounted SD card, MiB. Present when `sd` is `Ok` or
    /// `Full`; `None` for `Error`/`Absent` or when unreported.
    pub sd_free_mib: Option<u32>,
    /// Raw NMEA GGA fix-quality field: 0 none, 1 GPS, 2 DGPS, 3 PPS or
    /// better. Present whenever `gps` is not `Absent`; `None` if unreported.
    pub gps_fix_quality: Option<u8>,
    /// Satellites used in the GPS solution. `0` is a valid reported value
    /// ("searching"), distinct from `None` ("unknown" — line absent).
    pub gps_sats: Option<u32>,
    /// HDOP × 100 (e.g. 0.9 → 90). Optional even when a fix is present — the
    /// GPS driver may not expose it cheaply — so `None` is always "unknown".
    pub gps_hdop_x100: Option<u32>,
    /// IDL1 GPS module setup result token (`OK`, `NO_RESPONSE`,
    /// `BAUD_FAILED`, `NAK`, `NO_ACK`, `NOT_RUN`); `None` if unreported.
    pub gps_config: Option<String>,
    /// Navigation rate the GPS module acknowledged, Hz; `None` if unreported.
    pub gps_rate_hz: Option<u32>,
    /// Per-IMU state for IMU index 0. `None` if unreported.
    pub imu0: Option<ImuState>,
    /// Per-IMU state for IMU index 1. `None` if unreported.
    pub imu1: Option<ImuState>,
    /// Per-IMU state for IMU index 2. `None` if unreported.
    pub imu2: Option<ImuState>,
}

impl From<idl1_transport::ble_status::DeviceStatus> for DeviceStatus {
    fn from(s: idl1_transport::ble_status::DeviceStatus) -> Self {
        Self {
            wifi_on: s.wifi_on,
            logging: s.logging,
            battery_pct: s.battery_pct,
            sd: s.sd.map(SdState::from),
            gps: s.gps.map(GpsState::from),
            imu: s.imu.map(ImuState::from),
            firmware: s.firmware,
            ota_pending_verify: s.ota_pending_verify,
            hr: s.hr,
            hr_battery_pct: s.hr_battery_pct,
            logging_elapsed_s: s.logging_elapsed_s,
            battery_raw: s.battery_raw,
            battery_mv: s.battery_mv,
            sd_free_mib: s.sd_free_mib,
            gps_fix_quality: s.gps_fix_quality,
            gps_sats: s.gps_sats,
            gps_hdop_x100: s.gps_hdop_x100,
            gps_config: s.gps_config,
            gps_rate_hz: s.gps_rate_hz,
            imu0: s.imu0.map(ImuState::from),
            imu1: s.imu1.map(ImuState::from),
            imu2: s.imu2.map(ImuState::from),
        }
    }
}

/// One file entry from `list_device_files` (C3 §3.8).
#[derive(Debug, Clone, serde::Serialize)]
pub struct DeviceFile {
    pub name: String,
    /// Bytes.
    pub size_bytes: u64,
    /// `None` if the device hasn't assigned one yet.
    pub session_id: Option<String>,
}

impl From<idl1_transport::DeviceFile> for DeviceFile {
    fn from(f: idl1_transport::DeviceFile) -> Self {
        Self { name: f.name, size_bytes: f.size_bytes, session_id: f.session_id }
    }
}

/// Progress payload streamed by long-running commands (C3 §1).
#[derive(Debug, Clone, serde::Serialize)]
pub struct Progress {
    /// Units completed so far.
    pub done: u64,
    /// Units expected in total, `None` when not known ahead of time.
    pub total: Option<u64>,
    /// Short machine-readable phase name. Not localized.
    pub phase: String,
}

/// A downloaded file (C3 §3.8).
#[derive(Debug, Clone, serde::Serialize)]
pub struct DownloadResult {
    /// Where the blob landed under `<data>/blobs/sha256/`.
    pub path: String,
    /// 64 lowercase hex chars.
    pub sha256: String,
    /// Bytes.
    pub size_bytes: u64,
}

/// Whether Bluetooth is there and on (C3 §3.8).
#[tauri::command(async)]
pub async fn bluetooth_state() -> Result<platform::BluetoothState, IpcError> {
    platform::bluetooth_state().await
}

/// Android's own "turn Bluetooth on?" prompt; the state after it (C3 §3.8).
#[tauri::command(async)]
pub async fn request_bluetooth_on() -> Result<platform::BluetoothState, IpcError> {
    platform::request_bluetooth_on().await
}

/// Scans for loggers for `timeout_ms`, sending each on `progress` as it is found (C3 §3.8).
#[tauri::command(async)]
pub async fn ble_scan(timeout_ms: u32, progress: tauri::ipc::Channel<DeviceDiscovered>) -> Result<(), IpcError> {
    let mut found = link::scan(Duration::from_millis(timeout_ms as u64)).await?;
    while let Some(device) = found.recv().await {
        platform::remember_name(&device.device_id, &device.name);
        let _ = progress.send(device.into());
    }
    Ok(())
}

/// Ends whatever is running on the link and disconnects, until the next `link_pair` (C3 §3.8). A
/// logger that isn't paired is fine.
#[tauri::command]
pub fn disconnect_device(links: tauri::State<'_, Links>, device_id: String) {
    if let Ok(owner) = links.owner(&device_id) {
        owner.stop();
    }
}

/// Switches the logger off, as its long button press does (C3 §3.8).
#[tauri::command(async)]
pub async fn power_off_device(links: tauri::State<'_, Links>, device_id: String) -> Result<(), IpcError> {
    let owner = links.owner(&device_id)?;
    owner.parting(QUICK, After::PoweredOff, |ble| async move { Ok(ble.send_command(ControlCommand::PowerOff).await?) }).await
}

/// `"start_recording"`, `"stop_recording"`, `"wifi_on"` or `"wifi_off"` (C3 §3.8). Recording works
/// whatever the link is doing: a running transfer ends for it, and with no link it is sent the
/// moment the logger is back. Returns the last status read, which may not show the change yet.
#[tauri::command(async)]
pub async fn device_control(links: tauri::State<'_, Links>, device_id: String, command: String) -> Result<DeviceStatus, IpcError> {
    control(&links.owner(&device_id)?, &command).await
}

async fn control<B: BleTransport + 'static>(owner: &LinkHandle<B>, name: &str) -> Result<DeviceStatus, IpcError> {
    let status = match name {
        "start_recording" => owner.record(true).await,
        "stop_recording" => owner.record(false).await,
        "wifi_on" => owner.operation(QUICK, |ble| async move { command(&*ble, ControlCommand::WifiOn).await }).await,
        "wifi_off" => {
            let status = owner.operation(QUICK, |ble| async move { command(&*ble, ControlCommand::WifiOff).await }).await;
            platform::release_device_wifi().await;
            status
        }
        other => Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("unknown device_control command: {other}"))),
    };
    status.map(DeviceStatus::from)
}

/// Sends the logger a new config (C3 §3.8); it restarts to apply it.
#[tauri::command(async)]
pub async fn push_config(links: tauri::State<'_, Links>, device_id: String, config_json: String) -> Result<(), IpcError> {
    send_config(&links.owner(&device_id)?, config_json).await
}

async fn send_config<B: BleTransport + 'static>(owner: &LinkHandle<B>, config_json: String) -> Result<(), IpcError> {
    serde_json::from_str::<serde_json::Value>(&config_json)
        .map_err(|e| IpcError::new(IpcErrorKind::InvalidArgument, format!("config_json is not valid JSON: {e}")))?;
    owner
        .parting(BULK, After::Restarting, |ble| async move { Ok(ble.push_config(config_json.as_bytes()).await?) })
        .await
}

/// Reads the logger's `idl0_config.json` (C3 §3.8). `config` means it has none, on a platform that
/// reports why the logger refused.
#[tauri::command(async)]
pub async fn pull_config(links: tauri::State<'_, Links>, device_id: String) -> Result<String, IpcError> {
    read_config(&links.owner(&device_id)?).await
}

async fn read_config<B: BleTransport + 'static>(owner: &LinkHandle<B>) -> Result<String, IpcError> {
    let bytes = owner.operation(BULK, |ble| async move { Ok(ble.read_config().await?) }).await?;
    String::from_utf8(bytes)
        .map_err(|e| IpcError::new(IpcErrorKind::Internal, format!("device returned non-UTF-8 config bytes: {e}")))
}

/// `list_recent_device_files`'s return (C3 §3.8).
#[derive(Debug, Clone, serde::Serialize)]
pub struct RecentDeviceFiles {
    /// Every file on the logger, listed or not.
    pub total: u32,
    /// At most the ten newest, newest first.
    pub files: Vec<DeviceFile>,
}

/// The logger's ten newest files, over Bluetooth (C3 §3.8). Older firmware refuses with `ble`; the
/// app then lists over WiFi.
#[tauri::command(async)]
pub async fn list_recent_device_files(links: tauri::State<'_, Links>, device_id: String) -> Result<RecentDeviceFiles, IpcError> {
    recent_files(&links.owner(&device_id)?).await
}

async fn recent_files<B: BleTransport + 'static>(owner: &LinkHandle<B>) -> Result<RecentDeviceFiles, IpcError> {
    let recent = owner.operation(BULK, |ble| async move { Ok(ble.read_recent_files().await?) }).await?;
    Ok(RecentDeviceFiles { total: recent.total, files: recent.files.into_iter().map(DeviceFile::from).collect() })
}

/// Every file on the logger, over WiFi (C3 §3.8). Leaves it in WiFi mode, so that a download which
/// follows needn't join its network again.
#[tauri::command(async)]
pub async fn list_device_files(links: tauri::State<'_, Links>, device_id: String) -> Result<Vec<DeviceFile>, IpcError> {
    let open = platform::open_device_wifi(platform::name_for(&device_id)?);
    all_files(&links.owner(&device_id)?, open).await
}

async fn all_files<B: BleTransport + 'static, W: WifiTransport>(
    owner: &LinkHandle<B>,
    open: impl std::future::Future<Output = Result<W, IpcError>> + Send + 'static,
) -> Result<Vec<DeviceFile>, IpcError> {
    owner
        .session(|ble, session| async move {
            let listed = async {
                let files = enter_wifi(&*ble, &session, open).await?.list_files().await?;
                Ok(files.into_iter().map(DeviceFile::from).collect())
            };
            (listed.await, After::Connected)
        })
        .await
}

/// Where `device_id`'s `file` downloads to before it is complete:
/// `<data>/tmp/download-<device>-<file>-<size>.part`, the session id
/// standing in for the file name when the logger reports one. Keyed by size
/// too, so a reused file name with different content can't resume onto old
/// bytes. Unsafe filename characters become `_`.
fn part_path(tmp_dir: &Path, device_id: &str, file: &idl1_transport::DeviceFile) -> PathBuf {
    let clean = |s: &str| s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect::<String>();
    let id = file.session_id.as_deref().unwrap_or(&file.name);
    tmp_dir.join(format!("download-{}-{}-{}.part", clean(device_id), clean(id), file.size_bytes))
}

/// Downloads one `file` into the blob store, continuing the `.part` an interrupted download left. A
/// part longer than the file is stale and starts again. `on_progress` counts the resumed bytes too.
async fn download_with<W: WifiTransport>(
    wifi: &W,
    device_id: &str,
    file: &idl1_transport::DeviceFile,
    data_dir: &Path,
    mut on_progress: impl FnMut(u64, Option<u64>) + Send,
) -> Result<DownloadResult, IpcError> {
    let tmp_dir = data_dir.join("tmp");
    std::fs::create_dir_all(&tmp_dir)
        .map_err(|e| IpcError::new(IpcErrorKind::Io, format!("creating {}: {e}", tmp_dir.display())))?;
    let tmp_path = part_path(&tmp_dir, device_id, file);
    let have = std::fs::metadata(&tmp_path).map(|m| m.len()).unwrap_or(0);
    let resume_from = if have <= file.size_bytes { have } else { 0 };

    if resume_from < file.size_bytes || file.size_bytes == 0 {
        let mut tmp_file = if resume_from == 0 {
            tokio::fs::File::create(&tmp_path).await
        } else {
            tokio::fs::OpenOptions::new().append(true).open(&tmp_path).await
        }
        .map_err(|e| IpcError::new(IpcErrorKind::Io, format!("opening {}: {e}", tmp_path.display())))?;
        let mut progress = |done: u64, total: Option<u64>| on_progress(resume_from + done, total);
        let written = wifi.download(&file.name, resume_from, &mut tmp_file, &mut progress).await;
        // Whatever arrived stays on disk for the next attempt, error or not.
        let synced = tmp_file.sync_all().await;
        written.map_err(IpcError::from)?;
        synced.map_err(|e| IpcError::new(IpcErrorKind::Io, format!("fsync {}: {e}", tmp_path.display())))?;
    } else {
        on_progress(file.size_bytes, Some(file.size_bytes));
    }

    let bytes = std::fs::read(&tmp_path)
        .map_err(|e| IpcError::new(IpcErrorKind::Io, format!("reading back {}: {e}", tmp_path.display())))?;
    let size_bytes = bytes.len() as u64;
    // A stream that ended early (the logger's SD read failed, 2026-10-16)
    // is not a ride: keep the `.part` for the next attempt.
    if file.size_bytes > 0 && size_bytes < file.size_bytes {
        return Err(IpcError::new(
            IpcErrorKind::Wifi,
            format!("the logger sent {size_bytes} of {} bytes", file.size_bytes),
        ));
    }
    let sha256 = sha256_hex(&bytes);

    // C4 §2's fixed sharded convention: first 2 hex chars as a
    // subdirectory, remaining 62 as the filename.
    let blob_dir = data_dir.join("blobs/sha256").join(&sha256[..2]);
    std::fs::create_dir_all(&blob_dir)
        .map_err(|e| IpcError::new(IpcErrorKind::Io, format!("creating {}: {e}", blob_dir.display())))?;
    let blob_path = blob_dir.join(&sha256[2..]);
    if blob_path.exists() {
        let _ = std::fs::remove_file(&tmp_path); // already have this content — verified no-op (C4 §4)
    } else {
        std::fs::rename(&tmp_path, &blob_path)
            .map_err(|e| IpcError::new(IpcErrorKind::Io, format!("renaming into blob store: {e}")))?;
    }

    Ok(DownloadResult { path: blob_path.display().to_string(), sha256, size_bytes })
}

/// One file `download_files` should fetch: its name and size from the
/// logger's Bluetooth file list.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct WantedFile {
    /// The name as the logger lists it.
    pub name: String,
    /// Bytes.
    pub size_bytes: u64,
}

/// What `download_files` reports as it goes (C3 §3.8).
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TransferEvent {
    /// A file started downloading.
    Started { name: String },
    /// Bytes of the file received so far, resumed bytes included.
    Progress { name: String, done: u64, total: Option<u64> },
    /// A file landed in the blob store; import it.
    Done { name: String, result: DownloadResult },
    /// A file failed (the rest of the batch fails too when the link went).
    Failed { name: String, error: IpcError },
}

/// How long a download may go without a byte before it counts as a dead
/// WiFi link.
const STALL_LIMIT: Duration = Duration::from_secs(20);

/// Downloads `files` one after another, reporting through `emit`. A failure of the link fails the
/// rest with the same error; any other failure skips only that file.
async fn download_each<W: WifiTransport>(
    wifi: &W,
    device_id: &str,
    files: &[WantedFile],
    data_dir: &Path,
    emit: &(dyn Fn(TransferEvent) + Send + Sync),
) {
    for (i, wanted) in files.iter().enumerate() {
        emit(TransferEvent::Started { name: wanted.name.clone() });
        let file = idl1_transport::DeviceFile { name: wanted.name.clone(), size_bytes: wanted.size_bytes, session_id: None };
        let last_bytes = Mutex::new(tokio::time::Instant::now());
        let progress = |done: u64, total: Option<u64>| {
            *last_bytes.lock().unwrap() = tokio::time::Instant::now();
            emit(TransferEvent::Progress { name: wanted.name.clone(), done, total });
        };
        let stalled = async {
            loop {
                let stalls_at = *last_bytes.lock().unwrap() + STALL_LIMIT;
                if stalls_at <= tokio::time::Instant::now() {
                    break;
                }
                tokio::time::sleep_until(stalls_at).await;
            }
        };
        let result = tokio::select! {
            result = download_with(wifi, device_id, &file, data_dir, progress) => result,
            _ = stalled => Err(IpcError::new(IpcErrorKind::Wifi, format!("no data from the logger for {} s", STALL_LIMIT.as_secs()))),
        };
        match result {
            Ok(result) => emit(TransferEvent::Done { name: wanted.name.clone(), result }),
            Err(error) => {
                let link_went = matches!(error.kind, IpcErrorKind::Wifi | IpcErrorKind::Ble);
                for failed in if link_went { &files[i..] } else { &files[i..=i] } {
                    emit(TransferEvent::Failed { name: failed.name.clone(), error: error.clone() });
                }
                if link_went {
                    return;
                }
            }
        }
    }
}

/// Downloads a batch over WiFi with Bluetooth off (C3 §3.8, SPEC §10.4), then leaves WiFi mode.
/// Returns `true` if it was stopped before the end: cancelled, or for a recording. The partial file
/// is kept and continued next time.
#[tauri::command(async)]
pub async fn download_files(
    links: tauri::State<'_, Links>,
    device_id: String,
    files: Vec<WantedFile>,
    events: tauri::ipc::Channel<TransferEvent>,
    data_dir: tauri::State<'_, DataDir>,
) -> Result<bool, IpcError> {
    let open = platform::open_device_wifi(platform::name_for(&device_id)?);
    let emit = move |event| {
        let _ = events.send(event);
    };
    download_batch(&links.owner(&device_id)?, open, device_id, files, data_dir.0.clone(), emit).await
}

async fn download_batch<B: BleTransport + 'static, W: WifiTransport + 'static>(
    owner: &LinkHandle<B>,
    open: impl std::future::Future<Output = Result<W, IpcError>> + Send + 'static,
    device_id: String,
    files: Vec<WantedFile>,
    data_dir: PathBuf,
    emit: impl Fn(TransferEvent) + Send + Sync + 'static,
) -> Result<bool, IpcError> {
    owner
        .session(|ble, session| async move {
            let session = &session;
            let emit = |event| {
                session.alive();
                emit(event);
            };
            over_wifi(&*ble, session, open, false, |wifi| async move {
                Ok(tokio::select! {
                    biased;
                    _ = session.ended() => true,
                    _ = download_each(&*wifi, &device_id, &files, &data_dir, &emit) => false,
                })
            })
            .await
        })
        .await
}

/// Stops a running `download_files`; the partial file is kept (C3 §3.8).
#[tauri::command]
pub fn cancel_wifi_transfer(links: tauri::State<'_, Links>, device_id: String) {
    if let Ok(owner) = links.owner(&device_id) {
        owner.cancel_session();
    }
}

/// One SPEC §5.2 registry row as sent over IPC (C3 §3.8). Field-for-field
/// copy of `idl_rs::parse::registry_preview::RegistryPreviewRow`, with
/// `data_type` as an owned `String` (JSON has no `&'static str`).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct RegistryRow {
    /// SPEC §5.2 `channel_id`.
    pub channel_id: u16,
    /// One of `"i16"`, `"i32"`, `"u8"`, `"u16"`, `"u32"` (SPEC §5.2 Type column).
    pub data_type: String,
    /// Nominal sample rate, Hz. `0.0` = event-driven.
    pub sample_rate_hz: f64,
    /// `physical = stored × scale + offset`.
    pub scale: f64,
    /// Added after scaling.
    pub offset: f64,
    /// SPEC §5.2 Name column, e.g. `"IMU0_AccelX"`.
    pub name: String,
    /// SPEC §5.2 Units column, e.g. `"g"`, `"dps"`.
    pub units: String,
}

impl From<idl_rs::parse::registry_preview::RegistryPreviewRow> for RegistryRow {
    fn from(row: idl_rs::parse::registry_preview::RegistryPreviewRow) -> Self {
        Self {
            channel_id: row.channel_id,
            data_type: row.data_type.to_string(),
            sample_rate_hz: row.sample_rate_hz,
            scale: row.scale,
            offset: row.offset,
            name: row.name,
            units: row.units,
        }
    }
}

/// Maps `idl_rs::config::parse_config::<DeviceConfig>`'s error to
/// `IpcError` for `preview_channel_registry` (C3 §2 `config_parse`/
/// `config_unsupported_version` rows, R63 (2)). `Io` is mapped for
/// completeness against the full `ConfigErrorKind` enum (matching this
/// lane's `map_session_json_error`-style convention, Task 5) even though
/// `parse_config` never touches disk and so never raises it here.
fn map_device_config_error(e: idl_rs::config::ConfigError) -> IpcError {
    use idl_rs::config::ConfigErrorKind;
    match e.kind {
        ConfigErrorKind::Io => IpcError::new(IpcErrorKind::Io, e.message),
        ConfigErrorKind::Parse => IpcError::new(IpcErrorKind::ConfigParse, e.message),
        ConfigErrorKind::UnsupportedVersion => IpcError::new(IpcErrorKind::ConfigUnsupportedVersion, e.message),
    }
}

/// Predicts the SPEC §5.2 fixed-ID subset of `config_json`'s channel
/// registry with no device I/O (C3 §3.8, ruling R63 (2)) — parses
/// `config_json` as `idl0_config.json` (SPEC §8), then derives rows via
/// `idl_rs::parse::registry_preview::preview_channel_registry`. See that
/// function's own doc comment for the exact scope limit (IMU/wheel/HR rows
/// only; no pressure rows until SPEC §8 names their scale/offset source; no
/// row at all for generic `analog.channels[]`/`digital.channels[]`
/// entries).
#[tauri::command]
pub fn preview_channel_registry(config_json: String) -> Result<Vec<RegistryRow>, IpcError> {
    let config: idl_rs::parse::registry_preview::DeviceConfig =
        idl_rs::config::parse_config(config_json.as_bytes()).map_err(map_device_config_error)?;
    Ok(idl_rs::parse::registry_preview::preview_channel_registry(&config)
        .into_iter()
        .map(RegistryRow::from)
        .collect())
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use idl1_transport::ble_status::DeviceStatus;
    use idl1_transport::{TransportError, TransportErrorKind};

    use super::*;
    use crate::link::fake::{Does, FakeBle, FakeLogger};

    /// A logger holding each `(name, content)`, listed with `extra` more bytes than it sends.
    fn logger_with(files: &[(&str, &[u8])], extra: u64) -> FakeLogger {
        let logger = FakeLogger::new();
        logger.get().files = files
            .iter()
            .map(|(name, bytes)| {
                let size_bytes = bytes.len() as u64 + extra;
                (idl1_transport::DeviceFile { name: name.to_string(), size_bytes, session_id: None }, bytes.to_vec())
            })
            .collect();
        logger
    }

    /// Downloads everything on `logger`, returning what was reported and the result.
    async fn download(logger: &FakeLogger, owner: &LinkHandle<FakeBle>, data_dir: &Path) -> (Vec<TransferEvent>, Result<bool, IpcError>) {
        let wanted = logger.get().files.iter().map(|(f, _)| WantedFile { name: f.name.clone(), size_bytes: f.size_bytes }).collect();
        let events = Arc::new(Mutex::new(Vec::new()));
        let (sink, wifi) = (events.clone(), logger.wifi());
        let emit = move |event| sink.lock().unwrap().push(event);
        let result = download_batch(owner, async { Ok(wifi) }, "dev".to_string(), wanted, data_dir.to_path_buf(), emit).await;
        let events = std::mem::take(&mut *events.lock().unwrap());
        (events, result)
    }

    fn done(events: &[TransferEvent]) -> Vec<&DownloadResult> {
        events.iter().filter_map(|e| if let TransferEvent::Done { result, .. } = e { Some(result) } else { None }).collect()
    }

    fn failed(events: &[TransferEvent]) -> Vec<&str> {
        events.iter().filter_map(|e| if let TransferEvent::Failed { name, .. } = e { Some(name.as_str()) } else { None }).collect()
    }

    #[test]
    fn device_discovered_from_transport_keeps_every_field() {
        // Arrange
        let found = idl1_transport::DiscoveredDevice {
            device_id: "AA:BB".to_string(),
            name: "IDL0-A3F2".to_string(),
            rssi_dbm: -40,
            service_uuids: vec!["0000180d-0000-1000-8000-00805f9b34fb".to_string()],
        };

        // Act
        let dto = DeviceDiscovered::from(found);

        // Assert
        assert_eq!((dto.device_id.as_str(), dto.name.as_str(), dto.rssi_dbm), ("AA:BB", "IDL0-A3F2", -40));
        assert_eq!(dto.service_uuids, ["0000180d-0000-1000-8000-00805f9b34fb"]);
    }

    #[test]
    fn device_status_from_transport_status_maps_every_field_including_enum_variants() {
        // Arrange
        let source = DeviceStatus {
            wifi_on: Some(true),
            logging: Some(false),
            battery_pct: Some(55),
            sd: Some(idl1_transport::ble_status::SdState::Full),
            gps: Some(idl1_transport::ble_status::GpsState::NoFix),
            imu: Some(idl1_transport::ble_status::ImuState::Partial),
            firmware: Some("1.6.0".to_string()),
            ota_pending_verify: true,
            hr: Some("CONNECTED 140".to_string()),
            hr_battery_pct: Some(88),
            logging_elapsed_s: Some(305),
            battery_raw: Some(2731),
            battery_mv: Some(4012),
            sd_free_mib: Some(14208),
            gps_fix_quality: Some(1),
            gps_sats: Some(7),
            gps_hdop_x100: Some(90),
            gps_config: Some("OK".to_string()),
            gps_rate_hz: Some(5),
            imu0: Some(idl1_transport::ble_status::ImuState::Ok),
            imu1: Some(idl1_transport::ble_status::ImuState::Error),
            imu2: Some(idl1_transport::ble_status::ImuState::Off),
        };

        // Act
        let dto: super::DeviceStatus = source.into();

        // Assert
        assert_eq!(dto.wifi_on, Some(true));
        assert_eq!(dto.logging, Some(false));
        assert_eq!(dto.battery_pct, Some(55));
        assert_eq!(dto.sd, Some(super::SdState::Full));
        assert_eq!(dto.gps, Some(super::GpsState::NoFix));
        assert_eq!(dto.imu, Some(super::ImuState::Partial));
        assert_eq!(dto.firmware.as_deref(), Some("1.6.0"));
        assert!(dto.ota_pending_verify);
        assert_eq!(dto.hr.as_deref(), Some("CONNECTED 140"));
        assert_eq!(dto.hr_battery_pct, Some(88));
        assert_eq!(dto.logging_elapsed_s, Some(305));
        assert_eq!(dto.battery_raw, Some(2731));
        assert_eq!(dto.battery_mv, Some(4012));
        assert_eq!(dto.sd_free_mib, Some(14208));
        assert_eq!(dto.gps_fix_quality, Some(1));
        assert_eq!(dto.gps_sats, Some(7));
        assert_eq!(dto.gps_hdop_x100, Some(90));
        assert_eq!(dto.gps_config.as_deref(), Some("OK"));
        assert_eq!(dto.gps_rate_hz, Some(5));
        assert_eq!(dto.imu0, Some(super::ImuState::Ok));
        assert_eq!(dto.imu1, Some(super::ImuState::Error));
        assert_eq!(dto.imu2, Some(super::ImuState::Off));
    }

    #[test]
    fn device_status_from_an_empty_status_is_all_null_but_the_ota_flag() {
        // Arrange / Act
        let json = serde_json::to_value(super::DeviceStatus::from(DeviceStatus::default())).unwrap();

        // Assert
        for (field, value) in json.as_object().unwrap() {
            let expected = if field == "ota_pending_verify" { serde_json::json!(false) } else { serde_json::Value::Null };
            assert_eq!(*value, expected, "{field}");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn control_each_name_sends_its_command_and_returns_the_new_status() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, _views) = logger.paired();

        // Act / Assert
        assert_eq!(control(&owner, "wifi_on").await.unwrap().wifi_on, Some(true));
        assert_eq!(control(&owner, "wifi_off").await.unwrap().wifi_on, Some(false));
        assert_eq!(control(&owner, "start_recording").await.unwrap().logging, Some(true));
        assert_eq!(control(&owner, "stop_recording").await.unwrap().logging, Some(false));
        assert_eq!(control(&owner, "reboot").await.unwrap_err().kind, IpcErrorKind::InvalidArgument);
        assert_eq!(
            logger.get().sent,
            [ControlCommand::WifiOn, ControlCommand::WifiOff, ControlCommand::StartLogging, ControlCommand::StopLogging]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn control_status_never_changes_returns_the_last_one_read() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().obeys = false;
        let (owner, _views) = logger.paired();

        // Act
        let status = control(&owner, "wifi_on").await.unwrap();

        // Assert
        assert_eq!(status.wifi_on, Some(false));
    }

    #[tokio::test(start_paused = true)]
    async fn control_refused_by_the_logger_is_a_ble_error() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().commands = Does::Fail;
        let (owner, _views) = logger.paired();

        // Act
        let err = control(&owner, "start_recording").await.unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::Ble);
    }

    #[tokio::test(start_paused = true)]
    async fn send_config_logger_restarts_and_the_next_read_waits_for_it() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().read_back = Ok(b"{\"a\":1}".to_vec());
        let (owner, mut views) = logger.paired();

        // Act
        send_config(&owner, "{}".to_string()).await.unwrap();
        let phase = std::iter::from_fn(|| views.try_recv().ok()).last().unwrap().phase;
        let config = read_config(&owner).await.unwrap();

        // Assert
        assert_eq!(phase, link::LinkPhase::Returning);
        assert_eq!(config, "{\"a\":1}");
        assert_eq!(logger.get().configs, [b"{}".to_vec()]);
        assert_eq!((logger.get().connects, logger.get().most_open), (2, 1));
    }

    #[tokio::test(start_paused = true)]
    async fn send_config_refused_keeps_the_link() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, _views) = logger.paired();
        control(&owner, "stop_recording").await.unwrap();
        logger.get().commands = Does::Fail;

        // Act
        let malformed = send_config(&owner, "{ not json".to_string()).await.unwrap_err();
        let refused = send_config(&owner, "{}".to_string()).await.unwrap_err();

        // Assert
        assert_eq!(malformed.kind, IpcErrorKind::InvalidArgument);
        assert_eq!(refused.kind, IpcErrorKind::Ble);
        assert!(logger.get().configs.is_empty());
        assert_eq!((logger.get().open, logger.get().connects), (1, 1));
    }

    #[tokio::test(start_paused = true)]
    async fn read_config_maps_each_failure_to_its_own_kind() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, _views) = logger.paired();
        let answers = [
            (Ok(vec![0xff, 0xfe]), IpcErrorKind::Internal),
            (Err(TransportError::new(TransportErrorKind::Config, "no config file")), IpcErrorKind::Config),
            (Err(TransportError::new(TransportErrorKind::Ble, "link dropped")), IpcErrorKind::Ble),
        ];

        for (answer, kind) in answers {
            // Act
            logger.get().read_back = answer;
            let err = read_config(&owner).await.unwrap_err();

            // Assert
            assert_eq!(err.kind, kind);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn recent_files_are_read_over_bluetooth() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().read_back = Ok(br#"{"total":12,"files":[{"name":"b.idl1","size":10,"session_id":"ab"}]}"#.to_vec());
        let (owner, _views) = logger.paired();

        // Act
        let recent = recent_files(&owner).await.unwrap();

        // Assert
        assert_eq!(recent.total, 12);
        assert_eq!((recent.files[0].name.as_str(), recent.files[0].size_bytes), ("b.idl1", 10));
        assert_eq!(recent.files[0].session_id.as_deref(), Some("ab"));
        assert_eq!(logger.sent(ControlCommand::FilesReadBegin), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn all_files_leaves_wifi_mode_on_unless_the_network_never_opened() {
        // Arrange
        let logger = logger_with(&[("a.idl1", b"ride")], 0);
        let (owner, _views) = logger.paired();
        let wifi = logger.wifi();
        let refused = async { Err::<crate::link::fake::FakeWifi, _>(IpcError::new(IpcErrorKind::Wifi, "did not join")) };

        // Act
        let files = all_files(&owner, async { Ok(wifi) }).await.unwrap();
        let after_list = logger.get().status.wifi_on;
        let err = all_files(&owner, refused).await.unwrap_err();

        // Assert
        assert_eq!((files[0].name.as_str(), files[0].size_bytes), ("a.idl1", 4));
        assert_eq!(after_list, Some(true));
        assert_eq!(err.kind, IpcErrorKind::Wifi);
        assert_eq!(logger.get().status.wifi_on, Some(false));
    }

    #[tokio::test(start_paused = true)]
    async fn all_files_logger_never_enters_wifi_mode_is_a_ble_error() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().obeys = false;
        let (owner, _views) = logger.paired();
        let wifi = logger.wifi();

        // Act
        let err = all_files(&owner, async { Ok(wifi) }).await.unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::Ble);
    }

    #[tokio::test(start_paused = true)]
    async fn download_two_files_land_in_the_blob_store_and_the_logger_leaves_wifi_mode() {
        // Arrange
        let data_dir = tempfile::tempdir().unwrap();
        let logger = logger_with(&[("a.idl1", b"ride one"), ("b.idl1", b"ride two")], 0);
        let (owner, _views) = logger.paired();

        // Act
        let (events, result) = download(&logger, &owner, data_dir.path()).await;

        // Assert
        let kinds: Vec<_> = events.iter().map(|e| format!("{e:?}").split(' ').next().unwrap().to_string()).collect();
        assert_eq!(kinds, ["Started", "Progress", "Done", "Started", "Progress", "Done"]);
        assert!(!result.unwrap());
        for (file, content) in done(&events).into_iter().zip([b"ride one", b"ride two"]) {
            let hash = sha256_hex(content);
            let path = data_dir.path().join("blobs/sha256").join(&hash[..2]).join(&hash[2..]);
            assert_eq!((file.path.as_str(), file.sha256.as_str(), file.size_bytes), (path.to_str().unwrap(), hash.as_str(), 8));
            assert_eq!(std::fs::read(path).unwrap(), content);
        }
        assert_eq!(logger.get().posts, ["handoff", "wifi_off"]);
    }

    #[tokio::test(start_paused = true)]
    async fn download_same_content_twice_keeps_one_blob_and_no_part() {
        // Arrange
        let data_dir = tempfile::tempdir().unwrap();
        let logger = logger_with(&[("a.idl1", b"same bytes")], 0);
        let (owner, _views) = logger.paired();

        // Act
        let (first, _) = download(&logger, &owner, data_dir.path()).await;
        let (second, _) = download(&logger, &owner, data_dir.path()).await;

        // Assert
        assert_eq!(done(&first)[0].path, done(&second)[0].path);
        assert_eq!(std::fs::read(&done(&second)[0].path).unwrap(), b"same bytes");
        assert_eq!(std::fs::read_dir(data_dir.path().join("tmp")).unwrap().count(), 0);
    }

    #[tokio::test(start_paused = true)]
    async fn download_part_left_behind_is_continued_unless_it_is_too_long() {
        // Arrange
        let content = b"0123456789ABCDEF";
        let logger = logger_with(&[("s.idl1", content)], 0);
        let (owner, _views) = logger.paired();
        let entry = logger.get().files[0].0.clone();

        for (part, counted) in [(&content[..6], 16), (b"stale and far too long".as_slice(), 16), (content.as_slice(), 16)] {
            let data_dir = tempfile::tempdir().unwrap();
            let tmp = data_dir.path().join("tmp");
            std::fs::create_dir_all(&tmp).unwrap();
            std::fs::write(part_path(&tmp, "dev", &entry), part).unwrap();

            // Act
            let (events, _) = download(&logger, &owner, data_dir.path()).await;

            // Assert
            assert_eq!(std::fs::read(&done(&events)[0].path).unwrap(), content);
            assert!(events.iter().any(|e| matches!(e, TransferEvent::Progress { done, .. } if *done == counted)));
            assert_eq!(std::fs::read_dir(&tmp).unwrap().count(), 0);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn download_stream_shorter_than_listed_fails_the_batch_and_keeps_the_part() {
        // Arrange
        let data_dir = tempfile::tempdir().unwrap();
        let logger = logger_with(&[("a.idl1", b"ride"), ("b.idl1", b"ride")], 6);
        let (owner, _views) = logger.paired();

        // Act
        let (events, _) = download(&logger, &owner, data_dir.path()).await;

        // Assert
        assert!(done(&events).is_empty());
        assert_eq!(failed(&events), ["a.idl1", "b.idl1"]);
        assert_eq!(std::fs::read_dir(data_dir.path().join("tmp")).unwrap().count(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn download_dead_or_silent_wifi_fails_every_file() {
        for wifi in [Does::Fail, Does::Hang] {
            // Arrange
            let data_dir = tempfile::tempdir().unwrap();
            let logger = logger_with(&[("a.idl1", b"ride"), ("b.idl1", b"ride")], 0);
            logger.get().wifi = wifi;
            let (owner, _views) = logger.paired();

            // Act
            let batch = download(&logger, &owner, data_dir.path());
            let events = tokio::time::timeout(Duration::from_secs(600), batch).await.unwrap().0;

            // Assert
            assert!(wifi == Does::Hang || failed(&events) == ["a.idl1", "b.idl1"]);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn download_a_file_the_logger_refuses_is_skipped() {
        // Arrange
        let data_dir = tempfile::tempdir().unwrap();
        let logger = logger_with(&[("b.idl1", b"ride")], 0);
        let wanted = ["a.idl1", "b.idl1"].map(|name| WantedFile { name: name.to_string(), size_bytes: 4 });
        let events = Mutex::new(Vec::new());

        // Act
        download_each(&logger.wifi(), "dev", &wanted, data_dir.path(), &|event| events.lock().unwrap().push(event)).await;

        // Assert
        let events = events.into_inner().unwrap();
        assert_eq!(failed(&events), ["a.idl1"]);
        assert_eq!(done(&events).len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn download_cancelled_part_way_stops_and_keeps_the_part() {
        // Arrange
        let data_dir = tempfile::tempdir().unwrap();
        let logger = logger_with(&[("a.idl1", &[7; 10_000])], 0);
        logger.get().chunk_every = Duration::from_secs(10);
        let (owner, _views) = logger.paired();
        let cancel = async {
            tokio::time::sleep(Duration::from_secs(300)).await;
            owner.cancel_session();
        };

        // Act
        let ((events, result), ()) = tokio::join!(download(&logger, &owner, data_dir.path()), cancel);

        // Assert
        assert!(result.unwrap());
        assert!(done(&events).is_empty() && failed(&events).is_empty());
        assert_eq!(std::fs::read_dir(data_dir.path().join("tmp")).unwrap().count(), 1);
        assert_eq!(logger.get().posts, ["handoff", "wifi_off"]);
    }

    #[test]
    fn part_path_names_device_session_and_size_with_unsafe_characters_replaced() {
        // Arrange
        let named = idl1_transport::DeviceFile { name: "a b/c.idl1".to_string(), size_bytes: 7, session_id: None };
        let with_id = idl1_transport::DeviceFile { name: "x.idl1".to_string(), size_bytes: 9, session_id: Some("abc123".to_string()) };

        // Act
        let p1 = part_path(Path::new("t"), "AA:BB", &named);
        let p2 = part_path(Path::new("t"), "AA:BB", &with_id);

        // Assert
        assert_eq!(p1, Path::new("t").join("download-AA_BB-a_b_c.idl1-7.part"));
        assert_eq!(p2, Path::new("t").join("download-AA_BB-abc123-9.part"));
    }


    #[test]
    fn preview_channel_registry_malformed_json_maps_to_config_parse() {
        // Act
        let err = preview_channel_registry("not json".to_string()).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::ConfigParse);
    }

    #[test]
    fn preview_channel_registry_unsupported_version_maps_to_config_unsupported_version() {
        // Arrange
        let json = r#"{
            "config_version": 99,
            "imu": { "sample_rate_hz": 833, "accel_range_g": 32, "gyro_range_dps": 2000 }
        }"#;

        // Act
        let err = preview_channel_registry(json.to_string()).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::ConfigUnsupportedVersion);
    }

    #[test]
    fn preview_channel_registry_happy_path_maps_rows_to_json_shape() {
        // Arrange
        let json = r#"{
            "config_version": 1,
            "imu": {
                "sample_rate_hz": 833,
                "accel_range_g": 32,
                "gyro_range_dps": 2000,
                "imu0": { "enabled": true, "channels": { "accel_x": true, "accel_y": false, "accel_z": false, "gyro_x": false, "gyro_y": false, "gyro_z": false } }
            }
        }"#;

        // Act
        let rows = preview_channel_registry(json.to_string()).unwrap();

        // Assert
        assert_eq!(
            rows,
            vec![RegistryRow {
                channel_id: 0,
                data_type: "i16".to_string(),
                sample_rate_hz: 833.0,
                scale: 32.0 / 32768.0,
                offset: 0.0,
                name: "IMU0_AccelX".to_string(),
                units: "g".to_string(),
            }]
        );
    }
}
