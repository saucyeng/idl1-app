import type { ImportOutcome, Progress } from "../../../ipc/import";
import type { ImportItem, ImportQueueAction, ImportQueueState } from "../../../state/ImportQueue";

export { isDrained } from "../../../state/ImportQueue";

/** `importFile` from `ipc/import.ts`, passed in so a test can stand in for it. */
export type ImportFileFn = (
  path: string,
  importerId: string | null,
  onProgress: (p: Progress) => void,
) => Promise<ImportOutcome>;

/** The next item to import, or `null` while one runs or none waits. */
export function nextItemToStart(state: ImportQueueState): ImportItem | null {
  if (state.items.some((item) => item.status === "running")) return null;
  return state.items.find((item) => item.status === "queued") ?? null;
}

/** Imports `item`, dispatching START, any PROGRESS, then SUCCEEDED or FAILED.
 *  Runs to the end whatever its caller does: an effect that cancelled it on
 *  re-render would cancel it with its own first dispatch. */
export function runImport(item: ImportItem, importFile: ImportFileFn, dispatch: (action: ImportQueueAction) => void): void {
  const { id } = item;
  dispatch({ type: "START", id });
  importFile(item.path, item.importerId, (progress) => dispatch({ type: "PROGRESS", id, progress }))
    .then((outcome) => dispatch({ type: "SUCCEEDED", id, outcome }))
    .catch((error: unknown) => dispatch({ type: "FAILED", id, error }));
}
