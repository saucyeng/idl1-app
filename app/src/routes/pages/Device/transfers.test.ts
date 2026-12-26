import { beforeEach, describe, expect, it, vi } from "vitest";

import { downloadFiles } from "../../../ipc/device";
import type { TransferEvent } from "../../../ipc/device";
import { importFile } from "../../../ipc/import";
import { initialRideFlow, rideFlow } from "../../../shell/rideFlow";
import { downloadRides } from "./transfers";

vi.mock("../../../ipc/device", () => ({ downloadFiles: vi.fn() }));
vi.mock("../../../ipc/import", () => ({ importFile: vi.fn() }));
vi.mock("../../../ipc/bikelog", () => ({ attachBikeLog: vi.fn(), bikeForName: vi.fn() }));
vi.mock("../Notebook/model/autoSolve", () => ({ autoSolveAfterImport: vi.fn() }));
vi.mock("./loggerSettings", () => ({ loggerSettings: { get: () => ({ draft: null }) } }));

const FILES = [
  { name: "a", sizeBytes: 10 },
  { name: "b", sizeBytes: 20 },
];
const done = (name: string) => ({ kind: "done", name, result: { path: `/inbox/${name}` } }) as TransferEvent;

describe("downloadRides", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    rideFlow.set(initialRideFlow);
    vi.mocked(importFile).mockImplementation(async (path) => ({ session: { session_id: path }, warnings: [] }) as never);
  });

  it("downloadRides — every file arrives — each imported, and whole", async () => {
    // Arrange
    vi.mocked(downloadFiles).mockImplementation(async (_id, _files, onEvent) => {
      onEvent(done("a"));
      onEvent(done("b"));
      return false;
    });

    // Act
    const whole = await downloadRides("L", FILES);

    // Assert
    expect(whole).toBe(true);
    expect(rideFlow.get().rows.map((r) => [r.status, r.sessionId])).toEqual([["imported", "/inbox/a"], ["imported", "/inbox/b"]]);
    expect(rideFlow.get().batch).toMatchObject({ state: "finished", left: 0 });
  });

  it("downloadRides — the logger can't be reached partway — what arrived is kept and the rest fail", async () => {
    // Arrange
    vi.mocked(downloadFiles).mockImplementation(async (_id, _files, onEvent) => {
      onEvent(done("a"));
      throw { kind: "wifi", message: "gone" };
    });

    // Act
    const whole = await downloadRides("L", FILES);

    // Assert
    expect(whole).toBe(false);
    expect(rideFlow.get().rows.map((r) => [r.status, r.failedStep])).toEqual([["imported", null], ["failed", "download"]]);
  });

  it("downloadRides — a file that isn't a ride — fails at the import step and the next still imports", async () => {
    // Arrange
    vi.mocked(importFile).mockRejectedValueOnce({ kind: "parse", message: "bad header" });
    vi.mocked(downloadFiles).mockImplementation(async (_id, _files, onEvent) => {
      onEvent(done("a"));
      onEvent(done("b"));
      return false;
    });

    // Act
    await downloadRides("L", FILES);

    // Assert
    expect(rideFlow.get().rows.map((r) => [r.status, r.failedStep, r.error])).toEqual([["failed", "import", "bad header"], ["imported", null, null]]);
  });

  it("downloadRides — another download running — refused, and the first is left alone", async () => {
    // Arrange
    let finish = (_stopped: boolean) => {};
    vi.mocked(downloadFiles).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const first = downloadRides("L", FILES);

    // Act
    const second = await downloadRides("L", [{ name: "c", sizeBytes: 1 }]);
    finish(true);
    await first;

    // Assert
    expect(second).toBe(false);
    expect(downloadFiles).toHaveBeenCalledTimes(1);
    expect(rideFlow.get().batch).toMatchObject({ state: "stopped", left: 2 });
  });
});
