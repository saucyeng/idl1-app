//! Syncing with other devices. [`Peers`] owns what is known about each one:
//! whether it is visible, the sync running with it and how the last one went.
//! Commands, the network browse, the sync server and the catalog all go
//! through it, and the UI only draws the [`SyncStatus`] it publishes.
//! `docs/diagrams/sync.md` shows what one device goes through.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use idl1_transport::sync::{
    self as lan, AutoSync, DiscoveredPeer, FailedSessionFile, Identity, PairRequest, PairResponse, PairingState, Peer, ServerEvent, Sighting, Stopped,
    SyncDirection, SyncProgress, SyncRunResult, SyncSelection, Unreachable, DEFAULT_PORT, PROTOCOL_VERSION,
};
use idl_library::sync::diff::SyncClass;
use idl_rs::time::now_ms;
use tokio::sync::{mpsc, Notify};

use crate::commands::import::{decode_stored_log, ImportRunner};
use crate::error::{IpcError, IpcErrorKind};

mod machine;

use machine::{next, Event};
pub use machine::PeerState;

/// The least time between the end of one sync with a device and an automatic
/// one, ms.
const AUTO_SYNC_GAP_MS: i64 = 60_000;

/// How long the library must be left alone before a change to it starts an
/// automatic sync, ms: an import or an indexing run commits many times.
const CHANGE_QUIET_MS: i64 = 10_000;

/// How long after a sync fails it is tried again while the device is visible,
/// s: once per entry, and then not until something else calls for a sync.
const RETRY_DELAYS_S: [i64; 6] = [5, 15, 60, 60, 300, 300];

/// How often a paired device the network does not show is looked for where it
/// was before, ms.
const LOOK_EVERY_MS: i64 = 60_000;

/// How many addresses are remembered for a device: home, trailside and spares.
const ADDRS_KEPT: usize = 4;

/// How long after a peer's last file the sessions it sent are indexed, ms.
const RECEIVED_QUIET_MS: i64 = 2_000;

/// Everything the UI shows about syncing (C3 §3.9).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct SyncStatus {
    pub this_device: Identity,
    pub paired_peers: Vec<PeerStatus>,
    /// Visible devices this one is not paired with, by name.
    pub discovered_peers: Vec<NearbyDevice>,
}

/// One paired device.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct PeerStatus {
    pub peer_id: String,
    pub name: String,
    /// Visible on the network, or answering where it was before.
    pub online: bool,
    pub state: PeerState,
    pub auto_sync: AutoSync,
    /// What the last sync that finished did, manual or automatic, since the
    /// app started.
    pub last_result: Option<SyncResult>,
}

/// One visible device this one is not paired with.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct NearbyDevice {
    pub peer_id: String,
    /// As advertised. May be empty.
    pub name: String,
    pub protocol_version: u32,
}

/// What one sync did (C3 §3.9).
#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
pub struct SyncResult {
    pub blobs_transferred: u32,
    pub workbooks_merged: u32,
    pub conflicts: u32,
    pub sessions_updated: u32,
    pub tracks_updated: u32,
    pub profiles_updated: u32,
    pub bike_log_updated: u32,
    pub blob_bytes: u64,
    pub session_bytes: u64,
    pub workbook_bytes: u64,
    pub track_bytes: u64,
    pub profile_bytes: u64,
    pub bike_log_bytes: u64,
    /// Length of the run, ms.
    pub elapsed_ms: u64,
    /// The user stopped it; the counts are what moved until then.
    pub cancelled: bool,
    /// Files that did not move, other than those in `sessions_incomplete`.
    pub failed_items: u32,
    /// Why the last of those did not.
    pub last_failure: Option<String>,
    /// Sessions decoded here from their raw log because their `data.parquet`
    /// did not arrive.
    pub sessions_decoded: u32,
    /// Sessions this device should have received and does not hold in full,
    /// after decoding what it could.
    pub sessions_incomplete: Vec<IncompleteSession>,
}

/// A session a sync did not fully deliver to this device.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct IncompleteSession {
    pub session_id: String,
    /// Recording start, ms since the Unix epoch; `None` when the peer did not say.
    pub start_utc_ms: Option<i64>,
    /// What is missing, each at most once: `"raw_log"`, `"data"` (the decoded
    /// file, without which the session is not listed) or `"notes"`.
    pub missing: Vec<&'static str>,
    /// Why, from the last step that failed.
    pub reason: String,
}

impl SyncResult {
    fn new(run: SyncRunResult, decoded: &Decoded) -> Self {
        Self {
            blobs_transferred: run.blobs_transferred,
            workbooks_merged: run.workbooks_merged,
            conflicts: run.conflicts,
            sessions_updated: run.sessions_touched.len() as u32,
            tracks_updated: run.tracks_updated,
            profiles_updated: run.profiles_updated,
            bike_log_updated: run.bike_log_updated,
            blob_bytes: run.blob_bytes,
            session_bytes: run.session_bytes,
            workbook_bytes: run.workbook_bytes,
            track_bytes: run.track_bytes,
            profile_bytes: run.profile_bytes,
            bike_log_bytes: run.bike_log_bytes,
            elapsed_ms: run.elapsed_ms,
            cancelled: run.stopped == Some(Stopped::Cancelled),
            failed_items: run.failed_items,
            last_failure: run.last_failure.clone(),
            sessions_decoded: decoded.ids.len() as u32,
            sessions_incomplete: incomplete_sessions(&run.sessions_failed, decoded),
        }
    }
}

/// How decoding raw logs here went, for sessions whose data did not arrive.
#[derive(Default)]
struct Decoded {
    ids: HashSet<String>,
    /// Session id and why, for those that could not be decoded.
    errors: Vec<(String, String)>,
}

/// One entry per session in `failed`, less any data file since decoded here,
/// plus each session that could not be decoded, whose reason wins because
/// decoding came last.
fn incomplete_sessions(failed: &[FailedSessionFile], decoded: &Decoded) -> Vec<IncompleteSession> {
    let mut out: Vec<IncompleteSession> = Vec::new();
    let mut add = |id: &str, start: Option<i64>, missing: &'static str, reason: &str| match out.iter_mut().find(|s| s.session_id == id) {
        Some(s) => {
            if !s.missing.contains(&missing) {
                s.missing.push(missing);
            }
            s.reason = reason.to_string();
        }
        None => out.push(IncompleteSession { session_id: id.to_string(), start_utc_ms: start, missing: vec![missing], reason: reason.to_string() }),
    };
    for f in failed {
        let missing = match f.class {
            SyncClass::DataParquet if decoded.ids.contains(&f.session_id) => continue,
            SyncClass::DataParquet => "data",
            SyncClass::Blob => "raw_log",
            _ => "notes",
        };
        add(&f.session_id, f.start_utc_ms, missing, &f.reason);
    }
    for (id, why) in &decoded.errors {
        add(id, None, "data", why);
    }
    out
}

/// What an automatic sync moves under `rule`, `None` when it never runs.
fn auto_selection(rule: AutoSync) -> Option<SyncSelection> {
    match rule {
        AutoSync::Off => None,
        AutoSync::SendNew => Some(SyncSelection { direction: SyncDirection::Push, sessions: None, workbooks: None, absent_only: true }),
        AutoSync::Mirror => Some(SyncSelection::everything()),
    }
}

/// What is known about one device, paired or not.
#[derive(Default)]
struct Device {
    state: PeerState,
    /// How it last announced itself; kept when it leaves.
    seen: Option<DiscoveredPeer>,
    /// The network shows it now. When not, only looking tells if it is there.
    announced: bool,
    /// Where it last asked this device for something from.
    heard_at: Option<IpAddr>,
    /// When it was last looked for, ms since the Unix epoch.
    looked_at_ms: Option<i64>,
    /// Ends the sync running with it.
    cancel: Arc<Notify>,
    last_result: Option<SyncResult>,
    /// When the last sync with it ended, ms since the Unix epoch.
    ended_at_ms: Option<i64>,
    /// From when an automatic sync has something to do, ms since the Unix epoch.
    wanted_at_ms: Option<i64>,
    /// The sync that failed, and when to try it again, ms since the Unix epoch.
    retry: Option<(SyncSelection, i64)>,
    /// Syncs that failed since the last one that didn't.
    failures: usize,
}

impl Device {
    /// What to sync with it on its own and when, ms since the Unix epoch:
    /// `None` while there is no reason to or no way to. A failed sync comes
    /// first, whoever asked for it.
    fn next_sync(&self, rule: AutoSync) -> Option<(SyncSelection, i64)> {
        let compatible = self.seen.as_ref().is_none_or(|s| s.protocol_version == PROTOCOL_VERSION);
        if !compatible || !self.state.online() || self.state.running() {
            return None;
        }
        if self.retry.is_some() {
            return self.retry.clone();
        }
        let (selection, wanted) = auto_selection(rule).zip(self.wanted_at_ms)?;
        Some((selection, self.ended_at_ms.map_or(wanted, |ended| wanted.max(ended + AUTO_SYNC_GAP_MS))))
    }

    /// Notes that it is there: worth a sync, and a failed one is tried again.
    fn appeared(&mut self, now: i64) {
        self.wanted_at_ms = Some(now);
        if !self.state.online() {
            self.failures = 0;
            if let Some((_, at)) = &mut self.retry {
                *at = now;
            }
        }
    }

    /// Notes that a sync of `selection` starts, and returns what cancels it.
    fn starting(&mut self, selection: &SyncSelection, rule: AutoSync) -> Arc<Notify> {
        self.retry = None;
        if *selection == SyncSelection::everything() || auto_selection(rule).as_ref() == Some(selection) {
            self.wanted_at_ms = None;
        }
        self.cancel.clone()
    }

    /// Notes how a sync of `selection` ended at `now`.
    fn ended(&mut self, selection: SyncSelection, end: &Result<SyncResult, String>, now: i64) {
        self.ended_at_ms = Some(now);
        match end {
            Ok(result) => {
                self.last_result = Some(result.clone());
                self.failures = 0;
            }
            Err(_) => {
                self.retry = RETRY_DELAYS_S.get(self.failures).map(|s| (selection, now + s * 1_000));
                self.failures += 1;
            }
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Every other device, and what this one does with it.
pub struct Peers {
    data_root: PathBuf,
    /// Outside `<data>`, so neither this device's id nor its tokens ever sync.
    identity_path: PathBuf,
    peers_path: PathBuf,
    identity: Mutex<Identity>,
    /// The paired devices, as saved in `peers_path`. The sync server checks
    /// tokens against it and adds a device that redeems this one's code.
    paired: Arc<Mutex<Vec<Peer>>>,
    /// By peer id.
    devices: Mutex<HashMap<String, Device>>,
    /// Sessions a peer has sent that are not indexed yet, and when the last
    /// file came, ms since the Unix epoch.
    received: Mutex<(BTreeSet<String>, i64)>,
    /// The port of the server here, 0 until it runs.
    port: AtomicU16,
    watchers: Mutex<Vec<tauri::ipc::Channel<SyncStatus>>>,
    /// Something [`Peers::follow`] waits for may have moved.
    changed: Notify,
}

impl Peers {
    /// Loads this device's identity, made on first launch, and its pairings.
    fn load(data_root: PathBuf, peers_path: PathBuf, identity_path: PathBuf) -> Result<Self, IpcError> {
        let identity = lan::identity::load_or_create(&identity_path, os_hostname().as_deref())?;
        let paired = lan::load_peers(&peers_path)?;
        Ok(Self {
            data_root,
            identity_path,
            peers_path,
            identity: Mutex::new(identity),
            paired: Arc::new(Mutex::new(paired)),
            devices: Mutex::default(),
            received: Mutex::default(),
            port: AtomicU16::new(0),
            watchers: Mutex::default(),
            changed: Notify::new(),
        })
    }

    pub(crate) fn status(&self) -> SyncStatus {
        let paired = lock(&self.paired).clone();
        let devices = lock(&self.devices);
        let mut discovered_peers: Vec<NearbyDevice> = devices
            .iter()
            .filter(|(id, d)| d.state.online() && !paired.iter().any(|p| p.peer_id == **id))
            .filter_map(|(_, d)| d.seen.as_ref())
            .map(|s| NearbyDevice { peer_id: s.peer_id.clone(), name: s.name.clone(), protocol_version: s.protocol_version })
            .collect();
        discovered_peers.sort_by(|a, b| (&a.name, &a.peer_id).cmp(&(&b.name, &b.peer_id)));
        let paired_peers = paired
            .into_iter()
            .map(|p| {
                let device = devices.get(&p.peer_id);
                let state = device.map(|d| d.state.clone()).unwrap_or_default();
                PeerStatus { online: state.online(), state, last_result: device.and_then(|d| d.last_result.clone()), peer_id: p.peer_id, name: p.name, auto_sync: p.auto_sync }
            })
            .collect();
        SyncStatus { this_device: lock(&self.identity).clone(), paired_peers, discovered_peers }
    }

    /// Sends the status to `watcher` now and after every change.
    pub(crate) fn watch(&self, watcher: tauri::ipc::Channel<SyncStatus>) {
        let mut watchers = lock(&self.watchers);
        if watcher.send(self.status()).is_ok() {
            watchers.push(watcher);
        }
    }

    /// The status is read under the watchers' lock, so none gets an older one
    /// after a newer one.
    fn publish(&self) {
        let mut watchers = lock(&self.watchers);
        if !watchers.is_empty() {
            let status = self.status();
            watchers.retain(|w| w.send(status.clone()).is_ok());
        }
    }

    /// Applies `event` to a device; `false` when it means nothing now.
    fn on(&self, peer_id: &str, event: Event) -> bool {
        let mut devices = lock(&self.devices);
        let device = devices.entry(peer_id.to_string()).or_default();
        let starts = event == Event::Start;
        let Some(state) = next(&device.state, event) else { return false };
        if starts {
            device.cancel = Arc::default();
        }
        let changed = state != device.state;
        device.state = state;
        drop(devices);
        if changed {
            self.publish();
            self.changed.notify_one();
        }
        true
    }

    /// The network shows `peer`.
    pub(crate) fn seen(&self, peer: DiscoveredPeer) {
        let id = peer.peer_id.clone();
        if id == lock(&self.identity).peer_id {
            return;
        }
        let moved = {
            let mut devices = lock(&self.devices);
            let device = devices.entry(id.clone()).or_default();
            device.appeared(now_ms());
            device.announced = true;
            let moved = device.seen.as_ref() != Some(&peer);
            device.seen = Some(peer);
            moved && device.state.online()
        };
        self.on(&id, Event::Seen);
        if moved {
            self.publish();
        }
        self.changed.notify_one();
    }

    /// The network no longer shows a device. A paired one may still answer, so
    /// it is looked for before it counts as gone.
    fn left(&self, peer_id: &str) {
        if let Some(device) = lock(&self.devices).get_mut(peer_id) {
            device.announced = false;
            device.looked_at_ms = None;
        }
        if !lock(&self.paired).iter().any(|p| p.peer_id == peer_id) {
            self.on(peer_id, Event::Departed);
        }
    }

    /// A paired device asked for something from `ip`, so it is there.
    fn heard(&self, peer_id: &str, ip: Option<IpAddr>) {
        let mut devices = lock(&self.devices);
        let device = devices.entry(peer_id.to_string()).or_default();
        if ip.is_some() && device.heard_at != ip {
            device.heard_at = ip;
            device.looked_at_ms = None;
        }
        if !device.state.online() {
            device.looked_at_ms = None;
        }
        if device.looked_at_ms.is_none() {
            self.changed.notify_one();
        }
    }

    /// Finds where a paired device answers and remembers it.
    async fn find(&self, peer: &Peer) -> Result<SocketAddr, IpcError> {
        let mut addrs = peer.addrs.clone();
        if let Some(device) = lock(&self.devices).get(&peer.peer_id) {
            addrs.extend(device.seen.iter().flat_map(|s| &s.addrs));
            let ports: Vec<u16> = addrs.iter().map(|a| a.port()).chain([DEFAULT_PORT]).collect();
            addrs.extend(device.heard_at.iter().flat_map(|ip| ports.iter().map(|port| SocketAddr::new(*ip, *port))));
        }
        let addr = lan::find_peer(peer, &addrs, self.port.load(Ordering::Relaxed)).await.map_err(|why| {
            let why = match why {
                Unreachable::NotPaired(_) => format!("{} no longer knows this device: unpair it here, then pair again", peer.name),
                Unreachable::Silent => {
                    let tried: Vec<String> = addrs.iter().map(|a| a.to_string()).collect::<BTreeSet<_>>().into_iter().collect();
                    let tried = if tried.is_empty() { "any known address".to_string() } else { tried.join(", ") };
                    format!("{} did not answer at {tried}: check that idl1 is open there, that both are on one network, and that its firewall lets idl1 through; or start the sync from there", peer.name)
                }
            };
            IpcError::new(IpcErrorKind::Sync, why)
        })?;
        self.remember(&peer.peer_id, addr);
        Ok(addr)
    }

    /// Saves `addr` as the first place to look for a paired device.
    fn remember(&self, peer_id: &str, addr: SocketAddr) {
        if lock(&self.paired).iter().any(|p| p.peer_id == peer_id && p.addrs.first() != Some(&addr)) {
            let saved = self.edit_pairings(|paired| {
                for peer in paired.iter_mut().filter(|p| p.peer_id == peer_id) {
                    peer.addrs.retain(|a| *a != addr);
                    peer.addrs.insert(0, addr);
                    peer.addrs.truncate(ADDRS_KEPT);
                }
                Ok(())
            });
            if let Err(e) = saved {
                eprintln!("sync: saving where a device is: {}", e.message);
            }
        }
    }

    /// Looks for a paired device and notes whether it is there.
    async fn look(&self, peer: &Peer) {
        let found = self.find(peer).await.is_ok();
        let gone = {
            let mut devices = lock(&self.devices);
            let device = devices.entry(peer.peer_id.clone()).or_default();
            if found && !device.state.online() {
                device.appeared(now_ms());
            }
            // The network may show it by now.
            !found && !device.announced
        };
        if found || gone {
            self.on(&peer.peer_id, if found { Event::Seen } else { Event::Departed });
        }
    }

    /// Starts looking for each paired device that is due and returns when the
    /// next one is.
    fn start_due_looks(self: &Arc<Self>, now: i64) -> Option<i64> {
        let paired = lock(&self.paired).clone();
        let mut devices = lock(&self.devices);
        let mut next = None;
        for peer in paired {
            let device = devices.entry(peer.peer_id.clone()).or_default();
            if device.announced || device.state.running() {
                continue;
            }
            let mut at = device.looked_at_ms.map_or(now, |looked| looked + LOOK_EVERY_MS);
            if at <= now {
                device.looked_at_ms = Some(now);
                at = now + LOOK_EVERY_MS;
                let peers = self.clone();
                tauri::async_runtime::spawn(async move { peers.look(&peer).await });
            }
            next = Some(next.map_or(at, |n: i64| n.min(at)));
        }
        next
    }

    /// The library here changed, so automatic syncs have something to send.
    pub(crate) fn library_changed(&self) {
        let at = now_ms() + CHANGE_QUIET_MS;
        lock(&self.devices).values_mut().for_each(|d| d.wanted_at_ms = Some(at));
        self.changed.notify_one();
    }

    fn on_server_event(&self, event: ServerEvent) {
        match event {
            ServerEvent::Paired(peer_id, ip) => {
                if let Err(e) = self.edit_pairings(|_| Ok(())) {
                    eprintln!("sync: saving a new pairing: {}", e.message);
                }
                self.heard(&peer_id, ip);
            }
            ServerEvent::Contact(peer_id, ip) => self.heard(&peer_id, ip),
            ServerEvent::SessionReceived(id) => {
                let mut received = lock(&self.received);
                received.0.insert(id);
                received.1 = now_ms();
                self.changed.notify_one();
            }
        }
    }

    /// Changes the list of paired devices, saves it and tells everyone. A
    /// failed edit or write leaves it as it was.
    pub(crate) fn edit_pairings(&self, edit: impl FnOnce(&mut Vec<Peer>) -> Result<(), IpcError>) -> Result<(), IpcError> {
        {
            let mut paired = lock(&self.paired);
            let mut edited = paired.clone();
            edit(&mut edited)?;
            lan::save_peers(&self.peers_path, &edited)?;
            *paired = edited;
        }
        self.publish();
        self.changed.notify_one();
        Ok(())
    }

    /// Pairs with the device at one of `addrs`, which is showing `code`. Paired
    /// before, it keeps its rule.
    pub(crate) async fn pair(&self, addrs: &[SocketAddr], code: String) -> Result<PeerStatus, IpcError> {
        let addr = lan::first_open(addrs, self.port.load(Ordering::Relaxed)).await.ok_or_else(|| {
            let why = "the other device did not answer: check that both are on one network and that its firewall lets idl1 through";
            IpcError::new(IpcErrorKind::Sync, why)
        })?;
        let Identity { peer_id, name } = lock(&self.identity).clone();
        let request = PairRequest { code, peer_id, name, protocol_version: PROTOCOL_VERSION };
        let PairResponse { peer_id, name, token, protocol_version } = lan::pair_with_peer(addr, &request).await?;
        self.edit_pairings(|paired| {
            let before = paired.iter().position(|p| p.peer_id == peer_id).map(|i| paired.remove(i));
            let auto_sync = before.map(|p| p.auto_sync).unwrap_or_default();
            paired.push(Peer { peer_id: peer_id.clone(), name, token, protocol_version, paired_at_ms: now_ms(), auto_sync, addrs: vec![addr] });
            Ok(())
        })?;
        // It is online whether or not the network shows it, and learns from
        // being asked where this device is.
        let peer = lock(&self.paired).iter().find(|p| p.peer_id == peer_id).cloned().ok_or_else(|| not_paired(&peer_id))?;
        self.look(&peer).await;
        self.peer_status(&peer_id)
    }

    /// Forgets a paired device, ending any sync with it.
    pub(crate) fn unpair(&self, peer_id: &str) -> Result<(), IpcError> {
        self.edit_pairings(|paired| {
            let before = paired.len();
            paired.retain(|p| p.peer_id != peer_id);
            if paired.len() == before { Err(not_paired(peer_id)) } else { Ok(()) }
        })?;
        self.cancel(peer_id);
        if !lock(&self.devices).get(peer_id).is_some_and(|d| d.announced) {
            self.on(peer_id, Event::Departed);
        }
        Ok(())
    }

    pub(crate) fn set_auto_sync(&self, peer_id: &str, rule: AutoSync) -> Result<(), IpcError> {
        self.edit_pairings(|paired| {
            let peer = paired.iter_mut().find(|p| p.peer_id == peer_id).ok_or_else(|| not_paired(peer_id))?;
            peer.auto_sync = rule;
            Ok(())
        })
    }

    /// Renames this device and returns the name as stored.
    pub(crate) fn rename(&self, name: &str) -> Result<String, IpcError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(IpcError::new(IpcErrorKind::InvalidArgument, "device name must not be blank"));
        }
        {
            let mut identity = lock(&self.identity);
            *identity = lan::identity::set_name(&self.identity_path, &identity, name.to_string())?;
        }
        self.publish();
        Ok(name.to_string())
    }

    fn peer_status(&self, peer_id: &str) -> Result<PeerStatus, IpcError> {
        self.status().paired_peers.into_iter().find(|p| p.peer_id == peer_id).ok_or_else(|| not_paired(peer_id))
    }

    /// Where a device the network shows says it is.
    pub(crate) fn announced_addrs(&self, peer_id: &str) -> Result<Vec<SocketAddr>, IpcError> {
        let devices = lock(&self.devices);
        let seen = devices.get(peer_id).filter(|d| d.announced).and_then(|d| d.seen.as_ref());
        seen.map(|s| s.addrs.clone()).ok_or_else(|| not_visible(peer_id))
    }

    /// A paired device that is online.
    fn online_peer(&self, peer_id: &str) -> Result<Peer, IpcError> {
        let peer = lock(&self.paired).iter().find(|p| p.peer_id == peer_id).cloned().ok_or_else(|| not_paired(peer_id))?;
        let online = lock(&self.devices).get(peer_id).is_some_and(|d| d.state.online());
        if online { Ok(peer) } else { Err(not_visible(peer_id)) }
    }

    /// A paired device that is online, and where it answers.
    pub(crate) async fn reach(&self, peer_id: &str) -> Result<(Peer, SocketAddr), IpcError> {
        let peer = self.online_peer(peer_id)?;
        let addr = self.find(&peer).await?;
        Ok((peer, addr))
    }

    /// Ends the sync running with a device, if one is. What moved is kept.
    pub(crate) fn cancel(&self, peer_id: &str) {
        if let Some(device) = lock(&self.devices).get_mut(peer_id) {
            device.retry = None;
            if device.state.running() {
                device.cancel.notify_one();
            }
        }
    }

    /// Syncs `selection` with a paired device: the one way a sync runs, asked
    /// for or automatic.
    pub(crate) async fn run(&self, peer_id: &str, selection: &SyncSelection) -> Result<SyncResult, IpcError> {
        let peer = self.online_peer(peer_id)?;
        if !self.on(peer_id, Event::Start) {
            return Err(IpcError::new(IpcErrorKind::Sync, format!("a sync with {} is already running", peer.name)));
        }
        let mut run = RunGuard { peers: self, peer_id, selection, end: Err("the sync stopped on an internal error".to_string()) };
        let cancel = lock(&self.devices).get_mut(peer_id).map(|d| d.starting(selection, peer.auto_sync)).unwrap_or_default();
        let outcome = self.transfer(&peer, selection, &cancel).await;
        run.end = outcome.clone().map_err(|e| e.message);
        outcome
    }

    async fn transfer(&self, peer: &Peer, selection: &SyncSelection, cancel: &Notify) -> Result<SyncResult, IpcError> {
        let report = |p: SyncProgress| {
            self.on(&peer.peer_id, Event::Progress(p));
        };
        let addr = tokio::select! {
            biased;
            () = cancel.notified() => return Ok(SyncResult { cancelled: true, ..Default::default() }),
            addr = self.find(peer) => addr?,
        };
        let run = lan::sync_with_peer(&self.data_root, peer, addr, now_ms(), selection, cancel, &report).await?;
        let mut decoded = Decoded::default();
        if run.stopped.is_none() {
            decoded = decode_sessions_without_data(&ImportRunner::for_this_device(), &self.data_root, &run, cancel, &report).await;
        }
        // Indexed also when the run was cut short: what arrived is listed.
        index_sessions(self.data_root.clone(), run.sessions_touched.clone()).await;
        if let Some(Stopped::LostContact(why)) = &run.stopped {
            return Err(IpcError::new(IpcErrorKind::Sync, why.clone()));
        }
        Ok(SyncResult::new(run, &decoded))
    }

    /// Keeps up with the network, the library and what peers send, starting the
    /// automatic syncs and the indexing they call for. Runs as long as the app.
    async fn follow(self: Arc<Self>, mut sightings: Option<mpsc::Receiver<Sighting>>) {
        loop {
            let now = now_ms();
            let next_sync = self.start_due_syncs(now);
            let next_look = self.start_due_looks(now);
            let next_index = self.index_received(now).await;
            let wait_ms = [next_sync, next_look, next_index].into_iter().flatten().min().map_or(i64::MAX, |at| at - now);
            let sighting = async {
                match &mut sightings {
                    Some(browse) => browse.recv().await,
                    None => std::future::pending().await,
                }
            };
            tokio::select! {
                sighting = sighting => match sighting {
                    Some(Sighting::Seen(peer)) => self.seen(peer),
                    Some(Sighting::Left(peer_id)) => self.left(&peer_id),
                    None => sightings = None,
                },
                () = self.changed.notified() => {}
                // An hour at most: the clock it is measured against can be set.
                () = tokio::time::sleep(Duration::from_millis(wait_ms.clamp(0, 3_600_000) as u64)) => {}
            }
        }
    }

    /// Starts every automatic sync that is due and returns when the next one is.
    fn start_due_syncs(self: &Arc<Self>, now: i64) -> Option<i64> {
        let paired = lock(&self.paired).clone();
        let mut next = None;
        for peer in paired {
            let mut devices = lock(&self.devices);
            let Some(device) = devices.get_mut(&peer.peer_id) else { continue };
            let Some((selection, at)) = device.next_sync(peer.auto_sync) else { continue };
            if at > now {
                next = Some(next.map_or(at, |n: i64| n.min(at)));
                continue;
            }
            // Until the run has started, what else is wanted waits its turn.
            device.wanted_at_ms = device.retry.take().and(device.wanted_at_ms).map(|at| at.max(now + AUTO_SYNC_GAP_MS));
            let peers = self.clone();
            // A failure is in the published state.
            tauri::async_runtime::spawn(async move { peers.run(&peer.peer_id, &selection).await });
        }
        next
    }

    /// Indexes the sessions peers have sent, once they pause. Returns when that
    /// will be, `None` when nothing waits.
    async fn index_received(&self, now: i64) -> Option<i64> {
        let ids = {
            let mut received = lock(&self.received);
            let due = received.1 + RECEIVED_QUIET_MS;
            if received.0.is_empty() || due > now {
                return (!received.0.is_empty()).then_some(due);
            }
            std::mem::take(&mut received.0)
        };
        index_sessions(self.data_root.clone(), ids.into_iter().collect()).await;
        None
    }
}

fn not_paired(peer_id: &str) -> IpcError {
    IpcError::new(IpcErrorKind::NotFound, format!("device {peer_id} is not paired"))
}

fn not_visible(peer_id: &str) -> IpcError {
    IpcError::new(IpcErrorKind::NotFound, format!("device {peer_id} is not visible on this network"))
}

/// Ends a run when dropped, so none stays "running" however it ends.
struct RunGuard<'a> {
    peers: &'a Peers,
    peer_id: &'a str,
    selection: &'a SyncSelection,
    end: Result<SyncResult, String>,
}

impl Drop for RunGuard<'_> {
    fn drop(&mut self) {
        let end = std::mem::replace(&mut self.end, Err(String::new()));
        if let Some(device) = lock(&self.peers.devices).get_mut(self.peer_id) {
            device.ended(self.selection.clone(), &end, now_ms());
        }
        self.peers.on(self.peer_id, end.map_or_else(Event::Failed, |_| Event::Finished));
    }
}

/// Lists `ids` in the catalog, if there is one. A session that can't be is
/// skipped: a rebuild finds it.
async fn index_sessions(data_root: PathBuf, ids: Vec<String>) {
    let index = move || {
        let catalog = data_root.join("catalog.sqlite");
        if ids.is_empty() || !catalog.is_file() {
            return;
        }
        if let Ok(conn) = idl_library::catalog::open_catalog(&catalog) {
            for id in &ids {
                let _ = idl_library::catalog::index_session(&conn, &data_root, id);
            }
        }
    };
    let _ = tauri::async_runtime::spawn_blocking(index).await;
}

/// The sessions a run touched or failed to deliver that have no
/// `data.parquet` here, each once.
fn sessions_without_data(data_root: &Path, run: &SyncRunResult) -> BTreeSet<String> {
    let ids = run.sessions_touched.iter().chain(run.sessions_failed.iter().map(|f| &f.session_id));
    ids.filter(|id| !data_root.join("sessions").join(id).join("data.parquet").is_file()).cloned().collect()
}

/// Decodes each of [`sessions_without_data`] from its raw log, one at a time,
/// until `cancel`. A session with no raw log here is left out.
async fn decode_sessions_without_data(
    runner: &ImportRunner,
    data_root: &Path,
    run: &SyncRunResult,
    cancel: &Notify,
    on_progress: &(dyn Fn(SyncProgress) + Send + Sync),
) -> Decoded {
    let ids = sessions_without_data(data_root, run);
    let mut decoded = Decoded::default();
    let total = Some(ids.len() as u64);
    for (done, id) in (0..).zip(ids) {
        on_progress(SyncProgress { done, total, phase: "decoding" });
        let (runner, root, session_id) = (runner.clone(), data_root.to_path_buf(), id.clone());
        let decoding = tauri::async_runtime::spawn_blocking(move || decode_stored_log(&runner, &root, &session_id));
        let outcome = tokio::select! {
            biased;
            () = cancel.notified() => break,
            outcome = decoding => outcome,
        };
        match outcome {
            Ok(Ok(true)) => {
                decoded.ids.insert(id);
            }
            Ok(Ok(false)) => {}
            Ok(Err(e)) => decoded.errors.push((id, e.message)),
            Err(e) => decoded.errors.push((id, format!("decoding stopped: {e}"))),
        }
        on_progress(SyncProgress { done: done + 1, total, phase: "decoding" });
    }
    decoded
}

/// Sync as the app holds it: the owner of the devices, this device's server
/// and its announcement on the network (managed state).
pub struct SyncState {
    pub(crate) peers: Arc<Peers>,
    /// The code this device is offering, if any.
    pub(crate) pairing: Arc<Mutex<PairingState>>,
    pub(crate) server: lan::SyncServer,
    /// `None` when this network has no multicast: this device then still
    /// reaches others through a pairing link, but they don't see it.
    advertisement: Mutex<Option<lan::Advertisement>>,
}

impl SyncState {
    /// Starts the server, the announcement and the browse. Only a corrupt
    /// `identity.json` or `peers.json`, or a server that can't bind, fails it:
    /// a made-up identity would orphan every pairing.
    pub async fn start(data_root: PathBuf, peers_path: PathBuf, identity_path: PathBuf) -> Result<Self, IpcError> {
        let peers = Arc::new(Peers::load(data_root, peers_path, identity_path)?);
        let pairing = Arc::new(Mutex::new(PairingState::default()));
        let server = match start_server(&peers, pairing.clone(), Ipv4Addr::UNSPECIFIED, DEFAULT_PORT).await {
            Ok(server) => server,
            // Another program has the port.
            Err(_) => start_server(&peers, pairing.clone(), Ipv4Addr::UNSPECIFIED, 0).await?,
        };
        // Not awaited: the answer comes on the main thread, which waits for this.
        #[cfg(target_os = "android")]
        tauri::async_runtime::spawn(crate::mobile::hear_multicast());
        let browse = lan::browse().inspect_err(|e| eprintln!("sync: not browsing the LAN: {e}")).ok();
        tauri::async_runtime::spawn(peers.clone().follow(browse));
        let state = Self { peers, pairing, server, advertisement: Mutex::new(None) };
        state.advertise();
        Ok(state)
    }

    /// Announces this device under its current name. The old announcement goes
    /// first, so no other device ever holds two for one id.
    pub(crate) fn advertise(&self) {
        let Identity { peer_id, name } = lock(&self.peers.identity).clone();
        let mut slot = lock(&self.advertisement);
        *slot = None;
        *slot = lan::advertise(&peer_id, &name, self.server.local_addr().port())
            .inspect_err(|e| eprintln!("sync: not advertising on the LAN: {e}"))
            .ok();
    }
}

async fn start_server(peers: &Arc<Peers>, pairing: Arc<Mutex<PairingState>>, bind_addr: Ipv4Addr, port: u16) -> Result<lan::SyncServer, IpcError> {
    let Identity { peer_id, name } = lock(&peers.identity).clone();
    let owner = peers.clone();
    let config = lan::SyncServerConfig {
        data_root: peers.data_root.clone(),
        port,
        bind_addr: bind_addr.into(),
        peer_id,
        name,
        on_event: Arc::new(move |event| owner.on_server_event(event)),
    };
    let server = lan::SyncServer::start(config, pairing, peers.paired.clone()).await?;
    peers.port.store(server.local_addr().port(), Ordering::Relaxed);
    Ok(server)
}

/// This computer's name, for the first launch. Windows sets `COMPUTERNAME`;
/// Unix has only the `hostname` command.
fn os_hostname() -> Option<String> {
    let from_env = std::env::var("COMPUTERNAME").ok();
    let from_command = || String::from_utf8(std::process::Command::new("hostname").output().ok().filter(|o| o.status.success())?.stdout).ok();
    from_env.filter(|n| !n.trim().is_empty()).or_else(from_command).map(|n| n.trim().to_string()).filter(|n| !n.is_empty())
}

#[cfg(test)]
mod tests;
