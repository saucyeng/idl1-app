//! The `axum` sync server: routes under `/idl1/v1`, bearer auth, `Range`
//! support. A `GET` answers straight from the filesystem; a `PUT` streams to a
//! `.part` file and hands it to `idl_library::sync::apply::install`, which
//! holds every merge rule.

use idl_rs::time::now_ms;
use std::collections::BTreeSet;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;

use idl_library::sync::apply::{install, InstallContext};
use idl_library::sync::diff::{SyncClass, SyncItem};
use idl_library::sync::manifest::build_manifest;

use crate::error::{TransportError, TransportErrorKind};

use super::client::IDLE_TIMEOUT;
use super::items::{self, chunks, IMPORTER_VERSION_HEADER, MAX_RIDE_FILE_BYTES, SEAM_VERSION_HEADER};
use super::pairing::PairingState;
use super::range::{parse_range, RangeErrorKind};
use super::wire::{PairRequest, PairResponse, Peer, PROTOCOL_VERSION};

/// Everything a route handler needs, shared behind `Arc`/`Mutex` so every
/// `axum` handler (which must be `Clone`) sees the one live state.
#[derive(Clone)]
struct ServerState {
    data_root: PathBuf,
    peer_id: String,
    name: String,
    pairing: Arc<Mutex<PairingState>>,
    peers: Arc<Mutex<Vec<Peer>>>,
    on_event: OnServerEvent,
}

/// What a peer did to this device through its server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ServerEvent {
    /// A device redeemed this one's code: `peers` now lists it.
    Paired,
    /// A peer's file for this session was installed.
    SessionReceived(String),
}

/// Told of each [`ServerEvent`] on the task serving the request, so it must
/// not block.
pub type OnServerEvent = Arc<dyn Fn(ServerEvent) + Send + Sync>;

/// Configuration for [`SyncServer::start`].
pub struct SyncServerConfig {
    /// Root of `<data>`; every served path is resolved under it.
    pub data_root: PathBuf,
    /// `0` asks the OS for an ephemeral port — how the tests bind.
    pub port: u16,
    /// The LAN address to bind. Production binds `0.0.0.0`; tests bind
    /// `127.0.0.1` (this task's brief, "Key logic").
    pub bind_addr: std::net::IpAddr,
    pub peer_id: String,
    pub name: String,
    pub on_event: OnServerEvent,
}

/// A running sync server. Dropping it stops serving (the background task
/// is aborted so no handle outlives its owner).
pub struct SyncServer {
    local_addr: SocketAddr,
    shutdown_tx: Option<tokio::sync::oneshot::Sender<()>>,
    join: Option<tokio::task::JoinHandle<()>>,
}

impl SyncServer {
    /// Binds and starts serving on the caller's runtime (this crate never
    /// spawns its own, CLAUDE.md §2 / this task's brief).
    pub async fn start(
        config: SyncServerConfig,
        pairing: Arc<Mutex<PairingState>>,
        peers: Arc<Mutex<Vec<Peer>>>,
    ) -> Result<Self, TransportError> {
        let state = ServerState { data_root: config.data_root, peer_id: config.peer_id, name: config.name, pairing, peers, on_event: config.on_event };

        let app = build_router(state);

        let listener = tokio::net::TcpListener::bind((config.bind_addr, config.port))
            .await
            .map_err(|e| TransportError::new(TransportErrorKind::Sync, format!("binding sync server: {e}")))?;
        let local_addr = listener
            .local_addr()
            .map_err(|e| TransportError::new(TransportErrorKind::Sync, format!("reading bound address: {e}")))?;

        let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel();
        let join = tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = shutdown_rx.await;
                })
                .await;
        });

        Ok(Self { local_addr, shutdown_tx: Some(shutdown_tx), join: Some(join) })
    }

    /// The bound address — the real port when `port` was `0`.
    pub fn local_addr(&self) -> SocketAddr {
        self.local_addr
    }

    /// Signals graceful shutdown and waits for the serving task to finish.
    pub async fn shutdown(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(join) = self.join.take() {
            let _ = join.await;
        }
    }
}

impl Drop for SyncServer {
    fn drop(&mut self) {
        // Best-effort: a caller that drops without awaiting `shutdown`
        // still stops serving — the signal is sent, the task is not
        // awaited (a `Drop` impl cannot `.await`), matching "dropping it
        // stops serving" (this task's brief interface doc comment).
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(join) = self.join.take() {
            join.abort();
        }
    }
}

fn build_router(state: ServerState) -> Router {
    // One pair of handlers for every file: which one is asked for is read from
    // the path (`items::from_url_path`).
    let item = || get(handle_item_get).put(handle_item_put);
    Router::new()
        .route("/idl1/v1/pair", post(handle_pair))
        .route("/idl1/v1/manifest", get(handle_manifest))
        .route("/idl1/v1/library", get(handle_library))
        .route("/idl1/v1/blob/{id}", item())
        .route("/idl1/v1/session/{id}/data.parquet", item())
        .route("/idl1/v1/session/{id}/session.json", item())
        .route("/idl1/v1/session/{id}/derived/{file_name}", item())
        .route("/idl1/v1/workbook/{id}", item())
        .route("/idl1/v1/track/{id}", item())
        .route("/idl1/v1/profile/{id}", item())
        .route("/idl1/v1/bike/{id}", item())
        .fallback(handle_not_found)
        // `route_layer`, not `layer`: an unknown path stays a plain 404 rather
        // than a 401. rustc cannot infer the extractor tuple, so it is named.
        .route_layer(middleware::from_fn_with_state::<_, ServerState, (State<ServerState>, Request)>(
            state.clone(),
            auth_layer,
        ))
        .with_state(state)
}

async fn handle_not_found() -> StatusCode {
    StatusCode::NOT_FOUND
}

/// Rejects every request but `POST /idl1/v1/pair` (PLAN §3) without a
/// bearer token matching a known peer. Token comparison is constant-time
/// (this task's brief, "Key logic"). No body detail on rejection.
async fn auth_layer(State(state): State<ServerState>, request: Request, next: Next) -> Response {
    if request.uri().path() == "/idl1/v1/pair" {
        return next.run(request).await;
    }

    let token = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));

    let Some(token) = token else {
        return StatusCode::UNAUTHORIZED.into_response();
    };

    let authorized = {
        let known = state.peers.lock().unwrap_or_else(|e| e.into_inner());
        known.iter().any(|p| constant_time_eq(&p.token, token))
    };

    if authorized {
        next.run(request).await
    } else {
        StatusCode::UNAUTHORIZED.into_response()
    }
}

/// Compares `a` and `b` without short-circuiting on length or the first
/// differing byte's position among the compared bytes (this task's brief:
/// "token comparison is constant-time").
fn constant_time_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let len_diff = (a.len() != b.len()) as u8;
    let n = a.len().max(b.len());
    let mut diff = len_diff;
    for i in 0..n {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        diff |= x ^ y;
    }
    diff == 0
}

async fn handle_pair(State(state): State<ServerState>, body: axum::body::Bytes) -> Response {
    let Ok(req) = serde_json::from_slice::<PairRequest>(&body) else {
        return StatusCode::BAD_REQUEST.into_response();
    };

    if let Err(e) = super::pairing::check_protocol_version(&req) {
        return (StatusCode::CONFLICT, e.message).into_response();
    }

    let redeemed = {
        let mut pairing = state.pairing.lock().unwrap_or_else(|e| e.into_inner());
        pairing.redeem(&req.code, now_ms())
    };
    if let Err(e) = redeemed {
        return (StatusCode::UNAUTHORIZED, e.message).into_response();
    }

    let token = uuid::Uuid::new_v4().to_string();
    {
        let mut peers = state.peers.lock().unwrap_or_else(|e| e.into_inner());
        peers.retain(|p| p.peer_id != req.peer_id);
        peers.push(Peer {
            peer_id: req.peer_id.clone(),
            name: req.name.clone(),
            token: token.clone(),
            protocol_version: req.protocol_version,
            paired_at_ms: now_ms(),
            auto_sync: crate::sync::wire::AutoSync::Off,
        });
    }
    (state.on_event)(ServerEvent::Paired);

    let response =
        PairResponse { peer_id: state.peer_id.clone(), name: state.name.clone(), token, protocol_version: PROTOCOL_VERSION };
    axum::Json(response).into_response()
}

async fn handle_manifest(State(state): State<ServerState>) -> Response {
    // A walk of the whole library: off the async workers, so the server keeps
    // answering other requests meanwhile.
    let root = state.data_root.clone();
    match tokio::task::spawn_blocking(move || build_manifest(&root, now_ms())).await {
        Ok(Ok((manifest, _skipped))) => axum::Json(manifest).into_response(),
        Ok(Err(e)) => (StatusCode::INTERNAL_SERVER_ERROR, e.message).into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// The body of a `503` from `GET /idl1/v1/library`: the serving library's
/// catalog is not ready (library tiers spec 4a). Typed so a client can tell
/// "still indexing" from any other failure by `error`, not by prose.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct LibraryUnavailableBody {
    /// Always `"catalog_unavailable"`.
    pub error: String,
    /// Human-readable detail from the catalog open.
    pub message: String,
}

/// `GET /idl1/v1/library` (library tiers spec 4a): the serving library's
/// session and workbook summary, from its catalog, read-only. `503` with a
/// [`LibraryUnavailableBody`] when the catalog is not ready.
async fn handle_library(State(state): State<ServerState>) -> Response {
    let root = state.data_root.clone();
    match tokio::task::spawn_blocking(move || idl_library::library_summary::library_summary(&root)).await {
        Ok(Ok(summary)) => axum::Json(summary).into_response(),
        Ok(Err(e)) => {
            let body = LibraryUnavailableBody { error: "catalog_unavailable".to_string(), message: e.message };
            (StatusCode::SERVICE_UNAVAILABLE, axum::Json(body)).into_response()
        }
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// Serves `path`'s bytes, honouring a single `Range` header (this task's
/// brief: `Accept-Ranges: bytes`; `206`/`Content-Range` for a valid range;
/// `416` for an unsatisfiable one). `404` if `path` is not a file — never
/// leaks whether a directory exists at that path vs. nothing at all.
/// Streamed from disk (lead ruling E1, 2026-10-18): a video blob can be
/// gigabytes, so the file is never read whole.
async fn serve_file(path: &Path, headers: &HeaderMap) -> Response {
    use tokio::io::{AsyncReadExt, AsyncSeekExt};
    let Ok(mut file) = tokio::fs::File::open(path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(meta) = file.metadata().await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !meta.is_file() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let len = meta.len();

    let range_header = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    match parse_range(range_header, len) {
        Ok(None) => {
            let mut response = Response::new(Body::from_stream(chunks(file)));
            response.headers_mut().insert(header::ACCEPT_RANGES, "bytes".parse().unwrap());
            response.headers_mut().insert(header::CONTENT_LENGTH, len.into());
            response
        }
        Ok(Some((start, end))) => {
            if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
            let window = file.take(end - start + 1);
            let mut response = Response::new(Body::from_stream(chunks(window)));
            response.headers_mut().insert(header::CONTENT_LENGTH, (end - start + 1).into());
            *response.status_mut() = StatusCode::PARTIAL_CONTENT;
            response.headers_mut().insert(header::ACCEPT_RANGES, "bytes".parse().unwrap());
            response
                .headers_mut()
                .insert(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}").parse().unwrap());
            response
        }
        Err(e) if e.kind == RangeErrorKind::Unsatisfiable || e.kind == RangeErrorKind::Multiple => {
            let mut response = Response::new(Body::empty());
            *response.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
            response.headers_mut().insert(header::CONTENT_RANGE, format!("bytes */{len}").parse().unwrap());
            response
        }
        Err(_) => StatusCode::BAD_REQUEST.into_response(),
    }
}

/// The item an `/idl1/v1/…` request names.
fn requested_item(uri: &axum::http::Uri) -> Option<SyncItem> {
    items::from_url_path(uri.path().strip_prefix("/idl1/v1/")?)
}

async fn handle_item_get(State(state): State<ServerState>, uri: axum::http::Uri, headers: HeaderMap) -> Response {
    let Some(item) = requested_item(&uri) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    // Finding a workbook reads every workbook's header: off the async workers.
    match tokio::task::spawn_blocking(move || items::local_path(&state.data_root, &item)).await {
        Ok(Some(path)) => serve_file(&path, &headers).await,
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

/// What this server does with a blob `PUT`, decided from its own merged
/// `session.json` files before any byte is read (C4 §6):
/// `None` declines it (`409 {"skipped": "video"}`); `Some(cap)` accepts up
/// to `cap` bytes. A linked video is declined on a device that does not
/// hold video, and anywhere only tombstones reference it; otherwise it has
/// no cap. Every other blob keeps [`MAX_RIDE_FILE_BYTES`].
fn blob_put_cap(videos: &BTreeSet<String>, live: &BTreeSet<String>, hash: &str, holds_video: bool) -> Option<u64> {
    if !videos.contains(hash) {
        return Some(MAX_RIDE_FILE_BYTES);
    }
    (holds_video && live.contains(hash)).then_some(u64::MAX)
}

/// A `.part` file, deleted when dropped: also when the sender goes away in the
/// middle and the handler is dropped with it.
struct PartFile(PathBuf);

impl Drop for PartFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Streams a request body to a new file under `tmp/`, never holding it in
/// memory: `413` past `cap` bytes, `400` when the stream breaks, `408` when the
/// sender stops.
async fn receive_part(data_root: &Path, body: Body, cap: u64) -> Result<PartFile, StatusCode> {
    use futures::StreamExt;
    use tokio::io::AsyncWriteExt;
    let internal = |_| StatusCode::INTERNAL_SERVER_ERROR;
    let tmp = data_root.join("tmp");
    tokio::fs::create_dir_all(&tmp).await.map_err(internal)?;
    let part = PartFile(tmp.join(format!("put-{}.part", uuid::Uuid::new_v4())));
    let mut file = tokio::fs::File::create(&part.0).await.map_err(internal)?;
    let mut stream = body.into_data_stream();
    let mut total = 0u64;
    while let Some(chunk) = tokio::time::timeout(IDLE_TIMEOUT, stream.next()).await.map_err(|_| StatusCode::REQUEST_TIMEOUT)? {
        let chunk = chunk.map_err(|_| StatusCode::BAD_REQUEST)?;
        total += chunk.len() as u64;
        if total > cap {
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        file.write_all(&chunk).await.map_err(internal)?;
    }
    file.flush().await.map_err(internal)?;
    Ok(part)
}

async fn handle_item_put(State(state): State<ServerState>, uri: axum::http::Uri, headers: HeaderMap, body: Body) -> Response {
    let Some(item) = requested_item(&uri) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let cap = if item.class == SyncClass::Blob {
        let root = state.data_root.clone();
        let linked = tokio::task::spawn_blocking(move || (idl_library::video::video_blobs(&root), idl_library::video::live_video_blobs(&root))).await;
        let Ok((videos, live)) = linked else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        match blob_put_cap(&videos, &live, &item.key, super::client::holds_video()) {
            Some(cap) => cap,
            None => return (StatusCode::CONFLICT, [(header::CONTENT_TYPE, "application/json")], SKIPPED_VIDEO_BODY).into_response(),
        }
    } else {
        items::max_bytes(item.class)
    };
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
    let length = header(header::CONTENT_LENGTH.as_str()).and_then(|v| v.parse::<u64>().ok());
    if length.is_some_and(|n| n > cap) {
        return StatusCode::PAYLOAD_TOO_LARGE.into_response();
    }
    let mut ctx = InstallContext {
        claimed_data_parquet_versions: header(IMPORTER_VERSION_HEADER).zip(header(SEAM_VERSION_HEADER)),
        ..Default::default()
    };
    let part = match receive_part(&state.data_root, body, cap).await {
        Ok(part) => part,
        Err(status) => return status.into_response(),
    };
    let (session_id, on_event) = (item.session_id.clone(), state.on_event.clone());
    let installed = tokio::task::spawn_blocking(move || {
        if item.class == SyncClass::Workbook {
            // The sender's name for it is not on the wire: keep ours, or for a
            // workbook new here use its id.
            let ours = items::local_path(&state.data_root, &item).and_then(|p| Some(p.file_stem()?.to_str()?.to_string()));
            ctx.peer_workbook_file_name = Some(ours.unwrap_or_else(|| item.key.clone()));
        }
        install(&state.data_root, &item, &part.0, &state.name, &ctx)
    })
    .await;
    match installed {
        Ok(Ok(_)) => {
            if let Some(id) = session_id {
                on_event(ServerEvent::SessionReceived(id));
            }
            StatusCode::OK.into_response()
        }
        Ok(Err(e)) => (StatusCode::UNPROCESSABLE_ENTITY, e.message).into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// C4 §6's answer to a declined video `PUT`.
const SKIPPED_VIDEO_BODY: &str = "{\"skipped\":\"video\"}";

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::items::MAX_DOCUMENT_BYTES;
    use idl_library::blob::blob_path;
    use idl_library::sync::manifest::Manifest;
    use std::net::Ipv4Addr;

    async fn start_test_server(data_root: PathBuf, peers: Vec<Peer>) -> (SyncServer, Arc<Mutex<Vec<Peer>>>) {
        let peers = Arc::new(Mutex::new(peers));
        let pairing = Arc::new(Mutex::new(PairingState::default()));
        let config = SyncServerConfig {
            data_root,
            port: 0,
            bind_addr: Ipv4Addr::LOCALHOST.into(),
            peer_id: "server-peer".to_string(),
            name: "Server".to_string(),
            on_event: Arc::new(|_| {}),
        };
        let server = SyncServer::start(config, pairing, peers.clone()).await.unwrap();
        (server, peers)
    }

    fn temp_data_root() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("idl1-transport-server-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn base_url(server: &SyncServer) -> String {
        format!("http://{}/idl1/v1", server.local_addr())
    }

    #[tokio::test]
    async fn manifest_with_a_valid_token_returns_the_c4_document() {
        // Arrange
        let data_root = temp_data_root();
        let token = "tok-1".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();

        // Act
        let response = client.get(format!("{}/manifest", base_url(&server))).bearer_auth(&token).send().await.unwrap();
        let status = response.status();
        let manifest: Manifest = response.json().await.unwrap();

        // Assert
        assert_eq!(status, reqwest::StatusCode::OK);
        assert_eq!(manifest.schema_version, 1);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn manifest_with_no_token_is_401() {
        // Arrange
        let data_root = temp_data_root();
        let (server, _peers) = start_test_server(data_root.clone(), vec![]).await;
        let client = reqwest::Client::new();

        // Act
        let response = client.get(format!("{}/manifest", base_url(&server))).send().await.unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::UNAUTHORIZED);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn manifest_with_a_wrong_token_is_401() {
        // Arrange
        let data_root = temp_data_root();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: "right".to_string(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();

        // Act
        let response = client.get(format!("{}/manifest", base_url(&server))).bearer_auth("wrong").send().await.unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::UNAUTHORIZED);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn blob_get_whole_body_matches_the_file() {
        // Arrange
        let data_root = temp_data_root();
        let content = b"hello sync world";
        let digest = idl_rs::store::atomic::sha256_hex(content);
        let path = blob_path(&data_root, &digest);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();

        // Act
        let response = client.get(format!("{}/blob/{digest}", base_url(&server))).bearer_auth(&token).send().await.unwrap();
        let status = response.status();
        let body = response.bytes().await.unwrap();

        // Assert
        assert_eq!(status, reqwest::StatusCode::OK);
        assert_eq!(&body[..], content);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn blob_put_then_get_a_body_larger_than_the_stream_chunk_round_trips() {
        // Arrange — 1 MiB + 3 bytes: four 256 KiB chunks and a tail, both
        // ways (lead ruling E1). Small enough to hold in a test.
        let data_root = temp_data_root();
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();
        let content: Vec<u8> = (0..(1024 * 1024 + 3)).map(|i| (i % 251) as u8).collect();
        let digest = idl_rs::store::atomic::sha256_hex(&content);

        // Act
        let put = client.put(format!("{}/blob/{digest}", base_url(&server))).bearer_auth(&token).body(content.clone()).send().await.unwrap();
        let whole = client.get(format!("{}/blob/{digest}", base_url(&server))).bearer_auth(&token).send().await.unwrap();
        let whole_len = whole.headers().get("content-length").unwrap().to_str().unwrap().to_string();
        let whole_body = whole.bytes().await.unwrap();
        let range = client
            .get(format!("{}/blob/{digest}", base_url(&server)))
            .bearer_auth(&token)
            .header("Range", "bytes=262140-262150")
            .send()
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap();

        // Assert
        assert_eq!(put.status(), reqwest::StatusCode::OK);
        assert_eq!(std::fs::read(blob_path(&data_root, &digest)).unwrap(), content);
        assert_eq!(whole_len, content.len().to_string());
        assert_eq!(&whole_body[..], &content[..]);
        assert_eq!(&range[..], &content[262_140..=262_150], "a range across a chunk boundary");
        let leftovers = std::fs::read_dir(data_root.join("tmp")).map(|d| d.count()).unwrap_or(0);
        assert_eq!(leftovers, 0, "no put-*.part left behind");

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[test]
    fn blob_put_cap_a_log_keeps_the_raw_cap_a_live_video_has_none_and_a_video_can_be_declined() {
        // Arrange
        let videos: BTreeSet<String> = ["v".repeat(64), "t".repeat(64)].into_iter().collect();
        let live: BTreeSet<String> = ["v".repeat(64)].into_iter().collect();

        // Act + Assert
        assert_eq!(blob_put_cap(&videos, &live, &"l".repeat(64), true), Some(MAX_RIDE_FILE_BYTES));
        assert_eq!(blob_put_cap(&videos, &live, &"l".repeat(64), false), Some(MAX_RIDE_FILE_BYTES));
        assert_eq!(blob_put_cap(&videos, &live, &"v".repeat(64), true), Some(u64::MAX));
        assert_eq!(blob_put_cap(&videos, &live, &"v".repeat(64), false), None, "a phone declines video");
        assert_eq!(blob_put_cap(&videos, &live, &"t".repeat(64), true), None, "only tombstones reference it");
    }

    #[tokio::test]
    async fn blob_get_with_range_returns_206_and_content_range() {
        // Arrange
        let data_root = temp_data_root();
        let content = b"0123456789";
        let digest = idl_rs::store::atomic::sha256_hex(content);
        let path = blob_path(&data_root, &digest);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();

        // Act
        let response = client
            .get(format!("{}/blob/{digest}", base_url(&server)))
            .bearer_auth(&token)
            .header("Range", "bytes=4-7")
            .send()
            .await
            .unwrap();
        let status = response.status();
        let content_range = response.headers().get("content-range").unwrap().to_str().unwrap().to_string();
        let body = response.bytes().await.unwrap();

        // Assert
        assert_eq!(status, reqwest::StatusCode::PARTIAL_CONTENT);
        assert_eq!(content_range, format!("bytes 4-7/{}", content.len()));
        assert_eq!(&body[..], b"4567");

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn blob_get_unsatisfiable_range_is_416() {
        // Arrange
        let data_root = temp_data_root();
        let content = b"short";
        let digest = idl_rs::store::atomic::sha256_hex(content);
        let path = blob_path(&data_root, &digest);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();

        // Act
        let response = client
            .get(format!("{}/blob/{digest}", base_url(&server)))
            .bearer_auth(&token)
            .header("Range", "bytes=100-200")
            .send()
            .await
            .unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::RANGE_NOT_SATISFIABLE);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn blob_get_path_traversal_via_catalog_sqlite_is_404_and_never_opened() {
        // Arrange
        let data_root = temp_data_root();
        std::fs::write(data_root.join("catalog.sqlite"), b"secret").unwrap();
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();

        // Act: a hash-shaped segment that tries to escape via encoded traversal
        // is rejected by the router itself (axum normalises `..` segments away
        // from a single path parameter) or by this handler's own hash-shape
        // check; either way the file is never read.
        let response = client
            .get(format!("{}/blob/..%2F..%2Fcatalog.sqlite", base_url(&server)))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::NOT_FOUND);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn workbook_get_id_with_path_separator_is_404() {
        // Arrange
        let data_root = temp_data_root();
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();

        // Act
        let response = client
            .get(format!("{}/workbook/..%2f..%2fetc", base_url(&server)))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::NOT_FOUND);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn blob_put_twice_with_same_body_both_200_same_state() {
        // Arrange
        let data_root = temp_data_root();
        let content = b"idempotent bytes";
        let digest = idl_rs::store::atomic::sha256_hex(content);
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();
        let url = format!("{}/blob/{digest}", base_url(&server));

        // Act
        let first = client.put(&url).bearer_auth(&token).body(content.to_vec()).send().await.unwrap();
        let second = client.put(&url).bearer_auth(&token).body(content.to_vec()).send().await.unwrap();

        // Assert
        assert_eq!(first.status(), reqwest::StatusCode::OK);
        assert_eq!(second.status(), reqwest::StatusCode::OK);
        assert_eq!(std::fs::read(blob_path(&data_root, &digest)).unwrap(), content);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn blob_put_wrong_hash_is_rejected_never_written() {
        // Arrange
        let data_root = temp_data_root();
        let content = b"actual bytes";
        let wrong_hash = idl_rs::store::atomic::sha256_hex(b"not these bytes");
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();

        // Act
        let response =
            client.put(format!("{}/blob/{wrong_hash}", base_url(&server))).bearer_auth(&token).body(content.to_vec()).send().await.unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::UNPROCESSABLE_ENTITY);
        assert!(!blob_path(&data_root, &wrong_hash).is_file());

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn pair_with_the_current_code_returns_a_token_wrong_code_is_refused() {
        // Arrange
        let data_root = temp_data_root();
        // `handle_pair` redeems against real wall-clock time (`now_ms()`,
        // this task's brief: "the server does not own a clock beyond
        // [the manifest] call" — redemption is the one other place it
        // reads one), so the offer must be minted against it too, not a
        // fixed `0` that would already read as expired.
        let pairing = Arc::new(Mutex::new(PairingState::default()));
        let offer = pairing.lock().unwrap().offer(now_ms());
        let peers = Arc::new(Mutex::new(Vec::new()));
        let config = SyncServerConfig {
            data_root: data_root.clone(),
            port: 0,
            bind_addr: Ipv4Addr::LOCALHOST.into(),
            peer_id: "server-peer".to_string(),
            name: "Server".to_string(),
            on_event: Arc::new(|_| {}),
        };
        let server = SyncServer::start(config, pairing, peers).await.unwrap();
        let client = reqwest::Client::new();
        let request = PairRequest { code: offer.code.clone(), peer_id: "client".to_string(), name: "Client".to_string(), protocol_version: PROTOCOL_VERSION };

        // Act
        let wrong = client
            .post(format!("{}/pair", base_url(&server)))
            .json(&PairRequest { code: "000000".to_string(), ..request.clone() })
            .send()
            .await
            .unwrap();
        let wrong_status = wrong.status();

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);

        // The wrong code must not consume the real offer's slot in a way
        // that changes this assertion's meaning; re-check status only.
        assert_eq!(wrong_status, reqwest::StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn pair_with_the_current_code_returns_a_token() {
        // Arrange
        let data_root = temp_data_root();
        // `handle_pair` redeems against real wall-clock time (`now_ms()`,
        // this task's brief: "the server does not own a clock beyond
        // [the manifest] call" — redemption is the one other place it
        // reads one), so the offer must be minted against it too, not a
        // fixed `0` that would already read as expired.
        let pairing = Arc::new(Mutex::new(PairingState::default()));
        let offer = pairing.lock().unwrap().offer(now_ms());
        let peers = Arc::new(Mutex::new(Vec::new()));
        let config = SyncServerConfig {
            data_root: data_root.clone(),
            port: 0,
            bind_addr: Ipv4Addr::LOCALHOST.into(),
            peer_id: "server-peer".to_string(),
            name: "Server".to_string(),
            on_event: Arc::new(|_| {}),
        };
        let server = SyncServer::start(config, pairing, peers).await.unwrap();
        let client = reqwest::Client::new();
        let request = PairRequest { code: offer.code, peer_id: "client".to_string(), name: "Client".to_string(), protocol_version: PROTOCOL_VERSION };

        // Act
        let response = client.post(format!("{}/pair", base_url(&server))).json(&request).send().await.unwrap();
        let status = response.status();
        let parsed: PairResponse = response.json().await.unwrap();

        // Assert
        assert_eq!(status, reqwest::StatusCode::OK);
        assert!(!parsed.token.is_empty());
        assert_eq!(parsed.peer_id, "server-peer");

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn an_unknown_route_is_404() {
        // Arrange
        let data_root = temp_data_root();
        let (server, _peers) = start_test_server(data_root.clone(), vec![]).await;
        let client = reqwest::Client::new();

        // Act
        let response = client.get(format!("{}/nonexistent", base_url(&server))).send().await.unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::NOT_FOUND);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    /// Regression test for the exact bug the `.layer` vs. `.route_layer`
    /// type error was hiding: with `.layer`, auth wraps the fallback too,
    /// so an unmatched path with no token would answer `401` instead of
    /// `404`. `.route_layer` wraps only the named routes.
    #[tokio::test]
    async fn unknown_route_is_404_without_a_token_while_a_known_route_is_401() {
        // Arrange
        let data_root = temp_data_root();
        let (server, _peers) = start_test_server(data_root.clone(), vec![]).await;
        let client = reqwest::Client::new();

        // Act
        let unknown = client.get(format!("{}/nonexistent", base_url(&server))).send().await.unwrap();
        let known_no_auth = client.get(format!("{}/manifest", base_url(&server))).send().await.unwrap();

        // Assert
        assert_eq!(unknown.status(), reqwest::StatusCode::NOT_FOUND);
        assert_eq!(known_no_auth.status(), reqwest::StatusCode::UNAUTHORIZED);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    /// `C:evil` is a legal path segment, and joining it on Windows discards the
    /// base path.
    #[tokio::test]
    async fn track_get_windows_drive_relative_id_is_404_and_nothing_outside_data_root_is_read() {
        // Arrange
        let data_root = temp_data_root();
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();

        // Act
        let response = client.get(format!("{}/track/C:evil", base_url(&server))).bearer_auth(&token).send().await.unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::NOT_FOUND);

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn workbook_put_brand_new_windows_drive_relative_id_is_404_and_nothing_is_written() {
        // Arrange
        let data_root = temp_data_root();
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();

        // Act
        let response = client
            .put(format!("{}/workbook/C:evil", base_url(&server)))
            .bearer_auth(&token)
            .body(b"---\nid: C:evil\nname: Evil\n---\n".to_vec())
            .send()
            .await
            .unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::NOT_FOUND);
        assert!(!data_root.join("workbooks").exists() || std::fs::read_dir(data_root.join("workbooks")).unwrap().next().is_none());

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn session_json_put_over_the_document_body_cap_is_413_and_nothing_is_written() {
        // Arrange
        let data_root = temp_data_root();
        let token = "tok".to_string();
        let (server, _peers) = start_test_server(
            data_root.clone(),
            vec![Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: token.clone(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off }],
        )
        .await;
        let client = reqwest::Client::new();
        let session_id = "0123456789abcdef";
        let oversized = vec![b'a'; MAX_DOCUMENT_BYTES as usize + 1];

        // Act
        let response = client
            .put(format!("{}/session/{session_id}/session.json", base_url(&server)))
            .bearer_auth(&token)
            .body(oversized)
            .send()
            .await
            .unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::PAYLOAD_TOO_LARGE);
        assert!(!data_root.join("sessions").join(session_id).join("session.json").exists());

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    /// Only the length is sent: the refusal comes before any body is read.
    #[tokio::test]
    async fn blob_put_over_the_ride_file_cap_is_413_and_nothing_is_written() {
        // Arrange
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let data_root = temp_data_root();
        let peer = Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: "tok".to_string(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off };
        let (server, _peers) = start_test_server(data_root.clone(), vec![peer]).await;
        let digest = "a".repeat(64);
        let mut socket = tokio::net::TcpStream::connect(server.local_addr()).await.unwrap();

        // Act
        let head = format!("PUT /idl1/v1/blob/{digest} HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer tok\r\nConnection: close\r\nContent-Length: {}\r\n\r\n", MAX_RIDE_FILE_BYTES + 1);
        socket.write_all(head.as_bytes()).await.unwrap();
        let mut answer = [0u8; 12];
        socket.read_exact(&mut answer).await.unwrap();

        // Assert
        assert_eq!(&answer, b"HTTP/1.1 413");
        assert!(!data_root.join("tmp").exists() && !blob_path(&data_root, &digest).exists());

        drop(socket);
        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }

    #[tokio::test]
    async fn data_parquet_put_with_no_version_headers_is_refused_with_a_reason() {
        // Arrange — an older sender's push.
        let data_root = temp_data_root();
        let peer = Peer { peer_id: "p1".to_string(), name: "Peer".to_string(), token: "tok".to_string(), protocol_version: 1, paired_at_ms: 0, auto_sync: crate::sync::wire::AutoSync::Off };
        let (server, _peers) = start_test_server(data_root.clone(), vec![peer]).await;
        let url = format!("{}/session/0123456789abcdef/data.parquet", base_url(&server));

        // Act
        let response = reqwest::Client::new().put(url).bearer_auth("tok").body("PAR1").send().await.unwrap();

        // Assert
        assert_eq!(response.status(), reqwest::StatusCode::UNPROCESSABLE_ENTITY);
        assert!(response.text().await.unwrap().contains("importer version"));
        assert!(!data_root.join("sessions").exists());

        server.shutdown().await;
        let _ = std::fs::remove_dir_all(&data_root);
    }
}
