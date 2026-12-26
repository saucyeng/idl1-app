//! LAN sync commands (C3 §3.9): thin over [`crate::sync`], which owns every
//! device, and `idl1-transport`, which holds the wire. The app names the device
//! it means; nothing here guesses which one offered a code.

use std::collections::HashMap;
use std::time::Duration;

use idl1_transport::sync::{self as lan, AutoSync, SyncSelection};
use idl_library::sync::ids::{is_valid_id, IdClass};
use idl_rs::time::now_ms;

use crate::error::{IpcError, IpcErrorKind};
use crate::state::DataDir;
use crate::sync::{PeerStatus, SyncResult, SyncState, SyncStatus};

/// Sends the [`SyncStatus`] now and after every change (C3 §3.9).
#[tauri::command]
pub fn sync_watch(on_status: tauri::ipc::Channel<SyncStatus>, state: tauri::State<'_, SyncState>) {
    state.peers.watch(on_status);
}

/// Syncs with a paired device: `selection`, or everything both ways without
/// one. How it is going is in the watched status.
#[tauri::command]
pub async fn sync_now(peer_id: String, selection: Option<SyncSelection>, state: tauri::State<'_, SyncState>) -> Result<SyncResult, IpcError> {
    let selection = selection.unwrap_or_default();
    check_ids(&selection)?;
    state.peers.run(&peer_id, &selection).await
}

/// Stops the sync running with a device; `sync_now` then returns what moved.
#[tauri::command]
pub fn cancel_sync(peer_id: String, state: tauri::State<'_, SyncState>) {
    state.peers.cancel(&peer_id);
}

/// Refuses a selection naming something that is not a session or workbook id:
/// the ids become file paths.
fn check_ids(selection: &SyncSelection) -> Result<(), IpcError> {
    let ids = [(&selection.sessions, IdClass::Session, "session"), (&selection.workbooks, IdClass::Uuid, "workbook")];
    for (ids, class, what) in ids {
        if let Some(bad) = ids.iter().flatten().find(|id| !is_valid_id(id, class)) {
            return Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("malformed {what} id: {bad:?}")));
        }
    }
    Ok(())
}

/// A code for the other device to type, replacing any earlier one.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct PairingCode {
    /// Six decimal digits, leading zeros kept.
    pub code: String,
    /// When the code stops working, ms since the Unix epoch.
    pub expires_at_ms: i64,
}

fn offer(state: &SyncState) -> PairingCode {
    let offer = state.pairing.lock().unwrap_or_else(|e| e.into_inner()).offer(now_ms());
    PairingCode { code: offer.code, expires_at_ms: offer.expires_at_ms }
}

/// Offers a pairing code (C3 §3.9).
#[tauri::command]
pub fn start_pairing(state: tauri::State<'_, SyncState>) -> PairingCode {
    offer(&state)
}

/// A pairing code as a link for a QR code.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct PairingLink {
    /// `idl1://pair?…`, with this device's id, name and addresses.
    pub link: String,
    #[serde(flatten)]
    pub offer: PairingCode,
    /// The addresses in the link, `ip:port`, to show beside it.
    pub addrs: Vec<String>,
}

/// Offers a pairing code as a link (C3 §3.9).
#[tauri::command]
pub fn pairing_link(state: tauri::State<'_, SyncState>) -> Result<PairingLink, IpcError> {
    let addrs = lan::lan_addrs(state.server.local_addr().port());
    if addrs.is_empty() {
        return Err(IpcError::new(IpcErrorKind::Sync, "this computer has no LAN address: connect it to the same network as the phone"));
    }
    let offer = offer(&state);
    let lan::Identity { peer_id, name } = state.peers.status().this_device;
    let link = lan::PairingLink { peer_id, name, code: offer.code.clone(), addrs };
    Ok(PairingLink { link: lan::build_link(&link), offer, addrs: link.addrs.iter().map(|a| a.to_string()).collect() })
}

/// How long one address in a pairing link gets to answer.
const LINK_PAIR_TIMEOUT: Duration = Duration::from_secs(5);

/// Pairs using a link from a QR code, trying each address it carries (C3
/// §3.9). The device can then be synced with even where mDNS can't see it.
#[tauri::command]
pub async fn pair_with_link(link: String, state: tauri::State<'_, SyncState>) -> Result<PeerStatus, IpcError> {
    let link = lan::parse_link(&link)?;
    let mut last_error = IpcError::new(IpcErrorKind::Sync, "no address in the pairing link answered");
    for addr in link.addrs {
        match tokio::time::timeout(LINK_PAIR_TIMEOUT, state.peers.pair(addr, link.code.clone())).await {
            Ok(Ok(peer)) => return Ok(peer),
            Ok(Err(e)) => last_error = e,
            Err(_) => last_error = IpcError::new(IpcErrorKind::Sync, format!("{addr} did not answer within {} s", LINK_PAIR_TIMEOUT.as_secs())),
        }
    }
    Err(last_error)
}

/// Checked before any request is sent.
fn validate_pairing_code(code: &str) -> Result<(), IpcError> {
    if code.len() == 6 && code.chars().all(|c| c.is_ascii_digit()) {
        Ok(())
    } else {
        Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("pairing code must be exactly six digits, got {code:?}")))
    }
}

/// Pairs with a visible device using the code on its screen (C3 §3.9).
#[tauri::command]
pub async fn pair_peer(peer_id: String, code: String, state: tauri::State<'_, SyncState>) -> Result<PeerStatus, IpcError> {
    validate_pairing_code(&code)?;
    state.peers.pair(state.peers.address(&peer_id)?, code).await
}

/// Forgets a paired device and its token (C3 §3.9).
#[tauri::command(async)]
pub fn unpair_peer(peer_id: String, state: tauri::State<'_, SyncState>) -> Result<(), IpcError> {
    state.peers.unpair(&peer_id)
}

/// Sets what this device syncs with a paired one on its own (C3 §3.9).
#[tauri::command(async)]
pub fn set_peer_auto_sync(peer_id: String, rule: AutoSync, state: tauri::State<'_, SyncState>) -> Result<(), IpcError> {
    state.peers.set_auto_sync(&peer_id, rule)
}

/// Renames this device and announces the new name (C3 §3.9). A device already
/// paired with it keeps the name it was given then.
#[tauri::command(async)]
pub fn set_sync_device_name(name: String, state: tauri::State<'_, SyncState>) -> Result<String, IpcError> {
    let stored = state.peers.rename(&name)?;
    state.advertise();
    Ok(stored)
}

/// How a browsed row compares with this device's own copy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HereStatus {
    /// This device has no copy.
    Absent,
    /// This device has the same content (equal hashes).
    Same,
    /// This device has a copy with different content.
    Differs,
}

/// One session row of `peer_library`: the peer's summary row (its fields
/// flattened in: `session_id`, `timestamp_utc_ms`, `duration_ms`,
/// `venue_name`, `event_name`, `rider`, `bike`, `tag`, `source_format`,
/// `lap_count`, `size_bytes`) plus `here`.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct PeerLibrarySessionDto {
    #[serde(flatten)]
    pub session: idl_library::library_summary::LibrarySession,
    /// Against this device's copy: `data.parquet` and `session.json` hashes
    /// both equal is `same`.
    pub here: HereStatus,
}

/// One workbook row of `peer_library`: the peer's summary row (`workbook_id`,
/// `file_name`, `size_bytes`, `updated_at_ms`) plus `here`.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct PeerLibraryWorkbookDto {
    #[serde(flatten)]
    pub workbook: idl_library::library_summary::LibraryWorkbook,
    /// Against this device's copy, compared by sha256.
    pub here: HereStatus,
}

/// `peer_library`'s return: the peer's library summary with each row's `here` status.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct PeerLibraryDto {
    /// The summary document's `schema_version`.
    pub schema_version: u32,
    /// Most recent recording first.
    pub sessions: Vec<PeerLibrarySessionDto>,
    /// By display name.
    pub workbooks: Vec<PeerLibraryWorkbookDto>,
}

/// Classifies each row of the peer's `summary` against `local` (this device's
/// manifest), using `remote` (the peer's manifest) for the peer's hashes.
/// A session is `Absent` with no local entry; `Differs` when the local copy
/// has no `data.parquet` (a pull repairs it, whatever the peer has) or the
/// peer's manifest no longer lists it; `Same` when its `data.parquet`
/// identity (source blob, importer and seam-correction versions) and its
/// `session.json` hash both equal the peer's (a `session.json` missing on
/// both sides counts as equal); `Differs` otherwise. A workbook is compared
/// by sha256 the same way.
pub(crate) fn peer_library_dto(
    summary: idl_library::library_summary::LibrarySummary,
    remote: &idl_library::sync::manifest::Manifest,
    local: &idl_library::sync::manifest::Manifest,
) -> PeerLibraryDto {
    use idl_library::sync::manifest::SessionEntry;
    let local_sessions: HashMap<&str, &SessionEntry> = local.sessions.iter().map(|s| (s.session_id.as_str(), s)).collect();
    let remote_sessions: HashMap<&str, &SessionEntry> = remote.sessions.iter().map(|s| (s.session_id.as_str(), s)).collect();
    let local_workbooks: HashMap<&str, &str> = local.workbooks.iter().map(|w| (w.workbook_id.as_str(), w.sha256.as_str())).collect();
    let remote_workbooks: HashMap<&str, &str> = remote.workbooks.iter().map(|w| (w.workbook_id.as_str(), w.sha256.as_str())).collect();

    // `data.parquet` by what it is a function of, `session.json` by content.
    let hashes = |e: &SessionEntry| {
        (
            e.data_parquet.as_ref().map(|d| (d.blob_sha256.clone(), d.importer_version.clone(), d.seam_correction_version.clone())),
            e.session_json.as_ref().map(|j| j.sha256.clone()),
        )
    };
    let sessions = summary
        .sessions
        .into_iter()
        .map(|session| {
            let here = match local_sessions.get(session.session_id.as_str()) {
                None => HereStatus::Absent,
                Some(mine) if mine.data_parquet.is_none() => HereStatus::Differs,
                Some(mine) => match remote_sessions.get(session.session_id.as_str()) {
                    Some(theirs) if hashes(mine) == hashes(theirs) => HereStatus::Same,
                    _ => HereStatus::Differs,
                },
            };
            PeerLibrarySessionDto { session, here }
        })
        .collect();
    let workbooks = summary
        .workbooks
        .into_iter()
        .map(|workbook| {
            let here = match local_workbooks.get(workbook.workbook_id.as_str()) {
                None => HereStatus::Absent,
                Some(mine) if remote_workbooks.get(workbook.workbook_id.as_str()) == Some(mine) => HereStatus::Same,
                Some(_) => HereStatus::Differs,
            };
            PeerLibraryWorkbookDto { workbook, here }
        })
        .collect();
    PeerLibraryDto { schema_version: summary.schema_version, sessions, workbooks }
}

/// A paired device's library, each row compared with this one (C3 §3.9).
/// `sync` while that device is still indexing it.
#[tauri::command]
pub async fn peer_library(peer_id: String, state: tauri::State<'_, SyncState>, data_dir: tauri::State<'_, DataDir>) -> Result<PeerLibraryDto, IpcError> {
    let (peer, addr) = state.peers.reach(&peer_id)?;

    // The local manifest walks the library: start it before the network round
    // trips so the two overlap.
    let root = data_dir.0.clone();
    let local = tauri::async_runtime::spawn_blocking(move || idl_library::sync::manifest::build_manifest(&root, now_ms()));
    let summary = lan::fetch_library(addr, &peer).await?;
    let remote = lan::fetch_peer_manifest(addr, &peer).await?;
    let local = local
        .await
        .map_err(|e| IpcError::new(IpcErrorKind::Internal, format!("building the local manifest: {e}")))?
        .map_err(|e| IpcError::new(IpcErrorKind::Io, format!("building the local manifest: {}", e.message)))?
        .0;
    Ok(peer_library_dto(summary, &remote, &local))
}

#[cfg(test)]
mod tests {
    use super::*;
    use idl_library::library_summary::{LibrarySession, LibrarySummary, LibraryWorkbook};
    use idl_library::sync::manifest::{DataParquetEntry, Manifest, SessionEntry, SessionJsonEntry, WorkbookEntry};

    fn manifest(sessions: Vec<SessionEntry>, workbooks: Vec<WorkbookEntry>) -> Manifest {
        Manifest { schema_version: 1, generated_at_ms: 0, blobs: Vec::new(), sessions, workbooks, tracks: Vec::new(), profiles: Vec::new(), bikes: Vec::new() }
    }

    /// `parquet_source` is the `data.parquet`'s source blob.
    fn session_entry(id: &str, parquet_source: &str, json_hash: &str) -> SessionEntry {
        SessionEntry {
            session_id: id.to_string(),
            data_parquet: Some(DataParquetEntry {
                sha256: String::new(),
                size_bytes: 1,
                importer_version: "1.0.0".to_string(),
                seam_correction_version: "v1".to_string(),
                engine_version: "1.0.0".to_string(),
                blob_sha256: Some(parquet_source.to_string()),
            }),
            derived: Vec::new(),
            session_json: Some(SessionJsonEntry { sha256: json_hash.to_string(), size_bytes: 1, updated_at_ms: 0 }),
        }
    }

    fn workbook_entry(id: &str, sha: &str) -> WorkbookEntry {
        WorkbookEntry { workbook_id: id.to_string(), file_name: id.to_string(), sha256: sha.to_string(), size_bytes: 1, updated_at_ms: 0 }
    }

    fn library_session(id: &str) -> LibrarySession {
        LibrarySession {
            session_id: id.to_string(),
            timestamp_utc_ms: 5,
            duration_ms: Some(6),
            venue_name: Some("Hill".to_string()),
            event_name: None,
            rider: None,
            bike: None,
            tag: None,
            source_format: "idl0".to_string(),
            lap_count: None,
            size_bytes: 7,
        }
    }

    #[test]
    fn peer_library_dto_each_session_is_absent_same_or_differs_against_the_local_manifest() {
        // Arrange
        let summary = LibrarySummary {
            schema_version: 1,
            sessions: vec![library_session("aa"), library_session("bb"), library_session("cc"), library_session("dd")],
            workbooks: Vec::new(),
        };
        let remote = manifest(
            vec![session_entry("aa", "p1", "j1"), session_entry("bb", "p2", "j2"), session_entry("cc", "p3", "j3"), session_entry("dd", "p4", "j4")],
            Vec::new(),
        );
        let local = manifest(
            vec![session_entry("bb", "p2", "j2"), session_entry("cc", "p3", "OTHER-json"), session_entry("dd", "OTHER-parquet", "j4")],
            Vec::new(),
        );

        // Act
        let dto = peer_library_dto(summary, &remote, &local);

        // Assert
        let status: Vec<(&str, HereStatus)> = dto.sessions.iter().map(|s| (s.session.session_id.as_str(), s.here)).collect();
        assert_eq!(
            status,
            vec![("aa", HereStatus::Absent), ("bb", HereStatus::Same), ("cc", HereStatus::Differs), ("dd", HereStatus::Differs)]
        );
    }

    #[test]
    fn peer_library_dto_a_session_the_peers_manifest_no_longer_lists_differs_when_held_here() {
        // Arrange
        let summary = LibrarySummary { schema_version: 1, sessions: vec![library_session("aa")], workbooks: Vec::new() };
        let remote = manifest(Vec::new(), Vec::new());
        let local = manifest(vec![session_entry("aa", "p", "j")], Vec::new());

        // Act
        let dto = peer_library_dto(summary, &remote, &local);

        // Assert
        assert_eq!(dto.sessions[0].here, HereStatus::Differs);
    }

    #[test]
    fn peer_library_dto_each_workbook_is_compared_by_sha256() {
        // Arrange
        let workbook = |id: &str| LibraryWorkbook { workbook_id: id.to_string(), file_name: id.to_string(), size_bytes: 1, updated_at_ms: 2 };
        let summary = LibrarySummary { schema_version: 1, sessions: Vec::new(), workbooks: vec![workbook("w1"), workbook("w2"), workbook("w3")] };
        let remote = manifest(Vec::new(), vec![workbook_entry("w1", "x"), workbook_entry("w2", "y"), workbook_entry("w3", "z")]);
        let local = manifest(Vec::new(), vec![workbook_entry("w2", "y"), workbook_entry("w3", "changed")]);

        // Act
        let dto = peer_library_dto(summary, &remote, &local);

        // Assert
        let status: Vec<HereStatus> = dto.workbooks.iter().map(|w| w.here).collect();
        assert_eq!(status, vec![HereStatus::Absent, HereStatus::Same, HereStatus::Differs]);
    }

    #[test]
    fn peer_library_dto_serialises_the_summary_row_fields_flat_with_here() {
        // Arrange
        let summary = LibrarySummary {
            schema_version: 1,
            sessions: vec![library_session("aa")],
            workbooks: vec![LibraryWorkbook { workbook_id: "w".to_string(), file_name: "f".to_string(), size_bytes: 1, updated_at_ms: 2 }],
        };
        let empty = manifest(Vec::new(), Vec::new());

        // Act
        let json = serde_json::to_value(peer_library_dto(summary, &empty, &empty)).unwrap();

        // Assert
        let keys = |v: &serde_json::Value| {
            let mut k: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
            k.sort();
            k
        };
        assert_eq!(keys(&json), vec!["schema_version", "sessions", "workbooks"]);
        assert_eq!(
            keys(&json["sessions"][0]),
            vec!["bike", "duration_ms", "event_name", "here", "lap_count", "rider", "session_id", "size_bytes", "source_format", "tag", "timestamp_utc_ms", "venue_name"]
        );
        assert_eq!(keys(&json["workbooks"][0]), vec!["file_name", "here", "size_bytes", "updated_at_ms", "workbook_id"]);
        assert_eq!(json["sessions"][0]["here"], "absent");
        assert!(json["sessions"][0]["rider"].is_null());
    }

    #[test]
    fn pair_peer_a_malformed_code_invalid_argument_no_request_sent() {
        // Arrange / Act — too short, and not sent to any peer: this
        // validator runs before `pair_peer` ever locks `state.discovered`
        // or builds a request.
        let result = validate_pairing_code("12a45");

        // Assert
        assert_eq!(result.unwrap_err().kind, IpcErrorKind::InvalidArgument);
    }

    #[test]
    fn check_ids_a_malformed_session_or_workbook_id_is_named_and_refused() {
        // Arrange
        let selection = |json| serde_json::from_value::<SyncSelection>(json).unwrap();
        let bad_session = selection(serde_json::json!({ "direction": "pull", "sessions": ["0123456789abcdef", "../etc"] }));
        let bad_workbook = selection(serde_json::json!({ "direction": "pull", "workbooks": ["not-a-uuid"] }));
        let good = selection(serde_json::json!({ "direction": "push", "sessions": ["0123456789abcdef"], "workbooks": ["4d5e6f7a-8b9c-4d4e-af5a-6b7c8d9e0f1a"], "absent_only": true }));

        // Act
        let (session, workbook) = (check_ids(&bad_session).unwrap_err(), check_ids(&bad_workbook).unwrap_err());

        // Assert
        assert_eq!((session.kind, workbook.kind), (IpcErrorKind::InvalidArgument, IpcErrorKind::InvalidArgument));
        assert!(session.message.contains("../etc"), "{}", session.message);
        assert!(workbook.message.contains("not-a-uuid"), "{}", workbook.message);
        assert!(check_ids(&good).is_ok());
    }

    fn here_of(local: SessionEntry, remote: SessionEntry) -> HereStatus {
        let summary = LibrarySummary { schema_version: 1, sessions: vec![library_session("aa")], workbooks: Vec::new() };
        peer_library_dto(summary, &manifest(vec![remote], Vec::new()), &manifest(vec![local], Vec::new())).sessions[0].here
    }

    #[test]
    fn peer_library_dto_a_local_session_without_data_parquet_differs_whatever_the_peer_has() {
        // Arrange
        let mut no_parquet = session_entry("aa", "p", "j");
        no_parquet.data_parquet = None;
        let mut peer_no_parquet = session_entry("aa", "p", "j");
        peer_no_parquet.data_parquet = None;

        // Act
        let against_parquet = here_of(no_parquet.clone(), session_entry("aa", "p", "j"));
        let against_none = here_of(no_parquet, peer_no_parquet);

        // Assert
        assert_eq!(against_parquet, HereStatus::Differs);
        assert_eq!(against_none, HereStatus::Differs);
    }

    #[test]
    fn peer_library_dto_a_local_parquet_against_a_peer_without_one_differs() {
        // Arrange
        let mut peer_no_parquet = session_entry("aa", "p", "j");
        peer_no_parquet.data_parquet = None;

        // Act
        let here = here_of(session_entry("aa", "p", "j"), peer_no_parquet);

        // Assert
        assert_eq!(here, HereStatus::Differs);
    }

    #[test]
    fn peer_library_dto_same_source_and_versions_one_side_hashed_by_an_older_build_is_same() {
        // Arrange — an older peer still sends the parquet's content hash.
        let mut theirs = session_entry("aa", "blob1", "j");
        theirs.data_parquet.as_mut().unwrap().sha256 = "an-older-builds-hash".to_string();

        // Act
        let here = here_of(session_entry("aa", "blob1", "j"), theirs);

        // Assert
        assert_eq!(here, HereStatus::Same);
    }

    #[test]
    fn peer_library_dto_newer_importer_version_on_the_peer_differs() {
        // Arrange
        let mut theirs = session_entry("aa", "blob1", "j");
        theirs.data_parquet.as_mut().unwrap().importer_version = "1.1.0".to_string();

        // Act
        let here = here_of(session_entry("aa", "blob1", "j"), theirs);

        // Assert
        assert_eq!(here, HereStatus::Differs);
    }

    #[test]
    fn peer_library_dto_session_json_missing_on_both_sides_with_equal_parquet_is_same_and_on_one_side_differs() {
        // Arrange
        let mut local_no_json = session_entry("aa", "p", "j");
        local_no_json.session_json = None;
        let mut peer_no_json = session_entry("aa", "p", "j");
        peer_no_json.session_json = None;

        // Act
        let both_missing = here_of(local_no_json.clone(), peer_no_json);
        let one_missing = here_of(local_no_json, session_entry("aa", "p", "j"));

        // Assert
        assert_eq!(both_missing, HereStatus::Same);
        assert_eq!(one_missing, HereStatus::Differs);
    }
}
