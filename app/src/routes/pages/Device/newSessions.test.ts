import { beforeEach, describe, expect, it, vi } from "vitest";

import { listSessions } from "../../../ipc/catalog";
import { listDeviceFiles, listRecentDeviceFiles } from "../../../ipc/device";
import type { DeviceFile } from "../../../ipc/device";
import { initialRideFlow, rideFlowReducer } from "../../../shell/rideFlow";
import type { RideFlowAction } from "../../../shell/rideFlow";
import { prefsStore } from "../../../state/prefs";
import { bannerView, check, checkLogger, loggerIdle, newFiles, rideWhen } from "./newSessions";
import type { Check } from "./newSessions";
import { downloadRides } from "./transfers";

vi.mock("../../../ipc/catalog", () => ({ listSessions: vi.fn() }));
vi.mock("../../../ipc/device", () => ({ listDeviceFiles: vi.fn(), listRecentDeviceFiles: vi.fn() }));
vi.mock("../../../state/prefs", () => ({ prefsStore: { get: vi.fn() } }));
vi.mock("./transfers", () => ({ downloadRides: vi.fn(), isTransferring: () => false }));

function file(name: string, sizeBytes: number, session_id: string | null = null): DeviceFile {
  return { name, size_bytes: sizeBytes, session_id } as DeviceFile;
}

const A = { name: "a.idl0", sizeBytes: 2_000_000 };
const B = { name: "b.idl0", sizeBytes: 1_000_000 };

/** The banner after a download of A and B went through `actions`. */
function during(actions: RideFlowAction[]) {
  const start: RideFlowAction = { type: "BATCH_START", deviceId: "L", files: [A, B] };
  const { batch, rows } = [start, ...actions].reduce(rideFlowReducer, initialRideFlow);
  return bannerView({ deviceId: "L", phase: "idle" }, batch, rows);
}

const imported = (name: string, warnings: string[] = []): RideFlowAction => ({ type: "IMPORTED", name, sessionId: `s-${name}`, warnings });
const ended: RideFlowAction = { type: "BATCH_END", stopped: false };

describe("newFiles", () => {
  it("newFiles — known, unknown and without a session id — all but the known one", () => {
    // Arrange
    const files = [file("old", 9, "s1"), file("new", 9, "s2"), file("unnamed", 9)];

    // Act
    const found = newFiles(files, new Set(["s1"]));

    // Assert
    expect(found.map((f) => f.name)).toEqual(["new", "unnamed"]);
  });
});

describe("bannerView", () => {
  const show = (state: Partial<Check>) => bannerView({ deviceId: "L", ...state } as Check, null, []);

  it("bannerView — new files found — counts them and offers Download", () => {
    // Act
    const view = show({ phase: "ready", files: [A, B] });

    // Assert
    expect(view).toMatchObject({ text: "2 new sessions on the logger", detail: "3.0 MB", action: { kind: "download" } });
  });

  it("bannerView — nothing new — up to date, dismissable", () => {
    // Act
    const view = show({ phase: "ready", files: [] });

    // Assert
    expect(view).toMatchObject({ text: "Everything on the logger is in your library", action: { kind: "dismiss" } });
  });

  it("bannerView — the check failed — says why and offers Retry", () => {
    // Act
    const view = show({ phase: "failed", error: "no answer" });

    // Assert
    expect(view).toMatchObject({ detail: "no answer", action: { kind: "check", label: "Retry" }, tone: "bad" });
  });

  it("bannerView — first file half downloaded — progress over the whole download, offering Cancel", () => {
    // Act
    const view = during([{ type: "STARTED", name: A.name, atMs: 0 }, { type: "PROGRESS", name: A.name, doneBytes: 1_000_000 }]);

    // Assert
    expect(view).toMatchObject({ text: "Downloading 1 of 2", detail: "a.idl0 · 1.0 MB of 2.0 MB", action: { kind: "cancel" } });
    expect(view.fraction).toBeCloseTo(1 / 3);
  });

  it("bannerView — first importing, second downloading — follows the download", () => {
    // Act
    const view = during([{ type: "IMPORTING", name: A.name }, { type: "STARTED", name: B.name, atMs: 0 }]);

    // Assert
    expect(view.text).toBe("Downloading 2 of 2");
    expect(view.fraction).toBeCloseTo(2 / 3);
  });

  it("bannerView — all imported — counts them and carries warnings", () => {
    // Act
    const clean = during([imported(A.name), imported(B.name), ended]);
    const warned = during([imported(A.name, ["a.idl0: truncated"]), imported(B.name), ended]);

    // Assert
    expect(clean).toMatchObject({ text: "2 rides added · notes in the Data tab", detail: null, tone: "good" });
    expect(warned).toMatchObject({ detail: "a.idl0: truncated", tone: "warn" });
  });

  it("bannerView — failures — named, and an import failure told from a download one", () => {
    // Act
    const view = during([
      { type: "FAILED", name: A.name, error: "WiFi dropped", step: "download" },
      { type: "FAILED", name: B.name, error: "not a ride", step: "import" },
      ended,
    ]);

    // Assert
    expect(view).toMatchObject({ text: "0 rides added · notes in the Data tab", detail: "2 files failed: a.idl0 (WiFi dropped); b.idl0 (import failed: not a ride)" });
  });

  it("bannerView — ended with a file never reported — says it stays on the logger", () => {
    // Act
    const view = during([imported(A.name), ended]);

    // Assert
    expect(view).toMatchObject({ text: "1 ride added · notes in the Data tab", detail: "1 file wasn't downloaded; it stays on the logger for next time" });
  });

  it("bannerView — cancelled — says the rest stay on the logger", () => {
    // Act
    const view = during([imported(A.name), { type: "BATCH_END", stopped: true }]);

    // Assert
    expect(view.detail).toBe("Download stopped; the rest stay on the logger for next time");
  });
});

describe("checking the logger", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    check.set({ deviceId: null, phase: "idle" });
    vi.mocked(listSessions).mockResolvedValue([]);
    vi.mocked(prefsStore.get).mockResolvedValue({ ui: { auto_download: true } } as Awaited<ReturnType<typeof prefsStore.get>>);
  });

  it("checkLogger — firmware that can't list over Bluetooth — lists over WiFi when asked, never by itself", async () => {
    // Arrange
    vi.mocked(listRecentDeviceFiles).mockRejectedValue({ kind: "ble", message: "unsupported" });
    vi.mocked(listDeviceFiles).mockResolvedValue([file("a", 5)]);

    // Act
    await checkLogger("L", true);
    const automatic = check.get();
    const wifiCalls = vi.mocked(listDeviceFiles).mock.calls.length;
    await checkLogger("L");

    // Assert
    expect(automatic.phase).toBe("failed");
    expect(wifiCalls).toBe(0);
    expect(check.get()).toEqual({ deviceId: "L", phase: "ready", files: [{ name: "a", sizeBytes: 5 }] });
  });

  it("loggerIdle — an automatic download failed — not tried again by itself", async () => {
    // Arrange
    vi.mocked(listRecentDeviceFiles).mockResolvedValue({ files: [file("a", 5)] } as Awaited<ReturnType<typeof listRecentDeviceFiles>>);
    vi.mocked(downloadRides).mockResolvedValue(false);

    // Act
    await loggerIdle("held");
    await loggerIdle("held");

    // Assert
    expect(downloadRides).toHaveBeenCalledTimes(1);
  });

  it("loggerIdle — automatic download off — doesn't ask the logger", async () => {
    // Arrange
    vi.mocked(prefsStore.get).mockResolvedValue({ ui: { auto_download: false } } as Awaited<ReturnType<typeof prefsStore.get>>);

    // Act
    await loggerIdle("L");

    // Assert
    expect(listRecentDeviceFiles).not.toHaveBeenCalled();
  });
});

describe("rideWhen", () => {
  it("rideWhen — named by start time — local date and time; else no GPS time", () => {
    // Act
    const texts = ["2026-10-16_14-05-12.idl1", "tmp_1.idl1"].map((name) => rideWhen(name, "UTC"));

    // Assert
    expect(texts[0]).toMatch(/2026/);
    expect(texts[0]).toMatch(/05/);
    expect(texts[1]).toBe("No GPS time");
  });
});
