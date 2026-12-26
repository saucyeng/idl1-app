import { useEffect } from "react";

import { toIpcError } from "../ipc/ipcError";
import { watchSync, type SyncStatus } from "../ipc/sync";
import { createStore } from "./createStore";

/** What the backend last said about syncing. */
interface Watched {
  /** `null` until the first one arrives. */
  status: SyncStatus | null;
  /** Why there is none, or `null`. */
  error: string | null;
}

/** The sync status every screen shows. */
export const syncStatusStore = createStore<Watched>({ status: null, error: null });

let watching = false;

/** Starts the one watch behind {@link syncStatusStore}; again after a failure. */
export function watchSyncStatus(): void {
  if (watching) return;
  watching = true;
  watchSync((status) => syncStatusStore.set({ status, error: null })).catch((thrown: unknown) => {
    watching = false;
    syncStatusStore.set({ status: null, error: toIpcError(thrown).message });
  });
}

/** The current sync status, watched from the first screen that shows it. */
export function useSyncStatus(): Watched {
  useEffect(watchSyncStatus, []);
  return syncStatusStore.use();
}
