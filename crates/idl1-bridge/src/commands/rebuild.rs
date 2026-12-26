//! Rebuilding the catalog in the background (C3 §3.2): a [`Job`] over
//! `idl_library::catalog`. The new catalog replaces the old one at the very
//! end, so readers keep the old one until then and nothing has to wait.

use tauri::Manager;

use idl_library::catalog::{rebuild_catalog_with_progress, RebuildProgress, RebuildReport};

use crate::job::{self, Job, JobStatus, Step};
use crate::state::DataDir;

/// The rebuild job (managed state).
pub type RebuildJob = Job<RebuildRunSummary>;

/// A finished rebuild's counts.
#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct RebuildRunSummary {
    pub sessions_indexed: u32,
    pub workbooks_indexed: u32,
    pub tracks_indexed: u32,
    /// Blobs taken from the previous catalog without reading them.
    pub blobs_carried: u32,
    /// Blobs read and hashed.
    pub blobs_hashed: u32,
    /// Length of the run, ms.
    pub duration_ms: u64,
}

impl RebuildRunSummary {
    fn new(report: &RebuildReport, duration_ms: u64) -> Self {
        Self {
            sessions_indexed: report.sessions_indexed as u32,
            workbooks_indexed: report.workbooks_indexed as u32,
            tracks_indexed: report.tracks_indexed as u32,
            blobs_carried: report.blobs_carried as u32,
            blobs_hashed: report.blobs_hashed as u32,
            duration_ms,
        }
    }
}

#[tauri::command]
pub fn rebuild_status(job: tauri::State<'_, RebuildJob>) -> JobStatus<RebuildRunSummary> {
    job.status()
}

/// Starts a rebuild and returns at once, `false` when one is in flight.
/// Indexing follows it, for a rebuilt catalog only has the laps already
/// computed.
#[tauri::command(async)]
pub fn start_rebuild_job<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> bool {
    let data_root = app.state::<DataDir>().0.clone();
    let body = move |_: &tauri::AppHandle<R>, report: &(dyn Fn(Step) + Sync)| {
        let started = std::time::Instant::now();
        let progress = |p: RebuildProgress| report(Step { done: p.done, total: p.total, phase: p.phase.as_str(), current_session_id: None });
        let run = rebuild_catalog_with_progress(&data_root, &progress)?;
        Ok(RebuildRunSummary::new(&run, started.elapsed().as_millis() as u64))
    };
    job::start(app, "The catalog rebuild", "rebuild_progress", body, |app| {
        super::index::start_index_job(app);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rebuild_run_summary_carries_both_blob_counts_from_the_core_report() {
        // Arrange
        let report = RebuildReport {
            blobs_indexed: 159,
            blobs_carried: 158,
            blobs_hashed: 1,
            tracks_indexed: 0,
            sessions_indexed: 159,
            laps_indexed: 0,
            lap_summary_indexed: 0,
            workbooks_indexed: 3,
            skipped: Vec::new(),
        };

        // Act
        let summary = RebuildRunSummary::new(&report, 420);

        // Assert
        assert_eq!((summary.blobs_carried, summary.blobs_hashed), (158, 1));
        assert_eq!((summary.sessions_indexed, summary.workbooks_indexed, summary.duration_ms), (159, 3, 420));
    }
}
