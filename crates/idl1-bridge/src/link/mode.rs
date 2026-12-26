//! Changing what the logger is doing: recording, and WiFi mode with its radio handoff.

use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use idl1_transport::ble_control::ControlCommand;
use idl1_transport::ble_status::DeviceStatus;
use idl1_transport::ble_transport::BleTransport;
use idl1_transport::wifi_transport::WifiTransport;

use super::owner::{close, no_answer, After, Session, QUICK};
use crate::error::{IpcError, IpcErrorKind};
use crate::platform::release_device_wifi;

/// How often and how many times status is read while waiting for a command to take effect.
const POLL_INTERVAL: Duration = Duration::from_millis(200);
const POLLS: u32 = 10;

/// Runs one Bluetooth step of a session, which a dead link would otherwise hang for minutes.
pub(crate) async fn within<T, E: Into<IpcError>>(limit: Duration, step: impl Future<Output = Result<T, E>>) -> Result<T, IpcError> {
    tokio::time::timeout(limit, step).await.map_or_else(|_| Err(no_answer()), |result| result.map_err(Into::into))
}

fn has_taken(cmd: ControlCommand, status: &DeviceStatus) -> bool {
    match cmd {
        ControlCommand::StartLogging => status.logging == Some(true),
        ControlCommand::StopLogging => status.logging == Some(false),
        ControlCommand::WifiOn => status.wifi_on == Some(true),
        ControlCommand::WifiOff => status.wifi_on == Some(false),
        _ => true,
    }
}

/// Sends `cmd` and reads status until it shows the command took, or 2 s have passed. Returns the
/// last status read either way.
pub(crate) async fn command<B: BleTransport>(ble: &B, cmd: ControlCommand) -> Result<DeviceStatus, IpcError> {
    ble.send_command(cmd).await?;
    let mut status = ble.read_status().await?;
    for _ in 0..POLLS {
        if has_taken(cmd, &status) {
            break;
        }
        tokio::time::sleep(POLL_INTERVAL).await;
        status = ble.read_status().await?;
    }
    Ok(status)
}

/// Starts or stops recording, unless the logger is already there. The logger refuses to record in
/// WiFi mode, so starting leaves it first.
pub(super) async fn set_recording<B: BleTransport>(ble: &B, start: bool) -> Result<DeviceStatus, IpcError> {
    let status = ble.read_status().await?;
    if status.logging == Some(start) {
        return Ok(status);
    }
    if start && status.wifi_on == Some(true) {
        command(ble, ControlCommand::WifiOff).await?;
        release_device_wifi().await;
    }
    command(ble, if start { ControlCommand::StartLogging } else { ControlCommand::StopLogging }).await
}

/// Puts the logger in WiFi mode and opens the HTTP link to it. On failure it leaves WiFi mode again.
pub(crate) async fn enter_wifi<B: BleTransport, W>(
    ble: &B,
    session: &Session,
    open: impl Future<Output = Result<W, IpcError>>,
) -> Result<W, IpcError> {
    if within(QUICK, command(ble, ControlCommand::WifiOn)).await?.wifi_on != Some(true) {
        return Err(IpcError::new(IpcErrorKind::Ble, "the logger did not switch to WiFi mode"));
    }
    let opened = tokio::select! {
        opened = open => opened,
        _ = session.ended() => Err(IpcError::new(IpcErrorKind::Wifi, "stopped before the WiFi link was up")),
    };
    if opened.is_err() {
        let _ = within(QUICK, ble.send_command(ControlCommand::WifiOff)).await;
        release_device_wifi().await;
    }
    opened
}

/// Runs `work` over WiFi with Bluetooth off, so WiFi has the logger's one radio to itself, then
/// leaves WiFi mode. A logger that refuses to drop Bluetooth is used with it up. `restarts`: when
/// `work` succeeds the logger restarts by itself.
pub(crate) async fn over_wifi<B: BleTransport, W: WifiTransport, T, F: Future<Output = Result<T, IpcError>>>(
    ble: &B,
    session: &Session,
    open: impl Future<Output = Result<W, IpcError>>,
    restarts: bool,
    work: impl FnOnce(Arc<W>) -> F,
) -> (Result<T, IpcError>, After) {
    let wifi = match enter_wifi(ble, session, open).await {
        Ok(wifi) => Arc::new(wifi),
        Err(e) => return (Err(e), After::Connected),
    };
    let handed_off = wifi.handoff().await.is_ok();
    let close_ble = async {
        if handed_off {
            session.handed_off();
            close(ble).await;
        }
    };
    let (_, result) = tokio::join!(close_ble, work(wifi.clone()));
    let after = if restarts && result.is_ok() {
        After::Restarting
    } else if !handed_off {
        let _ = within(QUICK, ble.send_command(ControlCommand::WifiOff)).await;
        After::Connected
    } else if (session.record_wanted() && wifi.record().await.is_ok()) || wifi.wifi_off().await.is_ok() {
        After::WifiClosed
    } else {
        After::WifiLost
    };
    release_device_wifi().await;
    (result, after)
}
