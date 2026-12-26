//! The link to each logger. One owner per logger opens, uses and closes its Bluetooth link; commands
//! ask it through a [`LinkHandle`], and the UI only draws the [`LinkView`] it publishes.
//! `docs/diagrams/logger-link.md` shows what it does.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use idl1_transport::ble_transport::BleTransport;
use idl1_transport::DiscoveredDevice;
use tokio::sync::mpsc;

use crate::commands::device::{ConnectionInfo, DeviceStatus};
use crate::error::{IpcError, IpcErrorKind};

#[cfg(test)]
pub(crate) mod fake;
mod machine;
pub(crate) mod mode;
mod owner;

pub(crate) use owner::{After, LinkHandle, Session, BULK, QUICK};

/// The Bluetooth driver this build uses. Private: a link opened anywhere else would fight the owner.
#[cfg(not(target_os = "android"))]
type Ble = idl1_transport::ble_transport::BtleplugBle;
#[cfg(target_os = "android")]
type Ble = crate::mobile::ble::AndroidBle;

/// What a logger's link is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LinkPhase {
    /// Not wanted; the UI forgets the view.
    Idle,
    /// Wanted, not connected; trying.
    Seeking,
    /// As `Seeking`, with the logger expected back: restarting, or leaving WiFi mode.
    Returning,
    /// A connect attempt is running.
    Connecting,
    /// Connected; status streaming.
    Ready,
    /// A WiFi session has the logger, with Bluetooth still up.
    Wifi,
    /// A WiFi session has the logger, and its Bluetooth is off.
    HandedOff,
}

/// One logger's link, as the UI sees it.
#[derive(Debug, Clone, serde::Serialize)]
pub struct LinkView {
    /// The logger's Bluetooth id.
    pub device_id: String,
    /// What connect reported, once it has connected.
    pub info: Option<ConnectionInfo>,
    /// What the link is doing.
    pub phase: LinkPhase,
    /// The last status the logger sent.
    pub status: Option<DeviceStatus>,
    /// When `status` arrived, ms since the Unix epoch.
    pub status_at_ms: Option<u64>,
    /// Record was asked for and has not been carried out yet.
    pub pending_record: bool,
    /// The last connect failure, cleared on connect.
    pub error: Option<IpcError>,
}

impl LinkView {
    fn new(device_id: &str) -> Self {
        Self {
            device_id: device_id.to_string(),
            info: None,
            phase: LinkPhase::Idle,
            status: None,
            status_at_ms: None,
            pending_record: false,
            error: None,
        }
    }
}

/// Every logger's owner, and the latest view of each (managed state).
#[derive(Default)]
pub struct Links {
    owners: Mutex<HashMap<String, LinkHandle<Ble>>>,
    views: Mutex<HashMap<String, LinkView>>,
    watchers: Mutex<Vec<tauri::ipc::Channel<LinkView>>>,
}

impl Links {
    /// `device_id`'s owner; `not_found` if the logger was never paired.
    pub(crate) fn owner(&self, device_id: &str) -> Result<LinkHandle<impl BleTransport + 'static>, IpcError> {
        let owner = self.owners.lock().unwrap().get(device_id).cloned();
        owner.ok_or_else(|| IpcError::new(IpcErrorKind::NotFound, "that logger isn't paired"))
    }

    fn publish(&self, view: LinkView) {
        let mut views = self.views.lock().unwrap();
        self.watchers.lock().unwrap().retain(|ch| ch.send(view.clone()).is_ok());
        if view.phase == LinkPhase::Idle {
            views.remove(&view.device_id);
        } else {
            views.insert(view.device_id.clone(), view);
        }
    }
}

/// Every logger's current [`LinkView`], then each change as it happens (C3 §3.8).
#[tauri::command]
pub fn link_watch(links: tauri::State<'_, Links>, on_view: tauri::ipc::Channel<LinkView>) {
    let views = links.views.lock().unwrap();
    for view in views.values() {
        let _ = on_view.send(view.clone());
    }
    links.watchers.lock().unwrap().push(on_view);
}

/// Connects to this logger and keeps it connected until `disconnect_device` (C3 §3.8).
#[tauri::command]
pub fn link_pair<R: tauri::Runtime>(app: tauri::AppHandle<R>, links: tauri::State<'_, Links>, device_id: String) {
    let mut owners = links.owners.lock().unwrap();
    if !owners.get(&device_id).is_some_and(LinkHandle::is_running) {
        let publish = move |view| tauri::Manager::state::<Links>(&app).publish(view);
        let (handle, task) = owner::owner(&device_id, Ble::new, publish);
        tauri::async_runtime::spawn(task);
        owners.insert(device_id.clone(), handle);
    }
    owners[&device_id].want();
}

/// Every link that isn't connected tries now: the app came to the front, or Bluetooth came on (C3 §3.8).
#[tauri::command]
pub fn link_kick(links: tauri::State<'_, Links>) {
    links.owners.lock().unwrap().values().for_each(LinkHandle::kick);
}

/// Loggers in range, each as it is found, for `timeout`.
pub(crate) async fn scan(timeout: Duration) -> Result<mpsc::Receiver<DiscoveredDevice>, IpcError> {
    Ok(Ble::new().await?.scan(timeout).await?)
}
