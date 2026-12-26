import type { ImportOutcome, Progress } from "../ipc/import";
import { createStore } from "./createStore";
import { describeLibraryError } from "./libraryErrors";

/** One file on its way through `import_file`. */
export interface ImportItem {
  /** Every action names an item by this, never by position: a dismissed item
   *  shifts the ones after it. */
  id: number;
  /** Absolute path, as the picker gave it. */
  path: string;
  /** Importer to force, or `null` to go by the file's extension. */
  importerId: string | null;
  /** The backend's word for the current step, or the item's own status before
   *  the first message and after the last. */
  phase: string;
  /** Units done so far; stays at its last value once finished. */
  done: number;
  /** Units expected, or `null` when not known. */
  total: number | null;
  status: "queued" | "running" | "done" | "failed";
  /** Why it failed, for the reader; only when `"failed"`. */
  error?: string;
  /** The new session; only when `"done"`. */
  sessionId?: string;
  /** What the importer had to recover; only when `"done"`. */
  warnings?: string[];
}

/** Every import since launch, in the order added. */
export interface ImportQueueState {
  items: ImportItem[];
  nextId: number;
}

/** A queue nothing has been added to. */
export const initialImportQueueState: ImportQueueState = { items: [], nextId: 0 };

/** What can happen to the queue. */
export type ImportQueueAction =
  | { type: "ENQUEUE"; path: string; importerId: string | null }
  | { type: "START"; id: number }
  | { type: "PROGRESS"; id: number; progress: Progress }
  | { type: "SUCCEEDED"; id: number; outcome: ImportOutcome }
  | { type: "FAILED"; id: number; error: unknown }
  | { type: "DISMISS"; id: number }
  | { type: "STOP_AFTER_CURRENT" };

/** The queue after `action`. */
export function importQueueReducer(state: ImportQueueState, action: ImportQueueAction): ImportQueueState {
  switch (action.type) {
    case "ENQUEUE": {
      const { path, importerId } = action;
      const item: ImportItem = { id: state.nextId, path, importerId, phase: "queued", done: 0, total: null, status: "queued" };
      return { items: [...state.items, item], nextId: state.nextId + 1 };
    }
    case "START":
      return updateItem(state, action.id, () => ({ status: "running", phase: "starting" }));
    case "PROGRESS":
      // A message can arrive after the import itself has settled.
      return updateItem(state, action.id, (item) => (item.status === "running" ? action.progress : {}));
    case "SUCCEEDED": {
      const { session, warnings } = action.outcome;
      return updateItem(state, action.id, (item) => ({
        status: "done",
        phase: "done",
        done: item.total ?? item.done,
        sessionId: session.session_id,
        warnings,
      }));
    }
    case "FAILED":
      return updateItem(state, action.id, () => ({
        status: "failed",
        phase: "failed",
        error: describeLibraryError(action.error),
      }));
    case "STOP_AFTER_CURRENT":
      // An import that has started can't be cancelled, so it finishes.
      return { ...state, items: state.items.filter((item) => item.status !== "queued") };
    case "DISMISS":
      return { ...state, items: state.items.filter((item) => item.id !== action.id || !isFinished(item)) };
  }
}

function updateItem(state: ImportQueueState, id: number, change: (item: ImportItem) => Partial<ImportItem>): ImportQueueState {
  return { ...state, items: state.items.map((item) => (item.id === id ? { ...item, ...change(item) } : item)) };
}

function isFinished(item: ImportItem): boolean {
  return item.status === "done" || item.status === "failed";
}

/** Whether something was imported and nothing is left to do. */
export function isDrained(state: ImportQueueState): boolean {
  return state.items.length > 0 && state.items.every(isFinished);
}

/** Whether "Stop after current" would drop anything. */
export function canStopAfterCurrent(state: ImportQueueState): boolean {
  return state.items.some((item) => item.status === "queued");
}

/** Percent of the whole queue done, every file counting the same; `null` when
 *  it is empty or the running file hasn't said how long it is. */
export function overallPercent(state: ImportQueueState): number | null {
  const fractions = state.items.map(itemFraction);
  if (fractions.length === 0 || fractions.includes(null)) return null;
  return (fractions.reduce<number>((sum, fraction) => sum + (fraction ?? 0), 0) / fractions.length) * 100;
}

function itemFraction(item: ImportItem): number | null {
  if (item.status !== "running") return isFinished(item) ? 1 : 0;
  if (item.total === null) return null;
  return item.total === 0 ? 1 : item.done / item.total;
}

const queue = createStore(initialImportQueueState);

function dispatch(action: ImportQueueAction): void {
  queue.set(importQueueReducer(queue.get(), action));
}

/** The import queue and its dispatch. The Data screen's panel runs it; the
 *  shell shows how it is going on every screen. */
export function useImportQueue(): [ImportQueueState, (action: ImportQueueAction) => void] {
  return [queue.use(), dispatch];
}
