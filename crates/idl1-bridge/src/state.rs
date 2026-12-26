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

/// Live managed BLE connections, keyed by `device_id` (C3 §3.8's
/// `connect_device`/`disconnect_device`/`device_status`). The outer
/// `std::sync::Mutex` guards only the map's shape (insert/remove/lookup —
/// short, synchronous critical sections); each connection's own `PlatformBle`
/// sits behind an `Arc<tokio::sync::Mutex<_>>` so a command can clone the
/// `Arc` out, drop the outer lock, then hold the inner async lock across its
/// own `.await`s without blocking every other command touching the map.
/// `connect_device` inserts an entry and leaves the link open; `device_status`/
/// `device_control`/`pull_config` use it when present and otherwise
/// connect-act-disconnect (C3 §3.8).
pub struct Connections(pub Mutex<HashMap<String, Arc<tokio::sync::Mutex<crate::platform::PlatformBle>>>>);

/// Running `download_files` batches by device id, each with the signal
/// `cancel_wifi_transfer` fires (C3 §3.8, 2026-10-16).
#[derive(Default)]
pub struct WifiTransfers(pub Mutex<HashMap<String, Arc<tokio::sync::Notify>>>);

/// The library-wide lap/track index job (rulings R207, R208 item 1): at
/// most one run at a time, its live progress, and the flag that stops it.
///
/// Managed state rather than a thread handle, because what the UI needs is
/// the *state* — a chip mounting halfway through a ten-minute run has to be
/// able to ask `index_status()` what is happening. The thread itself is
/// detached; it ends when the job finishes or the cancel flag is set, and a
/// process that exits mid-run loses at most the session in flight (every
/// finished session is already committed).
#[derive(Default)]
pub struct IndexJob {
    /// Live progress; see [`IndexJob::snapshot`].
    progress: Mutex<IndexJobProgress>,
    /// Polled by the core job between sessions and phases. Cleared by
    /// [`IndexJob::try_claim`] when a new run starts.
    pub cancel: Arc<std::sync::atomic::AtomicBool>,
}

/// [`IndexJob`]'s mutable half, behind its mutex.
#[derive(Default)]
struct IndexJobProgress {
    running: bool,
    done: usize,
    total: usize,
    current_session_id: Option<String>,
    phase: Option<&'static str>,
    last_run: Option<crate::commands::index::IndexRunSummary>,
    last_error: Option<crate::error::IpcError>,
}

impl IndexJob {
    fn lock(&self) -> std::sync::MutexGuard<'_, IndexJobProgress> {
        self.progress.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Claims the single run slot: `true` when this caller may start a job,
    /// `false` when one is already in flight. Clears the cancel flag on a
    /// successful claim, so a run cancelled earlier does not stop the next
    /// one before it begins.
    pub fn try_claim(&self) -> bool {
        let mut progress = self.lock();
        if progress.running {
            return false;
        }
        progress.running = true;
        progress.done = 0;
        progress.total = 0;
        progress.current_session_id = None;
        progress.phase = None;
        progress.last_error = None;
        self.cancel.store(false, std::sync::atomic::Ordering::Relaxed);
        true
    }

    /// Records one `index_progress` observation from a worker thread.
    pub fn observe(&self, p: &idl_library::index_job::IndexProgress) {
        let mut progress = self.lock();
        progress.done = p.done;
        progress.total = p.total;
        progress.current_session_id = Some(p.current_session_id.clone());
        progress.phase = Some(p.phase.as_str());
    }

    /// Releases the run slot and records how the run ended: either its
    /// counts (`report`) or the setup failure that stopped it before any
    /// session was considered (`error`). Exactly one of the two is `Some`.
    ///
    /// A background job has no promise to reject, so `error` is the only
    /// place a broken data root becomes visible — without it, an unreadable
    /// `<data>/tracks/` would be indistinguishable from "nothing to do"
    /// (CLAUDE.md §5).
    pub fn finish(
        &self,
        report: Option<&idl_library::index_job::IndexJobReport>,
        error: Option<&crate::error::IpcError>,
    ) {
        let mut progress = self.lock();
        progress.running = false;
        progress.current_session_id = None;
        progress.phase = None;
        progress.last_error = error.cloned();
        if let Some(report) = report {
            progress.done = report.total;
            progress.total = report.total;
            progress.last_run = Some(crate::commands::index::IndexRunSummary::from(report));
        }
    }

    /// The C3 §3.2 `index_status()` value.
    pub fn snapshot(&self) -> crate::commands::index::IndexStatus {
        let progress = self.lock();
        crate::commands::index::IndexStatus {
            running: progress.running,
            done: progress.done,
            total: progress.total,
            current_session_id: progress.current_session_id.clone(),
            phase: progress.phase.map(str::to_string),
            last_run: progress.last_run.clone(),
            last_error: progress.last_error.clone(),
        }
    }
}

/// The background catalog rebuild (ruling R219 items 2–3): at most one run
/// at a time, and its live progress.
///
/// Managed state rather than a thread handle, for [`IndexJob`]'s reason: a
/// chip mounting halfway through a rebuild has to be able to ask
/// `rebuild_status()` what is happening. The thread is detached; a process
/// that exits mid-run loses the staging database in `tmp/` and nothing else,
/// since the swap onto `catalog.sqlite` is the last thing a run does (C4 §5).
///
/// There is no cancel flag here, unlike `IndexJob`: the index job commits
/// per session, so stopping it keeps what it has, whereas a rebuild's only
/// commit is its final atomic swap — stopping one early would throw away the
/// whole run's work, so the run is left to finish.
#[derive(Default)]
pub struct RebuildJob {
    progress: Mutex<RebuildJobProgress>,
}

/// [`RebuildJob`]'s mutable half, behind its mutex.
#[derive(Default)]
struct RebuildJobProgress {
    running: bool,
    done: usize,
    total: usize,
    phase: Option<&'static str>,
    last_run: Option<crate::commands::rebuild::RebuildRunSummary>,
    last_error: Option<crate::error::IpcError>,
}

impl RebuildJob {
    fn lock(&self) -> std::sync::MutexGuard<'_, RebuildJobProgress> {
        self.progress.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Claims the single run slot: `true` when this caller may start a
    /// rebuild, `false` when one is already in flight.
    pub fn try_claim(&self) -> bool {
        let mut progress = self.lock();
        if progress.running {
            return false;
        }
        progress.running = true;
        progress.done = 0;
        progress.total = 0;
        progress.phase = None;
        progress.last_error = None;
        true
    }

    /// Records one `rebuild_progress` observation from the job thread.
    pub fn observe(&self, p: &idl_library::catalog::RebuildProgress) {
        let mut progress = self.lock();
        progress.done = p.done;
        progress.total = p.total;
        progress.phase = Some(p.phase.as_str());
    }

    /// Releases the run slot and records how the run ended: either its
    /// counts (`summary`) or the failure that stopped it (`error`). Exactly
    /// one of the two is `Some` — a background job has no promise to reject,
    /// so `error` is the only place a broken data root becomes visible
    /// (CLAUDE.md §5).
    pub fn finish(
        &self,
        summary: Option<crate::commands::rebuild::RebuildRunSummary>,
        error: Option<&crate::error::IpcError>,
    ) {
        let mut progress = self.lock();
        progress.running = false;
        progress.phase = None;
        progress.last_error = error.cloned();
        if summary.is_some() {
            progress.last_run = summary;
        }
    }

    /// The C3 §3.2 `rebuild_status()` value.
    pub fn snapshot(&self) -> crate::commands::rebuild::RebuildStatus {
        let progress = self.lock();
        crate::commands::rebuild::RebuildStatus {
            running: progress.running,
            done: progress.done,
            total: progress.total,
            phase: progress.phase.map(str::to_string),
            last_run: progress.last_run.clone(),
            last_error: progress.last_error.clone(),
        }
    }
}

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

#[cfg(test)]
mod tests {
    use super::*;

    // -- IndexJob (rulings R207/R208.1) ----------------------------------

    #[test]
    fn index_job_a_second_claim_while_one_run_is_in_flight_is_refused() {
        // Arrange
        let job = IndexJob::default();

        // Act
        let first = job.try_claim();
        let second = job.try_claim();

        // Assert
        assert!(first);
        assert!(!second);
        assert!(job.snapshot().running);
    }

    #[test]
    fn index_job_a_run_that_could_not_start_reports_its_error_not_silence() {
        // Arrange -- the failure mode a background job cannot reject a
        // promise for: an unreadable data root.
        let job = IndexJob::default();
        job.try_claim();
        let error = crate::error::IpcError::new(crate::error::IpcErrorKind::Io, "cannot read <data>/tracks/");

        // Act
        job.finish(None, Some(&error));

        // Assert
        let status = job.snapshot();
        assert!(!status.running);
        assert_eq!(status.last_error, Some(error));
        assert!(status.last_run.is_none());
    }

    #[test]
    fn index_job_a_new_run_clears_the_previous_runs_error_and_the_cancel_flag() {
        // Arrange -- a failed, cancelled run, then a fresh claim.
        let job = IndexJob::default();
        job.try_claim();
        job.cancel.store(true, std::sync::atomic::Ordering::Relaxed);
        job.finish(None, Some(&crate::error::IpcError::new(crate::error::IpcErrorKind::Io, "gone")));

        // Act
        let claimed = job.try_claim();

        // Assert
        assert!(claimed);
        assert_eq!(job.snapshot().last_error, None);
        assert!(!job.cancel.load(std::sync::atomic::Ordering::Relaxed));
    }

    // -- RebuildJob (ruling R219 items 2-3) ------------------------------

    #[test]
    fn rebuild_job_a_second_claim_while_one_run_is_in_flight_is_refused() {
        // Arrange
        let job = RebuildJob::default();

        // Act
        let first = job.try_claim();
        let second = job.try_claim();

        // Assert
        assert!(first);
        assert!(!second);
        assert!(job.snapshot().running);
    }

    #[test]
    fn rebuild_job_a_run_that_failed_reports_its_error_and_keeps_no_summary() {
        // Arrange
        let job = RebuildJob::default();
        job.try_claim();
        let error = crate::error::IpcError::new(crate::error::IpcErrorKind::Io, "cannot read <data>/blobs/");

        // Act
        job.finish(None, Some(&error));

        // Assert
        let status = job.snapshot();
        assert!(!status.running);
        assert_eq!(status.last_error, Some(error));
        assert!(status.last_run.is_none());
    }

    #[test]
    fn rebuild_job_a_finished_run_keeps_its_counts_and_a_new_claim_clears_the_error() {
        // Arrange
        let job = RebuildJob::default();
        job.try_claim();
        job.finish(
            Some(crate::commands::rebuild::RebuildRunSummary { sessions_indexed: 159, blobs_carried: 158, ..Default::default() }),
            None,
        );
        job.try_claim();
        job.finish(None, Some(&crate::error::IpcError::new(crate::error::IpcErrorKind::Io, "gone")));

        // Act
        let claimed = job.try_claim();

        // Assert
        assert!(claimed);
        let status = job.snapshot();
        assert_eq!(status.last_error, None);
        assert_eq!(status.last_run.map(|r| (r.sessions_indexed, r.blobs_carried)), Some((159, 158)));
    }
}
