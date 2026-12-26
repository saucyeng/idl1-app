//! Indexing the library's laps and tracks in the background (C3 §3.2): a
//! [`Job`] over `idl_library::index_job`. Opening one session indexes just that
//! one, in `commands::catalog::list_laps`.

use std::sync::atomic::AtomicBool;

use tauri::Manager;

use idl_library::index_job::{self, IndexJobOptions, IndexJobReport, IndexPhase, IndexProgress};

use crate::job::{self, Job, JobStatus, Step};
use crate::state::DataDir;

/// The indexing job (managed state).
pub type IndexJob = Job<IndexRunSummary>;

/// A finished run's counts, in sessions.
#[derive(Debug, Clone, serde::Serialize)]
pub struct IndexRunSummary {
    pub indexed: usize,
    /// Already current.
    pub skipped_up_to_date: usize,
    /// Could not be indexed; the run went on past each.
    pub failed: usize,
}

impl From<&IndexJobReport> for IndexRunSummary {
    fn from(r: &IndexJobReport) -> Self {
        Self { indexed: r.indexed, skipped_up_to_date: r.skipped_up_to_date, failed: r.failed.len() }
    }
}

#[tauri::command]
pub fn index_status(job: tauri::State<'_, IndexJob>) -> JobStatus<IndexRunSummary> {
    job.status()
}

/// Starts indexing and returns at once, `false` when a run is in flight.
#[tauri::command(async)]
pub fn start_index_job<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> bool {
    let data_root = app.state::<DataDir>().0.clone();
    let body = move |app: &tauri::AppHandle<R>, report: &(dyn Fn(Step) + Sync)| {
        let progress = |p: IndexProgress| {
            report(Step { done: p.done, total: p.total, phase: p.phase.as_str(), current_session_id: Some(p.current_session_id) });
        };
        // Its decodes queue behind the same memory ceiling as every command's.
        let cache = app.state::<crate::session_cache::SessionCache>();
        let options = IndexJobOptions { workers: index_job::worker_count(), budget: cache.inner(), cancel: &AtomicBool::new(false), progress: &progress };
        let run = index_job::index_library(&data_root, &options)?;
        report(Step { done: run.total, total: run.total, phase: IndexPhase::Laps.as_str(), current_session_id: None });
        Ok(IndexRunSummary::from(&run))
    };
    job::start(app, "Indexing", "index_progress", body, |_| {})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn index_run_summary_counts_failures_by_length_not_by_message() {
        // Arrange
        let failed = vec![index_job::IndexFailure { session_id: "ghost".to_string(), message: "no data.parquet".to_string() }];
        let report = IndexJobReport { total: 3, indexed: 1, skipped_up_to_date: 1, failed, cancelled: false };

        // Act
        let summary = IndexRunSummary::from(&report);

        // Assert
        assert_eq!((summary.indexed, summary.skipped_up_to_date, summary.failed), (1, 1, 1));
    }
}
