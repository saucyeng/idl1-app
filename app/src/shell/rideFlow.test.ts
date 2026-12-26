import { describe, expect, it } from "vitest";

import { autoOpens, draftsToKeep, draftsToSave, fileStartMs, formatTransferRate, initialRideFlow, rideFlowReducer, sessionIdFor, sessionKey, transferText } from "./rideFlow";
import type { RideFlowAction, RideFlowState, Transfer } from "./rideFlow";

function run(actions: RideFlowAction[], from: RideFlowState = initialRideFlow): RideFlowState {
  return actions.reduce(rideFlowReducer, from);
}

describe("rideFlowReducer", () => {
  it("BATCH_START — one ride — rows queued; the form opens on it, half height, once its first bytes arrive", () => {
    // Arrange
    const started = run([{ type: "BATCH_START", deviceId: "L", files: [{ name: "s1.idl1", sizeBytes: 100 }] }]);

    // Act
    const receiving = rideFlowReducer(started, { type: "PROGRESS", name: "s1.idl1", doneBytes: 10 });

    // Assert
    expect(started.rows.map((r) => [r.name, r.status])).toEqual([["s1.idl1", "queued"]]);
    expect(started.open).toBeNull();
    expect(receiving.open).toBe("s1.idl1");
    expect(receiving.expanded).toBe(false);
  });

  it("BATCH_START — one ride that fails before any bytes — the form never opens", () => {
    // Arrange
    const started = run([{ type: "BATCH_START", deviceId: "L", files: [{ name: "s1.idl1", sizeBytes: 100 }] }]);

    // Act
    const failed = rideFlowReducer(started, { type: "FAILED", name: "s1.idl1", error: "did not answer over WiFi", step: "download" });
    const later = rideFlowReducer(failed, { type: "PROGRESS", name: "s1.idl1", doneBytes: 10 });

    // Assert
    expect(failed.open).toBeNull();
    expect(later.open).toBeNull();
  });

  it("BATCH_START — several rides — the form stays closed", () => {
    // Arrange
    const files = [{ name: "a", sizeBytes: 1 }, { name: "b", sizeBytes: 1 }];

    // Act
    const s = run([{ type: "BATCH_START", deviceId: "L", files }]);

    // Assert
    expect(autoOpens(files)).toBe(false);
    expect(s.open).toBeNull();
    expect(s.rows).toHaveLength(2);
  });

  it("autoOpens — rides all from one day — opens on the latest; across days or without times — stays closed", () => {
    // Arrange
    const sameDay = [{ name: "2026-10-16_10-20-00.idl1", sizeBytes: 1 }, { name: "2026-10-16_14-05-12.idl1", sizeBytes: 1 }];
    const twoDays = [{ name: "2026-10-12_10-00-00.idl1", sizeBytes: 1 }, { name: "2026-10-16_14-05-12.idl1", sizeBytes: 1 }];
    const untimed = [{ name: "tmp_12345.idl1", sizeBytes: 1 }, { name: "2026-10-16_14-05-12.idl1", sizeBytes: 1 }];

    // Act
    const s = run([{ type: "BATCH_START", deviceId: "L", files: sameDay }, { type: "PROGRESS", name: "2026-10-16_14-05-12.idl1", doneBytes: 1 }]);

    // Assert
    expect(fileStartMs("2026-10-16_14-05-12.idl1")).toBe(Date.UTC(2026, 9, 16, 14, 5, 12));
    expect(fileStartMs("tmp_12345.idl1")).toBeNull();
    expect(s.open).toBe("2026-10-16_14-05-12.idl1");
    expect(autoOpens(twoDays)).toBe(false);
    expect(autoOpens(untimed)).toBe(false);
  });

  it("row lifecycle — progress, import — status and session id follow, imported rows leave on the next batch", () => {
    // Arrange
    const actions: RideFlowAction[] = [
      { type: "BATCH_START", deviceId: "L", files: [{ name: "a", sizeBytes: 10 }, { name: "b", sizeBytes: 10 }] },
      { type: "PROGRESS", name: "a", doneBytes: 4 },
      { type: "IMPORTING", name: "a" },
      { type: "IMPORTED", name: "a", sessionId: "S", warnings: [] },
      { type: "FAILED", name: "b", error: "wifi", step: "download" },
    ];

    // Act
    const s = run(actions);
    const next = rideFlowReducer(s, { type: "BATCH_START", deviceId: "L", files: [{ name: "c", sizeBytes: 1 }] });

    // Assert
    expect(s.rows.map((r) => r.status)).toEqual(["imported", "failed"]);
    expect(sessionIdFor(s, "a")).toBe("S");
    expect(next.rows.map((r) => r.name)).toEqual(["c"]);
  });

  it("drafts — typed before import — saved only once the session exists, and a stale save leaves it unsaved", () => {
    // Arrange
    const typed = run([
      { type: "BATCH_START", deviceId: "L", files: [{ name: "a", sizeBytes: 1 }] },
      { type: "PROGRESS", name: "a", doneBytes: 1 },
      { type: "DRAFT", key: "a", notes: "dry and dusty" },
    ]);
    const imported = rideFlowReducer(typed, { type: "IMPORTED", name: "a", sessionId: "S", warnings: [] });

    // Act
    const key = sessionKey("S");
    const stale = rideFlowReducer(rideFlowReducer(imported, { type: "DRAFT", key, notes: "dry and dusty, felt strong" }), {
      type: "DRAFT_SAVED",
      key,
      title: "",
      notes: "dry and dusty",
    });
    const done = rideFlowReducer(stale, { type: "DRAFT_SAVED", key, title: "", notes: "dry and dusty, felt strong" });

    // Assert
    expect(draftsToSave(typed)).toEqual([]);
    expect(imported.drafts.a).toBeUndefined();
    expect(imported.open).toBe(key);
    expect(draftsToSave(imported).map((d) => d.sessionId)).toEqual(["S"]);
    expect(stale.drafts[key].saved).toBe(false);
    expect(done.drafts[key].saved).toBe(true);
    expect(draftsToKeep(done)).toEqual({});
  });

  it("library ride — opened by session key — its session id is the key's", () => {
    // Arrange
    const key = sessionKey("X");

    // Act
    const s = run([{ type: "OPEN", key, expanded: true }, { type: "DRAFT", key, title: "Whistler" }]);

    // Assert
    expect(s.open).toBe(key);
    expect(sessionIdFor(s, key)).toBe("X");
    expect(draftsToSave(s)).toEqual([{ key, sessionId: "X", draft: { title: "Whistler", notes: "", saved: false } }]);
  });
});

describe("transferText", () => {
  const row = (more: Partial<Transfer>): Transfer => ({
    name: "a", sizeBytes: 204_800, status: "queued", doneBytes: 0, startedAtMs: null, sessionId: null, error: null, failedStep: null, ...more,
  });

  it("transferText — downloading — percent and speed; never 100% before it is done", () => {
    // Act
    const half = transferText(row({ status: "downloading", doneBytes: 102_400, startedAtMs: 1000 }), 3000);
    const all = transferText(row({ status: "downloading", doneBytes: 204_800 }), 3000);

    // Assert
    expect(half).toBe("Downloading 50% · 50.0 KB/s");
    expect(all).toBe("Downloading 99%");
  });

  it("transferText — failed — says which step and why", () => {
    // Act
    const texts = (["download", "import"] as const).map((failedStep) => transferText(row({ status: "failed", failedStep, error: "gone" }), 0));

    // Assert
    expect(texts).toEqual(["Download failed: gone", "Import failed: gone"]);
  });

  it("formatTransferRate — no time passed — a dash", () => {
    // Act
    const text = formatTransferRate(500, 0);

    // Assert
    expect(text).toBe("—");
  });
});

describe("batch end", () => {
  it("BATCH_END — files never started — leave the list and are counted; dismissing keeps what came in", () => {
    // Arrange
    const files = [{ name: "a", sizeBytes: 1 }, { name: "b", sizeBytes: 1 }];
    const running = run([{ type: "BATCH_START", deviceId: "L", files }, { type: "IMPORTED", name: "a", sessionId: "s", warnings: [] }]);

    // Act
    const early = rideFlowReducer(running, { type: "BATCH_DISMISS" });
    const ended = rideFlowReducer(running, { type: "BATCH_END", stopped: true });
    const dismissed = rideFlowReducer(ended, { type: "BATCH_DISMISS" });

    // Assert
    expect(early).toBe(running);
    expect(ended.batch).toMatchObject({ state: "stopped", left: 1 });
    expect([dismissed.batch, dismissed.rows.map((r) => r.name)]).toEqual([null, ["a"]]);
  });
});
