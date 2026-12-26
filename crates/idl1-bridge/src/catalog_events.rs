//! The C3 §3.2 `catalog_changed` event: one signal that the library's index
//! changed, whoever changed it (an import, a phone sync, the index job, a
//! rebuild, a delete, a metadata or track save), so every list in the app
//! reloads from one place instead of each page wiring its own refresh to the
//! actions it happens to know about.
//!
//! The source is `idl_library::catalog::set_change_listener`, called on every
//! committed catalog transaction that changed rows. A burst of commits (an
//! import writes many) becomes one event after the catalog has been quiet for
//! [`QUIET`], and a write that never goes quiet still reports at least every
//! [`MAX_WAIT`].

use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

/// The event name (C3 §3.2). Its payload is `null`: the event says only that
/// something changed; consumers refetch what they show.
pub const CATALOG_CHANGED: &str = "catalog_changed";

/// How long the catalog must go without a commit before the event fires, ms-scale.
const QUIET: Duration = Duration::from_millis(200);

/// The longest a burst of commits holds the event back.
const MAX_WAIT: Duration = Duration::from_millis(1000);

/// Registers the catalog's change listener and starts the thread that turns
/// its commits into `catalog_changed` events. Called once from the app's
/// setup hook; a second call (or a listener already set in this process)
/// starts nothing.
pub fn install<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::{Emitter, Manager};

    let (tx, rx) = std::sync::mpsc::channel::<()>();
    if !idl_library::catalog::set_change_listener(move || {
        let _ = tx.send(());
    }) {
        return;
    }
    let handle = app.clone();
    // A failed spawn leaves the listener sending into a dropped channel,
    // which is harmless: lists then reload only when their page remounts.
    let _ = std::thread::Builder::new().name("catalog-changed".into()).spawn(move || {
        debounce(&rx, QUIET, MAX_WAIT, || {
            // A webview that has gone away is not a catalog failure.
            let _ = handle.emit(CATALOG_CHANGED, ());
            if let Some(sync) = handle.try_state::<crate::sync::SyncState>() {
                sync.peers.library_changed();
            }
        });
    });
}

/// Calls `fire` once per burst of messages on `rx`: after `quiet` passes with
/// no message, or `max_wait` after the burst's first message, whichever comes
/// first. Returns when every sender has gone, firing first if a burst was
/// still pending.
fn debounce(rx: &Receiver<()>, quiet: Duration, max_wait: Duration, mut fire: impl FnMut()) {
    while rx.recv().is_ok() {
        let first = Instant::now();
        loop {
            let waited = first.elapsed();
            if waited >= max_wait {
                break;
            }
            match rx.recv_timeout(quiet.min(max_wait - waited)) {
                Ok(()) => continue,
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => {
                    fire();
                    return;
                }
            }
        }
        fire();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debounce_a_burst_of_messages_fires_once() {
        // Arrange
        let (tx, rx) = std::sync::mpsc::channel();
        for _ in 0..50 {
            tx.send(()).unwrap();
        }
        drop(tx);
        let mut fired = 0;

        // Act
        debounce(&rx, Duration::from_millis(20), Duration::from_secs(5), || fired += 1);

        // Assert
        assert_eq!(fired, 1);
    }

    #[test]
    fn debounce_two_bursts_apart_fire_twice() {
        // Arrange
        let (tx, rx) = std::sync::mpsc::channel();
        let sender = std::thread::spawn(move || {
            tx.send(()).unwrap();
            std::thread::sleep(Duration::from_millis(150));
            tx.send(()).unwrap();
        });
        let mut fired = 0;

        // Act
        debounce(&rx, Duration::from_millis(20), Duration::from_secs(5), || fired += 1);
        sender.join().unwrap();

        // Assert
        assert_eq!(fired, 2);
    }

    #[test]
    fn debounce_a_burst_that_never_goes_quiet_fires_at_max_wait() {
        // Arrange
        let (tx, rx) = std::sync::mpsc::channel();
        let sender = std::thread::spawn(move || {
            let start = Instant::now();
            while start.elapsed() < Duration::from_millis(300) {
                tx.send(()).unwrap();
                std::thread::sleep(Duration::from_millis(5));
            }
        });
        let mut fired = 0;

        // Act
        debounce(&rx, Duration::from_millis(50), Duration::from_millis(100), || fired += 1);
        sender.join().unwrap();

        // Assert: ~300 ms of constant commits under a 100 ms cap, plus the tail.
        assert!(fired >= 2, "fired {fired}");
    }

    #[test]
    fn debounce_no_messages_never_fires() {
        // Arrange
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        drop(tx);
        let mut fired = 0;

        // Act
        debounce(&rx, Duration::from_millis(20), Duration::from_secs(5), || fired += 1);

        // Assert
        assert_eq!(fired, 0);
    }
}
