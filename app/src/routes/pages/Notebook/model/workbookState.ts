import type { CellOutput, IpcError, RenamedFunction, Span, Window as SelectedWindow, WorkbookEvent, WorkbookHandle } from "../../../../ipc/workbook";
import { scanCells, type ScannedCell } from "./cells";

export type MarkdownStatus = "loading" | "ready" | "error";

/** One selected window's outcome. `generation` is the document's edit count when the evaluation
 *  started; see {@link isWindowStale}. */
export type WindowEvalState =
  | { kind: "ok"; outputs: Map<string, CellOutput>; generation: number }
  | { kind: "error"; error: IpcError; generation: number };

/** The `windows` key for an outcome of no window: nothing was selected, or the whole evaluation
 *  failed. */
export const NO_WINDOW_KEY = "__none__";

function wireSpanKey(span: Span): string {
  switch (span.kind) {
    case "session":
      return "session";
    case "lap":
      return `lap:${span.lap_number}`;
    case "range":
      return `range:${span.t0_us}:${span.t1_us}`;
  }
}

/** The same string as `windowKey` gives for the app's own window. */
export function wireWindowKey(w: SelectedWindow | null): string {
  return w === null ? NO_WINDOW_KEY : `${w.session_id}::${wireSpanKey(w.span)}`;
}

export interface WorkbookState {
  handle: WorkbookHandle | null;
  markdownStatus: MarkdownStatus;
  /** Null until read. */
  markdown: string | null;
  /** sha256 of the file as last read or written; a save must still find it there. */
  hash: string | null;
  markdownError: string | null;
  cells: ScannedCell[];
  /** By {@link wireWindowKey}. A window with no entry hasn't run yet. */
  windows: Map<string, WindowEvalState>;
  /** Cells to evaluate again. Cleared by a save. */
  dirtyCellIds: Set<string>;
  /** Counts the changes to the document that can change its results. A save isn't one. */
  evalRequestGeneration: number;
  /** A change such as a moved graph node, which needs saving but not evaluating. */
  frontMatterDirty: boolean;
  /** The text on disk as far as we know. Autosave compares with this, so a change that arrived from
   *  the file is never saved back over it. */
  savedMarkdown: string | null;
  /** The file changed under unsaved edits. */
  conflict: boolean;
  /** Retired function names that the next save will rewrite. */
  pendingMigrations: RenamedFunction[];
  /** Retired function names that the last save rewrote. */
  appliedMigrations: RenamedFunction[];
}

export const initialWorkbookState: WorkbookState = {
  handle: null,
  markdownStatus: "loading",
  markdown: null,
  hash: null,
  markdownError: null,
  cells: [],
  windows: new Map(),
  dirtyCellIds: new Set(),
  evalRequestGeneration: 0,
  frontMatterDirty: false,
  savedMarkdown: null,
  conflict: false,
  pendingMigrations: [],
  appliedMigrations: [],
};

export type WorkbookAction =
  | { type: "handleOpened"; handle: WorkbookHandle }
  | { type: "markdownLoading" }
  | { type: "markdownReady"; markdown: string; hash: string; pendingMigrations?: RenamedFunction[] }
  | { type: "markdownError"; message: string }
  | { type: "evalWindowResult"; window: SelectedWindow | null; outputs: CellOutput[]; generation: number }
  | { type: "evalWindowError"; window: SelectedWindow | null; error: IpcError; generation: number }
  /** Forgets every window not in `keep`. The outcome of no window stays only when `keep` is empty. */
  | { type: "pruneWindows"; keep: ReadonlySet<string> }
  /** `markdown` is the whole new document; without it the cell is only marked for evaluation. */
  | { type: "editCell"; cellId: string; markdown?: string }
  /** A change that no result depends on. `markdown` is the whole new document. */
  | { type: "editFrontMatter"; markdown: string }
  /** `markdown` is what was written: edits made since then stay unsaved. Without it, everything is
   *  saved. */
  | { type: "saveResult"; hash: string; migrations?: RenamedFunction[]; markdown?: string }
  | { type: "saveConflict" }
  | { type: "watchEvent"; event: WorkbookEvent };

export function workbookReducer(state: WorkbookState, action: WorkbookAction): WorkbookState {
  switch (action.type) {
    case "handleOpened":
      return { ...state, handle: action.handle };

    case "markdownLoading":
      return { ...state, markdownStatus: "loading" };

    case "markdownReady":
      return {
        ...state,
        markdownStatus: "ready",
        markdown: action.markdown,
        savedMarkdown: action.markdown,
        hash: action.hash,
        markdownError: null,
        cells: scanCells(action.markdown).cells,
        frontMatterDirty: false,
        conflict: false,
        pendingMigrations: action.pendingMigrations ?? [],
      };

    case "markdownError":
      return { ...state, markdownStatus: "error", markdownError: action.message };

    case "evalWindowResult": {
      const key = wireWindowKey(action.window);
      const outputs = new Map<string, CellOutput>();
      for (const output of action.outputs) {
        outputs.set(output.cell_id, output);
      }
      const windows = new Map(state.windows);
      windows.set(key, { kind: "ok", outputs, generation: action.generation });
      return { ...state, windows };
    }

    case "evalWindowError": {
      const key = wireWindowKey(action.window);
      const windows = new Map(state.windows);
      windows.set(key, { kind: "error", error: action.error, generation: action.generation });
      return { ...state, windows };
    }

    case "pruneWindows": {
      const keepNoWindow = action.keep.size === 0;
      let changed = false;
      const windows = new Map<string, WindowEvalState>();
      for (const [key, value] of state.windows) {
        if (key === NO_WINDOW_KEY ? keepNoWindow : action.keep.has(key)) {
          windows.set(key, value);
        } else {
          changed = true;
        }
      }
      return changed ? { ...state, windows } : state;
    }

    case "editCell": {
      const dirtyCellIds = new Set(state.dirtyCellIds);
      dirtyCellIds.add(action.cellId);
      if (action.markdown === undefined) {
        return { ...state, dirtyCellIds };
      }
      return {
        ...state,
        dirtyCellIds,
        markdown: action.markdown,
        cells: scanCells(action.markdown).cells,
        evalRequestGeneration: state.evalRequestGeneration + 1,
      };
    }

    case "editFrontMatter":
      return { ...state, markdown: action.markdown, cells: scanCells(action.markdown).cells, frontMatterDirty: true };

    case "saveResult": {
      const saved = action.markdown ?? state.markdown;
      const stillDirty = saved !== state.markdown;
      return {
        ...state,
        hash: action.hash,
        savedMarkdown: saved,
        dirtyCellIds: stillDirty ? state.dirtyCellIds : new Set(),
        frontMatterDirty: stillDirty ? state.frontMatterDirty : false,
        conflict: false,
        pendingMigrations: [],
        appliedMigrations: action.migrations ?? [],
      };
    }

    case "saveConflict":
      return { ...state, conflict: true };

    case "watchEvent": {
      const dirtyCellIds = new Set(state.dirtyCellIds);
      for (const cellId of action.event.cell_ids) {
        dirtyCellIds.add(cellId);
      }
      const evalRequestGeneration = generationAfterWatchEvent(state.evalRequestGeneration, action.event);
      return { ...state, dirtyCellIds, evalRequestGeneration };
    }

    default:
      return state;
  }
}

/** The edit count after the file changed: the watcher starts an evaluation with it before the state
 *  holds it. */
export function generationAfterWatchEvent(generation: number, event: { cell_ids: readonly string[] }): number {
  return event.cell_ids.length > 0 ? generation + 1 : generation;
}

/** Whether a result is from before the latest edit. No result at all isn't stale. */
export function isWindowStale(entry: WindowEvalState | undefined, evalRequestGeneration: number): boolean {
  return entry !== undefined && entry.generation < evalRequestGeneration;
}
