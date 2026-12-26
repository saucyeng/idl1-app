//! What syncing with one device can be doing and what moves it on. Pure:
//! [`super::Peers`] runs it, and `docs/diagrams/sync.md` is drawn from it.

use idl1_transport::sync::SyncProgress;

/// Where one device stands. `online` is whether it is visible on the network;
/// a run goes on, and a failure stays shown, when it stops being visible.
#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PeerState {
    /// Not visible, nothing running.
    #[default]
    Offline,
    /// Visible, nothing running.
    Idle,
    /// A sync with it is running.
    Running {
        #[serde(skip)]
        online: bool,
        progress: SyncProgress,
    },
    /// The last sync with it failed.
    Failed {
        #[serde(skip)]
        online: bool,
        reason: String,
    },
}

impl PeerState {
    /// Whether the device is visible on the network.
    pub fn online(&self) -> bool {
        match self {
            Self::Offline => false,
            Self::Idle => true,
            Self::Running { online, .. } | Self::Failed { online, .. } => *online,
        }
    }

    pub fn running(&self) -> bool {
        matches!(self, Self::Running { .. })
    }

    /// The state with nothing running and nothing to report.
    fn at_rest(online: bool) -> Self {
        if online { Self::Idle } else { Self::Offline }
    }
}

/// What can happen to it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    /// The network shows the device.
    Seen,
    /// It said goodbye, or its announcement ran out.
    Departed,
    /// A sync begins.
    Start,
    /// The running sync got further.
    Progress(SyncProgress),
    /// It ended: done, or cancelled.
    Finished,
    /// It ended without finishing, and why.
    Failed(String),
}

/// The state after `event`, or `None` when it means nothing in `state`: a
/// start is refused while a sync runs or the device can't be reached.
pub fn next(state: &PeerState, event: Event) -> Option<PeerState> {
    use {Event as E, PeerState as S};
    Some(match (state, event) {
        (S::Offline | S::Idle, E::Seen) => S::Idle,
        (S::Offline | S::Idle, E::Departed) => S::Offline,
        (S::Running { progress, .. }, E::Seen) => S::Running { online: true, progress: *progress },
        (S::Running { progress, .. }, E::Departed) => S::Running { online: false, progress: *progress },
        (S::Failed { reason, .. }, E::Seen) => S::Failed { online: true, reason: reason.clone() },
        (S::Failed { reason, .. }, E::Departed) => S::Failed { online: false, reason: reason.clone() },
        (S::Idle | S::Failed { online: true, .. }, E::Start) => {
            S::Running { online: true, progress: SyncProgress { done: 0, total: None, phase: "manifest" } }
        }
        (S::Running { online, .. }, E::Progress(progress)) => S::Running { online: *online, progress },
        (S::Running { online, .. }, E::Finished) => S::at_rest(*online),
        (S::Running { online, .. }, E::Failed(reason)) => S::Failed { online: *online, reason },
        (_, E::Start | E::Progress(_) | E::Finished | E::Failed(_)) => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn progress(done: u64) -> SyncProgress {
        SyncProgress { done, total: Some(9), phase: "sessions" }
    }

    fn events() -> [Event; 6] {
        [Event::Seen, Event::Departed, Event::Start, Event::Progress(progress(1)), Event::Finished, Event::Failed("why".to_string())]
    }

    /// Every state, with the name the diagram gives it.
    fn states() -> [(&'static str, PeerState); 6] {
        let running = |online| PeerState::Running { online, progress: progress(1) };
        let failed = |online| PeerState::Failed { online, reason: "why".to_string() };
        [
            ("Offline", PeerState::Offline),
            ("Idle", PeerState::Idle),
            ("Running", running(true)),
            ("RunningUnseen", running(false)),
            ("Failed", failed(true)),
            ("FailedUnseen", failed(false)),
        ]
    }

    fn name(state: &PeerState) -> &'static str {
        let kind = |s: &PeerState| (std::mem::discriminant(s), s.online());
        states().into_iter().find(|(_, s)| kind(s) == kind(state)).unwrap().0
    }

    const HOW: &str = "UPDATE_DIAGRAMS=1 cargo test -p idl1-bridge sync::machine";

    fn diagram() -> String {
        let mut out = format!(
            "# Syncing with one device\n\nDrawn from `crates/idl1-bridge/src/sync/machine.rs`. After changing it, run\n`{HOW}`.\n\n\
             `Unseen` means the device is not visible on the network, which the app shows as offline.\n\n\
             ```mermaid\nstateDiagram-v2\n    [*] --> Offline\n"
        );
        for (from, state) in states() {
            for event in events() {
                let label = format!("{event:?}");
                let label = label.split('(').next().unwrap();
                match next(&state, event.clone()) {
                    Some(to) if to != state => out += &format!("    {from} --> {}: {label}\n", name(&to)),
                    _ => {}
                }
            }
        }
        out + "```\n"
    }

    #[test]
    fn diagram_the_file_matches_the_transition_function() {
        // Arrange
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/diagrams/sync.md");
        if std::env::var_os("UPDATE_DIAGRAMS").is_some() {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, diagram()).unwrap();
        }

        // Act
        let on_disk = std::fs::read_to_string(&path).unwrap_or_default().replace("\r\n", "\n");

        // Assert
        assert_eq!(on_disk, diagram(), "docs/diagrams/sync.md is stale: run {HOW}");
    }

    #[test]
    fn next_a_start_is_refused_while_running_and_while_the_device_is_not_visible() {
        for (name, state) in states() {
            // Act
            let started = next(&state, Event::Start);

            // Assert
            assert_eq!(started.is_some(), matches!(name, "Idle" | "Failed"), "{name}");
        }
    }

    #[test]
    fn next_any_order_of_events_running_always_ends_and_a_departed_device_is_not_online() {
        for seed in 1..=500u64 {
            // Arrange
            let mut random = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
            let (mut state, mut visible, mut running) = (PeerState::default(), false, false);

            for _ in 0..200 {
                // Act
                random ^= random << 13;
                random ^= random >> 7;
                random ^= random << 17;
                let event = events()[(random % 6) as usize].clone();
                let after = next(&state, event.clone());

                // Assert
                match event {
                    Event::Seen => visible = true,
                    Event::Departed => visible = false,
                    Event::Start => {
                        assert_eq!(after.is_some(), visible && !running, "seed {seed}: {state:?}");
                        running |= visible;
                    }
                    Event::Progress(_) => assert_eq!(after.is_some(), running),
                    Event::Finished | Event::Failed(_) => {
                        assert_eq!(after.is_some(), running, "seed {seed}: {state:?}");
                        running = false;
                    }
                }
                state = after.unwrap_or(state);
                assert_eq!((state.online(), state.running()), (visible, running), "seed {seed}: {state:?}");
            }
        }
    }
}
