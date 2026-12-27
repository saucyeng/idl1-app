//! Finding which of a device's addresses answers. A computer with a VPN or a
//! virtual machine announces addresses nobody else can reach, and an address
//! remembered from last time may be another device's by now, so all are asked at
//! once and only one that knows the pairing counts.

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use reqwest::StatusCode;
use tokio::task::JoinSet;

use super::wire::Peer;

/// Where the sync server listens unless another program has the port: fixed, so
/// an address stays good after the other device restarts idl1.
pub const DEFAULT_PORT: u16 = 47_810;

/// How long the addresses get to answer.
const ANSWER_LIMIT: Duration = Duration::from_secs(3);

/// Why no address was found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Unreachable {
    /// None answered in time.
    Silent,
    /// An idl1 answered at this address that does not know the pairing.
    NotPaired(SocketAddr),
}

/// The addresses worth asking, each once: without this device's own server at
/// `own_port`, and without link-local IPv6, whose zone no URL can carry.
fn askable(addrs: &[SocketAddr], own_port: u16) -> Vec<SocketAddr> {
    let own: Vec<IpAddr> = if_addrs::get_if_addrs().map(|list| list.into_iter().map(|i| i.ip()).collect()).unwrap_or_default();
    let mut out: Vec<SocketAddr> = Vec::new();
    for addr in addrs {
        let unusable = matches!(addr.ip(), IpAddr::V6(v6) if v6.is_unicast_link_local());
        if !unusable && !(addr.port() == own_port && own.contains(&addr.ip())) && !out.contains(addr) {
            out.push(*addr);
        }
    }
    out
}

/// Asks every address in `addrs` at once for a file that can't exist, and
/// returns the first where a server answers as `peer`'s.
pub async fn find_peer(peer: &Peer, addrs: &[SocketAddr], own_port: u16) -> Result<SocketAddr, Unreachable> {
    let Ok(client) = reqwest::Client::builder().timeout(ANSWER_LIMIT).build() else { return Err(Unreachable::Silent) };
    let mut asked = JoinSet::new();
    for addr in askable(addrs, own_port) {
        let request = client.get(format!("http://{addr}/idl1/v1/blob/{}", "0".repeat(64))).bearer_auth(&peer.token);
        asked.spawn(async move { (addr, request.send().await.map(|r| r.status())) });
    }
    let mut end = Unreachable::Silent;
    while let Some(answer) = asked.join_next().await {
        match answer {
            Ok((addr, Ok(StatusCode::NOT_FOUND))) => return Ok(addr),
            Ok((addr, Ok(StatusCode::UNAUTHORIZED))) => end = Unreachable::NotPaired(addr),
            _ => {}
        }
    }
    Err(end)
}

/// The first of `addrs` that accepts a connection, `None` when none does in time.
pub async fn first_open(addrs: &[SocketAddr], own_port: u16) -> Option<SocketAddr> {
    let mut asked = JoinSet::new();
    for addr in askable(addrs, own_port) {
        asked.spawn(async move { tokio::time::timeout(ANSWER_LIMIT, tokio::net::TcpStream::connect(addr)).await.ok()?.ok().map(|_| addr) });
    }
    while let Some(answer) = asked.join_next().await {
        if let Ok(Some(addr)) = answer {
            return Some(addr);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn askable_leaves_out_this_device_link_local_ipv6_and_repeats() {
        // Arrange
        let addr = |a: &str| a.parse::<SocketAddr>().unwrap();
        let addrs = ["127.0.0.1:5000", "[fe80::1%4]:9", "192.0.2.1:5000", "192.0.2.1:5000", "127.0.0.1:5001"].map(addr);

        // Act
        let asked = askable(&addrs, 5000);

        // Assert
        assert_eq!(asked, [addr("192.0.2.1:5000"), addr("127.0.0.1:5001")]);
    }
}
