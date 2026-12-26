//! Work over the whole library that runs in the background, at most once at a
//! time: indexing and the catalog rebuild. Nothing waits for one; the UI reads
//! its [`JobStatus`] and gets it again on every change.

use std::sync::{Mutex, MutexGuard};

use tauri::{Emitter, Manager};

use crate::error::{caught, IpcError};

/// What the UI knows of a job, `Run` being a finished run's counts (C3 §3.2).
#[derive(Debug, Clone, serde::Serialize)]
pub struct JobStatus<Run> {
    pub running: bool,
    /// Items finished in this phase.
    pub done: usize,
    /// Items this phase has to get through.
    pub total: usize,
    /// `None` when idle.
    pub phase: Option<&'static str>,
    /// The session being worked on, for a job that names it.
    pub current_session_id: Option<String>,
    /// The last run that finished, since the app started.
    pub last_run: Option<Run>,
    /// Why the last run failed. No command waits for a job, so nothing else
    /// reports it.
    pub last_error: Option<IpcError>,
}

/// How far a run is.
pub struct Step {
    pub done: usize,
    pub total: usize,
    pub phase: &'static str,
    pub current_session_id: Option<String>,
}

/// One kind of job (managed state).
pub struct Job<Run>(Mutex<JobStatus<Run>>);

impl<Run> Default for Job<Run> {
    fn default() -> Self {
        Self(Mutex::new(JobStatus { running: false, done: 0, total: 0, phase: None, current_session_id: None, last_run: None, last_error: None }))
    }
}

impl<Run: Clone> Job<Run> {
    fn lock(&self) -> MutexGuard<'_, JobStatus<Run>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn status(&self) -> JobStatus<Run> {
        self.lock().clone()
    }

    /// Takes the one run there can be; `false` when it is taken.
    fn claim(&self) -> bool {
        let mut status = self.lock();
        if status.running {
            return false;
        }
        *status = JobStatus { running: true, done: 0, total: 0, phase: None, current_session_id: None, last_run: status.last_run.take(), last_error: None };
        true
    }

    fn observe(&self, step: Step) {
        let mut status = self.lock();
        (status.done, status.total) = (step.done, step.total);
        status.phase = Some(step.phase);
        status.current_session_id = step.current_session_id;
    }

    fn finish(&self, outcome: Result<Run, IpcError>) {
        let mut status = self.lock();
        status.running = false;
        status.phase = None;
        status.current_session_id = None;
        match outcome {
            Ok(run) => status.last_run = Some(run),
            Err(e) => status.last_error = Some(e),
        }
    }
}

/// Runs `body` as the managed `Job<Run>` on a thread of its own, emitting the
/// status as `event` at every step and once at the end, then calls `after`.
/// `false`, and nothing happens, when a run is in flight. `name` begins the
/// sentence a crash is reported with.
pub(crate) fn start<R: tauri::Runtime, Run: Clone + serde::Serialize + Send + 'static>(
    app: tauri::AppHandle<R>,
    name: &'static str,
    event: &'static str,
    body: impl FnOnce(&tauri::AppHandle<R>, &(dyn Fn(Step) + Sync)) -> Result<Run, IpcError> + Send + 'static,
    after: impl FnOnce(tauri::AppHandle<R>) + Send + 'static,
) -> bool {
    if !app.state::<Job<Run>>().claim() {
        return false;
    }
    // Not the async runtime: this is minutes of blocking work.
    std::thread::spawn(move || {
        let job = app.state::<Job<Run>>();
        let publish = || {
            let _ = app.emit(event, job.status());
        };
        let outcome = caught(name, || {
            body(&app, &|step| {
                job.observe(step);
                publish();
            })
        });
        job.finish(outcome);
        publish();
        after(app.clone());
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::IpcErrorKind;

    fn failure() -> IpcError {
        IpcError::new(IpcErrorKind::Io, "cannot read <data>/tracks/")
    }

    #[test]
    fn claim_while_a_run_is_in_flight_is_refused() {
        // Arrange
        let job = Job::<u32>::default();

        // Act
        let claims = (job.claim(), job.claim());

        // Assert
        assert_eq!(claims, (true, false));
        assert!(job.status().running);
    }

    #[test]
    fn finish_a_failed_run_keeps_the_error_and_the_counts_of_the_last_good_one() {
        // Arrange
        let job = Job::default();
        job.claim();
        job.finish(Ok(159));
        job.claim();
        job.observe(Step { done: 1, total: 3, phase: "tracks", current_session_id: Some("a".to_string()) });

        // Act
        job.finish(Err(failure()));

        // Assert
        let status = job.status();
        assert!(!status.running);
        assert_eq!((status.phase, status.current_session_id), (None, None));
        assert_eq!((status.last_run, status.last_error), (Some(159), Some(failure())));
    }

    #[test]
    fn claim_after_a_failed_run_clears_its_error_and_progress_and_keeps_the_last_counts() {
        // Arrange
        let job = Job::default();
        job.claim();
        job.finish(Ok(159));
        job.claim();
        job.observe(Step { done: 1, total: 3, phase: "tracks", current_session_id: None });
        job.finish(Err(failure()));

        // Act
        let claimed = job.claim();

        // Assert
        let status = job.status();
        assert!(claimed);
        assert_eq!((status.done, status.total), (0, 0));
        assert_eq!((status.last_run, status.last_error), (Some(159), None));
    }
}
