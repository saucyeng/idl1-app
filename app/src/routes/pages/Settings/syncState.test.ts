import { describe, expect, it } from "vitest";

import { describeIncomplete, describeProblem, describeProgress, describeSyncResult } from "./syncState";
import type { SyncResult } from "../../../ipc/sync";

/** A sync that did nothing, but for `overrides`. */
function syncResult(overrides: Partial<SyncResult> = {}): SyncResult {
  return {
    blobs_transferred: 0,
    workbooks_merged: 0,
    conflicts: 0,
    sessions_updated: 0,
    tracks_updated: 0,
    profiles_updated: 0, bike_log_updated: 0,
    blob_bytes: 0, session_bytes: 0, workbook_bytes: 0, track_bytes: 0, profile_bytes: 0, bike_log_bytes: 0,
    elapsed_ms: 0, cancelled: false, failed_items: 0, last_failure: null, sessions_decoded: 0, sessions_incomplete: [],
    ...overrides,
  };
}

describe("sync texts", () => {
  it("describeProgress — a known and an unknown total — the phase and the count", () => {
    // Act
    const texts = [
      describeProgress({ phase: "sessions", done: 3, total: 10 }),
      describeProgress({ phase: "manifest", done: 0, total: null }),
    ];

    // Assert
    expect(texts).toEqual(["sessions (3/10)", "manifest (0)"]);
  });

  it("describeProblem — stopped, with files that failed — says both and why", () => {
    // Arrange
    const result = syncResult({ cancelled: true, failed_items: 2, last_failure: "disk full" });

    // Act
    const text = describeProblem(result);

    // Assert
    expect(text).toBe("Stopped before the end. 2 files could not be copied: disk full.");
    expect(describeSyncResult(result)).not.toMatch(/cleanly/);
  });

  it("describeProblem — everything arrived — null", () => {
    // Act
    const text = describeProblem(syncResult({ sessions_updated: 1 }));

    // Assert
    expect(text).toBeNull();
  });

  it("describeSyncResult — conflicts 0, no session/track/profile activity — the summary says merged cleanly", () => {
    // Arrange
    const result = syncResult({ blobs_transferred: 12, workbooks_merged: 3 });

    // Act
    const summary = describeSyncResult(result);

    // Assert
    expect(summary).toMatch(/merged cleanly|no conflicts/i);
    expect(summary).not.toMatch(/session|track|profile/i);
  });

  it("describeSyncResult — a ride decoded here — says so and stays clean", () => {
    // Arrange
    const result = syncResult({ sessions_updated: 1, sessions_decoded: 1 });

    // Act
    const summary = describeSyncResult(result);

    // Assert
    expect(summary).toMatch(/1 decoded here cleanly/);
  });

  it("describeSyncResult — a ride incomplete — names its date, what is missing and why, and not cleanly", () => {
    // Arrange
    const start = new Date(2026, 11, 13, 10, 21).getTime();
    const result = syncResult({
      sessions_incomplete: [{ session_id: "35823a3eb3bd4c50", start_utc_ms: start, missing: ["data"], reason: "timed out" }],
    });

    // Act
    const summary = describeSyncResult(result);

    // Assert
    expect(summary).toContain(`1 ride did not fully arrive: ${new Date(start).toLocaleDateString()} (ride data missing: timed out).`);
    expect(summary).not.toMatch(/cleanly/);
  });

  it("describeIncomplete — no date known — names the ride by the start of its id", () => {
    // Arrange
    const sessions = [{ session_id: "35823a3eb3bd4c50", start_utc_ms: null, missing: ["raw_log" as const, "notes" as const], reason: "refused" }];

    // Act
    const text = describeIncomplete(sessions);

    // Assert
    expect(text).toBe("1 ride did not fully arrive: 35823a3e (raw log, notes missing: refused).");
  });

  it("describeSyncResult — sessions/tracks/profiles updated — each is named", () => {
    // Arrange
    const result = syncResult({
      blobs_transferred: 1,
      workbooks_merged: 0,
      sessions_updated: 2,
      tracks_updated: 1,
      profiles_updated: 1, bike_log_updated: 0,
    });

    // Act
    const summary = describeSyncResult(result);

    // Assert
    expect(summary).toMatch(/2 sessions/i);
    expect(summary).toMatch(/1 track updated/i);
    expect(summary).toMatch(/1 profile updated/i);
  });

  it("describeSyncResult — conflicts 2 — the summary names the conflict cells as something to resolve, not as an error", () => {
    // Arrange
    const result = syncResult({ blobs_transferred: 12, workbooks_merged: 3, conflicts: 2 });

    // Act
    const summary = describeSyncResult(result);

    // Assert
    expect(summary).toMatch(/resolve/i);
    expect(summary).not.toMatch(/error|failed/i);
  });
});
