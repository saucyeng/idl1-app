//! LAN sync between two installs: pairing, mDNS discovery, the HTTP server and
//! the client that fetches the peer's manifest, asks `plan_sync` what moves,
//! and moves it.

pub mod client;
pub mod discovery;
pub mod identity;
pub mod items;
#[cfg(test)]
mod loopback_tests;
pub mod pairing;
pub mod pairing_link;
pub mod range;
pub mod reach;
pub mod selection;
pub mod server;
pub mod wire;

pub use client::{fetch_library, fetch_peer_manifest, pair_with_peer, sync_with_peer, FailedSessionFile, Stopped, SyncProgress, SyncRunResult};
pub use discovery::{advertise, browse, build_txt, parse_txt, Advertisement, DiscoveredPeer, Sighting, SERVICE_TYPE};
pub use identity::{Identity, DEFAULT_NAME};
pub use pairing_link::{build_link, lan_addrs, parse_link, PairingLink};
pub use pairing::{check_protocol_version, load_peers, save_peers, PairingState, MAX_ATTEMPTS, PAIRING_TTL_MS};
pub use selection::{filter_plan, SyncDirection, SyncSelection};
pub use range::{parse_range, RangeError, RangeErrorKind};
pub use reach::{find_peer, first_open, Unreachable, DEFAULT_PORT};
pub use server::{LibraryUnavailableBody, OnServerEvent, ServerEvent, SyncServer, SyncServerConfig};
pub use wire::{AutoSync, PairRequest, PairResponse, PairingOffer, Peer, PROTOCOL_VERSION};

fn sync_error(message: impl Into<String>) -> crate::error::TransportError {
    crate::error::TransportError::new(crate::error::TransportErrorKind::Sync, message)
}
