//! Tauri-managed shared state (`app.manage(...)`), read by commands via
//! `tauri::State<T>`.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// The resolved `<data>` root (C4 §1), computed once at startup by
/// `paths::resolve_data_dir` and managed for the app's lifetime.
pub struct DataDir(pub PathBuf);

/// The C4 §4 self-write-suppression set (`crate::watcher::ExpectedHashSet`),
/// shared between `save_workbook` (registers the app's own writes before the
/// atomic rename) and `watch_workbook` (suppresses them so an external-edit
/// callback never fires for the app's own save).
pub struct Hashes(pub Arc<crate::watcher::ExpectedHashSet>);

/// Live `watch_workbook` subscriptions, keyed by workbook id. Dropping the
/// entry stops the watcher (`WorkbookWatcher`'s `notify` field tears down
/// its handle on drop). `unwatch_workbook` removes an entry by id;
/// re-subscribing to the same id also replaces — and so stops — the
/// previous one, which stays the backstop for a frontend that never calls
/// unwatch (Tauri v2 gives no channel-close signal this task can observe).
pub struct Watchers(pub Mutex<HashMap<String, crate::watcher::WorkbookWatcher>>);


/// The firmware/OTA state machine's current state (C3 §3.8, ruling R198).
/// One per app: only one device can be updated at a time, and the sequence
/// owns the BLE link while it runs. `push_firmware`/`confirm_firmware` write
/// it (and emit `ota_state_changed` with the same value); `ota_state` reads
/// it, so a UI mounting mid-flight sees where the sequence got to.
pub struct Ota(pub Mutex<crate::commands::firmware::OtaState>);

impl Default for Ota {
    fn default() -> Self {
        Self(Mutex::new(crate::commands::firmware::OtaState::Idle))
    }
}
