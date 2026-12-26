import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { syncNow, type PeerStatus, type SyncResult } from "../../../ipc/sync";
import { syncSelection } from "./selectionSync";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../../ipc/sync", () => ({ syncNow: vi.fn() }));

const phone: PeerStatus = { peer_id: "p1", name: "Phone", online: true, state: { kind: "idle" }, auto_sync: "off", last_result: null };

/** A sync that moved one session, but for `overrides`. */
function result(overrides: Partial<SyncResult> = {}): SyncResult {
  return {
    blobs_transferred: 0, workbooks_merged: 0, conflicts: 0, sessions_updated: 1, tracks_updated: 0, profiles_updated: 0, bike_log_updated: 0,
    blob_bytes: 0, session_bytes: 0, workbook_bytes: 0, track_bytes: 0, profile_bytes: 0, bike_log_bytes: 0,
    elapsed_ms: 0, cancelled: false, failed_items: 0, last_failure: null, sessions_decoded: 0, sessions_incomplete: [],
    ...overrides,
  };
}

describe("syncSelection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("syncSelection — everything moved — a success toast", async () => {
    // Arrange
    vi.mocked(syncNow).mockResolvedValue(result());
    const selection = { direction: "push" as const, sessions: ["a"], workbooks: [] };

    // Act
    const ran = await syncSelection(phone, selection, 7);

    // Assert
    expect(ran).toBe(true);
    expect(syncNow).toHaveBeenCalledWith("p1", selection);
    expect(toast.success).toHaveBeenCalledWith("Pushed to Phone", { id: 7, description: "1 session · 0 MB" });
  });

  it("syncSelection — a file did not move — an error toast that says why", async () => {
    // Arrange
    vi.mocked(syncNow).mockResolvedValue(result({ failed_items: 1, last_failure: "disk full" }));

    // Act
    const ran = await syncSelection(phone, { direction: "push", sessions: ["a"] });

    // Assert
    expect(ran).toBe(true);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Pushed to Phone, but not everything was copied", {
      id: undefined,
      description: "1 file could not be copied: disk full.",
    });
  });

  it("syncSelection — the sync fails — an error toast with the reason, and false", async () => {
    // Arrange
    vi.mocked(syncNow).mockRejectedValue({ kind: "sync", message: "peer went away" });

    // Act
    const ran = await syncSelection(phone, { direction: "pull", sessions: ["a"] });

    // Assert
    expect(ran).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Pull from Phone failed", { id: undefined, description: "peer went away" });
  });
});
