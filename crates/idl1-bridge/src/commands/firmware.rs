//! Firmware updates (C3 §3.8): push the image over WiFi, wait for the logger to come back, confirm it.
//! The sequence runs here; the UI draws the [`OtaState`] it is told, stored in `state::Ota` and
//! emitted as `ota_state_changed`.

use std::future::Future;
use std::sync::Arc;

use idl1_transport::ble_control::ControlCommand;
use idl1_transport::ble_transport::BleTransport;
use idl1_transport::firmware_catalog::{self, FirmwareChannel, FirmwareRelease};
use idl1_transport::wifi_transport::WifiTransport;

use crate::error::{IpcError, IpcErrorKind};
use crate::link::mode::{over_wifi, within};
use crate::link::{After, LinkHandle, Links, QUICK};
use crate::state::Ota;

/// Where a firmware image comes from.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FirmwareSource {
    /// A local file the user chose. Never arms auto-confirm — the app cannot
    /// know what is in it, so the user commits or power-cycles by hand.
    File {
        /// Absolute path to the `.bin`.
        path: String,
    },
    /// A release from the catalog, named by its version (the `version` field
    /// of a [`FirmwareRelease`] from [`firmware_catalog`]).
    Catalog {
        /// Semver text, no leading `v`.
        version: String,
    },
}

/// Where the update has got to.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum OtaState {
    /// Nothing in flight. The state every session starts in, and the one a
    /// finished flow is reset to when the next push begins.
    Idle,
    /// Fetching a catalog image. `total_bytes`/`pct` are `null` until the
    /// server reports a length.
    Downloading {
        done_bytes: u64,
        total_bytes: Option<u64>,
        /// 0–100, `null` when `total_bytes` is unknown.
        pct: Option<u8>,
    },
    /// Streaming the image to the device's `/ota` endpoint.
    Pushing { done_bytes: u64, total_bytes: u64, pct: u8 },
    /// The device accepted the image and is restarting; waiting for its link.
    Rebooting,
    /// The new image runs but rolls back at the next restart unless confirmed. `auto_confirm_armed`:
    /// the app confirms it by itself.
    PendingVerify { auto_confirm_armed: bool },
    /// `CMD_OTA_CONFIRM` sent and accepted (or the device came back already
    /// committed) — the new image is permanent.
    Confirmed,
    /// The device came back running a different version than the one pushed:
    /// the bootloader reverted. Nothing to do but tell the user.
    RolledBack,
    /// The sequence stopped. Carries the same typed error the command
    /// rejected with.
    Failed { error: IpcError },
}

/// What one completed [`push_firmware`] did.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct OtaOutcome {
    /// The terminal state — `confirmed`, `pending_verify` (waiting on the
    /// user) or `rolled_back`. A failure rejects instead of returning here.
    pub state: OtaState,
    /// The version pushed, when it is known: the catalog release's version,
    /// or `null` for a `.bin` off disk.
    pub pushed_version: Option<String>,
    /// The version the device reports after reconnecting (SPEC §7.3
    /// `Firmware:`), or `null` if it reported none.
    pub device_version: Option<String>,
    /// Whether this flow sent `CMD_OTA_CONFIRM` on the user's behalf.
    pub auto_confirmed: bool,
    /// Whether the image's sha256 was checked against a published sidecar
    /// before the push. Always `false` for a `.bin` off disk.
    pub sha256_verified: bool,
}

/// A firmware image ready to push, plus what is known about it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoadedImage {
    /// The raw `.bin` bytes.
    pub bytes: Vec<u8>,
    /// The version this image is expected to report once running, when
    /// known — a catalog release's version. `None` for a `.bin` off disk.
    pub version: Option<String>,
    /// Whether the bytes matched a published sha256 sidecar. Only a `true`
    /// here can arm auto-confirm (R198).
    pub sha256_verified: bool,
}

/// Percent of `total` that `done` is, clamped to 100.
fn pct_of(done_bytes: u64, total_bytes: u64) -> u8 {
    if total_bytes == 0 {
        return 100;
    }
    ((done_bytes.saturating_mul(100) / total_bytes).min(100)) as u8
}

/// Keeps the device's own answer in `detail`, so the UI can quote it.
fn ota_push_ipc_error(e: idl1_transport::wifi_transport::OtaPushError) -> IpcError {
    let detail = serde_json::json!({ "ota_error": e.kind, "status_code": e.status_code, "device_body": e.detail });
    IpcError::with_detail(IpcErrorKind::Wifi, e.message, detail)
}

/// Reads `path` off disk as a firmware image. A missing file is `not_found`,
/// anything else about the read is `io` (C3 §2).
pub fn load_image_from_file(path: &str) -> Result<LoadedImage, IpcError> {
    match std::fs::read(path) {
        Ok(bytes) if bytes.is_empty() => {
            Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("{path} is empty — not a firmware image")))
        }
        Ok(bytes) => Ok(LoadedImage { bytes, version: None, sha256_verified: false }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            Err(IpcError::new(IpcErrorKind::NotFound, format!("no such firmware file: {path}")))
        }
        Err(e) => Err(IpcError::new(IpcErrorKind::Io, format!("could not read {path}: {e}"))),
    }
}

/// The first of `releases` with this `version`; `not_found` rather than another one.
pub fn release_by_version<'a>(
    releases: &'a [FirmwareRelease],
    version: &str,
) -> Result<&'a FirmwareRelease, IpcError> {
    releases.iter().find(|release| release.version == version).ok_or_else(|| {
        IpcError::new(IpcErrorKind::NotFound, format!("the catalog has no firmware release {version}"))
    })
}

/// Whether the app may confirm the image by itself: its sha256 was checked, and the device runs the
/// version that was pushed. A device on any other version has rolled back, and confirming would
/// commit the old image.
fn auto_confirm_armed(image: &LoadedImage, device_version: Option<&str>) -> bool {
    image.sha256_verified && image.version.is_some() && image.version.as_deref() == device_version
}

/// Pushes `image`, waits for the logger to come back with it, and confirms it if it may.
async fn push_image<B: BleTransport + 'static, W: WifiTransport + 'static>(
    owner: &LinkHandle<B>,
    open: impl Future<Output = Result<W, IpcError>> + Send + 'static,
    image: LoadedImage,
    report: Arc<dyn Fn(OtaState) + Send + Sync>,
) -> Result<OtaOutcome, IpcError> {
    let image = Arc::new(image);
    push_over_wifi(owner, open, image.clone(), report.clone()).await?;
    report(OtaState::Rebooting);

    let back = owner.operation(QUICK, |ble| async move { Ok(ble.read_status().await?) }).await;
    let status = back.map_err(|_| {
        IpcError::new(IpcErrorKind::Ble, "the device did not come back after the update — power-cycle it and reconnect")
    })?;
    let mut outcome = OtaOutcome {
        state: OtaState::Confirmed,
        pushed_version: image.version.clone(),
        device_version: status.firmware,
        auto_confirmed: false,
        sha256_verified: image.sha256_verified,
    };
    if status.ota_pending_verify {
        let armed = auto_confirm_armed(&image, outcome.device_version.as_deref());
        outcome.state = OtaState::PendingVerify { auto_confirm_armed: armed };
        if armed {
            report(outcome.state.clone());
            owner.operation(QUICK, |ble| async move { Ok(ble.send_command(ControlCommand::OtaConfirm).await?) }).await?;
            outcome.state = OtaState::Confirmed;
            outcome.auto_confirmed = true;
        }
    } else if matches!((&outcome.pushed_version, &outcome.device_version), (Some(pushed), Some(running)) if pushed != running) {
        outcome.state = OtaState::RolledBack;
    }
    report(outcome.state.clone());
    Ok(outcome)
}

async fn push_over_wifi<B: BleTransport + 'static, W: WifiTransport + 'static>(
    owner: &LinkHandle<B>,
    open: impl Future<Output = Result<W, IpcError>> + Send + 'static,
    image: Arc<LoadedImage>,
    report: Arc<dyn Fn(OtaState) + Send + Sync>,
) -> Result<(), IpcError> {
    owner
        .session(|ble, session| async move {
            match within(QUICK, ble.read_status()).await {
                Ok(status) if status.logging == Some(true) => {
                    let message = "the device is recording — stop the session before updating firmware";
                    return (Err(IpcError::new(IpcErrorKind::DeviceRejected, message)), After::Connected);
                }
                Ok(_) => {}
                Err(e) => return (Err(e), After::Connected),
            }
            let session = &session;
            over_wifi(&*ble, session, open, true, |wifi| async move {
                let mut on_progress = |done_bytes, total_bytes| {
                    session.alive();
                    report(OtaState::Pushing { done_bytes, total_bytes, pct: pct_of(done_bytes, total_bytes) });
                };
                on_progress(0, image.bytes.len() as u64);
                tokio::select! {
                    pushed = wifi.push_ota(&image.bytes, &mut on_progress) => pushed.map_err(ota_push_ipc_error),
                    _ = session.stopped() => Err(IpcError::new(IpcErrorKind::Wifi, "the logger was disconnected during the update")),
                }
            })
            .await
        })
        .await
}

/// Commits the running image. A logger still waiting afterwards did not take it.
async fn confirm<B: BleTransport + 'static>(owner: &LinkHandle<B>) -> Result<OtaState, IpcError> {
    let confirmed = owner.operation(QUICK, |ble| async move {
        ble.send_command(ControlCommand::OtaConfirm).await?;
        Ok(ble.read_status().await?)
    });
    Ok(if confirmed.await?.ota_pending_verify {
        OtaState::PendingVerify { auto_confirm_armed: false }
    } else {
        OtaState::Confirmed
    })
}

/// Stores `state` and emits it as `ota_state_changed`.
fn publish_state<R: tauri::Runtime>(app: &tauri::AppHandle<R>, state: OtaState) {
    use tauri::{Emitter, Manager};
    *app.state::<Ota>().0.lock().unwrap() = state.clone();
    let _ = app.emit("ota_state_changed", state);
}

/// Reads a `.bin` off disk, or downloads a catalog release.
async fn load_image(
    source: FirmwareSource,
    firmware_repo: &str,
    channel: FirmwareChannel,
    report: &(dyn Fn(OtaState) + Send + Sync),
) -> Result<LoadedImage, IpcError> {
    match source {
        FirmwareSource::File { path } => load_image_from_file(&path),
        FirmwareSource::Catalog { version } => {
            let releases = firmware_catalog::fetch_releases(firmware_repo, channel).await?;
            let release = release_by_version(&releases, &version)?;
            let mut on_progress = |done_bytes: u64, total_bytes: Option<u64>| {
                let pct = total_bytes.map(|total| pct_of(done_bytes, total));
                report(OtaState::Downloading { done_bytes, total_bytes, pct });
            };
            let downloaded = firmware_catalog::download_image(release, &mut on_progress).await?;
            Ok(LoadedImage { bytes: downloaded.bytes, version: Some(version), sha256_verified: downloaded.sha256_verified })
        }
    }
}

/// Lists the firmware releases `firmware_repo` publishes on `channel`,
/// newest first (C3 §3.8, R198).
#[tauri::command]
pub async fn firmware_catalog(
    firmware_repo: String,
    channel: FirmwareChannel,
) -> Result<Vec<FirmwareRelease>, IpcError> {
    firmware_catalog::fetch_releases(&firmware_repo, channel).await.map_err(IpcError::from)
}

/// The current OTA state (C3 §3.8) — the same value the most recent
/// `ota_state_changed` event carried.
#[tauri::command]
pub fn ota_state(ota: tauri::State<'_, Ota>) -> OtaState {
    ota.0.lock().unwrap().clone()
}

/// Updates `device_id` (C3 §3.8): load, push, restart, confirm. A `file` source ignores
/// `firmware_repo` and `channel`. Progress is reported as `ota_state_changed`.
#[tauri::command(async)]
pub async fn push_firmware<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    links: tauri::State<'_, Links>,
    device_id: String,
    source: FirmwareSource,
    firmware_repo: String,
    channel: FirmwareChannel,
) -> Result<OtaOutcome, IpcError> {
    let report: Arc<dyn Fn(OtaState) + Send + Sync> = Arc::new(move |state| publish_state(&app, state));
    report(OtaState::Idle);
    let result = async {
        let owner = links.owner(&device_id)?;
        let image = load_image(source, &firmware_repo, channel, &*report).await?;
        let open = crate::platform::open_device_wifi(crate::platform::name_for(&device_id)?);
        push_image(&owner, open, image, report.clone()).await
    }
    .await;
    if let Err(error) = &result {
        report(OtaState::Failed { error: error.clone() });
    }
    result
}

/// Commits the running image after an update (C3 §3.8). Not confirming and restarting the logger
/// rolls it back.
#[tauri::command(async)]
pub async fn confirm_firmware<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    links: tauri::State<'_, Links>,
    device_id: String,
) -> Result<OtaState, IpcError> {
    let result = confirm(&links.owner(&device_id)?).await;
    publish_state(&app, result.clone().unwrap_or_else(|error| OtaState::Failed { error }));
    result
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use idl1_transport::ble_status::DeviceStatus;
    use idl1_transport::wifi_transport::{OtaPushError, OtaPushErrorKind};

    use super::*;
    use crate::link::fake::{Does, FakeLogger};

    fn verified_image(version: &str) -> LoadedImage {
        LoadedImage { bytes: vec![7; 64], version: Some(version.to_string()), sha256_verified: true }
    }

    /// What the logger reports once it runs the pushed image.
    fn running(firmware: Option<&str>, ota_pending_verify: bool) -> DeviceStatus {
        DeviceStatus {
            logging: Some(false),
            wifi_on: Some(false),
            firmware: firmware.map(str::to_string),
            ota_pending_verify,
            ..DeviceStatus::default()
        }
    }

    /// Pushes `image`, returning every state reported and the result.
    async fn push(logger: &FakeLogger, image: LoadedImage) -> (Vec<OtaState>, Result<OtaOutcome, IpcError>) {
        let (owner, _views) = logger.paired();
        let states = Arc::new(Mutex::new(Vec::new()));
        let (sink, wifi) = (states.clone(), logger.wifi());
        let report = Arc::new(move |state| sink.lock().unwrap().push(state));
        let result = push_image(&owner, async { Ok(wifi) }, image, report).await;
        let states = std::mem::take(&mut *states.lock().unwrap());
        (states, result)
    }

    #[test]
    fn pct_of_partial_complete_and_zero_length_never_exceeds_one_hundred() {
        // Arrange / Act / Assert
        assert_eq!(pct_of(0, 200), 0);
        assert_eq!(pct_of(50, 200), 25);
        assert_eq!(pct_of(200, 200), 100);
        assert_eq!(pct_of(999, 200), 100);
        assert_eq!(pct_of(0, 0), 100);
    }

    #[test]
    fn ota_state_serialises_with_a_snake_case_phase_tag_matching_the_c3_dto() {
        // Arrange
        let states = [
            OtaState::Idle,
            OtaState::Pushing { done_bytes: 5, total_bytes: 10, pct: 50 },
            OtaState::Rebooting,
            OtaState::PendingVerify { auto_confirm_armed: true },
            OtaState::RolledBack,
        ];

        // Act
        let json: Vec<String> = states.iter().map(|s| serde_json::to_string(s).unwrap()).collect();

        // Assert
        assert_eq!(json[0], r#"{"phase":"idle"}"#);
        assert_eq!(json[1], r#"{"phase":"pushing","done_bytes":5,"total_bytes":10,"pct":50}"#);
        assert_eq!(json[2], r#"{"phase":"rebooting"}"#);
        assert_eq!(json[3], r#"{"phase":"pending_verify","auto_confirm_armed":true}"#);
        assert_eq!(json[4], r#"{"phase":"rolled_back"}"#);
    }

    #[test]
    fn firmware_source_deserialises_both_c3_variants_from_their_tagged_json() {
        // Arrange
        let file = r#"{"kind":"file","path":"C:/tmp/idl1.bin"}"#;
        let catalog = r#"{"kind":"catalog","version":"1.6.0"}"#;

        // Act
        let parsed_file: FirmwareSource = serde_json::from_str(file).unwrap();
        let parsed_catalog: FirmwareSource = serde_json::from_str(catalog).unwrap();

        // Assert
        assert_eq!(parsed_file, FirmwareSource::File { path: "C:/tmp/idl1.bin".to_string() });
        assert_eq!(parsed_catalog, FirmwareSource::Catalog { version: "1.6.0".to_string() });
    }

    #[test]
    fn auto_confirm_armed_only_for_a_verified_image_running_the_pushed_version() {
        // Arrange
        let verified = verified_image("1.6.0");
        let unverified = LoadedImage { sha256_verified: false, ..verified.clone() };
        let manual = LoadedImage { bytes: vec![1], version: None, sha256_verified: false };

        // Act / Assert
        assert!(auto_confirm_armed(&verified, Some("1.6.0")));
        assert!(!auto_confirm_armed(&verified, Some("1.5.0")), "a rolled-back device must not be confirmed");
        assert!(!auto_confirm_armed(&verified, None), "a device reporting no version proves nothing");
        assert!(!auto_confirm_armed(&unverified, Some("1.6.0")), "an unverified download never arms");
        assert!(!auto_confirm_armed(&manual, None));
    }

    #[test]
    fn load_image_from_file_missing_file_is_not_found_empty_file_is_invalid_argument() {
        // Arrange
        let dir = tempfile::tempdir().unwrap();
        let empty = dir.path().join("empty.bin");
        std::fs::write(&empty, b"").unwrap();
        let good = dir.path().join("fw.bin");
        std::fs::write(&good, b"0123").unwrap();

        // Act
        let missing = load_image_from_file(&dir.path().join("nope.bin").to_string_lossy());
        let empty_result = load_image_from_file(&empty.to_string_lossy());
        let loaded = load_image_from_file(&good.to_string_lossy()).unwrap();

        // Assert
        assert_eq!(missing.unwrap_err().kind, IpcErrorKind::NotFound);
        assert_eq!(empty_result.unwrap_err().kind, IpcErrorKind::InvalidArgument);
        assert_eq!(loaded.bytes, b"0123");
        assert_eq!(loaded.version, None);
        assert!(!loaded.sha256_verified);
    }

    #[test]
    fn release_by_version_unknown_version_is_not_found_rather_than_the_newest() {
        // Arrange
        let releases = vec![FirmwareRelease {
            version: "1.5.0".to_string(),
            tag: "v1.5.0".to_string(),
            name: "1.5.0".to_string(),
            notes: String::new(),
            prerelease: false,
            published_at: String::new(),
            image_url: "https://example.invalid/1.5.0.bin".to_string(),
            image_size_bytes: 10,
            sha256_url: None,
        }];

        // Act
        let found = release_by_version(&releases, "1.5.0");
        let missing = release_by_version(&releases, "9.9.9");

        // Assert
        assert_eq!(found.unwrap().tag, "v1.5.0");
        assert_eq!(missing.unwrap_err().kind, IpcErrorKind::NotFound);
    }

    #[test]
    fn ota_push_ipc_error_carries_the_status_and_the_devices_body_text_as_detail() {
        // Arrange
        let push_error =
            OtaPushError::new(OtaPushErrorKind::Rejected, Some(400), "short upload", "the device rejected it");

        // Act
        let ipc = ota_push_ipc_error(push_error);

        // Assert
        assert_eq!(ipc.kind, IpcErrorKind::Wifi);
        let detail = ipc.detail.unwrap();
        assert_eq!(detail["ota_error"], "rejected");
        assert_eq!(detail["status_code"], 400);
        assert_eq!(detail["device_body"], "short upload");
    }

    #[tokio::test(start_paused = true)]
    async fn push_image_verified_and_running_is_confirmed_by_the_app() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().after_ota = Some(running(Some("1.6.0"), true));

        // Act
        let (states, outcome) = push(&logger, verified_image("1.6.0")).await;

        // Assert
        let pct: Vec<u8> = states.iter().filter_map(|s| if let OtaState::Pushing { pct, .. } = s { Some(*pct) } else { None }).collect();
        assert_eq!(pct, [0, 25, 50, 75, 100]);
        assert_eq!(
            states[pct.len()..],
            [OtaState::Rebooting, OtaState::PendingVerify { auto_confirm_armed: true }, OtaState::Confirmed]
        );
        let outcome = outcome.unwrap();
        assert!(outcome.auto_confirmed);
        assert_eq!(outcome.pushed_version, outcome.device_version);
        assert_eq!(logger.sent(ControlCommand::OtaConfirm), 1);
        assert_eq!(logger.get().posts, ["handoff"], "the logger restarts by itself");
        assert_eq!(logger.counts(|l| (l.connects, l.most_open)), (2, 1));
    }

    #[tokio::test(start_paused = true)]
    async fn push_image_that_cannot_be_checked_waits_for_the_user() {
        let from_disk = LoadedImage { bytes: vec![1, 2, 3], version: None, sha256_verified: false };
        for (image, reported) in [(from_disk, Some("1.6.0")), (verified_image("1.6.0"), None)] {
            // Arrange
            let logger = FakeLogger::new();
            logger.get().after_ota = Some(running(reported, true));

            // Act
            let (states, outcome) = push(&logger, image).await;

            // Assert
            let waiting = OtaState::PendingVerify { auto_confirm_armed: false };
            assert_eq!(states.last(), Some(&waiting));
            assert_eq!(outcome.unwrap().state, waiting);
            assert_eq!(logger.sent(ControlCommand::OtaConfirm), 0);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn push_image_logger_back_on_the_old_version_is_rolled_back() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().after_ota = Some(running(Some("1.5.0"), false));

        // Act
        let (states, outcome) = push(&logger, verified_image("1.6.0")).await;

        // Assert
        assert_eq!(states.last(), Some(&OtaState::RolledBack));
        assert_eq!(outcome.unwrap().device_version.as_deref(), Some("1.5.0"));
    }

    #[tokio::test(start_paused = true)]
    async fn push_image_while_recording_is_refused_before_wifi_mode() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().status.logging = Some(true);

        // Act
        let (states, outcome) = push(&logger, verified_image("1.6.0")).await;

        // Assert
        assert_eq!(outcome.unwrap_err().kind, IpcErrorKind::DeviceRejected);
        assert!(states.is_empty());
        assert_eq!(logger.sent(ControlCommand::WifiOn), 0);
        assert_eq!(logger.get().connects, 1);
    }

    #[tokio::test(start_paused = true)]
    async fn push_image_rejected_keeps_the_devices_words_and_leaves_wifi_mode() {
        // Arrange
        let logger = FakeLogger::new();
        logger.get().push_ota = Err(OtaPushError::new(OtaPushErrorKind::Rejected, Some(400), "image validation failed", "rejected"));

        // Act
        let (_, outcome) = push(&logger, verified_image("1.6.0")).await;

        // Assert
        let err = outcome.unwrap_err();
        assert_eq!(err.kind, IpcErrorKind::Wifi);
        assert_eq!(err.detail.unwrap()["device_body"], "image validation failed");
        assert_eq!(logger.get().posts, ["handoff", "wifi_off"]);
    }

    #[tokio::test(start_paused = true)]
    async fn push_image_logger_never_comes_back_fails() {
        // Arrange
        let logger = FakeLogger::new();
        let (owner, mut views) = logger.paired();
        while views.recv().await.unwrap().phase != crate::link::LinkPhase::Ready {}
        logger.get().connect = Does::Fail;
        let wifi = logger.wifi();

        // Act
        let err = push_image(&owner, async { Ok(wifi) }, verified_image("1.6.0"), Arc::new(|_| {})).await.unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::Ble);
        assert!(err.message.contains("did not come back"));
    }

    #[tokio::test(start_paused = true)]
    async fn confirm_reports_whether_the_logger_took_it() {
        for (obeys, expected) in [(true, OtaState::Confirmed), (false, OtaState::PendingVerify { auto_confirm_armed: false })] {
            // Arrange
            let logger = FakeLogger::new();
            logger.get().status = running(Some("1.6.0"), true);
            logger.get().obeys = obeys;
            let (owner, _views) = logger.paired();

            // Act
            let state = confirm(&owner).await.unwrap();

            // Assert
            assert_eq!(state, expected);
        }
    }
}
