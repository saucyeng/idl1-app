import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type { IpcError } from "./ipcError";

/** Where a background job over the whole library stands (C3 §3.2). */
export interface JobStatus<Run> {
  running: boolean;
  /** Items finished in this phase. */
  done: number;
  /** Items this phase has to get through. */
  total: number;
  /** Null when idle. */
  phase: string | null;
  /** The session being worked on, for a job that names it. */
  current_session_id: string | null;
  /** The last run that finished, since the app started. */
  last_run: Run | null;
  /** Why the last run failed. */
  last_error: IpcError | null;
}

/** A finished indexing run's counts, in sessions. */
export interface IndexRunSummary {
  indexed: number;
  skipped_up_to_date: number;
  failed: number;
}

/** A finished rebuild's counts. */
export interface RebuildRunSummary {
  sessions_indexed: number;
  workbooks_indexed: number;
  tracks_indexed: number;
  /** Blobs taken from the previous catalog without reading them. */
  blobs_carried: number;
  /** Blobs read and hashed. */
  blobs_hashed: number;
  duration_ms: number;
}

/** One background job. */
export interface LibraryJob<Run> {
  /** Starts a run and resolves at once: `false` when one is in flight. */
  start: () => Promise<boolean>;
  status: () => Promise<JobStatus<Run>>;
  /** Calls `handler` at every step and once at the end of each run. */
  onChange: (handler: (status: JobStatus<Run>) => void) => Promise<UnlistenFn>;
}

function libraryJob<Run>(start: string, status: string, event: string): LibraryJob<Run> {
  return {
    start: () => invoke<boolean>(start),
    status: () => invoke<JobStatus<Run>>(status),
    onChange: (handler) => listen<JobStatus<Run>>(event, ({ payload }) => handler(payload)),
  };
}

/** Finds every session's laps and track visits. */
export const indexJob = libraryJob<IndexRunSummary>("start_index_job", "index_status", "index_progress");

/** Rebuilds the catalog from the files; indexing follows. */
export const rebuildJob = libraryJob<RebuildRunSummary>("start_rebuild_job", "rebuild_status", "rebuild_progress");

/** The counts of the rebuild running now, or of the last one when none is.
 *  Rejects with its reason if it failed. */
export async function whenRebuildFinishes(): Promise<RebuildRunSummary | null> {
  let end: (status: JobStatus<RebuildRunSummary>) => void = () => {};
  const ended = new Promise<JobStatus<RebuildRunSummary>>((resolve) => {
    end = resolve;
  });
  // Listening first, so a run that ends meanwhile isn't missed.
  const unlisten = await rebuildJob.onChange((status) => {
    if (!status.running) end(status);
  });
  try {
    const now = await rebuildJob.status();
    const { last_run, last_error } = now.running ? await ended : now;
    if (last_error !== null) throw last_error;
    return last_run;
  } finally {
    unlisten();
  }
}
