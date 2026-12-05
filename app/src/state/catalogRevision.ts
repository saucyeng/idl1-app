import { useEffect, useSyncExternalStore } from "react";
import { onCatalogChanged } from "../ipc/catalog";

/** A counter of `catalog_changed` events (C3 §3.2), for components that list
 *  what the library's index holds: put the revision in the fetching
 *  effect's dependencies and the list reloads whenever the index changes,
 *  whoever changed it. One subscription to the event serves the whole app. */
export interface CatalogRevisionStore {
  /** The number of changes seen so far. */
  get: () => number;
  /** Registers `listener` for the next change; returns its unsubscribe. */
  subscribe: (listener: () => void) => () => void;
  /** Counts one change and tells every listener. */
  bump: () => void;
}

/** Builds an empty store. Exported for tests; the app uses [[catalogRevision]]. */
export function createCatalogRevisionStore(): CatalogRevisionStore {
  let revision = 0;
  const listeners = new Set<() => void>();
  return {
    get: () => revision,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    bump: () => {
      revision += 1;
      for (const listener of [...listeners]) listener();
    },
  };
}

/** The app's one store. */
export const catalogRevision = createCatalogRevisionStore();

let subscribed = false;

/** The current catalog revision; re-renders the caller when it changes.
 *  The first caller starts the app's one `catalog_changed` subscription,
 *  which lives as long as the webview. */
export function useCatalogRevision(): number {
  useEffect(() => {
    if (subscribed) return;
    subscribed = true;
    void onCatalogChanged(catalogRevision.bump).catch(() => {
      // No Tauri host (a test or a browser preview): nothing will change.
      subscribed = false;
    });
  }, []);
  return useSyncExternalStore(catalogRevision.subscribe, catalogRevision.get);
}
