//! Wire DTOs for LAN peer sync (C3 §3.9). Plain data; no I/O, no protocol
//! logic — that lives in `pairing.rs`.

use std::net::SocketAddr;

use serde::{Deserialize, Serialize};

/// The protocol version this build speaks. A peer advertising a different `v`
/// is listed incompatible.
pub const PROTOCOL_VERSION: u32 = 1;

/// What this device does with a paired peer on its own, without the user
/// pressing sync (library tiers spec 4a). Stored per peer in `peers.json`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutoSync {
    /// Never sync this peer automatically. The default, also for a peer file
    /// without this field.
    #[default]
    Off,
    /// Push only sessions and items the peer does not have at all.
    SendNew,
    /// Full two-way sync (today's automatic sync).
    Mirror,
}

/// A peer we have paired with. Serialised to the peer file; that file lives
/// outside `<data>` so `token` never syncs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Peer {
    /// Stable identifier for the peer app instance.
    pub peer_id: String,
    /// Display name shown in the Settings peer list.
    pub name: String,
    /// Bearer token this instance presents to the peer on every request but
    /// `POST /pair`. Never logged, never displayed.
    pub token: String,
    /// Protocol version the peer spoke at pairing time.
    pub protocol_version: u32,
    /// Wall-clock time pairing completed, epoch milliseconds.
    pub paired_at_ms: i64,
    /// What this device syncs with the peer automatically (see [`AutoSync`]).
    /// Absent in a `peers.json` written before library tiers; reads as `Off`.
    #[serde(default)]
    pub auto_sync: AutoSync,
    /// Where it answered before, last first, for a network that hides it.
    #[serde(default)]
    pub addrs: Vec<SocketAddr>,
}

/// A pairing code offered by this instance (C3 §3.9's `PairingCode`).
/// Single-use, short-lived: burnt on success, on expiry, or after
/// `pairing::MAX_ATTEMPTS` failed redemptions.
#[derive(Debug, Clone, PartialEq)]
pub struct PairingOffer {
    /// Exactly six decimal digits; leading zeros preserved (never parsed as
    /// an integer).
    pub code: String,
    /// Epoch milliseconds after which the code no longer redeems.
    pub expires_at_ms: i64,
}

/// `POST /idl1/v1/pair`'s request body.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PairRequest {
    /// The code shown on the offering instance's screen.
    pub code: String,
    /// Stable identifier of the instance requesting to pair.
    pub peer_id: String,
    /// Display name of the instance requesting to pair.
    pub name: String,
    /// Protocol version the requester speaks.
    pub protocol_version: u32,
}

/// `POST /idl1/v1/pair`'s response body.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PairResponse {
    /// Stable identifier of the instance that offered the code.
    pub peer_id: String,
    /// Display name of the instance that offered the code.
    pub name: String,
    /// Bearer token minted for the requester, returned once.
    pub token: String,
    /// Protocol version the offering instance speaks.
    pub protocol_version: u32,
}
