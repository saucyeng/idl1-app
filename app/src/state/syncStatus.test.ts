import { expect, it, vi } from "vitest";

import { watchSync, type SyncStatus } from "../ipc/sync";
import { syncStatusStore, watchSyncStatus } from "./syncStatus";

vi.mock("../ipc/sync", () => ({ watchSync: vi.fn() }));

it("watchSyncStatus — the first watch fails — the reason shows, and the next screen starts one watch that is kept", async () => {
  // Arrange
  const status: SyncStatus = { this_device: { peer_id: "a", name: "Desktop" }, paired_peers: [], discovered_peers: [] };
  const watch = vi.mocked(watchSync).mockRejectedValueOnce({ kind: "sync", message: "sync is not running" });

  // Act
  watchSyncStatus();
  await vi.waitFor(() => expect(syncStatusStore.get().error).not.toBeNull());
  const failed = syncStatusStore.get();
  watch.mockImplementation(async (onStatus) => onStatus(status));
  watchSyncStatus();
  watchSyncStatus();

  // Assert
  expect(failed).toEqual({ status: null, error: "sync is not running" });
  expect(syncStatusStore.get()).toEqual({ status, error: null });
  expect(watch).toHaveBeenCalledTimes(2);
});
