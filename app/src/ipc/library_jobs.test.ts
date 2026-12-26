import { beforeEach, describe, expect, it, vi } from "vitest";

import { indexJob, rebuildJob, whenRebuildFinishes, type JobStatus, type RebuildRunSummary } from "./library_jobs";

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

const summary: RebuildRunSummary = { sessions_indexed: 159, workbooks_indexed: 3, tracks_indexed: 0, blobs_carried: 158, blobs_hashed: 1, duration_ms: 420 };
const idle: JobStatus<RebuildRunSummary> = {
  running: false, done: 0, total: 0, phase: null, current_session_id: null, last_run: summary, last_error: null,
};
const running = { ...idle, running: true, done: 1, total: 159, phase: "blobs", last_run: null };

/** Sends the handler given to `listen` a status. */
let emit: (status: JobStatus<RebuildRunSummary>) => void;
const unlisten = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  listen.mockImplementation(async (_event: string, handler: (e: { payload: unknown }) => void) => {
    emit = (payload) => handler({ payload });
    return unlisten;
  });
});

describe("indexJob and rebuildJob", () => {
  it("start, status, onChange — each job uses its own commands and event, and handlers get the payload", async () => {
    // Arrange
    const seen: unknown[] = [];

    // Act
    for (const job of [indexJob, rebuildJob]) {
      await job.start();
      await job.status();
      await job.onChange((status: unknown) => seen.push(status));
      emit(running);
    }

    // Assert
    expect(invoke.mock.calls.flat()).toEqual(["start_index_job", "index_status", "start_rebuild_job", "rebuild_status"]);
    expect(listen.mock.calls.map(([event]) => event)).toEqual(["index_progress", "rebuild_progress"]);
    expect(seen).toEqual([running, running]);
  });
});

describe("whenRebuildFinishes", () => {
  it("whenRebuildFinishes — nothing running — the last run's counts at once", async () => {
    // Arrange
    invoke.mockResolvedValue(idle);

    // Act
    const run = await whenRebuildFinishes();

    // Assert
    expect(run).toEqual(summary);
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("whenRebuildFinishes — a run in flight — waits past the last phase's last item for the end", async () => {
    // Arrange
    invoke.mockResolvedValue(running);
    let settled = false;

    // Act
    const pending = whenRebuildFinishes().finally(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    emit({ ...running, done: 3, total: 3, phase: "workbooks" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const settledEarly = settled;
    emit(idle);

    // Assert
    expect(await pending).toEqual(summary);
    expect(settledEarly).toBe(false);
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("whenRebuildFinishes — the run ends while its status is being read — does not wait for ever", async () => {
    // Arrange
    invoke.mockImplementation(async () => {
      emit(idle);
      return running;
    });

    // Act
    const run = await whenRebuildFinishes();

    // Assert
    expect(run).toEqual(summary);
  });

  it("whenRebuildFinishes — the run failed — rejects with its reason, not the counts of the one before", async () => {
    // Arrange
    const reason = { kind: "io", message: "cannot read blobs/" };
    invoke.mockResolvedValue({ ...idle, last_error: reason });

    // Act
    const outcome = whenRebuildFinishes();

    // Assert
    await expect(outcome).rejects.toEqual(reason);
  });
});
