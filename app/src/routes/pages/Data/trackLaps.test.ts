import { describe, expect, it } from "vitest";

import type { TrackLap } from "../../../ipc/catalog";
import { compareWindows, trackLapRows } from "./trackLaps";

function lap(session_id: string, lap_number: number, lap_time_ms: number, over: Partial<TrackLap> = {}): TrackLap {
  return { session_id, timestamp_utc_ms: 0, rider: "", bike: "", lap_number, lap_time_ms, kind: "normal", ignored: false, ...over };
}

const LAPS = [lap("new", 1, 50_000, { kind: "out" }), lap("new", 2, 61_500), lap("old", 1, 60_000), lap("old", 2, 40_000, { ignored: true })];

describe("trackLapRows", () => {
  it("trackLapRows — fastest first — laps that can't be the fastest come last, with no gap", () => {
    const rows = trackLapRows(LAPS, "fastest");

    expect(rows.map((row) => [row.key, row.gapMs])).toEqual([
      ["old 1", 0],
      ["new 2", 1_500],
      ["old 2", null],
      ["new 1", null],
    ]);
  });

  it("trackLapRows — newest first — keeps the order given", () => {
    const rows = trackLapRows(LAPS, "newest");

    expect(rows.map((row) => row.key)).toEqual(["new 1", "new 2", "old 1", "old 2"]);
  });
});

describe("compareWindows", () => {
  it("compareWindows — two laps from two rides — two lap windows in different colours", () => {
    const rows = trackLapRows(LAPS, "fastest");

    const windows = compareWindows(rows, new Set(["old 1", "new 2"]));

    expect(windows.map((w) => [w.sessionId, w.span])).toEqual([
      ["old", { kind: "lap", lapNumber: 1 }],
      ["new", { kind: "lap", lapNumber: 2 }],
    ]);
    expect(windows[0].colour).not.toBe(windows[1].colour);
  });
});
