//! mDNS advertise and browse for `_idl1._tcp`: who else on this network runs
//! idl1, and who has left. Everything but the socket work is pure.

use std::net::{SocketAddr, SocketAddrV6};

use mdns_sd::{ScopedIp, ServiceDaemon, ServiceEvent, ServiceInfo};
use tokio::sync::mpsc;

use super::wire::PROTOCOL_VERSION;
use super::sync_error;
use crate::error::TransportError;

/// The service type this app advertises and browses.
pub const SERVICE_TYPE: &str = "_idl1._tcp.local.";

/// What a browse reports.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Sighting {
    /// A device is there, or answered again with the same or new details.
    Seen(DiscoveredPeer),
    /// The device with this `peer_id` said goodbye, or its announcement ran
    /// out unrenewed (about two minutes after it went).
    Left(String),
}

/// A device seen on the LAN, paired or not.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiscoveredPeer {
    /// Stable identifier for the peer app instance (matches `Peer::peer_id`
    /// once paired).
    pub peer_id: String,
    /// Display name advertised by the peer. A label, not an identity — may
    /// be empty.
    pub name: String,
    /// Protocol version the peer speaks, from its TXT record's `v` key.
    /// May differ from [`PROTOCOL_VERSION`]; surfaced as-is so the caller
    /// can decide what "incompatible" means.
    pub protocol_version: u32,
    /// Address and port to reach the peer's sync server on.
    pub addr: SocketAddr,
}

/// Builds the TXT-record key/value pairs this instance advertises: exactly
/// `pid` (peer id), `name`, and `v` (this build's [`PROTOCOL_VERSION`] as a
/// decimal string). Pure — no network, so it is directly testable.
pub fn build_txt(peer_id: &str, name: &str) -> Vec<(String, String)> {
    vec![
        ("pid".to_string(), peer_id.to_string()),
        ("name".to_string(), name.to_string()),
        ("v".to_string(), PROTOCOL_VERSION.to_string()),
    ]
}

/// Parses a browsed peer's TXT records into a [`DiscoveredPeer`]. Pure — no
/// network, so it is directly testable.
///
/// Returns `None` for a record missing `pid` or `v`, or carrying a `v` that
/// does not parse as a decimal `u32` — an unparseable neighbour is ignored,
/// never a hard failure. `name` defaults to an empty string when absent (a
/// name is a label, not an identity). A `v` that parses but differs from
/// [`PROTOCOL_VERSION`] is still `Some`, carrying the peer's real version —
/// deciding what to do about a version mismatch is not this function's job.
pub fn parse_txt(txt: &[(String, String)], addr: SocketAddr) -> Option<DiscoveredPeer> {
    let peer_id = txt.iter().find(|(k, _)| k == "pid").map(|(_, v)| v.clone())?;
    let protocol_version =
        txt.iter().find(|(k, _)| k == "v").map(|(_, v)| v.clone())?.parse::<u32>().ok()?;
    let name = txt.iter().find(|(k, _)| k == "name").map(|(_, v)| v.clone()).unwrap_or_default();
    Some(DiscoveredPeer { peer_id, name, protocol_version, addr })
}

/// Converts a `mdns-sd` [`ScopedIp`] into a [`SocketAddr`], preserving the
/// IPv6 zone/scope id. `ScopedIp::to_ip_addr` drops it, which makes a link-local IPv6 peer (`fe80::1`) ambiguous on a
/// multi-interface host — a subsequent connect can pick the wrong NIC or
/// fail outright. IPv4 addresses have no scope concept and pass through
/// unchanged.
fn scoped_addr_to_socket_addr(addr: &ScopedIp, port: u16) -> SocketAddr {
    match addr {
        ScopedIp::V4(v4) => SocketAddr::new(std::net::IpAddr::V4(*v4.addr()), port),
        ScopedIp::V6(v6) => {
            let scope_id = v6.scope_id().index;
            SocketAddr::V6(SocketAddrV6::new(*v6.addr(), port, 0, scope_id))
        }
        // `ScopedIp` is `#[non_exhaustive]` (future mdns-sd variants); fall
        // back to the scope-losing conversion rather than fail to compile.
        other => SocketAddr::new(other.to_ip_addr(), port),
    }
}

/// Picks which of a peer's advertised addresses to reach it on: IPv4 first
/// (any home or pit-lane LAN has it, and it always forms a valid URL), then
/// routable IPv6, then loopback (a peer on this same host), and an IPv6
/// link-local address last — its zone id (`fe80::1%4`) cannot be written
/// into an `http://` URL, so a connect to it fails before it is sent. `None` for an empty list. Pure — no
/// network, so it is directly testable.
pub fn preferred_addr(addrs: &[SocketAddr]) -> Option<SocketAddr> {
    fn rank(addr: &SocketAddr) -> u8 {
        match addr.ip() {
            std::net::IpAddr::V4(v4) if !v4.is_loopback() => 0,
            std::net::IpAddr::V6(v6) if !v6.is_loopback() && !v6.is_unicast_link_local() => 1,
            std::net::IpAddr::V4(_) => 2,
            std::net::IpAddr::V6(v6) if v6.is_loopback() => 3,
            std::net::IpAddr::V6(_) => 4,
        }
    }
    addrs.iter().copied().min_by_key(rank)
}

/// Handle to this instance's mDNS advertisement. The service is withdrawn
/// when this value is dropped (best-effort — `mdns-sd` unregisters
/// asynchronously and drop cannot wait on it).
pub struct Advertisement {
    daemon: ServiceDaemon,
    fullname: String,
}

impl Drop for Advertisement {
    /// Unregisters (peers get a goodbye) and stops this announcement's own
    /// daemon thread, which would otherwise outlive the handle — a rename
    /// replaces the announcement, so this runs more than once per process.
    fn drop(&mut self) {
        let _ = self.daemon.unregister(&self.fullname);
        let _ = self.daemon.shutdown();
    }
}

/// Advertises this instance as `_idl1._tcp` until the returned
/// [`Advertisement`] is dropped. `peer_id`/`name` become the TXT record
/// (`build_txt`); `port` is this instance's sync server port.
/// Fails when this network has no multicast.
pub fn advertise(peer_id: &str, name: &str, port: u16) -> Result<Advertisement, TransportError> {
    let daemon =
        ServiceDaemon::new().map_err(|e| sync_error(format!("starting mDNS daemon: {e}")))?;

    let host_name = format!("{peer_id}.local.");
    let txt = build_txt(peer_id, name);
    let properties: Vec<(&str, &str)> =
        txt.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();

    let service = ServiceInfo::new(SERVICE_TYPE, peer_id, &host_name, "", port, &properties[..])
        .map_err(|e| sync_error(format!("building mDNS service info: {e}")))?
        .enable_addr_auto();

    let fullname = service.get_fullname().to_string();

    daemon
        .register(service)
        .map_err(|e| sync_error(format!("registering mDNS service: {e}")))?;

    Ok(Advertisement { daemon, fullname })
}

/// Browses for `_idl1._tcp` devices until the receiver is dropped. A record
/// this build cannot parse is skipped. Fails when this network has no
/// multicast.
pub fn browse() -> Result<mpsc::Receiver<Sighting>, TransportError> {
    let daemon =
        ServiceDaemon::new().map_err(|e| sync_error(format!("starting mDNS daemon: {e}")))?;
    let events = daemon
        .browse(SERVICE_TYPE)
        .map_err(|e| sync_error(format!("browsing for {SERVICE_TYPE}: {e}")))?;

    let (tx, rx) = mpsc::channel(32);
    tokio::spawn(async move {
        // The browse lives as long as its daemon.
        let _daemon = daemon;
        forward_sightings(events, tx).await;
    });
    Ok(rx)
}

/// What an mDNS event says about a device, `None` when it says nothing.
fn sighting(event: ServiceEvent) -> Option<Sighting> {
    match event {
        ServiceEvent::ServiceResolved(info) => {
            let addrs: Vec<SocketAddr> =
                info.get_addresses().iter().map(|a| scoped_addr_to_socket_addr(a, info.get_port())).collect();
            let txt: Vec<(String, String)> =
                info.get_properties().iter().map(|p| (p.key().to_string(), p.val_str().to_string())).collect();
            parse_txt(&txt, preferred_addr(&addrs)?).map(Sighting::Seen)
        }
        // The instance name is the peer id (`advertise`).
        ServiceEvent::ServiceRemoved(ty, fullname) => {
            Some(Sighting::Left(fullname.strip_suffix(&ty)?.trim_end_matches('.').to_string()))
        }
        _ => None,
    }
}

/// Forwards each [`sighting`] until either side closes. Waiting on `tx` too
/// ends it on a quiet network, where no event would show the receiver gone.
async fn forward_sightings(events: mdns_sd::Receiver<ServiceEvent>, tx: mpsc::Sender<Sighting>) {
    loop {
        tokio::select! {
            biased;
            _ = tx.closed() => break,
            event = events.recv_async() => {
                let Ok(event) = event else { break };
                if let Some(sighting) = sighting(event) {
                    if tx.send(sighting).await.is_err() {
                        break;
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_txt_then_parse_txt_round_trips_peer_id_name_and_version() {
        // Arrange
        let addr: SocketAddr = "127.0.0.1:9000".parse().unwrap();
        let txt = build_txt("peer-abc", "Isaac's laptop");

        // Act
        let parsed = parse_txt(&txt, addr).expect("valid record parses");

        // Assert
        assert_eq!(parsed.peer_id, "peer-abc");
        assert_eq!(parsed.name, "Isaac's laptop");
        assert_eq!(parsed.protocol_version, PROTOCOL_VERSION);
        assert_eq!(parsed.addr, addr);
    }

    #[test]
    fn preferred_addr_link_local_ipv6_listed_first_the_lan_ipv4_wins() {
        // Arrange -- the order Windows saw an Ubuntu peer in (2026-10-27).
        let addrs: Vec<SocketAddr> =
            vec!["[fe80::3041:a8ff:fe74:b1ad%4]:40431".parse().unwrap(), "192.168.68.70:40431".parse().unwrap()];

        // Act
        let picked = preferred_addr(&addrs);

        // Assert
        assert_eq!(picked, Some("192.168.68.70:40431".parse().unwrap()));
    }

    #[test]
    fn preferred_addr_loopback_and_lan_ipv4_the_lan_one_wins() {
        // Arrange
        let addrs: Vec<SocketAddr> = vec!["127.0.0.1:9000".parse().unwrap(), "10.0.0.5:9000".parse().unwrap()];

        // Act
        let picked = preferred_addr(&addrs);

        // Assert
        assert_eq!(picked, Some("10.0.0.5:9000".parse().unwrap()));
    }

    #[test]
    fn preferred_addr_link_local_or_loopback_ipv6_loopback_wins() {
        // Arrange
        let addrs: Vec<SocketAddr> = vec!["[fe80::1%4]:9000".parse().unwrap(), "[::1]:9000".parse().unwrap()];

        // Act
        let picked = preferred_addr(&addrs);

        // Assert
        assert_eq!(picked, Some("[::1]:9000".parse().unwrap()));
    }

    #[test]
    fn preferred_addr_only_link_local_still_returned() {
        // Arrange
        let addrs: Vec<SocketAddr> = vec!["[fe80::1%4]:9000".parse().unwrap()];

        // Act
        let picked = preferred_addr(&addrs);

        // Assert
        assert_eq!(picked, Some("[fe80::1%4]:9000".parse().unwrap()));
    }

    #[test]
    fn preferred_addr_empty_none() {
        // Act
        let picked = preferred_addr(&[]);

        // Assert
        assert_eq!(picked, None);
    }

    #[test]
    fn parse_txt_a_record_with_no_pid_none() {
        // Arrange
        let addr: SocketAddr = "127.0.0.1:9000".parse().unwrap();
        let txt = vec![("name".to_string(), "peer".to_string()), ("v".to_string(), "1".to_string())];

        // Act
        let parsed = parse_txt(&txt, addr);

        // Assert
        assert_eq!(parsed, None);
    }

    #[test]
    fn parse_txt_a_v_that_is_not_a_number_none() {
        // Arrange
        let addr: SocketAddr = "127.0.0.1:9000".parse().unwrap();
        let txt = vec![
            ("pid".to_string(), "peer-abc".to_string()),
            ("name".to_string(), "peer".to_string()),
            ("v".to_string(), "not-a-number".to_string()),
        ];

        // Act
        let parsed = parse_txt(&txt, addr);

        // Assert
        assert_eq!(parsed, None);
    }

    #[test]
    fn parse_txt_a_v_of_2_against_protocol_version_1_some_carrying_2() {
        // Arrange
        let addr: SocketAddr = "127.0.0.1:9000".parse().unwrap();
        let txt = vec![
            ("pid".to_string(), "peer-abc".to_string()),
            ("name".to_string(), "peer".to_string()),
            ("v".to_string(), "2".to_string()),
        ];

        // Act
        let parsed = parse_txt(&txt, addr).expect("v=2 still parses");

        // Assert
        assert_eq!(parsed.protocol_version, 2);
        assert_ne!(parsed.protocol_version, PROTOCOL_VERSION);
    }

    #[test]
    fn parse_txt_an_empty_name_some_with_an_empty_name() {
        // Arrange
        let addr: SocketAddr = "127.0.0.1:9000".parse().unwrap();
        let txt = vec![
            ("pid".to_string(), "peer-abc".to_string()),
            ("name".to_string(), "".to_string()),
            ("v".to_string(), "1".to_string()),
        ];

        // Act
        let parsed = parse_txt(&txt, addr).expect("empty name still parses");

        // Assert
        assert_eq!(parsed.name, "");
    }

    #[test]
    fn build_txt_the_keys_are_exactly_pid_name_v() {
        // Arrange / Act
        let txt = build_txt("peer-abc", "peer");
        let keys: Vec<&str> = txt.iter().map(|(k, _)| k.as_str()).collect();

        // Assert
        assert_eq!(keys, vec!["pid", "name", "v"]);
    }

    #[tokio::test]
    async fn forward_sightings_receiver_dropped_no_event_arrives_task_ends() {
        // Arrange
        let (_events_tx, events_rx) = flume::unbounded::<ServiceEvent>();
        let (tx, rx) = mpsc::channel(1);
        let handle = tokio::spawn(forward_sightings(events_rx, tx));

        // Act
        drop(rx);
        let result = tokio::time::timeout(std::time::Duration::from_secs(2), handle).await;

        // Assert
        result.expect("ends without waiting on an event").expect("task did not panic");
    }

    #[test]
    fn sighting_a_resolve_then_a_removal_of_one_device_name_the_same_peer() {
        // Arrange
        let txt = build_txt("peer-abc", "Phone");
        let properties: Vec<(&str, &str)> = txt.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
        let info = ServiceInfo::new(SERVICE_TYPE, "peer-abc", "peer-abc.local.", "192.168.1.7", 9000, &properties[..]).unwrap();
        let removed = ServiceEvent::ServiceRemoved(SERVICE_TYPE.to_string(), info.get_fullname().to_string());

        // Act
        let (seen, left) = (sighting(ServiceEvent::ServiceResolved(Box::new(info.as_resolved_service()))), sighting(removed));

        // Assert
        let Some(Sighting::Seen(peer)) = seen else { panic!("{seen:?}") };
        assert_eq!((peer.peer_id.as_str(), peer.addr), ("peer-abc", "192.168.1.7:9000".parse().unwrap()));
        assert_eq!(left, Some(Sighting::Left("peer-abc".to_string())));
    }

    /// Needs multicast, which CI may not have. Run with
    /// `cargo test -p idl1-transport sync::discovery -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn advertise_and_browse_a_device_is_seen_then_leaves() {
        // Arrange
        let advertisement = advertise("peer-loopback", "Loopback peer", 4242).expect("advertise starts");
        let mut sightings = browse().expect("browse starts");
        let mut next = async || tokio::time::timeout(std::time::Duration::from_secs(5), sightings.recv()).await.ok().flatten();

        // Act
        let seen = next().await;
        drop(advertisement);
        let mut left = next().await;
        while matches!(left, Some(Sighting::Seen(_))) {
            left = next().await;
        }

        // Assert
        assert!(matches!(seen, Some(Sighting::Seen(p)) if p.peer_id == "peer-loopback"));
        assert_eq!(left, Some(Sighting::Left("peer-loopback".to_string())));
    }
}
