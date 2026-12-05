//! The track editor's commands (track editor spec §3): the session's GPS line
//! in degrees for the satellite map, what a set of gates catches on the
//! session before the track is saved, and the map's tiles. Saving is the
//! existing `save_track` (`commands::catalog`).
//!
//! The `_via` idiom of `commands/gps.rs`: the tests call the `_via`
//! functions, because `tauri::State` and `tauri::ipc::Response` cannot be
//! constructed outside a running app.

use std::path::Path;

use crate::gps_projection::{decimate_path, EnuFrame};
use crate::gps_wire::encode_gps_trace_idll;
use idl_rs::laps::{preview_runs, LapTiming, SectorGate};
use idl1_transport::map_tiles::{read_cached, write_cached, MapTileError, TileId, TileSource};

use crate::commands::catalog::{GpsFixWire, LapTimingWire, SectorGateWire};
use crate::commands::gps::{window_fixes, MAX_GPS_TRACE_POINTS};
use crate::error::{IpcError, IpcErrorKind};
use crate::session_cache::SessionCache;
use crate::session_source::{load_lazy_session_handle, resolve_window, WindowDto};
use crate::state::DataDir;

/// One run the gates catch (track editor spec §3).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct RunDto {
    /// Session-relative seconds, the clock every chart uses.
    pub start_secs: f64,
    pub end_secs: f64,
    /// The run's time, seconds.
    pub duration_secs: f64,
    /// `"normal"`, `"out"` (from the out-lap gate) or `"in"` (to the in-lap
    /// gate), so the editor marks the out and in laps it catches.
    pub kind: idl_rs::laps::LapKind,
}

/// `preview_track_runs`' return (track editor spec §3).
#[derive(Debug, Clone, serde::Serialize)]
pub struct TrackRunsPreview {
    pub runs: Vec<RunDto>,
    /// The reference run's fixes, decimal degrees, every fix; empty when the
    /// gates catch no run. What `save_track` takes for a track made from this
    /// session.
    pub reference_polyline: Vec<GpsFixWire>,
}

/// Transport-agnostic core of `fetch_session_fixes`: `window`'s GPS fixes as
/// `IDLL` v1 bytes, longitude and latitude in degrees. Decimated exactly as
/// `fetch_gps_trace_v2` is (perpendicular distance in a local metre frame),
/// so the two maps keep the same points; only the units sent differ.
///
/// `not_found`: unknown session, or a `colour_by` naming no channel.
/// `invalid_argument`: `budget` outside `1..=MAX_GPS_TRACE_POINTS`, or an
/// unresolvable window.
pub fn fetch_session_fixes_via(
    cache: &SessionCache,
    data_dir: &Path,
    window: &WindowDto,
    colour_by: Option<&str>,
    budget: u32,
) -> Result<Vec<u8>, IpcError> {
    if budget == 0 || budget > MAX_GPS_TRACE_POINTS {
        return Err(IpcError::with_detail(
            IpcErrorKind::InvalidArgument,
            format!("budget must be in 1..={MAX_GPS_TRACE_POINTS}, got {budget}"),
            serde_json::json!({ "budget": budget, "max_points": MAX_GPS_TRACE_POINTS }),
        ));
    }
    let (handle, source) = load_lazy_session_handle(data_dir, &window.session_id, cache)?;
    if let Some(id) = colour_by {
        if handle.channel_meta(id).is_none() {
            return Err(IpcError::new(
                IpcErrorKind::NotFound,
                format!("channel '{id}' not found in session '{}'", window.session_id),
            ));
        }
    }
    let (t0, t1) = resolve_window(data_dir, window)?;
    let (fixes, times, indices) = window_fixes(&handle, t0, t1);
    let colours: Option<Vec<f64>> = colour_by.map(|id| {
        let all = handle.gps_channel_values(id);
        indices.iter().map(|&i| all.get(i).copied().unwrap_or(f64::NAN)).collect()
    });
    if let Some(err) = source.take_first_error() {
        return Err(err);
    }

    let empty: [f64; 0] = [];
    let Some(frame) = EnuFrame::from_fixes(&fixes) else {
        return Ok(encode_gps_trace_idll(&empty, &empty, &empty, colour_by.map(|_| &empty[..])));
    };
    let (xs, ys): (Vec<f64>, Vec<f64>) = fixes.iter().map(|f| frame.project(f.lat, f.lon)).unzip();
    let keep = decimate_path(&xs, &ys, budget as usize);

    let lons: Vec<f64> = keep.iter().map(|&i| fixes[i].lon).collect();
    let lats: Vec<f64> = keep.iter().map(|&i| fixes[i].lat).collect();
    let ts: Vec<f64> = keep.iter().map(|&i| times[i]).collect();
    let cs: Option<Vec<f64>> = colours.as_deref().map(|c| keep.iter().map(|&i| c.get(i).copied().unwrap_or(f64::NAN)).collect());
    Ok(encode_gps_trace_idll(&lons, &lats, &ts, cs.as_deref()))
}

/// Transport-agnostic core of `preview_track_runs`: the runs `lap_timing`
/// and `sector_gates` catch on the whole session, and the reference run's
/// fixes (`idl_rs::laps::preview_runs`). `lap_timing: None` catches nothing.
///
/// `not_found`: unknown session.
pub fn preview_track_runs_via(
    cache: &SessionCache,
    data_dir: &Path,
    session_id: &str,
    lap_timing: Option<&LapTimingWire>,
    sector_gates: &[SectorGateWire],
) -> Result<TrackRunsPreview, IpcError> {
    let (handle, source) = load_lazy_session_handle(data_dir, session_id, cache)?;
    let Some(timing) = lap_timing else {
        return Ok(TrackRunsPreview { runs: Vec::new(), reference_polyline: Vec::new() });
    };
    let timing: LapTiming = timing.into();
    let sectors: Vec<SectorGate> = sector_gates.iter().map(SectorGate::from).collect();
    let preview = preview_runs(&handle, &timing, &sectors);
    if let Some(err) = source.take_first_error() {
        return Err(err);
    }
    Ok(TrackRunsPreview {
        runs: preview
            .runs
            .iter()
            .map(|r| RunDto {
                start_secs: r.start_time_secs,
                end_secs: r.end_time_secs,
                duration_secs: r.lap_time_ms as f64 / 1000.0,
                kind: r.kind,
            })
            .collect(),
        reference_polyline: preview.reference_polyline.iter().map(GpsFixWire::from).collect(),
    })
}

/// Checks a tile request (track editor spec §3): a known source and a tile
/// that exists at its zoom, else `invalid_argument`.
pub fn parse_tile_request(source: &str, z: u32, x: u32, y: u32) -> Result<(TileSource, TileId), IpcError> {
    let src = TileSource::parse(source)
        .ok_or_else(|| IpcError::new(IpcErrorKind::InvalidArgument, MapTileError::UnknownSource(source.to_string()).to_string()))?;
    let tile = TileId::new(z, x, y).map_err(|e| IpcError::new(IpcErrorKind::InvalidArgument, e.to_string()))?;
    Ok((src, tile))
}

/// The session's GPS fixes for the track editor's satellite map, `IDLL` v1
/// bytes (track editor spec §3). Settle-bound, never on a pan or zoom.
#[tauri::command(async)]
pub fn fetch_session_fixes(
    window: WindowDto,
    colour_by: Option<String>,
    budget: u32,
    data_dir: tauri::State<'_, DataDir>,
    cache: tauri::State<'_, SessionCache>,
) -> Result<tauri::ipc::Response, IpcError> {
    let bytes = fetch_session_fixes_via(&cache, &data_dir.0, &window, colour_by.as_deref(), budget)?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// The runs a set of gates catches on one session, and the line a track
/// made from it would take (track editor spec §3).
#[tauri::command(async)]
pub fn preview_track_runs(
    session_id: String,
    lap_timing: Option<LapTimingWire>,
    sector_gates: Vec<SectorGateWire>,
    data_dir: tauri::State<'_, DataDir>,
    cache: tauri::State<'_, SessionCache>,
) -> Result<TrackRunsPreview, IpcError> {
    preview_track_runs_via(&cache, &data_dir.0, &session_id, lap_timing.as_ref(), &sector_gates)
}

/// One satellite map tile (track editor spec §3–4): from the OS cache
/// directory when it is there, else fetched and cached. `not_found` when it
/// is neither (offline, or the server has no such tile): the map draws it
/// blank. `invalid_argument`: an unknown source or a tile that does not
/// exist.
#[tauri::command]
pub async fn fetch_map_tile<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    source: String,
    z: u32,
    x: u32,
    y: u32,
) -> Result<tauri::ipc::Response, IpcError> {
    use tauri::Manager;
    let (src, tile) = parse_tile_request(&source, z, x, y)?;
    let cache_root = app.path().app_cache_dir().map_err(|e| IpcError::new(IpcErrorKind::Internal, e.to_string()))?;
    if let Some(bytes) = read_cached(&cache_root, src, tile) {
        return Ok(tauri::ipc::Response::new(bytes));
    }
    let bytes = idl1_transport::map_tiles::fetch_tile(src, tile)
        .await
        .map_err(|e| IpcError::new(IpcErrorKind::NotFound, e.message))?;
    // A tile that fetched but would not cache is still a tile.
    let _ = write_cached(&cache_root, src, tile, &bytes);
    Ok(tauri::ipc::Response::new(bytes))
}

/// How far from a point a track may be and still name its venue, metres.
pub const VENUE_RADIUS_M: f64 = 2_000.0;

/// `suggest_venue`'s answer: the venue of the nearest named track.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct VenueSuggestion {
    pub venue_name: String,
    /// The track the venue came from.
    pub track_id: String,
    pub track_name: String,
    /// From the point to the track's nearest point (a gate end or a point
    /// of its reference line), metres.
    pub distance_m: f64,
}

/// Every position a track records: its reference line and both ends of
/// each of its gates, degrees `(lat, lon)`.
fn track_points(track: &idl_rs::track_artifact::Track) -> Vec<(f64, f64)> {
    let mut gates: Vec<&idl_rs::laps::Gate> = Vec::new();
    match &track.timing {
        Some(LapTiming::Circuit { start_finish, out_lap_gate, in_lap_gate }) => {
            gates.push(start_finish);
            gates.extend(out_lap_gate.iter());
            gates.extend(in_lap_gate.iter());
        }
        Some(LapTiming::PointToPoint { start, finish }) => {
            gates.push(start);
            gates.push(finish);
        }
        None => {}
    }
    gates.extend(track.sector_gates.iter().map(|s| &s.gate));
    for zone in &track.neutral_zones {
        gates.push(&zone.enter);
        gates.push(&zone.exit);
    }
    let mut points: Vec<(f64, f64)> = track.reference_polyline.iter().map(|f| (f.lat, f.lon)).collect();
    for g in gates {
        points.push((g.lat1, g.lon1));
        points.push((g.lat2, g.lon2));
    }
    points
}

/// The venue of the track nearest `(lat_deg, lon_deg)` among `tracks` that
/// have a venue, when that track comes within `radius_m`; `None` otherwise.
/// `exclude_track_id` leaves one track out (the one being edited). Distance
/// on a local east-north plane at the point ([`EnuFrame`]), which over a few
/// kilometres differs from the great circle by well under a metre.
pub fn nearest_venue(
    tracks: &[idl_rs::track_artifact::Track],
    lat_deg: f64,
    lon_deg: f64,
    exclude_track_id: Option<&str>,
    radius_m: f64,
) -> Option<VenueSuggestion> {
    let frame = EnuFrame::new(lat_deg, lon_deg);
    let mut best: Option<VenueSuggestion> = None;
    for track in tracks {
        if track.venue.trim().is_empty() || Some(track.id.as_str()) == exclude_track_id {
            continue;
        }
        let nearest = track_points(track)
            .into_iter()
            .map(|(lat, lon)| {
                let (e, n) = frame.project(lat, lon);
                e.hypot(n)
            })
            .filter(|d| d.is_finite())
            .fold(f64::INFINITY, f64::min);
        if nearest > radius_m || best.as_ref().is_some_and(|b| b.distance_m <= nearest) {
            continue;
        }
        best = Some(VenueSuggestion {
            venue_name: track.venue.trim().to_string(),
            track_id: track.id.clone(),
            track_name: track.name.clone(),
            distance_m: nearest,
        });
    }
    best
}

/// Transport-agnostic core of `suggest_venue`.
fn suggest_venue_via(
    data_dir: &Path,
    lat_deg: f64,
    lon_deg: f64,
    exclude_track_id: Option<&str>,
) -> Result<Option<VenueSuggestion>, IpcError> {
    if !lat_deg.is_finite() || !lon_deg.is_finite() || lat_deg.abs() > 90.0 || lon_deg.abs() > 180.0 {
        return Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("not a position: {lat_deg}, {lon_deg}")));
    }
    let (tracks, _warnings) = idl_library::lap_index::load_track_library(data_dir)
        .map_err(|e| IpcError::new(IpcErrorKind::Io, e.to_string()))?;
    Ok(nearest_venue(&tracks, lat_deg, lon_deg, exclude_track_id, VENUE_RADIUS_M))
}

/// C3 §3.14 `suggest_venue(lat_deg, lon_deg, exclude_track_id)`: the venue
/// of the nearest track within [`VENUE_RADIUS_M`] of the point, for the
/// track forms to pre-fill; `null` when no named track is that close.
#[tauri::command(async)]
pub fn suggest_venue(
    lat_deg: f64,
    lon_deg: f64,
    exclude_track_id: Option<String>,
    data_dir: tauri::State<'_, DataDir>,
) -> Result<Option<VenueSuggestion>, IpcError> {
    suggest_venue_via(&data_dir.0, lat_deg, lon_deg, exclude_track_id.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::commands::catalog::GateWire;
    use crate::session_source::SpanDto;
    use idl_rs::session::{Channel, RawColumn, Session, SourceFormat, TimestampSource};
    use idl_rs::store::parquet::write_session_parquet;
    use uuid::Uuid;

    fn temp_root() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("idl1-bridge-track-editor-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A circuit `id` at `venue` with its start/finish gate across `lat`,
    /// lon -0.001..0.001, and no reference line.
    fn circuit(id: &str, venue: &str, lat: f64) -> idl_rs::track_artifact::Track {
        idl_rs::track_artifact::Track {
            id: id.to_string(),
            name: format!("{id} track"),
            venue: venue.to_string(),
            timing: Some(LapTiming::Circuit {
                start_finish: idl_rs::laps::Gate { lat1: lat, lon1: -0.001, lat2: lat, lon2: 0.001 },
                out_lap_gate: None,
                in_lap_gate: None,
            }),
            sector_gates: Vec::new(),
            neutral_zones: Vec::new(),
            reference_polyline: Vec::new(),
            created_at_ms: 0,
            updated_at_ms: 0,
        }
    }

    #[test]
    fn nearest_venue_two_tracks_in_range_names_the_nearer() {
        // Arrange: the nearer gate's ends are 0.005 deg north (~556 m) and
        // 0.001 deg east or west (~111 m) of the point: ~567 m away.
        let tracks = vec![circuit("far", "Far Venue", 0.01), circuit("near", "Near Venue", 0.005)];

        // Act
        let got = nearest_venue(&tracks, 0.0, 0.0, None, VENUE_RADIUS_M).unwrap();

        // Assert
        assert_eq!(got.venue_name, "Near Venue");
        assert_eq!(got.track_id, "near");
        assert!((got.distance_m - 567.0).abs() < 2.0, "{}", got.distance_m);
    }

    #[test]
    fn nearest_venue_only_track_beyond_the_radius_is_none() {
        // Arrange: 0.03 deg ~3.3 km.
        let tracks = vec![circuit("t", "Venue", 0.03)];

        // Act
        let got = nearest_venue(&tracks, 0.0, 0.0, None, VENUE_RADIUS_M);

        // Assert
        assert_eq!(got, None);
    }

    #[test]
    fn nearest_venue_unnamed_and_excluded_tracks_are_skipped() {
        // Arrange
        let tracks = vec![circuit("blank", "  ", 0.0), circuit("self", "Own Venue", 0.0), circuit("other", "Other", 0.01)];

        // Act
        let got = nearest_venue(&tracks, 0.0, 0.0, Some("self"), VENUE_RADIUS_M).unwrap();

        // Assert
        assert_eq!(got.venue_name, "Other");
    }

    #[test]
    fn suggest_venue_via_a_position_off_the_globe_is_invalid_argument() {
        // Arrange
        let root = temp_root();

        // Act
        let err = suggest_venue_via(&root, 91.0, 0.0, None).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::InvalidArgument);
    }

    #[test]
    fn suggest_venue_via_no_tracks_dir_is_none() {
        // Arrange
        let root = temp_root();

        // Act
        let got = suggest_venue_via(&root, 42.0, -76.0, None).unwrap();

        // Assert
        assert_eq!(got, None);
    }

    /// Session `"s1"`: 100 fixes at 1 Hz running due north from lat 0.000
    /// to 0.099, lon 0.0005.
    fn seed_northbound(root: &Path) {
        let n = 100usize;
        let gps = |id: &str, samples: Vec<f64>| Channel {
            channel_id: id.to_string(),
            t_us: (0..n as i64).map(|i| i * 1_000_000).collect(),
            t_recorded_us: None,
            nominal_rate_hz: 1.0,
            column: RawColumn::F64(samples),
            source_kind: "gps".to_string(),
            unit: String::new(),
            gaps: Vec::new(),
        };
        let session = Session {
            session_id: "s1".to_string(),
            device_id: None,
            timestamp_utc_ms: 1_000,
            timestamp_source: TimestampSource::Header,
            config_checksum: None,
            source_format: SourceFormat::Idl0,
            blob_sha256: "0".repeat(64),
            channels: vec![
                gps("GPS_Latitude", (0..n).map(|i| i as f64 * 0.001).collect()),
                gps("GPS_Longitude", vec![0.0005; n]),
                gps("GPS_EpochMs", (0..n).map(|i| 1_000.0 + i as f64 * 1_000.0).collect()),
            ],
        };
        write_session_parquet(root, &session, "0.1.0").unwrap();
    }

    fn gate_at(lat: f64) -> GateWire {
        GateWire { lat1: lat, lon1: -0.001, lat2: lat, lon2: 0.001 }
    }

    #[test]
    fn fetch_session_fixes_via_northbound_session_sends_degrees_under_idll() {
        // Arrange
        let root = temp_root();
        seed_northbound(&root);
        let window = WindowDto { session_id: "s1".to_string(), span: SpanDto::Session, colour: "--chart-1".to_string() };

        // Act
        let bytes = fetch_session_fixes_via(&SessionCache::new(), &root, &window, None, 1024).unwrap();

        // Assert — a straight line decimates to its two ends, in degrees.
        assert_eq!(&bytes[..4], b"IDLL");
        let n = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
        let f = |k: usize| f64::from_le_bytes(bytes[16 + 8 * k..24 + 8 * k].try_into().unwrap());
        assert!(n >= 2);
        assert_eq!(f(0), 0.0005); // first longitude
        assert_eq!(f(n), 0.0); // first latitude
        assert!((f(2 * n - 1) - 0.099).abs() < 1e-12); // last latitude

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn preview_track_runs_via_point_to_point_gates_one_run_and_its_line() {
        // Arrange
        let root = temp_root();
        seed_northbound(&root);
        let timing = LapTimingWire::PointToPoint { start: gate_at(0.02), finish: gate_at(0.08) };

        // Act
        let preview = preview_track_runs_via(&SessionCache::new(), &root, "s1", Some(&timing), &[]).unwrap();

        // Assert
        assert_eq!(preview.runs.len(), 1);
        assert_eq!(preview.runs[0].duration_secs, 60.0);
        assert_eq!(preview.reference_polyline.len(), 61);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn preview_track_runs_via_no_timing_catches_nothing() {
        // Arrange
        let root = temp_root();
        seed_northbound(&root);

        // Act
        let preview = preview_track_runs_via(&SessionCache::new(), &root, "s1", None, &[]).unwrap();

        // Assert
        assert!(preview.runs.is_empty());
        assert!(preview.reference_polyline.is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn preview_track_runs_via_unknown_session_not_found() {
        // Act
        let err = preview_track_runs_via(&SessionCache::new(), &temp_root(), "nope", None, &[]).unwrap_err();

        // Assert
        assert_eq!(err.kind, IpcErrorKind::NotFound);
    }

    #[test]
    fn parse_tile_request_unknown_source_and_impossible_tile_are_invalid_argument() {
        // Act
        let ok = parse_tile_request("esri_world_imagery", 15, 9000, 12000);
        let bad_source = parse_tile_request("google", 1, 0, 0).unwrap_err();
        let bad_tile = parse_tile_request("esri_world_imagery", 2, 4, 0).unwrap_err();

        // Assert
        assert!(ok.is_ok());
        assert_eq!(bad_source.kind, IpcErrorKind::InvalidArgument);
        assert_eq!(bad_tile.kind, IpcErrorKind::InvalidArgument);
    }
}
