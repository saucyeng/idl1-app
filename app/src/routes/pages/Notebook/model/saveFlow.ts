import { toIpcError, type IpcError } from "../../../../ipc/ipcError";
import type { RenamedFunction, SaveResult, WorkbookEvent } from "../../../../ipc/workbook";

export interface SaveDeps {
  save(id: string, markdown: string, basedOnHash: string | null): Promise<SaveResult>;
  /** ms epoch */
  now(): number;
}

/** How one save ended. */
export type SaveOutcome =
  | { status: "saved"; hash: string; savedAtMs: number; migrations: RenamedFunction[] }
  /** The file changed on disk since it was read. */
  | { status: "conflict" }
  | { status: "error"; error: IpcError };

/** Saves one document over the version with `basedOnHash`; null for a file
 *  that doesn't exist yet. Never throws. */
export async function saveDocument(deps: SaveDeps, id: string, markdown: string, basedOnHash: string | null): Promise<SaveOutcome> {
  try {
    const { hash, migrations } = await deps.save(id, markdown, basedOnHash);
    return { status: "saved", hash, savedAtMs: deps.now(), migrations };
  } catch (thrown) {
    const error = toIpcError(thrown);
    return error.kind === "conflict" ? { status: "conflict" } : { status: "error", error };
  }
}

/** The app's last completed save. */
export interface LastSave {
  hash: string;
  /** ms epoch */
  atMs: number;
}

/** Whether a file watch event is the app's own save coming back. The backend
 *  drops those already; this catches one that fires before it can. */
export function isSelfWrite(event: WorkbookEvent, last: LastSave | null, nowMs: number, ttlMs: number): boolean {
  return last !== null && event.hash === last.hash && nowMs - last.atMs <= ttlMs;
}
