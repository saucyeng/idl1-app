//! The LAN sync client: fetches the peer's manifest, asks `plan_sync` what
//! moves, and moves it, resumably. What to move and how to merge it is decided
//! in `idl_library::sync`; this module is the socket work around it.

use std::collections::BTreeSet;
use std::future::Future;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures::StreamExt;
use reqwest::Method;
use tokio::io::AsyncWriteExt;
use tokio::sync::Notify;
use tokio::time::Instant;

use idl_rs::store::atomic::sha256_hex;
use idl_library::library_summary::LibrarySummary;
use idl_library::sync::apply::{install, InstallContext, InstallOutcome};
use idl_library::sync::diff::{plan_sync, SyncAction, SyncClass, SyncItem};
use idl_library::sync::ids::{is_valid_id, IdClass};
use idl_library::sync::manifest::{build_manifest, Manifest, BLOB_KIND_VIDEO};

use crate::error::TransportError;
use crate::wifi_transport::{parse_content_range, range_header};

use super::items::{self, chunks, IMPORTER_VERSION_HEADER, MAX_DOCUMENT_BYTES, SEAM_VERSION_HEADER};
use super::selection::{filter_plan, SyncSelection};
use super::sync_error;
use super::wire::{PairRequest, PairResponse, Peer, PROTOCOL_VERSION};

/// How long a connect to a peer may take.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);

/// How long either side waits while no byte moves. Long enough for a phone to
/// list a large library, or a computer to hash a received video, before it
/// answers.
pub(super) const IDLE_TIMEOUT: Duration = Duration::from_secs(60);

/// Items in a row that may fail before the client checks that the peer is
/// still there.
const DEAD_PEER_FAILURES: u32 = 3;

/// Write buffer for a pulled item's `.part` file, bytes: fewer, larger writes
/// than one per network chunk.
const WRITE_BUFFER_BYTES: usize = 1024 * 1024;

/// Minimum time between byte-progress callbacks while a pull streams.
const PROGRESS_MIN_INTERVAL: Duration = Duration::from_millis(100);

/// What one sync run did. Every count is of items transferred, pull and push
/// together unless said otherwise. Bytes count an item's whole size, also when
/// it resumed from a `.part`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SyncRunResult {
    /// Raw logs and videos.
    pub blobs_transferred: u32,
    /// Workbooks pulled. A pushed one is merged on the peer, which doesn't say.
    pub workbooks_merged: u32,
    /// Conflict cells those merges created.
    pub conflicts: u32,
    /// Sessions with at least one of their files transferred, sorted.
    pub sessions_touched: Vec<String>,
    pub tracks_updated: u32,
    pub profiles_updated: u32,
    /// Bikes, each with its log.
    pub bike_log_updated: u32,
    /// Videos left where they are: this device or the peer doesn't hold video,
    /// or no ride links to them any more. Not failures.
    pub videos_skipped: u32,
    /// Bytes of raw logs and videos.
    pub blob_bytes: u64,
    /// Bytes of `data.parquet`, derived channels and `session.json`.
    pub session_bytes: u64,
    pub workbook_bytes: u64,
    pub track_bytes: u64,
    pub profile_bytes: u64,
    pub bike_log_bytes: u64,
    /// Length of the whole run, ms.
    pub elapsed_ms: u64,
    /// Items that failed, other than the files in `sessions_failed`. The run
    /// went on past each.
    pub failed_items: u32,
    /// Why the last of those failed.
    pub last_failure: Option<String>,
    /// Files of a session that a pull did not deliver, in the order they
    /// failed. A derived channel is not listed: the app recomputes it.
    pub sessions_failed: Vec<FailedSessionFile>,
    /// Why the run ended before its last item, `None` when it didn't. What
    /// moved until then is counted above.
    pub stopped: Option<Stopped>,
}

/// Why a run ended early.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stopped {
    /// The caller cancelled it.
    Cancelled,
    /// The peer went away; the text says how it showed.
    LostContact(String),
}

/// One file of a session that a pull did not deliver.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FailedSessionFile {
    pub session_id: String,
    /// `Blob` (the raw log), `DataParquet` or `SessionJson`.
    pub class: SyncClass,
    /// Why, as the failing step reported it.
    pub reason: String,
    /// The recording's start, ms since the Unix epoch, from the peer's library
    /// summary; `None` when the peer did not give one.
    pub start_utc_ms: Option<i64>,
}

/// The [`FailedSessionFile`]s a failed pull of `item` means: one for a
/// session's file, one per session decoded from it for a raw log, none for
/// anything else.
fn failed_session_files(item: &SyncItem, remote: &Manifest, reason: &str) -> Vec<FailedSessionFile> {
    let ids: Vec<String> = match item.class {
        SyncClass::DataParquet | SyncClass::SessionJson => item.session_id.iter().cloned().collect(),
        SyncClass::Blob => remote
            .sessions
            .iter()
            .filter(|s| s.data_parquet.as_ref().and_then(|d| d.blob_sha256.as_deref()) == Some(item.key.as_str()))
            .map(|s| s.session_id.clone())
            .collect(),
        _ => Vec::new(),
    };
    ids.into_iter().map(|session_id| FailedSessionFile { session_id, class: item.class, reason: reason.to_string(), start_utc_ms: None }).collect()
}

/// Whether this build holds video blobs: phones neither pull nor accept them.
pub fn holds_video() -> bool {
    !cfg!(any(target_os = "android", target_os = "ios"))
}

/// How a push ended when it did not fail.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PushOutcome {
    /// The peer took the bytes (`200`).
    Sent,
    /// The peer doesn't hold video (`409 {"skipped": "video"}`, C4 §6).
    SkippedVideo,
}

/// Removes the pulls of videos from `actions` when this device does not hold
/// video. Returns how many were removed.
fn drop_video_pulls(actions: &mut Vec<SyncAction>, remote: &Manifest, holds_video: bool) -> u32 {
    if holds_video {
        return 0;
    }
    let before = actions.len();
    actions.retain(|a| matches!(a, SyncAction::Push(_)) || !is_video(remote, item_of(a)));
    (before - actions.len()) as u32
}

/// How far a run has got.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub struct SyncProgress {
    /// Items finished in this phase; bytes in `"videos"`.
    pub done: u64,
    /// Items this phase will move, or bytes; `None` during `"manifest"`.
    pub total: Option<u64>,
    /// `"manifest"`, then each of [`PHASES`] in order.
    pub phase: &'static str,
}

/// The phases after `"manifest"`, in order. Videos come last: only once every
/// `session.json` has merged is it known which are still linked.
const PHASES: [&str; 7] = ["blobs", "sessions", "workbooks", "tracks", "profiles", "bike_log", "videos"];

/// `true` when `item` is a blob that `manifest` marks as a linked video.
fn is_video(manifest: &Manifest, item: &SyncItem) -> bool {
    item.class == SyncClass::Blob && manifest.blobs.iter().any(|b| b.sha256 == item.key && b.kind.as_deref() == Some(BLOB_KIND_VIDEO))
}

/// The phase an action runs in. The sending side's manifest says whether a
/// blob is a video.
fn phase_of(action: &SyncAction, remote: &Manifest, local: &Manifest) -> &'static str {
    let item = item_of(action);
    let sender = if matches!(action, SyncAction::Push(_)) { local } else { remote };
    match item.class {
        SyncClass::Blob if is_video(sender, item) => "videos",
        SyncClass::Blob => "blobs",
        SyncClass::DataParquet | SyncClass::Derived | SyncClass::SessionJson => "sessions",
        SyncClass::Workbook => "workbooks",
        SyncClass::Track => "tracks",
        SyncClass::Profile => "profiles",
        SyncClass::Bike => "bike_log",
    }
}

/// The videos a run may move: those a `session.json` here still links to,
/// within the selected sessions if `sessions` names some.
fn linked_videos(data_root: &Path, sessions: Option<&BTreeSet<String>>) -> BTreeSet<String> {
    let live = idl_library::video::live_video_blobs(data_root);
    let Some(ids) = sessions else { return live };
    ids.iter()
        .filter(|id| is_valid_id(id, IdClass::Session))
        .filter_map(|id| idl_rs::store::session_json::read_session_json(&data_root.join("sessions").join(id).join("session.json")).ok())
        .flat_map(|d| d.videos.into_iter().filter(|v| !v.unlinked).map(|v| v.blob_sha256))
        .filter(|sha256| live.contains(sha256))
        .collect()
}

/// The item an action is about.
fn item_of(action: &SyncAction) -> &SyncItem {
    match action {
        SyncAction::Pull(i) | SyncAction::Push(i) | SyncAction::PullForMerge(i) => i,
    }
}

/// Another device's sync server, and the token it knows this one by.
struct Http {
    client: reqwest::Client,
    addr: SocketAddr,
    token: String,
    /// How long to wait while no byte moves.
    idle: Duration,
    /// Set once such a wait ran out: the peer accepts connections and says
    /// nothing, so asking it for the next item would only wait again.
    silent: AtomicBool,
}

impl Http {
    /// Refuses a peer that speaks another protocol version, before any request.
    fn to(peer: &Peer, addr: SocketAddr) -> Result<Self, TransportError> {
        if peer.protocol_version != PROTOCOL_VERSION {
            return Err(sync_error(format!("peer {} speaks protocol {}, this build speaks {PROTOCOL_VERSION}", peer.peer_id, peer.protocol_version)));
        }
        Self::new(addr, peer.token.clone())
    }

    fn new(addr: SocketAddr, token: String) -> Result<Self, TransportError> {
        let client = reqwest::Client::builder().connect_timeout(CONNECT_TIMEOUT).build().map_err(|e| sync_error(format!("starting an HTTP client: {e}")))?;
        Ok(Self { client, addr, token, idle: IDLE_TIMEOUT, silent: AtomicBool::new(false) })
    }

    /// A request for `path` under `/idl1/v1/`.
    fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        self.client.request(method, format!("http://{}/idl1/v1/{path}", self.addr)).bearer_auth(&self.token)
    }

    fn gone_silent(&self, what: &str) -> TransportError {
        self.silent.store(true, Ordering::Relaxed);
        sync_error(format!("{what}: the other device stopped answering (nothing for {} s)", self.idle.as_secs()))
    }

    /// `step`, given up on when it takes longer than the idle time.
    async fn wait<T>(&self, what: &str, step: impl Future<Output = Result<T, reqwest::Error>>) -> Result<T, TransportError> {
        match tokio::time::timeout(self.idle, step).await {
            Ok(done) => done.map_err(|e| sync_error(format!("{what} failed: {e}"))),
            Err(_) => Err(self.gone_silent(what)),
        }
    }

    /// The next piece of a response's body, `None` at its end.
    async fn next_chunk(&self, what: &str, response: &mut reqwest::Response) -> Result<Option<impl AsRef<[u8]>>, TransportError> {
        self.wait(what, response.chunk()).await
    }

    /// Reads a whole body into memory, refusing one over `cap_bytes`.
    async fn bounded_bytes(&self, mut response: reqwest::Response, cap_bytes: u64, what: &str) -> Result<Vec<u8>, TransportError> {
        let too_large = || sync_error(format!("{what}: response is over the {cap_bytes}-byte limit"));
        if response.content_length().is_some_and(|len| len > cap_bytes) {
            return Err(too_large());
        }
        let mut buf: Vec<u8> = Vec::new();
        while let Some(chunk) = self.next_chunk(what, &mut response).await? {
            let chunk = chunk.as_ref();
            if buf.len() as u64 + chunk.len() as u64 > cap_bytes {
                return Err(too_large());
            }
            buf.extend_from_slice(chunk);
        }
        Ok(buf)
    }

    /// `GET path` whose body is one JSON document.
    async fn get_json<T: serde::de::DeserializeOwned>(&self, path: &str) -> Result<T, TransportError> {
        let what = format!("GET /{path}");
        let response = self.wait(&what, self.request(Method::GET, path).send()).await?;
        let status = response.status();
        if path == "library" && status == reqwest::StatusCode::SERVICE_UNAVAILABLE {
            return Err(sync_error("the other device is still indexing its library"));
        }
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(sync_error("the other device no longer knows this one: unpair it here, then pair again"));
        }
        if !status.is_success() {
            return Err(sync_error(format!("{what} returned status {status}")));
        }
        let bytes = self.bounded_bytes(response, MAX_DOCUMENT_BYTES, &what).await?;
        serde_json::from_slice(&bytes).map_err(|e| sync_error(format!("{what} returned malformed JSON: {e}")))
    }

    /// Sends `file` as the body of `request`. The idle time starts again with
    /// every chunk the network takes.
    async fn send_file(&self, what: &str, request: reqwest::RequestBuilder, file: tokio::fs::File) -> Result<reqwest::Response, TransportError> {
        let moved = Arc::new(Mutex::new(Instant::now()));
        let last_moved = || *moved.lock().unwrap_or_else(|e| e.into_inner());
        let body = {
            let moved = moved.clone();
            chunks(file).inspect(move |_| *moved.lock().unwrap_or_else(|e| e.into_inner()) = Instant::now())
        };
        let mut sending = std::pin::pin!(request.body(reqwest::Body::wrap_stream(body)).send());
        loop {
            tokio::select! {
                sent = &mut sending => return sent.map_err(|e| sync_error(format!("{what} failed: {e}"))),
                () = tokio::time::sleep_until(last_moved() + self.idle) => {
                    if last_moved().elapsed() >= self.idle {
                        return Err(self.gone_silent(what));
                    }
                }
            }
        }
    }
}

/// Receives a run's progress. Called on the run's task, so it must not block.
type OnProgress<'a> = &'a (dyn Fn(SyncProgress) + Send + Sync);

/// Runs one sync of `selection` with `peer`: plans it from both manifests,
/// then moves the planned files phase by phase. `cancel` ends it at once,
/// keeping what has moved; so does a peer that stops answering.
///
/// One item's failure is counted and the run goes on. `Err` means nothing
/// moved: another protocol version, no manifest from the peer (a bad token, or
/// unreachable), or an unreadable library here.
pub async fn sync_with_peer(
    data_root: &Path,
    peer: &Peer,
    addr: SocketAddr,
    now_ms: i64,
    selection: &SyncSelection,
    cancel: &Notify,
    on_progress: OnProgress<'_>,
) -> Result<SyncRunResult, TransportError> {
    let started = Instant::now();
    let http = Http::to(peer, addr)?;
    on_progress(SyncProgress { done: 0, total: None, phase: "manifest" });

    // The local walk is file I/O: off the async workers, and overlapping the
    // peer's round trip instead of following it.
    let root = data_root.to_path_buf();
    let local_walk = tokio::task::spawn_blocking(move || build_manifest(&root, now_ms));
    let manifests = async {
        let remote: Manifest = http.get_json("manifest").await?;
        let (local, skipped) = local_walk
            .await
            .map_err(|e| e.to_string())
            .and_then(|walked| walked.map_err(|e| e.to_string()))
            .map_err(|e| sync_error(format!("listing this library: {e}")))?;
        Ok::<_, TransportError>((remote, local, skipped))
    };
    let (remote, local, skipped) = tokio::select! {
        biased;
        () = cancel.notified() => return Ok(SyncRunResult { stopped: Some(Stopped::Cancelled), ..Default::default() }),
        manifests = manifests => manifests?,
    };

    let plan = plan_sync(&local, &remote, &skipped);
    let mut actions = filter_plan(plan, selection, &local, &remote).actions;
    let result = SyncRunResult { videos_skipped: drop_video_pulls(&mut actions, &remote, holds_video()), ..Default::default() };
    let mut run = Run { http, peer_name: &peer.name, data_root, remote, local, on_progress, result, sessions_touched: BTreeSet::new(), without_data: BTreeSet::new(), failed_in_a_row: 0 };
    let stopped = tokio::select! {
        biased;
        () = cancel.notified() => Some(Stopped::Cancelled),
        lost = run.all(&actions, selection) => lost.map(Stopped::LostContact),
    };

    let Run { http, mut result, sessions_touched, .. } = run;
    // Rides are known by their date, which only the peer's catalog holds for
    // one that did not arrive. A peer that will not say costs the date only.
    if !result.sessions_failed.is_empty() && stopped.is_none() {
        if let Ok(summary) = http.get_json::<LibrarySummary>("library").await {
            for failed in &mut result.sessions_failed {
                failed.start_utc_ms = summary.sessions.iter().find(|s| s.session_id == failed.session_id).map(|s| s.timestamp_utc_ms).filter(|ms| *ms > 0);
            }
        }
    }
    result.stopped = stopped;
    result.sessions_touched = sessions_touched.into_iter().collect();
    result.elapsed_ms = started.elapsed().as_millis() as u64;
    Ok(result)
}

/// The peer's session and workbook summary, for browsing what it holds.
pub async fn fetch_library(addr: SocketAddr, peer: &Peer) -> Result<LibrarySummary, TransportError> {
    Http::to(peer, addr)?.get_json("library").await
}

/// The peer's manifest, without planning or moving anything: how a browse
/// compares the peer's files with this device's own.
pub async fn fetch_peer_manifest(addr: SocketAddr, peer: &Peer) -> Result<Manifest, TransportError> {
    Http::to(peer, addr)?.get_json("manifest").await
}

/// `POST /idl1/v1/pair`: redeems `request.code` with the device at `addr`,
/// which must be the one showing that code. The only request with no token.
pub async fn pair_with_peer(addr: SocketAddr, request: &PairRequest) -> Result<PairResponse, TransportError> {
    let http = Http::new(addr, String::new())?;
    let response = http.wait("POST /pair", http.client.post(format!("http://{addr}/idl1/v1/pair")).json(request).send()).await?;
    let status = response.status();
    let bytes = http.bounded_bytes(response, MAX_DOCUMENT_BYTES, "POST /pair").await?;
    if !status.is_success() {
        let why = String::from_utf8_lossy(&bytes);
        return Err(sync_error(if why.is_empty() { format!("POST /pair returned status {status}") } else { why.into_owned() }));
    }
    serde_json::from_slice(&bytes).map_err(|e| sync_error(format!("POST /pair returned malformed JSON: {e}")))
}

/// One run after its plan: what it works with and what it has done.
struct Run<'a> {
    http: Http,
    peer_name: &'a str,
    data_root: &'a Path,
    remote: Manifest,
    local: Manifest,
    on_progress: OnProgress<'a>,
    result: SyncRunResult,
    sessions_touched: BTreeSet<String>,
    /// Sessions whose `data.parquet` failed to move in this run.
    without_data: BTreeSet<String>,
    failed_in_a_row: u32,
}

impl Run<'_> {
    /// Moves every planned item. Returns why it gave up on the peer, if it did.
    async fn all(&mut self, planned: &[SyncAction], selection: &SyncSelection) -> Option<String> {
        for phase in PHASES {
            let mut actions: Vec<&SyncAction> = planned.iter().filter(|a| phase_of(a, &self.remote, &self.local) == phase).collect();
            let videos = phase == "videos";
            if videos && !actions.is_empty() {
                let (root, sessions) = (self.data_root.to_path_buf(), selection.sessions.clone());
                let linked = tokio::task::spawn_blocking(move || linked_videos(&root, sessions.as_ref())).await.unwrap_or_default();
                let before = actions.len();
                actions.retain(|a| linked.contains(&item_of(a).key));
                self.result.videos_skipped += (before - actions.len()) as u32;
            }
            let units = |a: &SyncAction| if videos { item_of(a).size_bytes } else { 1 };
            let total = actions.iter().map(|a| units(a)).sum();
            let on_progress = self.on_progress;
            let report = |done: u64| on_progress(SyncProgress { done: done.min(total), total: Some(total), phase });
            let mut done = 0;
            report(done);
            for action in actions {
                let on_bytes = |n: u64| {
                    if videos {
                        report(done + n);
                    }
                };
                let ok = self.one(action, &on_bytes).await;
                done += units(action);
                report(done);
                if let Some(why) = self.peer_gone(ok).await {
                    return Some(why);
                }
            }
        }
        None
    }

    /// After an item: why the peer is given up on, if it is. Either it kept
    /// silent for the whole idle time, or [`DEAD_PEER_FAILURES`] items in a row
    /// failed and it no longer accepts a connection.
    async fn peer_gone(&mut self, ok: bool) -> Option<String> {
        self.failed_in_a_row = if ok { 0 } else { self.failed_in_a_row + 1 };
        let how = if self.http.silent.load(Ordering::Relaxed) {
            format!("it stopped answering for {} s", self.http.idle.as_secs())
        } else if self.failed_in_a_row >= DEAD_PEER_FAILURES {
            let connect = tokio::net::TcpStream::connect(self.http.addr);
            if matches!(tokio::time::timeout(CONNECT_TIMEOUT, connect).await, Ok(Ok(_))) {
                self.failed_in_a_row = 0;
                return None;
            }
            format!("{} items in a row failed and it no longer accepts connections", self.failed_in_a_row)
        } else {
            return None;
        };
        Some(format!("lost contact with {} ({}): {how}; what arrived is kept, sync again when it is back", self.peer_name, self.http.addr))
    }

    /// Moves one item and counts how it went: `false` when it failed.
    async fn one(&mut self, action: &SyncAction, on_bytes: &(dyn Fn(u64) + Send + Sync)) -> bool {
        let item = item_of(action);
        let push = matches!(action, SyncAction::Push(_));
        if item.class == SyncClass::SessionJson && self.would_be_empty(&item.key, push) {
            return true;
        }
        let outcome = if push {
            match push_item(&self.http, self.data_root, item, &self.local).await {
                Ok(PushOutcome::SkippedVideo) => {
                    self.result.videos_skipped += 1;
                    return true;
                }
                Ok(PushOutcome::Sent) => Ok(None),
                Err(e) => Err(e),
            }
        } else {
            pull_and_install(&self.http, self.peer_name, self.data_root, item, &self.remote, on_bytes).await.map(Some)
        };
        match outcome {
            Ok(installed) => {
                self.tally(item, installed);
                true
            }
            Err(e) => {
                eprintln!("sync: {:?} {} failed: {e}", item.class, item.key);
                if item.class == SyncClass::DataParquet {
                    self.without_data.insert(item.key.clone());
                }
                let files = if push { Vec::new() } else { failed_session_files(item, &self.remote, &e.message) };
                if files.is_empty() {
                    self.result.failed_items += 1;
                    self.result.last_failure = Some(e.message.clone());
                }
                self.result.sessions_failed.extend(files);
                false
            }
        }
    }

    /// Whether sending `session`'s notes now would leave a session with nothing
    /// to show: its data just failed to move, and, on a pull, no raw log
    /// arrived to decode it from. The next run moves both.
    fn would_be_empty(&self, session: &str, push: bool) -> bool {
        let raw_log_here = || {
            let entry = self.remote.sessions.iter().find(|s| s.session_id == session);
            let sha256 = entry.and_then(|s| s.data_parquet.as_ref()).and_then(|d| d.blob_sha256.as_deref());
            sha256.is_some_and(|sha256| idl_library::blob::blob_path(self.data_root, sha256).is_file())
        };
        self.without_data.contains(session) && (push || !raw_log_here())
    }

    /// Counts one item that moved; `installed` is what a pull of it did here.
    fn tally(&mut self, item: &SyncItem, installed: Option<InstallOutcome>) {
        let result = &mut self.result;
        let bytes = item.size_bytes;
        match item.class {
            SyncClass::Blob => {
                result.blobs_transferred += 1;
                result.blob_bytes += bytes;
            }
            SyncClass::DataParquet | SyncClass::Derived | SyncClass::SessionJson => {
                result.session_bytes += bytes;
                self.sessions_touched.extend(item.session_id.clone());
            }
            SyncClass::Workbook => {
                result.workbook_bytes += bytes;
                result.workbooks_merged += u32::from(installed.is_some());
                if let Some(InstallOutcome::Merged { conflicts }) = installed {
                    result.conflicts += conflicts;
                }
            }
            SyncClass::Track => {
                result.tracks_updated += 1;
                result.track_bytes += bytes;
            }
            SyncClass::Profile => {
                result.profiles_updated += 1;
                result.profile_bytes += bytes;
            }
            SyncClass::Bike => {
                result.bike_log_updated += 1;
                result.bike_log_bytes += bytes;
            }
        }
    }
}

/// Where `item` is downloaded to. The same item always gets the same file, so
/// an interrupted pull is resumed; the name is a hash, so nothing the peer sent
/// reaches the path.
fn tmp_part_path(data_root: &Path, item: &SyncItem) -> PathBuf {
    let identity = format!("{:?}:{}:{}", item.class, item.session_id.as_deref().unwrap_or(""), item.key);
    let digest = sha256_hex(identity.as_bytes());
    data_root.join("tmp").join(format!("{digest}.part"))
}

/// Streams `item` from the peer into its `tmp/<digest>.part`, whose path it
/// returns once complete, resuming from whatever is already there. `on_bytes`
/// is told the file's length, bytes, at most every 100 ms and once at the end.
///
/// A broken stream leaves the `.part` as a valid prefix to resume from. It is
/// deleted when it can never be resumed: the peer's file is now shorter
/// (`416`), it answered from another offset, or the body passed `cap` bytes.
async fn download_to_part(http: &Http, data_root: &Path, item: &SyncItem, cap: u64, on_bytes: &(dyn Fn(u64) + Send + Sync)) -> Result<PathBuf, TransportError> {
    let url = items::url_path(item);
    let tmp_path = tmp_part_path(data_root, item);
    let tmp_dir = data_root.join("tmp");
    tokio::fs::create_dir_all(&tmp_dir).await.map_err(|e| sync_error(format!("creating {}: {e}", tmp_dir.display())))?;

    let existing_len = tokio::fs::metadata(&tmp_path).await.map(|m| m.len()).unwrap_or(0);

    let mut request = http.request(Method::GET, &url);
    if existing_len > 0 {
        request = request.header(reqwest::header::RANGE, range_header(existing_len));
    }
    let what = format!("GET {url}");
    let mut response = http.wait(&what, request.send()).await?;
    let status = response.status();

    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        let _ = tokio::fs::remove_file(&tmp_path).await;
        return Err(sync_error(format!("GET {url} returned 416 (peer's content no longer covers the local partial); discarded the stale .part")));
    }
    if !status.is_success() {
        return Err(sync_error(format!("GET {url} returned status {status}")));
    }

    if let Some(body_len) = response.content_length() {
        if existing_len.saturating_add(body_len) > cap {
            return Err(sync_error(format!(
                "GET {url}: response would assemble to {} bytes, exceeding the {cap}-byte cap for {:?}",
                existing_len.saturating_add(body_len),
                item.class
            )));
        }
    }

    let append = if status == reqwest::StatusCode::PARTIAL_CONTENT {
        let content_range = response
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| sync_error(format!("GET {url}: 206 response is missing a Content-Range header")))?
            .to_string();
        let (start_byte, _end_byte, _total_bytes) =
            parse_content_range(&content_range).ok_or_else(|| sync_error(format!("GET {url}: malformed Content-Range header: {content_range}")))?;
        if start_byte != existing_len {
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(sync_error(format!(
                "GET {url}: peer resumed at byte {start_byte}, but {existing_len} was requested; discarded the stale .part"
            )));
        }
        true
    } else {
        false
    };

    let mut open_options = tokio::fs::OpenOptions::new();
    open_options.write(true).create(true);
    if append {
        open_options.append(true);
    } else {
        open_options.truncate(true);
    }
    let file = open_options.open(&tmp_path).await.map_err(|e| sync_error(format!("opening {}: {e}", tmp_path.display())))?;
    let mut file = tokio::io::BufWriter::with_capacity(WRITE_BUFFER_BYTES, file);

    let mut total = existing_len;
    let mut last_report: Option<Instant> = None;
    loop {
        let chunk = match http.next_chunk(&what, &mut response).await {
            Ok(Some(chunk)) => chunk,
            Ok(None) => break,
            Err(e) => {
                // Keep what arrived: the .part stays a valid prefix to resume from.
                let _ = file.flush().await;
                return Err(e);
            }
        };
        let chunk = chunk.as_ref();
        total += chunk.len() as u64;
        if total > cap {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(sync_error(format!("GET {url}: response exceeded the {cap}-byte cap for {:?} mid-stream; discarded the .part", item.class)));
        }
        file.write_all(chunk).await.map_err(|e| sync_error(format!("writing {}: {e}", tmp_path.display())))?;
        if last_report.is_none_or(|t| t.elapsed() >= PROGRESS_MIN_INTERVAL) {
            on_bytes(total);
            last_report = Some(Instant::now());
        }
    }
    file.flush().await.map_err(|e| sync_error(format!("flushing {}: {e}", tmp_path.display())))?;
    drop(file);
    on_bytes(total);

    Ok(tmp_path)
}

/// The `(importer_version, seam_correction_version)` of a session's
/// `data.parquet`, per the manifest of the side that holds it.
fn data_parquet_versions(manifest: &Manifest, session_id: &str) -> Option<(String, String)> {
    let entry = manifest.sessions.iter().find(|s| s.session_id == session_id)?.data_parquet.as_ref()?;
    Some((entry.importer_version.clone(), entry.seam_correction_version.clone()))
}

/// What `install` needs to know about `item` beyond its identity, from the
/// manifest the pull was planned with.
fn build_install_context(item: &SyncItem, remote: &Manifest) -> Result<InstallContext, TransportError> {
    let missing = || sync_error(format!("remote manifest has no entry for {:?} {}", item.class, item.key));
    let mut ctx = InstallContext::default();
    match item.class {
        SyncClass::DataParquet => ctx.claimed_data_parquet_versions = Some(data_parquet_versions(remote, &item.key).ok_or_else(missing)?),
        SyncClass::SessionJson => {
            let entry = remote.sessions.iter().find(|s| s.session_id == item.key).and_then(|s| s.session_json.as_ref());
            ctx.peer_session_json_updated_at_ms = Some(entry.ok_or_else(missing)?.updated_at_ms);
        }
        SyncClass::Workbook => {
            let entry = remote.workbooks.iter().find(|w| w.workbook_id == item.key);
            ctx.peer_workbook_file_name = Some(entry.ok_or_else(missing)?.file_name.clone());
        }
        SyncClass::Blob | SyncClass::Derived | SyncClass::Track | SyncClass::Profile | SyncClass::Bike => {}
    }
    Ok(ctx)
}

/// Downloads `item` and installs it. The `.part` survives only an unfinished
/// download: once complete it is installed or it is wrong, and a wrong one
/// must not be resumed.
async fn pull_and_install(
    http: &Http,
    peer_name: &str,
    data_root: &Path,
    item: &SyncItem,
    remote_manifest: &Manifest,
    on_bytes: &(dyn Fn(u64) + Send + Sync),
) -> Result<InstallOutcome, TransportError> {
    if !items::is_well_formed(item) {
        return Err(sync_error(format!("{:?} item has malformed ids: session_id={:?} key={}", item.class, item.session_id, item.key)));
    }
    let ctx = build_install_context(item, remote_manifest)?;
    let cap = if is_video(remote_manifest, item) { u64::MAX } else { items::max_bytes(item.class) };
    let part = download_to_part(http, data_root, item, cap, on_bytes).await?;
    let (root, name, received) = (data_root.to_path_buf(), peer_name.to_string(), item.clone());
    tokio::task::spawn_blocking(move || {
        let installed = install(&root, &received, &part, &name, &ctx);
        let _ = std::fs::remove_file(&part);
        installed
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r.map_err(|e| e.to_string()))
    .map_err(|e| sync_error(format!("install {:?} {}: {e}", item.class, item.key)))
}

/// `PUT`s this device's copy of `item`, streamed from disk. A `200` is success
/// whether or not the peer needed the bytes; a refusal carries its reason.
async fn push_item(http: &Http, data_root: &Path, item: &SyncItem, local_manifest: &Manifest) -> Result<PushOutcome, TransportError> {
    let what = format!("PUT /{}", items::url_path(item));
    let (root, wanted) = (data_root.to_path_buf(), item.clone());
    let path = tokio::task::spawn_blocking(move || items::local_path(&root, &wanted)).await.ok().flatten();
    let path = path.ok_or_else(|| sync_error(format!("{what}: this device has no such file")))?;
    let unreadable = |e: std::io::Error| sync_error(format!("{what}: reading {}: {e}", path.display()));
    let file = tokio::fs::File::open(&path).await.map_err(unreadable)?;
    let len = file.metadata().await.map_err(unreadable)?.len();

    let mut request = http.request(Method::PUT, &items::url_path(item)).header(reqwest::header::CONTENT_LENGTH, len);
    if item.class == SyncClass::DataParquet {
        if let Some((importer, seam)) = data_parquet_versions(local_manifest, &item.key) {
            request = request.header(IMPORTER_VERSION_HEADER, importer).header(SEAM_VERSION_HEADER, seam);
        }
    }
    let response = http.send_file(&what, request, file).await?;
    let status = response.status();
    if status.is_success() {
        return Ok(PushOutcome::Sent);
    }
    let body = http.bounded_bytes(response, MAX_DOCUMENT_BYTES, &what).await.unwrap_or_default();
    if status == reqwest::StatusCode::CONFLICT && item.class == SyncClass::Blob && is_skipped_video_body(&body) {
        return Ok(PushOutcome::SkippedVideo);
    }
    Err(sync_error(format!("{what} returned status {status}: {}", String::from_utf8_lossy(&body))))
}

/// `true` for C4 §6's `{"skipped": "video"}` answer body.
fn is_skipped_video_body(body: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(body).is_ok_and(|v| v.get("skipped").and_then(|s| s.as_str()) == Some(BLOB_KIND_VIDEO))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::TransportErrorKind;
    use idl_library::blob::blob_path;
    use crate::sync::pairing::PairingState;
    use crate::sync::server::{SyncServer, SyncServerConfig};
    use idl_rs::store::atomic::sha256_hex as digest;
    use std::net::Ipv4Addr;
    use std::sync::{Arc, Mutex};

    fn temp_data_root() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("idl1-transport-client-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    async fn start_test_server(data_root: PathBuf, token: &str) -> SyncServer {
        let peers = Arc::new(Mutex::new(vec![Peer { peer_id: "server-side".to_string(), name: "Server".to_string(), token: token.to_string(), protocol_version: PROTOCOL_VERSION, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off, addrs: Vec::new() }]));
        let pairing = Arc::new(Mutex::new(PairingState::default()));
        let config =
            SyncServerConfig { data_root, port: 0, bind_addr: Ipv4Addr::LOCALHOST.into(), peer_id: "server-peer".to_string(), name: "Server".to_string(), on_event: Arc::new(|_| {}) };
        SyncServer::start(config, pairing, peers).await.unwrap()
    }

    fn test_peer(token: &str) -> Peer {
        Peer { peer_id: "server-peer".to_string(), name: "Server".to_string(), token: token.to_string(), protocol_version: PROTOCOL_VERSION, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off, addrs: Vec::new() }
    }

    fn no_progress(_p: SyncProgress) {}

    fn manifest_with_blobs(blobs: Vec<idl_library::sync::manifest::BlobEntry>) -> Manifest {
        Manifest { schema_version: 1, generated_at_ms: 0, blobs, sessions: Vec::new(), workbooks: Vec::new(), tracks: Vec::new(), profiles: Vec::new(), bikes: Vec::new() }
    }

    fn blob_pull(sha: &str) -> SyncAction {
        SyncAction::Pull(SyncItem { class: SyncClass::Blob, key: sha.to_string(), session_id: None, size_bytes: 1 })
    }

    #[test]
    fn drop_video_pulls_a_device_without_video_drops_only_video_blob_pulls() {
        // Arrange
        use idl_library::sync::manifest::BlobEntry;
        let video = "a".repeat(64);
        let log = "b".repeat(64);
        let remote = manifest_with_blobs(vec![
            BlobEntry { sha256: video.clone(), size_bytes: 1, kind: Some(BLOB_KIND_VIDEO.to_string()) },
            BlobEntry { sha256: log.clone(), size_bytes: 1, kind: None },
        ]);
        let push = SyncAction::Push(SyncItem { class: SyncClass::Blob, key: "c".repeat(64), session_id: None, size_bytes: 1 });
        let mut on_phone = vec![blob_pull(&video), blob_pull(&log), push.clone()];
        let mut on_desktop = on_phone.clone();

        // Act
        let dropped_phone = drop_video_pulls(&mut on_phone, &remote, false);
        let dropped_desktop = drop_video_pulls(&mut on_desktop, &remote, true);

        // Assert
        assert_eq!(dropped_phone, 1);
        assert_eq!(on_phone, vec![blob_pull(&log), push]);
        assert_eq!(dropped_desktop, 0);
        assert_eq!(on_desktop.len(), 3);
    }

    #[test]
    fn is_skipped_video_body_recognises_only_the_c4_answer() {
        // Act + Assert
        assert!(is_skipped_video_body(br#"{"skipped":"video"}"#));
        assert!(!is_skipped_video_body(br#"{"skipped":"log"}"#));
        assert!(!is_skipped_video_body(b"conflict"));
    }

    /// Spawns a one-shot raw HTTP/1.1 server that writes `raw_response`
    /// verbatim to the first connection it accepts, then closes it: the
    /// cap-refusal tests need a peer that *advertises* an over-cap body (or
    /// streams past a small cap with no honest `Content-Length`) without this
    /// test process itself ever allocating a large buffer, so they cannot use
    /// `start_test_server`'s real `serve_file` (which reads the whole file off
    /// disk and reports its true length). Returns the bound address; the
    /// caller is responsible for awaiting the client call that connects to it
    /// before the function returns (nothing joins the spawned task — it is a
    /// `tokio::test`, single connection, and the process tears down the socket
    /// at test end).
    async fn spawn_raw_response_server(raw_response: Vec<u8>) -> SocketAddr {
        let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            if let Ok((mut socket, _)) = listener.accept().await {
                // Drain the request headers before responding — otherwise
                // this end can close the socket while the client is still
                // writing its request, which some stacks turn into an RST
                // instead of a graceful close, failing the client's send
                // before it ever reads a response.
                use tokio::io::AsyncReadExt;
                let mut buf = vec![0u8; 4096];
                let mut seen = Vec::new();
                loop {
                    match socket.read(&mut buf).await {
                        Ok(0) => break,
                        Ok(n) => {
                            seen.extend_from_slice(&buf[..n]);
                            if seen.windows(4).any(|w| w == b"\r\n\r\n") {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
                let _ = socket.write_all(&raw_response).await;
                let _ = socket.shutdown().await;
            }
        });
        addr
    }

    /// Milliseconds since the Unix epoch — this test module's own copy of
    /// the same clock read `server.rs`'s tests keep locally, needed because
    /// `handle_pair` redeems against real wall-clock time, so a minted
    /// offer must be comparable to it.
    fn test_now_ms() -> i64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
    }

    #[tokio::test]
    async fn pair_with_peer_a_correct_code_returns_the_offering_peers_identity_and_a_token() {
        // Arrange
        let data_root = temp_data_root();
        let pairing = Arc::new(Mutex::new(PairingState::default()));
        let offer = pairing.lock().unwrap().offer(test_now_ms());
        let peers = Arc::new(Mutex::new(Vec::new()));
        let config = SyncServerConfig {
            data_root: data_root.clone(),
            port: 0,
            bind_addr: Ipv4Addr::LOCALHOST.into(),
            peer_id: "offering-peer".to_string(),
            name: "Pit Laptop".to_string(),
            on_event: Arc::new(|_| {}),
        };
        let server = SyncServer::start(config, pairing, peers).await.unwrap();
        let addr = server.local_addr();
        let request = PairRequest { code: offer.code, peer_id: "requesting-peer".to_string(), name: "Pit Tablet".to_string(), protocol_version: PROTOCOL_VERSION };

        // Act
        let response = pair_with_peer(addr, &request).await;

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);

        // Assert
        let response = response.unwrap();
        assert_eq!(response.peer_id, "offering-peer");
        assert_eq!(response.name, "Pit Laptop");
        assert_eq!(response.protocol_version, PROTOCOL_VERSION);
        assert!(!response.token.is_empty());
    }

    #[tokio::test]
    async fn pair_with_peer_a_wrong_code_is_a_sync_error_no_token_returned() {
        // Arrange
        let data_root = temp_data_root();
        let pairing = Arc::new(Mutex::new(PairingState::default()));
        let offer = pairing.lock().unwrap().offer(test_now_ms());
        let wrong_code = if offer.code == "000000" { "111111".to_string() } else { "000000".to_string() };
        let peers = Arc::new(Mutex::new(Vec::new()));
        let config = SyncServerConfig {
            data_root: data_root.clone(),
            port: 0,
            bind_addr: Ipv4Addr::LOCALHOST.into(),
            peer_id: "offering-peer".to_string(),
            name: "Pit Laptop".to_string(),
            on_event: Arc::new(|_| {}),
        };
        let server = SyncServer::start(config, pairing, peers).await.unwrap();
        let addr = server.local_addr();
        let request = PairRequest { code: wrong_code, peer_id: "requesting-peer".to_string(), name: "Pit Tablet".to_string(), protocol_version: PROTOCOL_VERSION };

        // Act
        let result = pair_with_peer(addr, &request).await;

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);

        // Assert
        assert_eq!(result.unwrap_err().kind, TransportErrorKind::Sync);
    }

    #[test]
    fn would_be_empty_only_a_session_whose_data_failed_with_no_raw_log_here_to_decode() {
        // Arrange
        let (peer, http) = (test_peer("t"), Http::new("127.0.0.1:9".parse().unwrap(), String::new()).unwrap());
        let root = PathBuf::new();
        let mut run = Run {
            http,
            peer_name: &peer.name,
            data_root: &root,
            remote: manifest_with_blobs(Vec::new()),
            local: manifest_with_blobs(Vec::new()),
            on_progress: &no_progress,
            result: SyncRunResult::default(),
            sessions_touched: BTreeSet::new(),
            without_data: BTreeSet::new(),
            failed_in_a_row: 0,
        };
        run.without_data.insert("lost".to_string());

        // Act
        let empty = [("lost", false), ("lost", true), ("arrived", false)].map(|(id, push)| run.would_be_empty(id, push));

        // Assert
        assert_eq!(empty, [true, true, false]);
    }

    #[test]
    fn tally_two_files_of_one_session_names_it_once() {
        // Arrange
        let (peer, http) = (test_peer("t"), Http::new("127.0.0.1:9".parse().unwrap(), String::new()).unwrap());
        let root = PathBuf::new();
        let mut run = Run {
            http,
            peer_name: &peer.name,
            data_root: &root,
            remote: manifest_with_blobs(Vec::new()),
            local: manifest_with_blobs(Vec::new()),
            on_progress: &no_progress,
            result: SyncRunResult::default(),
            sessions_touched: BTreeSet::new(),
            without_data: BTreeSet::new(),
            failed_in_a_row: 0,
        };
        let item = |class| SyncItem { class, key: "session-a".to_string(), session_id: Some("session-a".to_string()), size_bytes: 10 };

        // Act
        run.tally(&item(SyncClass::DataParquet), Some(InstallOutcome::Installed));
        run.tally(&item(SyncClass::SessionJson), None);

        // Assert
        assert_eq!(run.sessions_touched, BTreeSet::from(["session-a".to_string()]));
        assert_eq!(run.result.session_bytes, 20);
    }

    /// Accepts connections and never says a word, like a suspended phone.
    async fn silent_peer() -> SocketAddr {
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let mut held = Vec::new();
            while let Ok((stream, _)) = listener.accept().await {
                held.push(stream);
            }
        });
        addr
    }

    #[tokio::test]
    async fn get_json_a_peer_that_accepts_and_stays_silent_is_given_up_on() {
        // Arrange
        let mut http = Http::new(silent_peer().await, "t".to_string()).unwrap();
        http.idle = Duration::from_millis(200);

        // Act
        let err = http.get_json::<Manifest>("manifest").await.unwrap_err();

        // Assert
        assert!(err.message.contains("stopped answering"), "{}", err.message);
        assert!(http.silent.load(Ordering::Relaxed));
    }

    #[tokio::test]
    async fn send_file_a_peer_that_stops_reading_is_given_up_on_and_a_slow_one_is_not() {
        // Arrange — 24 MiB, more than the socket buffers hold. The slow peer
        // takes several idle times to read it all.
        use tokio::io::AsyncReadExt;
        const LEN: usize = 24 * 1024 * 1024;
        let root = temp_data_root();
        let path = root.join("body");
        std::fs::write(&path, vec![0u8; LEN]).unwrap();
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let slow = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 1024 * 1024];
            let mut read = 0;
            while read < LEN {
                read += stream.read(&mut buf).await.unwrap();
                tokio::time::sleep(Duration::from_millis(60)).await;
            }
            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n").await.unwrap();
        });
        let send_to = |addr| {
            let path = path.clone();
            async move {
                let mut http = Http::new(addr, "t".to_string()).unwrap();
                http.idle = Duration::from_millis(700);
                let request = http.request(Method::PUT, "blob/x").header(reqwest::header::CONTENT_LENGTH, LEN);
                http.send_file("PUT /blob/x", request, tokio::fs::File::open(path).await.unwrap()).await
            }
        };

        // Act
        let started = Instant::now();
        let taken = send_to(slow).await;
        let took = started.elapsed();
        let stuck = send_to(silent_peer().await).await;

        // Assert
        assert_eq!(taken.unwrap().status(), reqwest::StatusCode::OK);
        assert!(took > Duration::from_millis(700), "the slow peer was not slow: {took:?}");
        assert!(stuck.unwrap_err().message.contains("stopped answering"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn sync_with_peer_cancelled_while_the_peer_is_silent_ends_at_once() {
        // Arrange
        let root = temp_data_root();
        let (peer, addr, cancel) = (test_peer("t"), silent_peer().await, Notify::new());

        // Act
        let selection = SyncSelection::everything();
        let run = sync_with_peer(&root, &peer, addr, 1000, &selection, &cancel, &no_progress);
        let (result, ()) = tokio::join!(run, async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            cancel.notify_one();
        });

        // Assert
        assert_eq!(result.unwrap().stopped, Some(Stopped::Cancelled));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn sync_with_peer_cancelled_after_one_item_keeps_it_and_says_so() {
        // Arrange
        let (local_root, server_root) = (temp_data_root(), temp_data_root());
        for content in [b"one", b"two"] {
            idl_library::blob::write_blob(&server_root, content).unwrap();
        }
        let server = start_test_server(server_root.clone(), "tok").await;
        let cancel = Notify::new();
        let cancel_after_one = |p: SyncProgress| {
            if p.phase == "blobs" && p.done == 1 {
                cancel.notify_one();
            }
        };

        // Act
        let result = sync_with_peer(&local_root, &test_peer("tok"), server.local_addr(), 1000, &SyncSelection::everything(), &cancel, &cancel_after_one).await.unwrap();

        // Assert
        assert_eq!(result.stopped, Some(Stopped::Cancelled));
        assert_eq!(result.blobs_transferred, 1);
        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&server_root);
    }

    #[tokio::test]
    async fn sync_with_peer_direction_push_a_blob_only_on_the_peer_is_not_pulled() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content = b"peer-only blob bytes";
        let sha = digest(content);
        let path = blob_path(&remote_root, &sha);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok-d";
        let server = start_test_server(remote_root.clone(), token).await;
        let peer = test_peer(token);
        let selection = SyncSelection { direction: super::super::selection::SyncDirection::Push, ..SyncSelection::everything() };

        // Act
        let result = sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &selection, &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(result.blobs_transferred, 0);
        assert_eq!(result.blob_bytes, 0);
        assert!(!blob_path(&local_root, &sha).is_file());

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_a_blob_only_on_the_peer_pulled_verified_counted() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content = b"peer-only blob bytes";
        let sha = digest(content);
        let path = blob_path(&remote_root, &sha);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok-1";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);

        // Act
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(result.blobs_transferred, 1);
        assert_eq!(result.blob_bytes, content.len() as u64);
        assert_eq!(std::fs::read(blob_path(&local_root, &sha)).unwrap(), content);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_the_peer_vanishes_mid_run_stops_early_keeping_what_arrived() {
        // Arrange — ten blobs on the peer; the server shuts down once the first one has arrived.
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        for i in 0..10u8 {
            let content = vec![i; 64];
            let path = blob_path(&remote_root, &digest(&content));
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, content).unwrap();
        }
        let token = "tok-vanish";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);
        let first = Arc::new(tokio::sync::Notify::new());
        let notify = first.clone();
        let down = tokio::spawn(async move {
            notify.notified().await;
            server.shutdown().await;
        });
        let on_progress = move |p: SyncProgress| {
            if p.done >= 1 && p.total.is_some() {
                first.notify_one();
            }
        };

        // Act
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &on_progress).await.unwrap();

        // Assert
        down.await.unwrap();
        assert!(matches!(&result.stopped, Some(Stopped::LostContact(why)) if why.contains("lost contact")), "{:?}", result.stopped);
        assert!(result.blobs_transferred >= 1 && result.blobs_transferred < 10, "{}", result.blobs_transferred);
        assert_eq!(result.failed_items, DEAD_PEER_FAILURES);
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    /// Writes `content` as a blob under `root` and a session whose
    /// `session.json` links it as a video, live or tombstoned.
    fn write_linked_video(root: &Path, content: &[u8], unlinked: bool, updated_at_ms: i64) -> String {
        use idl_rs::store::session_json::{empty_session_json, write_session_json};
        let sha = idl_library::blob::write_blob(root, content).unwrap();
        let session_id = "00112233445566778899aabbccddeeff";
        let mut doc = empty_session_json(session_id);
        doc.videos.push(idl_rs::video::VideoLink {
            blob_sha256: sha.clone(),
            size_bytes: content.len() as u64,
            file_name: "GX010001.MP4".to_string(),
            video_codec: "h264".to_string(),
            width_px: 1920,
            height_px: 1080,
            fps: 30.0,
            duration_s: 1.0,
            offset_s: 0.0,
            sync_method: idl_rs::video::SyncMethod::Manual,
            unlinked,
            updated_at_ms,
        });
        write_session_json(root, session_id, &doc, None).unwrap();
        sha
    }

    /// Writes a second session `session_id` linking its own video `content`.
    fn write_linked_video_in(root: &Path, session_id: &str, content: &[u8]) -> String {
        use idl_rs::store::session_json::{empty_session_json, write_session_json};
        let sha = idl_library::blob::write_blob(root, content).unwrap();
        let mut doc = empty_session_json(session_id);
        doc.videos.push(idl_rs::video::VideoLink {
            blob_sha256: sha.clone(),
            size_bytes: content.len() as u64,
            file_name: "GX010002.MP4".to_string(),
            video_codec: "h264".to_string(),
            width_px: 1920,
            height_px: 1080,
            fps: 30.0,
            duration_s: 1.0,
            offset_s: 0.0,
            sync_method: idl_rs::video::SyncMethod::Manual,
            unlinked: false,
            updated_at_ms: 10,
        });
        write_session_json(root, session_id, &doc, None).unwrap();
        sha
    }

    #[tokio::test]
    async fn sync_with_peer_a_session_selection_pulls_only_the_selected_sessions_video() {
        // Arrange — the peer has two sessions, each linking its own video.
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let selected_sha = write_linked_video(&remote_root, b"selected video", false, 10);
        let other_sha = write_linked_video_in(&remote_root, "ffeeddccbbaa99887766554433221100", b"unselected video");
        let token = "tok-sel";
        let server = start_test_server(remote_root.clone(), token).await;
        let peer = test_peer(token);
        let selection = SyncSelection { sessions: Some(["00112233445566778899aabbccddeeff".to_string()].into()), ..SyncSelection::everything() };

        // Act
        let result = sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &selection, &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert!(blob_path(&local_root, &selected_sha).is_file());
        assert!(!blob_path(&local_root, &other_sha).is_file());
        assert_eq!(result.blobs_transferred, 1);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_a_session_selection_pushes_only_the_selected_sessions_video() {
        // Arrange — this device has two sessions with videos; the peer is empty.
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let selected_sha = write_linked_video(&local_root, b"selected video", false, 10);
        let other_sha = write_linked_video_in(&local_root, "ffeeddccbbaa99887766554433221100", b"unselected video");
        let token = "tok-selp";
        let server = start_test_server(remote_root.clone(), token).await;
        let peer = test_peer(token);
        let selection = SyncSelection { sessions: Some(["00112233445566778899aabbccddeeff".to_string()].into()), ..SyncSelection::everything() };

        // Act
        sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &selection, &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert!(blob_path(&remote_root, &selected_sha).is_file());
        assert!(!blob_path(&remote_root, &other_sha).is_file());
        assert!(!remote_root.join("sessions").join("ffeeddccbbaa99887766554433221100").exists());

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_a_linked_video_on_the_peer_is_pulled_in_the_videos_phase_after_sessions() {
        // Arrange — over 1 MiB, so the pull streams in several chunks.
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content: Vec<u8> = (0..(1024 * 1024 + 7)).map(|i| (i % 249) as u8).collect();
        let sha = write_linked_video(&remote_root, &content, false, 10);
        let token = "tok-v";
        let server = start_test_server(remote_root.clone(), token).await;
        let peer = test_peer(token);
        let seen: Arc<Mutex<Vec<SyncProgress>>> = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&seen);
        let on_progress = move |p: SyncProgress| sink.lock().unwrap().push(p);

        // Act
        let result = sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &SyncSelection::everything(), &Notify::new(), &on_progress).await.unwrap();

        // Assert
        assert_eq!(result.blobs_transferred, 1, "a video counts as a blob transfer");
        assert_eq!(std::fs::read(blob_path(&local_root, &sha)).unwrap(), content);
        let seen = seen.lock().unwrap();
        let videos: Vec<&SyncProgress> = seen.iter().filter(|p| p.phase == "videos").collect();
        assert_eq!(videos.first().unwrap().total, Some(content.len() as u64), "bytes, not items");
        assert_eq!(videos.last().unwrap().done, content.len() as u64);
        let last_session = seen.iter().rposition(|p| p.phase == "sessions").unwrap();
        let first_video = seen.iter().position(|p| p.phase == "videos").unwrap();
        assert!(last_session < first_video, "videos come after sessions");

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_a_video_only_tombstones_reference_is_not_pulled() {
        // Arrange — the peer unlinked it but kept the file.
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let sha = write_linked_video(&remote_root, b"an unlinked video", true, 10);
        let token = "tok-t";
        let server = start_test_server(remote_root.clone(), token).await;
        let peer = test_peer(token);

        // Act
        let result = sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(result.blobs_transferred, 0);
        assert_eq!(result.videos_skipped, 1);
        assert!(!blob_path(&local_root, &sha).is_file());
        assert!(local_root.join("sessions").join("00112233445566778899aabbccddeeff").join("session.json").is_file(), "the tombstone itself syncs");

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_a_linked_video_here_is_pushed_streamed() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content: Vec<u8> = (0..(600 * 1024)).map(|i| (i % 247) as u8).collect();
        let sha = write_linked_video(&local_root, &content, false, 10);
        let token = "tok-p";
        let server = start_test_server(remote_root.clone(), token).await;
        let peer = test_peer(token);

        // Act
        let result = sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(result.blobs_transferred, 1);
        assert_eq!(std::fs::read(blob_path(&remote_root, &sha)).unwrap(), content);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_a_blob_only_locally_pushed() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content = b"local-only blob bytes";
        let sha = digest(content);
        let path = blob_path(&local_root, &sha);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok-1";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);

        // Act
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(result.blobs_transferred, 1);
        assert_eq!(std::fs::read(blob_path(&remote_root, &sha)).unwrap(), content);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_run_twice_the_second_run_transfers_nothing() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content = b"blob bytes";
        let sha = digest(content);
        let path = blob_path(&remote_root, &sha);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok-1";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);

        // Act
        let first = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();
        let second = sync_with_peer(&local_root, &peer, addr, 2000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(first.blobs_transferred, 1);
        assert_eq!(SyncRunResult { elapsed_ms: 0, ..second }, SyncRunResult::default());

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_a_partial_part_file_present_resumed_and_the_final_bytes_match_the_whole_file() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content = b"0123456789abcdefghijklmnopqrstuvwxyz";
        let sha = digest(content);
        let path = blob_path(&remote_root, &sha);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok-1";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);

        // Pre-seed the deterministic `.part` file with the true prefix of
        // the blob's bytes, exactly as an interrupted previous pull would
        // have left it.
        let item = SyncItem { class: SyncClass::Blob, key: sha.clone(), session_id: None, size_bytes: content.len() as u64 };
        let part_path = tmp_part_path(&local_root, &item);
        std::fs::create_dir_all(part_path.parent().unwrap()).unwrap();
        std::fs::write(&part_path, &content[..10]).unwrap();

        // Act
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(result.blobs_transferred, 1);
        assert_eq!(std::fs::read(blob_path(&local_root, &sha)).unwrap(), content);
        assert!(!part_path.exists());

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_a_workbook_differing_merged_by_core_workbooks_merged_1() {
        // Arrange
        const WB_ID: &str = "9f3c1e2d-4b6a-4f1c-9c3d-2a7e8f9b0c1d";
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let wb = |body: &str| format!("---\nid: {WB_ID}\nname: Test\n---\n{body}");
        let local_src = wb("```math id=aaaaaaaa\nx = 1\n```\n");
        let peer_src = wb("```math id=aaaaaaaa\nx = 2\n```\n");
        let local_wb_dir = local_root.join("workbooks");
        std::fs::create_dir_all(&local_wb_dir).unwrap();
        std::fs::write(local_wb_dir.join("fork-tuning.idl1wb"), &local_src).unwrap();
        let remote_wb_dir = remote_root.join("workbooks");
        std::fs::create_dir_all(&remote_wb_dir).unwrap();
        std::fs::write(remote_wb_dir.join("fork-tuning.idl1wb"), &peer_src).unwrap();
        let token = "tok-1";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);

        // Act
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(result.workbooks_merged, 1);
        let written = std::fs::read_to_string(local_wb_dir.join("fork-tuning.idl1wb")).unwrap();
        assert!(written.contains("x = 2"), "peer's change missing: {written}");

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_a_peer_whose_protocol_version_differs_refused_with_no_request_sent() {
        // Arrange — an address nothing listens on: any real request would
        // fail with a connection error, not the protocol-mismatch message
        // this test asserts, proving the refusal happens before any
        // request goes out.
        let local_root = temp_data_root();
        let unreachable_addr: SocketAddr = "127.0.0.1:1".parse().unwrap();
        let mut peer = test_peer("tok-1");
        peer.protocol_version = PROTOCOL_VERSION + 1;

        // Act
        let err = sync_with_peer(&local_root, &peer, unreachable_addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap_err();

        // Assert
        assert_eq!(err.kind, TransportErrorKind::Sync);
        assert!(err.message.contains(&(PROTOCOL_VERSION + 1).to_string()), "{}", err.message);
        assert!(err.message.contains(&PROTOCOL_VERSION.to_string()), "{}", err.message);

        let _ = std::fs::remove_dir_all(&local_root);
    }

    #[tokio::test]
    async fn sync_with_peer_a_wrong_token_a_sync_error_nothing_installed() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content = b"blob bytes";
        let sha = digest(content);
        let path = blob_path(&remote_root, &sha);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let server = start_test_server(remote_root.clone(), "right-token").await;
        let addr = server.local_addr();
        let peer = test_peer("wrong-token");

        // Act
        let err = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap_err();

        // Assert
        assert_eq!(err.kind, TransportErrorKind::Sync);
        assert!(!blob_path(&local_root, &sha).is_file());

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_one_item_404s_the_run_completes_and_the_others_land() {
        // Arrange — a track file whose own content id is not UUID-shaped
        // (`collect_tracks` only requires the file stem to match `track.id`,
        // no shape check) plans a `Pull`, but the server's `GET /track/<id>`
        // route (`is_valid_id(_, IdClass::Uuid)`) refuses to serve it — a
        // real, deterministic `404` for a manifest-listed item, alongside a
        // blob that pulls normally.
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let blob_content = b"lands fine";
        let sha = digest(blob_content);
        let blob_write_path = blob_path(&remote_root, &sha);
        std::fs::create_dir_all(blob_write_path.parent().unwrap()).unwrap();
        std::fs::write(&blob_write_path, blob_content).unwrap();

        let track_id = "not-a-real-uuid";
        let track = idl_rs::track_artifact::model::Track {
            id: track_id.to_string(),
            name: "A-Line".to_string(),
            venue: "Whistler".to_string(),
            timing: None,
            sector_gates: Vec::new(),
            neutral_zones: Vec::new(),
            reference_polyline: Vec::new(),
            created_at_ms: 1,
            updated_at_ms: 2,
        };
        idl_rs::track_artifact::write::write_track(&remote_root, &track).unwrap();

        let token = "tok-1";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);

        // Act
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert — the blob still landed even though the track's own `GET`
        // 404d (its id fails the server's `IdClass::Uuid` shape check).
        assert_eq!(result.blobs_transferred, 1);
        assert_eq!(result.tracks_updated, 0);
        assert_eq!(std::fs::read(blob_path(&local_root, &sha)).unwrap(), blob_content);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_progress_phases_arrive_in_order_and_never_go_backwards() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content = b"blob bytes";
        let sha = digest(content);
        let path = blob_path(&remote_root, &sha);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok-1";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);
        let seen: Arc<Mutex<Vec<SyncProgress>>> = Arc::new(Mutex::new(Vec::new()));
        let seen_cb = seen.clone();
        let on_progress = move |p: SyncProgress| seen_cb.lock().unwrap().push(p);

        // Act
        sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &on_progress).await.unwrap();

        // Assert
        let ticks = seen.lock().unwrap();
        assert!(!ticks.is_empty());
        assert_eq!(ticks[0].phase, "manifest");
        assert_eq!(ticks[0].total, None);
        let phase_order = |p: &str| PHASES.iter().position(|x| *x == p).map(|i| i + 1).unwrap_or(0);
        let mut last_rank = 0usize;
        let mut last_done_in_phase = 0u64;
        let mut current_phase = "manifest";
        for tick in ticks.iter() {
            let rank = phase_order(tick.phase);
            if tick.phase != current_phase {
                assert!(rank >= last_rank, "phase went backwards: {current_phase} -> {}", tick.phase);
                current_phase = tick.phase;
                last_rank = rank;
                last_done_in_phase = 0;
            }
            assert!(tick.done >= last_done_in_phase, "done went backwards within {}", tick.phase);
            last_done_in_phase = tick.done;
        }

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    #[tokio::test]
    async fn sync_with_peer_after_a_successful_run_tmp_holds_no_part_files() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content = b"blob bytes for tmp cleanup check";
        let sha = digest(content);
        let path = blob_path(&remote_root, &sha);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok-1";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);

        // Act
        sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        let tmp_dir = local_root.join("tmp");
        if tmp_dir.is_dir() {
            let leftovers: Vec<_> = std::fs::read_dir(&tmp_dir).unwrap().filter_map(|e| e.ok()).collect();
            assert!(leftovers.is_empty(), "leftover tmp entries: {leftovers:?}");
        }

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    /// The `.part`'s existing prefix does not match the peer's bytes. The
    /// resumed append still satisfies `download_item`'s `Content-Range` start
    /// check, so the corruption is only caught once `install` hashes the
    /// assembled file: the `.part` must be discarded on that failure too, and
    /// the next run must recover.
    #[tokio::test]
    async fn sync_with_peer_a_part_file_whose_prefix_bytes_are_wrong_hash_mismatch_discards_it_and_the_next_run_succeeds() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content = b"0123456789abcdefghijklmnopqrstuvwxyz";
        let sha = digest(content);
        let path = blob_path(&remote_root, &sha);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok-1";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);

        let item = SyncItem { class: SyncClass::Blob, key: sha.clone(), session_id: None, size_bytes: content.len() as u64 };
        let part_path = tmp_part_path(&local_root, &item);
        std::fs::create_dir_all(part_path.parent().unwrap()).unwrap();
        std::fs::write(&part_path, b"WRONGWRONG").unwrap();

        // Act — first run: the resumed prefix is wrong, so the assembled
        // bytes fail `install`'s hash check.
        let first = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert — the failed pull did not count, and the poisoned `.part`
        // is gone rather than left to be resumed again.
        assert_eq!(first.blobs_transferred, 0);
        assert!(!part_path.exists(), "poisoned .part left behind after an install failure");

        // Act — second run: with no `.part` to misresume, the item
        // restarts from byte 0 and succeeds.
        let second = sync_with_peer(&local_root, &peer, addr, 2000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(second.blobs_transferred, 1);
        assert_eq!(std::fs::read(blob_path(&local_root, &sha)).unwrap(), content);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    /// The peer's content is now *shorter* than the local `.part`, so the
    /// resumed `Range: bytes=<len>-` starts past its length and the server
    /// answers `416`: the stale `.part` must be discarded, and the next run
    /// must recover.
    #[tokio::test]
    async fn sync_with_peer_a_part_file_longer_than_the_peers_content_416_discards_it_and_the_next_run_succeeds() {
        // Arrange
        let local_root = temp_data_root();
        let remote_root = temp_data_root();
        let content = b"short";
        let sha = digest(content);
        let path = blob_path(&remote_root, &sha);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok-1";
        let server = start_test_server(remote_root.clone(), token).await;
        let addr = server.local_addr();
        let peer = test_peer(token);

        let item = SyncItem { class: SyncClass::Blob, key: sha.clone(), session_id: None, size_bytes: content.len() as u64 };
        let part_path = tmp_part_path(&local_root, &item);
        std::fs::create_dir_all(part_path.parent().unwrap()).unwrap();
        std::fs::write(&part_path, b"way too long a prefix").unwrap();

        // Act — first run: the resumed range starts past the peer's
        // (shorter) content, so the server answers 416.
        let first = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(first.blobs_transferred, 0);
        assert!(!part_path.exists(), "stale .part left behind after a 416");

        // Act — second run succeeds cleanly with no `.part` to misresume.
        let second = sync_with_peer(&local_root, &peer, addr, 2000, &SyncSelection::everything(), &Notify::new(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(second.blobs_transferred, 1);
        assert_eq!(std::fs::read(blob_path(&local_root, &sha)).unwrap(), content);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    /// Document tier: `Track` is a small-document class (`server.rs`'s
    /// `MAX_DOCUMENT_BYTES`). `bounded_bytes`/`download_item` refuse on an
    /// advertised `Content-Length` alone, before a byte is read, so the peer
    /// here is a raw one-shot server that *claims* `MAX_DOCUMENT_BYTES + 1`
    /// and sends a handful of bytes.
    #[tokio::test]
    async fn download_to_part_a_document_tier_response_over_the_cap_is_refused_and_nothing_is_written() {
        // Arrange
        let local_root = temp_data_root();
        let track_id = "9f3c1e2d-4b6a-4f1c-9c3d-2a7e8f9b0c1d";
        let claimed_len = MAX_DOCUMENT_BYTES + 1;
        let raw_response = format!("HTTP/1.1 200 OK\r\nContent-Length: {claimed_len}\r\nConnection: close\r\n\r\nnope").into_bytes();
        let addr = spawn_raw_response_server(raw_response).await;
        let item = SyncItem { class: SyncClass::Track, key: track_id.to_string(), session_id: None, size_bytes: claimed_len };
        let http = Http::to(&test_peer("tok-1"), addr).unwrap();

        // Act
        let err = download_to_part(&http, &local_root, &item, items::max_bytes(item.class), &|_| {}).await.unwrap_err();

        // Assert
        assert_eq!(err.kind, TransportErrorKind::Sync);
        assert!(err.message.contains("cap"), "{}", err.message);
        assert!(!tmp_part_path(&local_root, &item).exists());

        let _ = std::fs::remove_dir_all(&local_root);
    }

    /// Session-file tier: `Blob` and `DataParquet` are held to
    /// [`items::MAX_RIDE_FILE_BYTES`]. Again a claimed `Content-Length`, not a real
    /// 2 GiB+ file.
    #[tokio::test]
    async fn download_to_part_a_session_file_response_over_the_cap_is_refused_and_nothing_is_written() {
        // Arrange
        let local_root = temp_data_root();
        let placeholder_digest = "a".repeat(64);
        let claimed_len = items::MAX_RIDE_FILE_BYTES + 1;
        let raw_response = format!("HTTP/1.1 200 OK\r\nContent-Length: {claimed_len}\r\nConnection: close\r\n\r\nnope").into_bytes();
        let addr = spawn_raw_response_server(raw_response).await;
        let item = SyncItem { class: SyncClass::Blob, key: placeholder_digest.clone(), session_id: None, size_bytes: claimed_len };
        let http = Http::to(&test_peer("tok-1"), addr).unwrap();

        // Act
        let err = download_to_part(&http, &local_root, &item, items::max_bytes(item.class), &|_| {}).await.unwrap_err();

        // Assert
        assert_eq!(err.kind, TransportErrorKind::Sync);
        assert!(err.message.contains("cap"), "{}", err.message);
        assert!(!tmp_part_path(&local_root, &item).exists());

        let _ = std::fs::remove_dir_all(&local_root);
    }

    /// A peer that omits `Content-Length` (here, chunked transfer encoding)
    /// and streams past the cap is caught by the running total inside
    /// `download_item`'s read loop, which deletes the `.part` it had started.
    /// A 4 KiB cap through `download_item_with_cap` keeps the body small.
    #[tokio::test]
    async fn download_to_part_a_chunked_response_with_no_content_length_that_exceeds_a_small_cap_mid_stream_is_refused_and_the_part_is_removed() {
        // Arrange
        let local_root = temp_data_root();
        let track_id = "9f3c1e2d-4b6a-4f1c-9c3d-2a7e8f9b0c1d";
        let cap: u64 = 4096;
        let chunk = vec![b'a'; 1000];
        let mut raw_response = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n".to_vec();
        for _ in 0..6 {
            raw_response.extend_from_slice(format!("{:x}\r\n", chunk.len()).as_bytes());
            raw_response.extend_from_slice(&chunk);
            raw_response.extend_from_slice(b"\r\n");
        }
        raw_response.extend_from_slice(b"0\r\n\r\n");
        let addr = spawn_raw_response_server(raw_response).await;
        let item = SyncItem { class: SyncClass::Track, key: track_id.to_string(), session_id: None, size_bytes: 0 };
        let http = Http::to(&test_peer("tok-1"), addr).unwrap();

        // Act
        let err = download_to_part(&http, &local_root, &item, cap, &|_| {}).await.unwrap_err();

        // Assert
        assert_eq!(err.kind, TransportErrorKind::Sync);
        assert!(err.message.contains("cap"), "{}", err.message);
        assert!(!tmp_part_path(&local_root, &item).exists());

        let _ = std::fs::remove_dir_all(&local_root);
    }

    /// The same mid-stream check for the raw-file class: `Blob` instead of
    /// `Track`.
    #[tokio::test]
    async fn download_to_part_a_blob_class_chunked_response_that_exceeds_a_small_cap_mid_stream_is_refused_and_the_part_is_removed() {
        // Arrange
        let local_root = temp_data_root();
        let placeholder_digest = "b".repeat(64);
        let cap: u64 = 4096;
        let chunk = vec![b'a'; 1000];
        let mut raw_response = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n".to_vec();
        for _ in 0..6 {
            raw_response.extend_from_slice(format!("{:x}\r\n", chunk.len()).as_bytes());
            raw_response.extend_from_slice(&chunk);
            raw_response.extend_from_slice(b"\r\n");
        }
        raw_response.extend_from_slice(b"0\r\n\r\n");
        let addr = spawn_raw_response_server(raw_response).await;
        let item = SyncItem { class: SyncClass::Blob, key: placeholder_digest, session_id: None, size_bytes: 0 };
        let http = Http::to(&test_peer("tok-1"), addr).unwrap();

        // Act
        let err = download_to_part(&http, &local_root, &item, cap, &|_| {}).await.unwrap_err();

        // Assert
        assert_eq!(err.kind, TransportErrorKind::Sync);
        assert!(err.message.contains("cap"), "{}", err.message);
        assert!(!tmp_part_path(&local_root, &item).exists());

        let _ = std::fs::remove_dir_all(&local_root);
    }
}
