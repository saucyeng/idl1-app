import { describe, expect, it } from "vitest";

import type { SessionSummary } from "../ipc/catalog";
import type { ImportOutcome, Progress } from "../ipc/import";
import {
  canStopAfterCurrent,
  importQueueReducer,
  isDrained,
  initialImportQueueState,
  overallPercent,
  type ImportQueueState,
} from "./ImportQueue";

function withOneQueued(path = "C:/rides/one.idl0"): ImportQueueState {
  return importQueueReducer(initialImportQueueState, { type: "ENQUEUE", path, importerId: null });
}

const sampleSession: SessionSummary = {
  session_id: "s1",
  blob_sha256: "a".repeat(64),
  source_format: "idl0",
  device_id: null,
  config_checksum: null,
  importer_version: "0.1.0",
  seam_correction_version: "v1",
  engine_version: "0.1.0",
  timestamp_utc_ms: 0,
  created_at_ms: 0,
  rider: "",
  bike: "",
  venue_name: "",
  event_name: "",
  event_session: "",
  short_comment: "",
  tag: "",
  lap_count: null,
  duration_ms: null,
};

const sampleOutcome: ImportOutcome = { session: sampleSession, warnings: [] };

describe("importQueueReducer", () => {
  it("importQueue — PROGRESS with total null — item shows a phase and a count, overallPercent is null", () => {
    let state = withOneQueued();
    state = importQueueReducer(state, { type: "START", id: 0 });

    const progress: Progress = { done: 12, total: null, phase: "reading" };
    state = importQueueReducer(state, { type: "PROGRESS", id: 0, progress });

    expect(state.items[0].phase).toBe("reading");
    expect(state.items[0].done).toBe(12);
    expect(overallPercent(state)).toBeNull();
  });

  it("importQueue — PROGRESS then SUCCEEDED — status done, session id recorded, progress no longer advances", () => {
    let state = withOneQueued();
    state = importQueueReducer(state, { type: "START", id: 0 });
    state = importQueueReducer(state, {
      type: "PROGRESS",
      id: 0,
      progress: { done: 5, total: 10, phase: "decoding" },
    });
    state = importQueueReducer(state, { type: "SUCCEEDED", id: 0, outcome: sampleOutcome });

    expect(state.items[0].status).toBe("done");
    expect(state.items[0].sessionId).toBe("s1");

    const afterFinish = importQueueReducer(state, {
      type: "PROGRESS",
      id: 0,
      progress: { done: 999, total: 10, phase: "indexing" },
    });

    expect(afterFinish.items[0].done).toBe(state.items[0].done);
    expect(afterFinish.items[0].phase).toBe(state.items[0].phase);
  });

  it("importQueue — SUCCEEDED with two warnings — item keeps both warnings", () => {
    let state = withOneQueued();
    state = importQueueReducer(state, { type: "START", id: 0 });
    const outcomeWithWarnings = { session: sampleSession, warnings: ["truncated at record 400", "unknown record type 12"] };
    state = importQueueReducer(state, { type: "SUCCEEDED", id: 0, outcome: outcomeWithWarnings });

    expect(state.items[0].warnings).toEqual(["truncated at record 400", "unknown record type 12"]);
  });

  it("importQueue — FAILED with kind import_gpx_no_trackpoints — status failed, the kind's text is kept for display", () => {
    let state = withOneQueued("C:/rides/empty.gpx");
    state = importQueueReducer(state, { type: "START", id: 0 });
    state = importQueueReducer(state, {
      type: "FAILED",
      id: 0,
      error: { kind: "import_gpx_no_trackpoints", message: "no points" },
    });

    expect(state.items[0].status).toBe("failed");
    expect(state.items[0].error).toBe("This GPX file has no track points.");
  });

  it("importQueue — one file fails, another succeeds — the failure never cancels the other item", () => {
    let state = importQueueReducer(initialImportQueueState, { type: "ENQUEUE", path: "a.gpx", importerId: null });
    state = importQueueReducer(state, { type: "ENQUEUE", path: "b.idl0", importerId: null });

    state = importQueueReducer(state, { type: "START", id: 0 });
    state = importQueueReducer(state, {
      type: "FAILED",
      id: 0,
      error: { kind: "import_gpx_no_trackpoints", message: "no points" },
    });

    state = importQueueReducer(state, { type: "START", id: 1 });
    state = importQueueReducer(state, { type: "SUCCEEDED", id: 1, outcome: sampleOutcome });

    expect(state.items[0].status).toBe("failed");
    expect(state.items[1].status).toBe("done");
  });

  it("importQueue — PROGRESS for an item already done — ignored, no state change", () => {
    let state = withOneQueued();
    state = importQueueReducer(state, { type: "START", id: 0 });
    state = importQueueReducer(state, { type: "SUCCEEDED", id: 0, outcome: sampleOutcome });
    const before = state.items[0];

    const after = importQueueReducer(state, {
      type: "PROGRESS",
      id: 0,
      progress: { done: 42, total: 100, phase: "reading" },
    });

    expect(after.items[0]).toEqual(before);
  });

  it("importQueue — DISMISS a failed item — removed; a running item — refused", () => {
    let state = importQueueReducer(initialImportQueueState, { type: "ENQUEUE", path: "a.gpx", importerId: null });
    state = importQueueReducer(state, { type: "ENQUEUE", path: "b.idl0", importerId: null });
    state = importQueueReducer(state, { type: "START", id: 0 });
    state = importQueueReducer(state, {
      type: "FAILED",
      id: 0,
      error: { kind: "import_gpx_no_trackpoints", message: "no points" },
    });
    state = importQueueReducer(state, { type: "START", id: 1 });

    const dismissedFailed = importQueueReducer(state, { type: "DISMISS", id: 0 });
    expect(dismissedFailed.items.length).toBe(1);
    expect(dismissedFailed.items[0].path).toBe("b.idl0");

    const dismissRunning = importQueueReducer(state, { type: "DISMISS", id: 1 });
    expect(dismissRunning.items.length).toBe(2);
  });

  it("importQueue — DISMISS an earlier item shrinks the array — a later item's updates still land on it, addressed by id not index", () => {
    let state = importQueueReducer(initialImportQueueState, { type: "ENQUEUE", path: "a.gpx", importerId: null });
    state = importQueueReducer(state, { type: "ENQUEUE", path: "b.idl0", importerId: null });
    const [itemA, itemB] = state.items;
    state = importQueueReducer(state, { type: "START", id: itemA.id });
    state = importQueueReducer(state, {
      type: "FAILED",
      id: itemA.id,
      error: { kind: "io", message: "disk full" },
    });
    state = importQueueReducer(state, { type: "DISMISS", id: itemA.id });
    state = importQueueReducer(state, { type: "START", id: itemB.id });

    state = importQueueReducer(state, {
      type: "PROGRESS",
      id: itemB.id,
      progress: { done: 3, total: 10, phase: "decoding" },
    });

    expect(state.items.length).toBe(1);
    expect(state.items[0].id).toBe(itemB.id);
    expect(state.items[0].phase).toBe("decoding");
    expect(state.items[0].done).toBe(3);
  });
});

describe("overallPercent", () => {
  it("overallPercent — three items, two done — reports progress across the queue, not per file", () => {
    let state = importQueueReducer(initialImportQueueState, { type: "ENQUEUE", path: "a", importerId: null });
    state = importQueueReducer(state, { type: "ENQUEUE", path: "b", importerId: null });
    state = importQueueReducer(state, { type: "ENQUEUE", path: "c", importerId: null });

    state = importQueueReducer(state, { type: "START", id: 0 });
    state = importQueueReducer(state, { type: "SUCCEEDED", id: 0, outcome: sampleOutcome });
    state = importQueueReducer(state, { type: "START", id: 1 });
    state = importQueueReducer(state, { type: "SUCCEEDED", id: 1, outcome: sampleOutcome });

    const percent = overallPercent(state);

    expect(percent).not.toBeNull();
    expect(percent as number).toBeGreaterThan(50);
    expect(percent as number).toBeLessThan(100);
  });
});

describe("STOP_AFTER_CURRENT", () => {
  it("importQueue — STOP_AFTER_CURRENT while one item runs — drops the queued items and keeps the running one", () => {
    let state = withOneQueued("C:/rides/one.idl0");
    state = importQueueReducer(state, { type: "ENQUEUE", path: "C:/rides/two.idl0", importerId: null });
    state = importQueueReducer(state, { type: "ENQUEUE", path: "C:/rides/three.idl0", importerId: null });
    state = importQueueReducer(state, { type: "START", id: 0 });

    state = importQueueReducer(state, { type: "STOP_AFTER_CURRENT" });

    expect(state.items.map((item) => item.path)).toEqual(["C:/rides/one.idl0"]);
    expect(state.items[0].status).toBe("running");
  });

  it("importQueue — STOP_AFTER_CURRENT — keeps items that already finished, so the run stays readable", () => {
    let state = withOneQueued("C:/rides/one.idl0");
    state = importQueueReducer(state, { type: "ENQUEUE", path: "C:/rides/two.idl0", importerId: null });
    state = importQueueReducer(state, { type: "START", id: 0 });
    state = importQueueReducer(state, { type: "SUCCEEDED", id: 0, outcome: sampleOutcome });

    state = importQueueReducer(state, { type: "STOP_AFTER_CURRENT" });

    expect(state.items.map((item) => item.status)).toEqual(["done"]);
  });

  it("canStopAfterCurrent — nothing queued behind the running item — false", () => {
    let state = withOneQueued();
    expect(canStopAfterCurrent(state)).toBe(true);

    state = importQueueReducer(state, { type: "START", id: 0 });

    expect(canStopAfterCurrent(state)).toBe(false);
  });
});

describe("isDrained", () => {
  it("isDrained — every item done or failed — true", () => {
    let state = importQueueReducer(initialImportQueueState, { type: "ENQUEUE", path: "a.gpx", importerId: null });
    state = importQueueReducer(state, { type: "ENQUEUE", path: "b.idl0", importerId: null });
    state = importQueueReducer(state, { type: "START", id: state.items[0].id });
    state = importQueueReducer(state, {
      type: "FAILED",
      id: state.items[0].id,
      error: { kind: "io", message: "x" },
    });
    state = importQueueReducer(state, { type: "START", id: state.items[1].id });
    state = importQueueReducer(state, { type: "SUCCEEDED", id: state.items[1].id, outcome: sampleOutcome });

    expect(isDrained(state)).toBe(true);
  });

  it("isDrained — empty queue — false", () => {
    expect(isDrained(initialImportQueueState)).toBe(false);
  });

  it("isDrained — one item still queued — false", () => {
    let state = importQueueReducer(initialImportQueueState, { type: "ENQUEUE", path: "a.gpx", importerId: null });
    state = importQueueReducer(state, { type: "ENQUEUE", path: "b.idl0", importerId: null });
    state = importQueueReducer(state, { type: "START", id: state.items[0].id });
    state = importQueueReducer(state, { type: "SUCCEEDED", id: state.items[0].id, outcome: sampleOutcome });

    expect(isDrained(state)).toBe(false);
  });
});
