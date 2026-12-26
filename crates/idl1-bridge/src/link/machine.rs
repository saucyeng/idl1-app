//! What a logger's link can be doing and what moves it on. Pure: [`super::owner`] runs it, and
//! `docs/diagrams/logger-link.md` is drawn from it.

/// Where the link is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum State {
    /// Not wanted: no link, nothing running.
    Idle,
    /// Wanted, not connected: closing what is left of the last link, then waiting to try again.
    Seeking,
    /// As `Seeking`, with the logger expected back: it is restarting, or leaving WiFi mode.
    Returning,
    /// One connect attempt is running.
    Connecting,
    /// Connected, nothing running.
    Ready,
    /// Connected, one Bluetooth operation running.
    Busy,
    /// A WiFi session is running with Bluetooth still up.
    Wifi,
    /// A WiFi session is running and the logger has dropped Bluetooth.
    HandedOff,
    /// Not wanted: ending what was running and closing the link.
    Closing,
}

/// What can happen to it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Event {
    /// The app wants this logger connected.
    Want,
    /// The app no longer does.
    Stop,
    /// The wait before the next attempt is over.
    Due,
    /// The attempt connected.
    Opened,
    /// The attempt failed or ran out of time.
    OpenFailed,
    /// The radio dropped the link, or nothing has been heard for too long.
    Lost,
    /// A Bluetooth operation begins.
    Operation,
    /// A WiFi session begins.
    Session,
    /// The logger dropped Bluetooth for the session.
    HandOff,
    /// The operation or session ended with the link still up.
    Finished,
    /// It ended with the logger gone for a moment: restarting, off, or leaving WiFi mode.
    Left,
    /// The link is closed and nothing is running.
    Closed,
}

/// The state after `event`, or `None` when it means nothing in `state`.
pub(super) fn next(state: State, event: Event) -> Option<State> {
    use {Event as E, State as S};
    Some(match (state, event) {
        (S::Idle | S::Closing, E::Want) => S::Seeking,
        (S::Closing, E::Closed) => S::Idle,
        (S::Idle | S::Closing, _) => return None,
        (_, E::Stop) => S::Closing,
        (S::Seeking | S::Returning, E::Due) => S::Connecting,
        (S::Connecting, E::Opened) => S::Ready,
        (S::Connecting, E::OpenFailed) => S::Seeking,
        (S::Ready, E::Operation) => S::Busy,
        (S::Ready, E::Session) => S::Wifi,
        (S::Wifi, E::HandOff) => S::HandedOff,
        (S::Busy | S::Wifi, E::Finished) => S::Ready,
        (S::Busy | S::Wifi, E::Left) | (S::HandedOff, E::Left | E::Finished) => S::Returning,
        (S::Ready | S::Busy | S::Wifi | S::HandedOff, E::Lost) => S::Seeking,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    const STATES: [State; 9] = [
        State::Idle,
        State::Seeking,
        State::Returning,
        State::Connecting,
        State::Ready,
        State::Busy,
        State::Wifi,
        State::HandedOff,
        State::Closing,
    ];
    const EVENTS: [Event; 12] = [
        Event::Want,
        Event::Stop,
        Event::Due,
        Event::Opened,
        Event::OpenFailed,
        Event::Lost,
        Event::Operation,
        Event::Session,
        Event::HandOff,
        Event::Finished,
        Event::Left,
        Event::Closed,
    ];

    fn diagram() -> String {
        let mut out = String::from(
            "# The link to a logger\n\nDrawn from `crates/idl1-bridge/src/link/machine.rs`. After changing it, run\n\
             `UPDATE_DIAGRAMS=1 cargo test -p idl1-bridge link::machine`.\n\n```mermaid\nstateDiagram-v2\n    [*] --> Idle\n",
        );
        for from in STATES {
            for event in EVENTS {
                if let Some(to) = next(from, event) {
                    out += &format!("    {from:?} --> {to:?}: {event:?}\n");
                }
            }
        }
        out + "```\n"
    }

    #[test]
    fn diagram_file_matches_the_machine() {
        // Arrange
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../docs/diagrams/logger-link.md");
        if std::env::var_os("UPDATE_DIAGRAMS").is_some() {
            std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
            std::fs::write(path, diagram()).unwrap();
        }

        // Act
        let on_disk = std::fs::read_to_string(path).unwrap_or_default().replace("\r\n", "\n");

        // Assert
        assert_eq!(on_disk, diagram(), "stale: run UPDATE_DIAGRAMS=1 cargo test -p idl1-bridge link::machine");
    }

    #[test]
    fn next_from_every_state_stop_leads_to_idle_and_every_state_is_reachable() {
        // Arrange
        let mut reached = HashSet::from([State::Idle]);

        // Act
        for _ in STATES {
            for from in reached.clone() {
                reached.extend(EVENTS.iter().filter_map(|e| next(from, *e)));
            }
        }

        // Assert
        assert_eq!(reached.len(), STATES.len());
        for state in STATES {
            let stopped = next(state, Event::Stop).unwrap_or(state);
            assert!(matches!(stopped, State::Idle | State::Closing), "{state:?}");
        }
        assert_eq!(next(State::Closing, Event::Closed), Some(State::Idle));
    }
}
