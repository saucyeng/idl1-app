import { useEffect } from "react";
import { onCatalogChanged } from "../ipc/catalog";
import { createStore } from "./createStore";

/** How many times the library's index has changed since launch. */
const catalogRevision = createStore(0);

let subscribed = false;

/** The catalog's revision, for a fetching effect's dependencies: the list then
 *  reloads whenever the index changes, whoever changed it. The first caller
 *  starts the app's one `catalog_changed` subscription. */
export function useCatalogRevision(): number {
  useEffect(() => {
    if (subscribed) return;
    subscribed = true;
    void onCatalogChanged(() => catalogRevision.set(catalogRevision.get() + 1)).catch(() => {
      // No Tauri host (a test or a browser preview): nothing will change.
      subscribed = false;
    });
  }, []);
  return catalogRevision.use();
}
