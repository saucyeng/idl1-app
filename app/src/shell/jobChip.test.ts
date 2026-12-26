import { describe, expect, it } from "vitest";

import type { JobStatus } from "../ipc/library_jobs";
import { DONE_CHIP_LINGER_MS, INDEX_WORDS, jobChip, REBUILD_WORDS } from "./importStatus";

const running: JobStatus<unknown> = {
  running: true, done: 11, total: 159, phase: "tracks", current_session_id: null, last_run: null, last_error: null,
};
const finished: JobStatus<unknown> = { ...running, running: false, done: 159, phase: null, last_run: {} };

describe("jobChip", () => {
  it("jobChip — running — counts the item being worked on and names the session, or else the phase", () => {
    // Act
    const chips = [
      jobChip(INDEX_WORDS, { ...running, current_session_id: "2026-09-07_09-43-52" }, null),
      jobChip(REBUILD_WORDS, running, null),
    ];

    // Assert
    expect(chips).toEqual([
      { text: "Indexing 12 / 159 · 2026-09-07_09-43-52", fraction: 11 / 159, tone: "running" },
      { text: "Rebuilding catalog 12 / 159 · tracks", fraction: 11 / 159, tone: "running" },
    ]);
  });

  it("jobChip — a phase at its last item — still running, and never past the total", () => {
    // Act
    const chip = jobChip(REBUILD_WORDS, { ...running, done: 159, phase: "blobs" }, null);

    // Assert
    expect(chip).toEqual({ text: "Rebuilding catalog 159 / 159 · blobs", fraction: 1, tone: "running" });
  });

  it("jobChip — finished — says so for a minute, and only when the end was seen", () => {
    // Act
    const [fresh, stale, unseen] = [1_000, DONE_CHIP_LINGER_MS, null].map((ms) => jobChip(INDEX_WORDS, finished, ms));

    // Assert
    expect(fresh).toEqual({ text: "Index complete", fraction: null, tone: "done" });
    expect([stale, unseen]).toEqual([null, null]);
  });

  it("jobChip — nothing known, or an empty phase — no chip", () => {
    // Act
    const chips = [jobChip(INDEX_WORDS, null, null), jobChip(REBUILD_WORDS, { ...running, done: 0, total: 0 }, null)];

    // Assert
    expect(chips).toEqual([null, null]);
  });

  it("jobChip — finished with nothing to go through — indexing stays quiet, a rebuild says it is done", () => {
    // Arrange
    const empty = { ...finished, done: 0, total: 0 };

    // Act
    const [index, rebuild] = [INDEX_WORDS, REBUILD_WORDS].map((words) => jobChip(words, empty, 1_000));

    // Assert
    expect(index).toBeNull();
    expect(rebuild?.text).toBe("Catalog rebuilt");
  });

  it("jobChip — failed — the reason, with no expiry", () => {
    // Arrange
    const failed = { ...finished, last_error: { kind: "io", message: "cannot read <data>/tracks/" } };

    // Act
    const chips = [null, DONE_CHIP_LINGER_MS * 10].map((ms) => jobChip(INDEX_WORDS, failed, ms));

    // Assert
    const chip = { text: "Indexing failed · cannot read <data>/tracks/", fraction: null, tone: "failed" };
    expect(chips).toEqual([chip, chip]);
  });
});
