//! The LAN sync client: fetches the peer's manifest, asks `plan_sync` what
//! moves, and moves it, resumably. What to move and how to merge it is decided
//! in `idl_library::sync`; this module is the socket work around it.

use std::collections::BTreeSet;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use futures::StreamExt;
use tokio::io::AsyncWriteExt;

use idl_rs::store::atomic::sha256_hex;
use idl_library::library_summary::LibrarySummary;
use idl_library::sync::apply::{install, InstallContext, InstallOutcome};
use idl_library::sync::diff::{plan_sync, SyncAction, SyncClass, SyncItem};
use idl_library::sync::ids::{is_valid_id, IdClass};
use idl_library::sync::manifest::{build_manifest, Manifest, BLOB_KIND_VIDEO};

use crate::error::{TransportError, TransportErrorKind};
use crate::wifi_transport::{parse_content_range, range_header};

use super::items::{self, chunks, IMPORTER_VERSION_HEADER, MAX_DOCUMENT_BYTES, SEAM_VERSION_HEADER};
use super::selection::{filter_plan, SyncSelection};
use super::wire::{PairRequest, PairResponse, Peer, PROTOCOL_VERSION};

/// What one sync run did (C3 §3.9's `SyncResult`, plus what the command
/// layer needs to report honestly — this task's brief interface). Every
/// count is "successfully applied this run", never a planned/attempted
/// count — a failed item (logged, not aborting the run, see
/// [`sync_with_peer`]'s doc comment) is simply absent from every field
/// here, visible only as the counts coming up short of the plan.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SyncRunResult {
    /// Successful `SyncClass::Blob` transfers, pull and push combined.
    /// Content-addressed session channels (`SyncClass::Derived`) and
    /// `data.parquet` are counted under [`Self::sessions_updated`] instead —
    /// they are always session-scoped, unlike a raw blob.
    pub blobs_transferred: u32,
    /// Workbooks installed locally by a `Pull`/`PullForMerge` this run
    /// (`install`'s own first-sync-vs-merge distinction is not surfaced
    /// here — both count). A `Push` of a workbook is not counted: the merge
    /// it may cause happens on the peer, whose outcome this run never
    /// observes (the peer answers a bare `200`).
    pub workbooks_merged: u32,
    /// Conflict cells created across every workbook merge this run
    /// (`InstallOutcome::Merged { conflicts }`, summed).
    pub conflicts: u32,
    /// Distinct session ids that had at least one successful `data.parquet`,
    /// derived-channel, or `session.json` transfer this run (pull or push).
    /// Always `sessions_touched.len()` — the two fields can never disagree.
    pub sessions_updated: u32,
    /// The session ids counted by [`Self::sessions_updated`], sorted. A
    /// Rust-side detail only (lead ruling R104 addendum): the tauri command
    /// layer walks this to call `idl_library::catalog::index_session` per
    /// id (mirroring `rescan_tracks_via`'s own per-session, non-rebuild
    /// re-index) — it is never forwarded to the frontend; C3 §3.9's
    /// `SyncResult` wire shape is unchanged by this field.
    pub sessions_touched: Vec<String>,
    /// Successful `SyncClass::Track` transfers, pull and push combined.
    pub tracks_updated: u32,
    /// Successful `SyncClass::Profile` transfers, pull and push combined.
    pub profiles_updated: u32,
    /// Successful `SyncClass::Bike` transfers (a bike and its log), pull and
    /// push combined.
    pub bike_log_updated: u32,
    /// Video blobs deliberately not moved (C4 §6): pulls this device skips
    /// because it does not hold video (mobile), and pushes a peer declined
    /// with `409 {"skipped": "video"}`. Skipped, not failed: never logged as
    /// a failure. A Rust-side detail like [`Self::sessions_touched`]; C3
    /// §3.9's `SyncResult` wire shape is unchanged.
    pub videos_skipped: u32,
    /// Bytes of successfully transferred `SyncClass::Blob` items (video
    /// blobs included), pull and push combined. Each item counts its planned
    /// size ([`SyncItem::size_bytes`]), so a resumed `.part` counts the whole
    /// file, not only the resumed tail.
    pub blob_bytes: u64,
    /// Bytes of successfully transferred `data.parquet`, derived-channel and
    /// `session.json` items, pull and push combined; counted like
    /// [`Self::blob_bytes`].
    pub session_bytes: u64,
    /// Bytes of successfully transferred workbooks (pull and push); counted
    /// like [`Self::blob_bytes`].
    pub workbook_bytes: u64,
    /// Bytes of successfully transferred tracks (pull and push); counted like
    /// [`Self::blob_bytes`].
    pub track_bytes: u64,
    /// Bytes of successfully transferred profiles (pull and push); counted
    /// like [`Self::blob_bytes`].
    pub profile_bytes: u64,
    /// Bytes of successfully transferred bikes and their logs (pull and
    /// push); counted like [`Self::blob_bytes`].
    pub bike_log_bytes: u64,
    /// Wall-clock duration of the whole run (manifest fetch to last action),
    /// milliseconds. With the byte fields it gives the run's throughput.
    pub elapsed_ms: u64,
    /// Items that failed this run (each logged; the run went on). A
    /// Rust-side detail like [`Self::videos_skipped`].
    pub failed_items: u32,
    /// Files of a session that this device should have received and did not,
    /// in the order they failed (2026-12-21): the raw log, `data.parquet` or
    /// `session.json`. Pulls only; a failed derived channel is not listed,
    /// because the app recomputes it. The command layer decodes what it can
    /// from the raw log and reports the rest.
    pub sessions_failed: Vec<FailedSessionFile>,
    /// Why the run stopped before its last item, `None` when it went to the
    /// end: the peer stopped answering ([`DEAD_PEER_FAILURES`] items in a row
    /// failed and a plain TCP connect to it failed too). What did transfer is
    /// counted above as usual. A Rust-side detail; the command layer turns it
    /// into an error after indexing the sessions that arrived.
    pub stopped: Option<String>,
}

/// One file of a session that a pull did not deliver.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FailedSessionFile {
    pub session_id: String,
    /// `Blob` (the raw log), `DataParquet` or `SessionJson`.
    pub class: SyncClass,
    /// Why, as the failing step reported it.
    pub reason: String,
    /// The recording's start, ms since the Unix epoch, from the peer's
    /// library summary; `None` when the peer did not give one.
    pub start_utc_ms: Option<i64>,
}

/// The [`FailedSessionFile`]s a failed pull of `item` means: one for a
/// session-scoped file, one per session decoded from it for a raw log
/// (a manifest names a session's blob on its `data.parquet` entry), none for
/// anything else.
fn failed_session_files(item: &SyncItem, remote_manifest: &Manifest, reason: &str) -> Vec<FailedSessionFile> {
    let ids: Vec<String> = match item.class {
        SyncClass::DataParquet | SyncClass::SessionJson => item.session_id.iter().cloned().collect(),
        SyncClass::Blob => remote_manifest
            .sessions
            .iter()
            .filter(|s| s.data_parquet.as_ref().and_then(|d| d.blob_sha256.as_deref()) == Some(item.key.as_str()))
            .map(|s| s.session_id.clone())
            .collect(),
        _ => Vec::new(),
    };
    ids.into_iter().map(|session_id| FailedSessionFile { session_id, class: item.class, reason: reason.to_string(), start_utc_ms: None }).collect()
}

/// Items in a row that may fail before the client checks whether the peer is
/// still there (2026-12-20: a peer that dropped off Wi-Fi made every item
/// time out in turn while the counter kept climbing, as if it were working).
pub const DEAD_PEER_FAILURES: u32 = 3;

/// How long the liveness check waits for a TCP connect to the peer.
const PEER_PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);

/// Whether something accepts a TCP connection at `addr` within
/// [`PEER_PROBE_TIMEOUT`]: the check made after [`DEAD_PEER_FAILURES`] failed
/// items, to tell a dead peer from items failing for their own reasons.
async fn peer_answers(addr: SocketAddr) -> bool {
    matches!(tokio::time::timeout(PEER_PROBE_TIMEOUT, tokio::net::TcpStream::connect(addr)).await, Ok(Ok(_)))
}

/// Counts consecutive failed items for one run and decides, after each
/// failure, whether the peer is gone. Returns the reason to stop, if any.
struct DeadPeerWatch {
    addr: SocketAddr,
    in_a_row: u32,
}

impl DeadPeerWatch {
    /// After an item: `ok` resets the count; a failure that makes
    /// [`DEAD_PEER_FAILURES`] in a row checks the peer, and returns why the
    /// run should stop when it does not answer.
    async fn after_item(&mut self, ok: bool, peer_name: &str) -> Option<String> {
        if ok {
            self.in_a_row = 0;
            return None;
        }
        self.in_a_row += 1;
        if self.in_a_row < DEAD_PEER_FAILURES {
            return None;
        }
        if peer_answers(self.addr).await {
            self.in_a_row = 0;
            return None;
        }
        Some(format!(
            "lost contact with {peer_name} ({}): {} items in a row failed and it no longer accepts connections; what arrived is kept, sync again when it is back",
            self.addr, self.in_a_row
        ))
    }
}

/// Whether this build holds video blobs (C4 §6, video spec §10 item 3):
/// mobile neither pulls nor accepts them by default.
pub fn holds_video() -> bool {
    !cfg!(any(target_os = "android", target_os = "ios"))
}

/// How a push ended when it did not fail.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PushOutcome {
    /// The peer took the bytes (`200`).
    Sent,
    /// The peer declined a video blob (`409 {"skipped": "video"}`, C4 §6).
    SkippedVideo,
}

/// Removes the pulls of `kind: "video"` blobs (per `remote`'s manifest)
/// from `actions` when this device does not hold video (`holds_video`
/// false). Returns how many were removed.
fn drop_video_pulls(actions: &mut Vec<SyncAction>, remote: &Manifest, holds_video: bool) -> u32 {
    if holds_video {
        return 0;
    }
    let videos: BTreeSet<&str> =
        remote.blobs.iter().filter(|b| b.kind.as_deref() == Some(BLOB_KIND_VIDEO)).map(|b| b.sha256.as_str()).collect();
    let before = actions.len();
    actions.retain(|a| match a {
        SyncAction::Pull(item) | SyncAction::PullForMerge(item) => !(item.class == SyncClass::Blob && videos.contains(item.key.as_str())),
        SyncAction::Push(_) => true,
    });
    (before - actions.len()) as u32
}

/// One progress tick. `phase` is C3 §3.9's union as Task 1 widened it:
/// `"manifest"`, `"blobs"`, `"sessions"`, `"workbooks"`, `"tracks"`,
/// `"profiles"`, `"bike_log"`, `"videos"`, always in that order and never
/// repeating (this task's brief, "Key logic"). `total` is the planned
/// action count for the current phase — bytes, in `"videos"` (lead ruling
/// E2, 2026-10-18); it is `None` only during `"manifest"`, before
/// [`plan_sync`] has run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncProgress {
    pub done: u64,
    pub total: Option<u64>,
    pub phase: &'static str,
}

/// The post-manifest phases, in the fixed order [`SyncProgress::phase`]
/// moves through. An action maps onto exactly one via [`phase_of_action`].
/// `"videos"` is last (lead ruling E2): a video blob moves only after
/// `session.json` has merged, so whether it is still linked is known.
const PHASES: [&str; 7] = ["blobs", "sessions", "workbooks", "tracks", "profiles", "bike_log", "videos"];

/// `true` when `manifest` marks blob `sha256` as a linked video (C4 §6).
fn is_video_blob(manifest: &Manifest, sha256: &str) -> bool {
    manifest.blobs.iter().any(|b| b.sha256 == sha256 && b.kind.as_deref() == Some(BLOB_KIND_VIDEO))
}

/// The phase an action runs in: [`phase_of`] its class, except a video
/// blob — by the sending side's manifest (`remote` for a pull, `local` for
/// a push) — which runs in `"videos"`.
fn phase_of_action(action: &SyncAction, remote: &Manifest, local: &Manifest) -> &'static str {
    let item = item_of(action);
    if item.class == SyncClass::Blob {
        let sender = match action {
            SyncAction::Push(_) => local,
            SyncAction::Pull(_) | SyncAction::PullForMerge(_) => remote,
        };
        if is_video_blob(sender, &item.key) {
            return "videos";
        }
    }
    phase_of(item.class)
}

/// Keeps, of the `"videos"` phase's actions, those whose blob a live
/// `videos` entry references in this side's merged `session.json` files
/// (`live`): C4 §6's "not pulled when unlinked", and its mirror for
/// pushes. Returns how many were dropped.
fn keep_live_videos(actions: &mut Vec<&SyncAction>, live: &BTreeSet<String>) -> u32 {
    let before = actions.len();
    actions.retain(|a| live.contains(&item_of(a).key));
    (before - actions.len()) as u32
}

/// Video blobs linked live from the `session.json` of any of `ids`, read from
/// `data_root` (so after the sessions phase it includes what the run merged).
/// Ids that are not session-id shaped, or have no readable `session.json`,
/// contribute nothing.
fn selected_live_videos(data_root: &Path, ids: &BTreeSet<String>) -> BTreeSet<String> {
    ids.iter()
        .filter(|id| is_valid_id(id, IdClass::Session))
        .filter_map(|id| idl_rs::store::session_json::read_session_json(&data_root.join("sessions").join(id).join("session.json")).ok())
        .flat_map(|d| d.videos.into_iter().filter(|v| !v.unlinked).map(|v| v.blob_sha256))
        .collect()
}

/// Builds a `TransportErrorKind::Sync` error with `message`.
fn sync_error(message: impl Into<String>) -> TransportError {
    TransportError::new(TransportErrorKind::Sync, message.into())
}

/// Write buffer for a pulled item's `.part` file, bytes (1 MiB): fewer, larger
/// writes than one per network chunk.
const WRITE_BUFFER_BYTES: usize = 1024 * 1024;

/// Minimum time between byte-progress callbacks while a pull streams (100 ms,
/// so at most 10 a second); one final callback always follows the last byte.
const PROGRESS_MIN_INTERVAL: std::time::Duration = std::time::Duration::from_millis(100);

/// Reads `response`'s full body, refusing (before any byte is handed back)
/// a body whose `Content-Length` already exceeds `cap_bytes`, and aborting
/// mid-stream the moment the running total would exceed it — the
/// in-memory counterpart to `download_item`'s on-disk cap check, used for
/// bodies this module never streams to a `.part` file (the manifest).
async fn bounded_bytes(response: reqwest::Response, cap_bytes: u64, what: &str) -> Result<Vec<u8>, TransportError> {
    if let Some(len) = response.content_length() {
        if len > cap_bytes {
            return Err(sync_error(format!("{what}: response is {len} bytes, exceeding the {cap_bytes}-byte cap")));
        }
    }
    let mut buf: Vec<u8> = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| sync_error(format!("{what}: stream error: {e}")))?;
        if buf.len() as u64 + chunk.len() as u64 > cap_bytes {
            return Err(sync_error(format!("{what}: response exceeded the {cap_bytes}-byte cap mid-stream")));
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

/// Which [`SyncProgress::phase`] a class's actions are reported under.
/// `DataParquet`/`Derived`/`SessionJson` all live under `"sessions"` — they
/// are always session-scoped and a peer's manifest walk treats them as one
/// unit (C4 §6) — while `Blob` (not session-scoped) gets its own phase.
fn phase_of(class: SyncClass) -> &'static str {
    match class {
        SyncClass::Blob => "blobs",
        SyncClass::DataParquet | SyncClass::Derived | SyncClass::SessionJson => "sessions",
        SyncClass::Workbook => "workbooks",
        SyncClass::Track => "tracks",
        SyncClass::Profile => "profiles",
        SyncClass::Bike => "bike_log",
    }
}

/// Another device's sync server, and the token it knows this one by.
struct Http {
    client: reqwest::Client,
    addr: SocketAddr,
    token: String,
}

impl Http {
    /// Refuses a peer that speaks another protocol version, before any request.
    fn to(peer: &Peer, addr: SocketAddr) -> Result<Self, TransportError> {
        if peer.protocol_version != PROTOCOL_VERSION {
            return Err(sync_error(format!("peer {} speaks protocol {}, this build speaks {PROTOCOL_VERSION}", peer.peer_id, peer.protocol_version)));
        }
        Ok(Self { client: reqwest::Client::new(), addr, token: peer.token.clone() })
    }

    /// A request for `path` under `/idl1/v1/`.
    fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.client.request(method, format!("http://{}/idl1/v1/{path}", self.addr)).bearer_auth(&self.token)
    }

    /// `GET path` whose body is one JSON document.
    async fn get_json<T: serde::de::DeserializeOwned>(&self, path: &str) -> Result<T, TransportError> {
        let what = format!("GET /{path}");
        let response = self.request(reqwest::Method::GET, path).send().await.map_err(|e| sync_error(format!("{what} failed: {e}")))?;
        let status = response.status();
        if path == "library" && status == reqwest::StatusCode::SERVICE_UNAVAILABLE {
            return Err(sync_error("the other device is still indexing its library"));
        }
        if !status.is_success() {
            return Err(sync_error(format!("{what} returned status {status}")));
        }
        let bytes = bounded_bytes(response, MAX_DOCUMENT_BYTES, &what).await?;
        serde_json::from_slice(&bytes).map_err(|e| sync_error(format!("{what} returned malformed JSON: {e}")))
    }
}

/// Borrows the [`SyncItem`] out of any [`SyncAction`] variant (mirrors
/// core's own private `diff::item_of` — not exported, so this module keeps
/// its own copy).
fn item_of(action: &SyncAction) -> &SyncItem {
    match action {
        SyncAction::Pull(i) | SyncAction::Push(i) | SyncAction::PullForMerge(i) => i,
    }
}

/// Runs one full sync against `peer`. `on_progress` is called on the
/// caller's task; it must not block (this task's brief interface).
///
/// Order of work: check `peer.protocol_version` (refusing before any
/// request if it differs from [`PROTOCOL_VERSION`]) → fetch the peer's
/// manifest → build the local manifest via core → [`plan_sync`] → pull
/// every planned `Pull`/`PullForMerge` action, then push every planned
/// `Push` action, phase by phase in [`PHASES`] order. A single item's
/// failure (a stale 404, a wrong hash, a network blip) is counted and
/// logged (its class and key) but never aborts the run — the shortfall
/// shows up only as the returned [`SyncRunResult`]'s counts coming up short
/// of what [`plan_sync`] planned. `Err` is reserved for a failure that
/// makes the whole run meaningless: a version mismatch, the manifest fetch
/// itself failing (bad token, peer unreachable), or the local manifest walk
/// failing.
///
/// `selection` narrows the plan right after [`plan_sync`] ([`filter_plan`]);
/// [`SyncSelection::everything`] is the unrestricted sync.
pub async fn sync_with_peer(
    data_root: &Path,
    peer: &Peer,
    addr: SocketAddr,
    now_ms: i64,
    selection: &SyncSelection,
    on_progress: &(dyn Fn(SyncProgress) + Send + Sync),
) -> Result<SyncRunResult, TransportError> {
    let started = std::time::Instant::now();
    let http = Http::to(peer, addr)?;
    on_progress(SyncProgress { done: 0, total: None, phase: "manifest" });

    // The local walk is file I/O: off the async workers, and overlapping the
    // peer's round trip instead of following it.
    let root = data_root.to_path_buf();
    let local_walk = tokio::task::spawn_blocking(move || build_manifest(&root, now_ms));
    let remote_manifest: Manifest = http.get_json("manifest").await?;
    let (local_manifest, local_skipped) = local_walk
        .await
        .map_err(|e| sync_error(format!("building local manifest: {e}")))?
        .map_err(|e| sync_error(format!("building local manifest: {e}")))?;

    let plan = plan_sync(&local_manifest, &remote_manifest, &local_skipped);
    let mut plan = filter_plan(plan, selection, &local_manifest, &remote_manifest);

    let mut result = SyncRunResult::default();
    result.videos_skipped += drop_video_pulls(&mut plan.actions, &remote_manifest, holds_video());
    let mut sessions_touched: BTreeSet<String> = BTreeSet::new();
    let mut watch = DeadPeerWatch { addr, in_a_row: 0 };

    'phases: for phase in PHASES {
        let mut actions: Vec<&SyncAction> =
            plan.actions.iter().filter(|a| phase_of_action(a, &remote_manifest, &local_manifest) == phase).collect();
        if phase == "videos" {
            // Decided now, against the session.json files the "sessions"
            // phase just merged (lead ruling E2).
            let root = data_root.to_path_buf();
            let live = tokio::task::spawn_blocking(move || idl_library::video::live_video_blobs(&root))
                .await
                .map_err(|e| sync_error(format!("reading linked videos: {e}")))?;
            let live = match &selection.sessions {
                None => live,
                Some(ids) => {
                    let linked = selected_live_videos(data_root, ids);
                    live.intersection(&linked).cloned().collect()
                }
            };
            result.videos_skipped += keep_live_videos(&mut actions, &live);
            let total: u64 = actions.iter().map(|a| item_of(a).size_bytes).sum();
            on_progress(SyncProgress { done: 0, total: Some(total), phase });
            let mut done = 0u64;
            for action in actions {
                let base = done;
                let on_bytes = |n: u64| on_progress(SyncProgress { done: (base + n).min(total), total: Some(total), phase });
                let ok = run_one_action(&http, &peer.name, data_root, action, &remote_manifest, &local_manifest, &mut result, &mut sessions_touched, &on_bytes)
                    .await;
                done += item_of(action).size_bytes;
                on_progress(SyncProgress { done: done.min(total), total: Some(total), phase });
                if let Some(why) = watch.after_item(ok, &peer.name).await {
                    result.stopped = Some(why);
                    break 'phases;
                }
            }
            continue;
        }
        let total = actions.len() as u64;
        on_progress(SyncProgress { done: 0, total: Some(total), phase });
        for (i, action) in actions.into_iter().enumerate() {
            let ok = run_one_action(&http, &peer.name, data_root, action, &remote_manifest, &local_manifest, &mut result, &mut sessions_touched, &|_| {})
                .await;
            on_progress(SyncProgress { done: (i + 1) as u64, total: Some(total), phase });
            if let Some(why) = watch.after_item(ok, &peer.name).await {
                result.stopped = Some(why);
                break 'phases;
            }
        }
    }

    // Rides are known by their date, which only the peer's catalog holds for
    // one that did not arrive. A peer that will not say costs the date only.
    if !result.sessions_failed.is_empty() && result.stopped.is_none() {
        if let Ok(summary) = fetch_library(addr, peer).await {
            for failed in &mut result.sessions_failed {
                failed.start_utc_ms = summary.sessions.iter().find(|s| s.session_id == failed.session_id).map(|s| s.timestamp_utc_ms).filter(|ms| *ms > 0);
            }
        }
    }

    result.sessions_updated = sessions_touched.len() as u32;
    result.sessions_touched = sessions_touched.into_iter().collect(); // BTreeSet -> already sorted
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

/// `POST /idl1/v1/pair` (PLAN §3) — the *initiating* side of pairing:
/// redeems `request.code` against the peer at `addr`, which must be the
/// peer that is currently displaying/offering that code (ruling R104: the
/// caller resolves `addr` from a specific chosen [`super::DiscoveredPeer`],
/// never guessed or broadcast to every peer on the LAN). Unauthenticated —
/// this is the one route with no bearer token (PLAN §3) — so this function
/// takes no `token` argument, unlike [`fetch_manifest`]'s sibling calls.
/// Builds its own short-lived `reqwest::Client`, mirroring
/// [`sync_with_peer`]'s own top-level entry point rather than taking one as
/// a parameter, so no caller outside this crate ever needs a `reqwest`
/// dependency of its own (CLAUDE.md §2 — the wire stays in `idl1-transport`).
///
/// A non-success status (malformed request body, wrong/expired code, a
/// protocol mismatch the peer's own `check_protocol_version` rejected) or
/// an over-cap/malformed response body is a typed [`TransportError`],
/// naming the status when the server supplied one.
pub async fn pair_with_peer(addr: SocketAddr, request: &PairRequest) -> Result<PairResponse, TransportError> {
    let client = reqwest::Client::new();
    let base_url = format!("http://{addr}/idl1/v1");

    let response = client
        .post(format!("{base_url}/pair"))
        .json(request)
        .send()
        .await
        .map_err(|e| sync_error(format!("POST /pair failed: {e}")))?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(sync_error(format!("POST /pair returned status {status}: {body}")));
    }
    let bytes = bounded_bytes(response, MAX_DOCUMENT_BYTES, "POST /pair").await?;
    serde_json::from_slice::<PairResponse>(&bytes).map_err(|e| sync_error(format!("POST /pair returned malformed JSON: {e}")))
}

/// Runs one planned action, tallying its outcome into `result`/
/// `sessions_touched` on success or logging it (never propagating) on
/// failure — the per-item failure containment [`sync_with_peer`]'s doc
/// comment describes.
#[allow(clippy::too_many_arguments)]
async fn run_one_action(
    http: &Http,
    peer_name: &str,
    data_root: &Path,
    action: &SyncAction,
    remote_manifest: &Manifest,
    local_manifest: &Manifest,
    result: &mut SyncRunResult,
    sessions_touched: &mut BTreeSet<String>,
    on_bytes: &(dyn Fn(u64) + Send + Sync),
) -> bool {
    let item = item_of(action);
    let outcome = match action {
        SyncAction::Pull(_) | SyncAction::PullForMerge(_) => {
            pull_and_install(http, peer_name, data_root, item, remote_manifest, on_bytes).await.map(|o| (true, Some(o)))
        }
        SyncAction::Push(_) => match push_item(http, data_root, item, local_manifest).await {
            Ok(PushOutcome::Sent) => Ok((false, None)),
            Ok(PushOutcome::SkippedVideo) => {
                result.videos_skipped += 1;
                return true;
            }
            Err(e) => Err(e),
        },
    };
    match outcome {
        Ok((is_pull, install_outcome)) => {
            tally_success(item, is_pull, install_outcome, result, sessions_touched);
            true
        }
        Err(e) => {
            eprintln!("sync: {:?} {} failed: {e}", item.class, item.key);
            result.failed_items += 1;
            if !matches!(action, SyncAction::Push(_)) {
                result.sessions_failed.extend(failed_session_files(item, remote_manifest, &e.message));
            }
            false
        }
    }
}

/// Adds one successful item's effect to the running totals (see each
/// [`SyncRunResult`] field's own doc comment for exactly what it counts).
fn tally_success(item: &SyncItem, is_pull: bool, install_outcome: Option<InstallOutcome>, result: &mut SyncRunResult, sessions_touched: &mut BTreeSet<String>) {
    match item.class {
        SyncClass::Blob => {
            result.blobs_transferred += 1;
            result.blob_bytes += item.size_bytes;
        }
        SyncClass::DataParquet | SyncClass::Derived | SyncClass::SessionJson => {
            result.session_bytes += item.size_bytes;
            if let Some(session_id) = &item.session_id {
                sessions_touched.insert(session_id.clone());
            }
        }
        SyncClass::Workbook => {
            result.workbook_bytes += item.size_bytes;
            if is_pull {
                result.workbooks_merged += 1;
                if let Some(InstallOutcome::Merged { conflicts }) = install_outcome {
                    result.conflicts += conflicts;
                }
            }
        }
        SyncClass::Track => {
            result.tracks_updated += 1;
            result.track_bytes += item.size_bytes;
        }
        SyncClass::Profile => {
            result.profiles_updated += 1;
            result.profile_bytes += item.size_bytes;
        }
        SyncClass::Bike => {
            result.bike_log_updated += 1;
            result.bike_log_bytes += item.size_bytes;
        }
    }
}

/// Deterministic `tmp/<digest>.part` path for `item` — the same logical
/// item always names the same partial file, run to run, so a `.part` left
/// behind by an interrupted pull is found and resumed rather than starting
/// over (this task's brief, "Key logic": "if a `.part` for the same item
/// already exists, resume"). `digest` is a sha256 of the item's own
/// identity (class, session id, key) — plain hex, so this is safe
/// regardless of what a hostile peer's manifest put in `item.key`/
/// `item.session_id` (no path-traversal surface: nothing peer-supplied ever
/// reaches a path segment here unescaped).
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

    let mut request = http.request(reqwest::Method::GET, &url);
    if existing_len > 0 {
        request = request.header(reqwest::header::RANGE, range_header(existing_len));
    }
    let response = request.send().await.map_err(|e| sync_error(format!("GET {url} failed: {e}")))?;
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
    let mut last_report: Option<std::time::Instant> = None;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = match chunk {
            Ok(c) => c,
            Err(e) => {
                // Keep what arrived: the .part stays a valid prefix to resume from.
                let _ = file.flush().await;
                return Err(sync_error(format!("GET {url}: stream error: {e}")));
            }
        };
        total += chunk.len() as u64;
        if total > cap {
            drop(file);
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(sync_error(format!("GET {url}: response exceeded the {cap}-byte cap for {:?} mid-stream; discarded the .part", item.class)));
        }
        file.write_all(&chunk).await.map_err(|e| sync_error(format!("writing {}: {e}", tmp_path.display())))?;
        if last_report.is_none_or(|t| t.elapsed() >= PROGRESS_MIN_INTERVAL) {
            on_bytes(total);
            last_report = Some(std::time::Instant::now());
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
    let video = item.class == SyncClass::Blob && is_video_blob(remote_manifest, &item.key);
    let cap = if video { u64::MAX } else { items::max_bytes(item.class) };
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

    let mut request = http.request(reqwest::Method::PUT, &items::url_path(item)).header(reqwest::header::CONTENT_LENGTH, len);
    if item.class == SyncClass::DataParquet {
        if let Some((importer, seam)) = data_parquet_versions(local_manifest, &item.key) {
            request = request.header(IMPORTER_VERSION_HEADER, importer).header(SEAM_VERSION_HEADER, seam);
        }
    }
    let response = request.body(reqwest::Body::wrap_stream(chunks(file))).send().await.map_err(|e| sync_error(format!("{what} failed: {e}")))?;
    let status = response.status();
    if status.is_success() {
        return Ok(PushOutcome::Sent);
    }
    let body = bounded_bytes(response, MAX_DOCUMENT_BYTES, &what).await.unwrap_or_default();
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
        let peers = Arc::new(Mutex::new(vec![Peer { peer_id: "server-side".to_string(), name: "Server".to_string(), token: token.to_string(), protocol_version: PROTOCOL_VERSION, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }]));
        let pairing = Arc::new(Mutex::new(PairingState::default()));
        let config =
            SyncServerConfig { data_root, port: 0, bind_addr: Ipv4Addr::LOCALHOST.into(), peer_id: "server-peer".to_string(), name: "Server".to_string() };
        SyncServer::start(config, pairing, peers).await.unwrap()
    }

    fn test_peer(token: &str) -> Peer {
        Peer { peer_id: "server-peer".to_string(), name: "Server".to_string(), token: token.to_string(), protocol_version: PROTOCOL_VERSION, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }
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
    /// verbatim to the first connection it accepts, then closes it — R178:
    /// the cap-refusal tests need a peer that *advertises* an over-cap body
    /// (or streams past a small cap with no honest `Content-Length`)
    /// without this test process itself ever allocating a large buffer, so
    /// they cannot use `start_test_server`'s real `serve_file` (which reads
    /// the whole file off disk and reports its true length). Returns the
    /// bound address; the caller is responsible for awaiting the client
    /// call that connects to it before the function returns (nothing joins
    /// the spawned task — it is a `tokio::test`, single connection, and the
    /// process tears down the socket at test end).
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
    fn tally_success_two_session_scoped_items_for_the_same_session_sessions_touched_names_it_once() {
        // Arrange — R104 addendum: `SyncRunResult::sessions_touched` is the
        // id set `sessions_updated`'s count was always derived from,
        // exposed so `sync_now` can re-index exactly the sessions a run
        // touched rather than rebuilding the whole catalog.
        let mut result = SyncRunResult::default();
        let mut sessions_touched = BTreeSet::new();
        let data_parquet = SyncItem { class: SyncClass::DataParquet, key: "k".to_string(), session_id: Some("session-a".to_string()), size_bytes: 0 };
        let session_json = SyncItem { class: SyncClass::SessionJson, key: "session-a".to_string(), session_id: Some("session-a".to_string()), size_bytes: 0 };

        // Act
        tally_success(&data_parquet, true, None, &mut result, &mut sessions_touched);
        tally_success(&session_json, true, None, &mut result, &mut sessions_touched);
        result.sessions_updated = sessions_touched.len() as u32;
        result.sessions_touched = sessions_touched.into_iter().collect();

        // Assert
        assert_eq!(result.sessions_updated, 1);
        assert_eq!(result.sessions_touched, vec!["session-a".to_string()]);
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
        let result = sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &selection, &no_progress).await.unwrap();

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
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap();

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
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &on_progress).await.unwrap();

        // Assert
        down.await.unwrap();
        assert!(result.stopped.as_deref().is_some_and(|w| w.contains("lost contact")), "{:?}", result.stopped);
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
        let result = sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &selection, &no_progress).await.unwrap();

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
        sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &selection, &no_progress).await.unwrap();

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
        let result = sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &SyncSelection::everything(), &on_progress).await.unwrap();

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
        let result = sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &SyncSelection::everything(), &no_progress).await.unwrap();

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
        let result = sync_with_peer(&local_root, &peer, server.local_addr(), 1000, &SyncSelection::everything(), &no_progress).await.unwrap();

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
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap();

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
        let first = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap();
        let second = sync_with_peer(&local_root, &peer, addr, 2000, &SyncSelection::everything(), &no_progress).await.unwrap();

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
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap();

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
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap();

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
        let err = sync_with_peer(&local_root, &peer, unreachable_addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap_err();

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
        let err = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap_err();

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
        // route (`is_valid_id(_, IdClass::Uuid)`, R100) refuses to serve it
        // — a real, deterministic `404` for a manifest-listed item,
        // alongside a blob that pulls normally.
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
        let result = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap();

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
        sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &on_progress).await.unwrap();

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
        sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap();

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

    /// R102 finding 2's first adversarial-resume case: the `.part`'s
    /// existing prefix does not actually match the peer's bytes at that
    /// offset (a second attempt whose content differs, or simply a stale
    /// leftover). The resumed append still satisfies `download_item`'s own
    /// `Content-Range` start check (the peer answers `206` starting exactly
    /// where asked), so the corruption is only caught once `install`
    /// hashes the assembled whole file — proving the `.part` is discarded
    /// on that failure, not just on a network-level one, and that the next
    /// run recovers cleanly.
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
        let first = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap();

        // Assert — the failed pull did not count, and the poisoned `.part`
        // is gone rather than left to be resumed again.
        assert_eq!(first.blobs_transferred, 0);
        assert!(!part_path.exists(), "poisoned .part left behind after an install failure");

        // Act — second run: with no `.part` to misresume, the item
        // restarts from byte 0 and succeeds.
        let second = sync_with_peer(&local_root, &peer, addr, 2000, &SyncSelection::everything(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(second.blobs_transferred, 1);
        assert_eq!(std::fs::read(blob_path(&local_root, &sha)).unwrap(), content);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    /// R102 finding 2's second adversarial-resume case: the peer's content
    /// is now *shorter* than the local `.part` (it shrank or was
    /// replaced), so the resumed `Range: bytes=<len>-` request starts past
    /// the peer's own length and the server answers `416` — proving that
    /// case discards the stale `.part` too (not just an `install`
    /// failure), and that the next run recovers.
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
        let first = sync_with_peer(&local_root, &peer, addr, 1000, &SyncSelection::everything(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(first.blobs_transferred, 0);
        assert!(!part_path.exists(), "stale .part left behind after a 416");

        // Act — second run succeeds cleanly with no `.part` to misresume.
        let second = sync_with_peer(&local_root, &peer, addr, 2000, &SyncSelection::everything(), &no_progress).await.unwrap();

        // Assert
        assert_eq!(second.blobs_transferred, 1);
        assert_eq!(std::fs::read(blob_path(&local_root, &sha)).unwrap(), content);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&local_root);
        let _ = std::fs::remove_dir_all(&remote_root);
    }

    /// R102 finding 1, document tier: `Track` is a small-document class
    /// (`server.rs`'s `MAX_DOCUMENT_BYTES`). Calls `download_item`
    /// directly (no `plan_sync` involved) so the oversized response is
    /// requested deliberately rather than relying on a manifest walk to
    /// surface it. R178: `bounded_bytes`/`download_item` refuse on an
    /// advertised `Content-Length` alone, before a single byte is read — so
    /// the peer here is a raw one-shot server that *claims*
    /// `MAX_DOCUMENT_BYTES + 1` and sends a handful of bytes, never a
    /// real 16 MiB+ allocation.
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

    /// R102 finding 1, session-file tier: `Blob` and `DataParquet` are held
    /// to [`items::MAX_RIDE_FILE_BYTES`]. R178: see the document-tier test above for
    /// why this is a raw claimed-`Content-Length` response rather than a
    /// real 2 GiB+ file.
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

    /// R178, the second requirement `bounded_bytes`'s header check does not
    /// cover: a peer that omits `Content-Length` (here, chunked transfer
    /// encoding) and streams past the cap is caught by the running-total
    /// check inside `download_item`'s read loop, which deletes the `.part`
    /// it had started writing. Uses `download_item_with_cap` with a 4 KiB
    /// cap (R178's suggested seam) rather than a real document/raw-file
    /// cap, so the over-cap body here is a few KiB, not hundreds of MiB.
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

    /// R178, raw-file-tier mirror of the mid-stream test above — same
    /// small-cap seam, `Blob` class instead of `Track`, confirming the
    /// mid-stream check is exercised regardless of which cap tier the item
    /// nominally belongs to (the cap value itself is what's under test).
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
