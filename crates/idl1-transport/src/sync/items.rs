//! One synced file, as both ends see it: its path on the wire, its path on
//! disk, how large it may be, and the headers sent with it.

use std::path::{Path, PathBuf};

use idl_library::blob::blob_path;
use idl_library::sync::apply::find_local_workbook;
use idl_library::sync::diff::{SyncClass, SyncItem};
use idl_library::sync::ids::{is_valid_id, safe_join, IdClass};
use tokio::io::{AsyncRead, AsyncReadExt};

/// Largest `session.json`, workbook, track, profile, bike or manifest, bytes.
/// All are text of a few hundred KB at most.
pub const MAX_DOCUMENT_BYTES: u64 = 16 * 1024 * 1024;

/// Largest raw log, `data.parquet` or derived channel, bytes, sent or
/// received. They stream to disk, so this bounds disk, not memory. A 3 h
/// 14 min ride's `data.parquet` is 729 MB; at that rate 2 GiB is about 9 h.
/// A linked video has no limit.
pub const MAX_RIDE_FILE_BYTES: u64 = 2 * 1024 * 1024 * 1024;

/// Sent with a pushed `data.parquet`: the importer version that wrote it. The
/// receiver refuses a file that carries another, or a push without it.
pub const IMPORTER_VERSION_HEADER: &str = "x-idl1-importer-version";
/// Sent with [`IMPORTER_VERSION_HEADER`]: the seam-correction version.
pub const SEAM_VERSION_HEADER: &str = "x-idl1-seam-correction-version";

/// Bytes read per chunk when streaming a file onto the wire.
const STREAM_CHUNK_BYTES: usize = 256 * 1024;

/// The size limit of a file of this class, bytes.
pub fn max_bytes(class: SyncClass) -> u64 {
    match class {
        SyncClass::Blob | SyncClass::DataParquet | SyncClass::Derived => MAX_RIDE_FILE_BYTES,
        SyncClass::SessionJson | SyncClass::Workbook | SyncClass::Track | SyncClass::Profile | SyncClass::Bike => MAX_DOCUMENT_BYTES,
    }
}

/// `true` if the item's ids have the shape its class requires. Everything
/// below builds a path from them, and they come from the other device.
pub fn is_well_formed(item: &SyncItem) -> bool {
    let session_ok = item.session_id.as_deref().is_some_and(|id| is_valid_id(id, IdClass::Session));
    let hash_ok = item.key.len() == 64 && is_valid_id(&item.key, IdClass::Session);
    match item.class {
        SyncClass::Blob => hash_ok,
        SyncClass::Derived => hash_ok && session_ok,
        SyncClass::DataParquet | SyncClass::SessionJson => session_ok,
        SyncClass::Workbook | SyncClass::Track | SyncClass::Profile => is_valid_id(&item.key, IdClass::Uuid),
        SyncClass::Bike => idl_library::bikelog::is_valid_id(&item.key),
    }
}

/// The item's path under `/idl1/v1/`, the inverse of [`from_url_path`].
pub fn url_path(item: &SyncItem) -> String {
    let (key, session) = (&item.key, item.session_id.as_deref().unwrap_or_default());
    match item.class {
        SyncClass::Blob => format!("blob/{key}"),
        SyncClass::Derived => format!("session/{session}/derived/{key}.parquet"),
        SyncClass::DataParquet => format!("session/{session}/data.parquet"),
        SyncClass::SessionJson => format!("session/{session}/session.json"),
        SyncClass::Workbook => format!("workbook/{key}"),
        SyncClass::Track => format!("track/{key}"),
        SyncClass::Profile => format!("profile/{key}"),
        SyncClass::Bike => format!("bike/{key}"),
    }
}

/// The item a request path under `/idl1/v1/` names, `None` when it names none
/// or its ids are malformed. `size_bytes` is 0: the path does not say.
pub fn from_url_path(path: &str) -> Option<SyncItem> {
    let segments: Vec<&str> = path.split('/').collect();
    let (class, key, session_id) = match segments[..] {
        ["blob", key] => (SyncClass::Blob, key, None),
        ["session", id, "derived", file] => (SyncClass::Derived, file.strip_suffix(".parquet")?, Some(id)),
        ["session", id, "data.parquet"] => (SyncClass::DataParquet, id, Some(id)),
        ["session", id, "session.json"] => (SyncClass::SessionJson, id, Some(id)),
        ["workbook", key] => (SyncClass::Workbook, key, None),
        ["track", key] => (SyncClass::Track, key, None),
        ["profile", key] => (SyncClass::Profile, key, None),
        ["bike", key] => (SyncClass::Bike, key, None),
        _ => return None,
    };
    let item = SyncItem { class, key: key.to_string(), session_id: session_id.map(str::to_string), size_bytes: 0 };
    is_well_formed(&item).then_some(item)
}

/// Where this library keeps the item, `None` when it has no copy whose name
/// can be worked out or the item is malformed. The file may not exist.
pub fn local_path(data_root: &Path, item: &SyncItem) -> Option<PathBuf> {
    if !is_well_formed(item) {
        return None;
    }
    let (key, session) = (item.key.as_str(), item.session_id.as_deref().unwrap_or_default());
    match item.class {
        SyncClass::Blob => Some(blob_path(data_root, key)),
        SyncClass::Derived => safe_join(data_root, &["sessions", session, "derived", &format!("{key}.parquet")]),
        SyncClass::DataParquet => safe_join(data_root, &["sessions", session, "data.parquet"]),
        SyncClass::SessionJson => safe_join(data_root, &["sessions", session, "session.json"]),
        SyncClass::Workbook => find_local_workbook(data_root, key).map(|(path, _)| path),
        SyncClass::Track => idl_rs::track_artifact::path::existing_track_file(data_root, key),
        SyncClass::Profile => safe_join(data_root, &["profiles", &format!("{key}.idl0p")]),
        SyncClass::Bike => safe_join(data_root, &["bikes", &format!("{key}.json")]),
    }
}

/// A file, or a window of one, as a stream of chunks, for a body that must not
/// be held in memory.
pub fn chunks<R: AsyncRead + Unpin + Send + 'static>(reader: R) -> impl futures::Stream<Item = std::io::Result<Vec<u8>>> + Send + 'static {
    futures::stream::unfold(Some(reader), |state| async move {
        let mut reader = state?;
        let mut buf = vec![0u8; STREAM_CHUNK_BYTES];
        match reader.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok(buf), Some(reader)))
            }
            Err(e) => Some((Err(e), None)),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const UUID: &str = "9f3c1e2d-4b6a-4f1c-9c3d-2a7e8f9b0c1d";

    fn item(class: SyncClass, key: &str, session_id: Option<&str>) -> SyncItem {
        SyncItem { class, key: key.to_string(), session_id: session_id.map(str::to_string), size_bytes: 0 }
    }

    #[test]
    fn from_url_path_every_class_reads_back_what_url_path_wrote() {
        // Arrange
        let (hash, session) = ("a".repeat(64), "0123456789abcdef");
        let items = [
            item(SyncClass::Blob, &hash, None),
            item(SyncClass::Derived, &hash, Some(session)),
            item(SyncClass::DataParquet, session, Some(session)),
            item(SyncClass::SessionJson, session, Some(session)),
            item(SyncClass::Workbook, UUID, None),
            item(SyncClass::Track, UUID, None),
            item(SyncClass::Profile, UUID, None),
            item(SyncClass::Bike, "gt", None),
        ];

        // Act + Assert
        for item in items {
            assert_eq!(from_url_path(&url_path(&item)), Some(item));
        }
    }

    #[test]
    fn from_url_path_a_malformed_id_or_an_unknown_path_is_none() {
        // Act + Assert
        for path in ["blob/abc", "session/s1:h/data.parquet", "session/../session.json", "workbook/not-a-uuid", "track/C:foo", "catalog.sqlite", ""] {
            assert_eq!(from_url_path(path), None, "{path}");
        }
    }
    #[test]
    fn max_bytes_a_729_mb_ride_file_and_its_raw_log_fit() {
        // Arrange
        let ride_bytes = 729_366_780;

        // Act
        let caps = [SyncClass::DataParquet, SyncClass::Blob].map(max_bytes);

        // Assert
        assert!(caps.iter().all(|cap| *cap > ride_bytes), "{caps:?}");
    }
}
