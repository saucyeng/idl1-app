/** Opens, reads and evaluates a workbook. Never throws: every failure is dispatched. The caller
 *  says when a run is out of date, through `isStale`, which is checked after every wait. */
import type { CellOutput, IpcError, RenamedFunction, WindowEval, Window as SelectedWindow, WorkbookHandle } from "../../../../ipc/workbook";
import { toIpcError } from "../../../../ipc/ipcError";
import type { WorkbookAction } from "./workbookState";

/** One window's outcome: a window that fails leaves the others alone. `window` is null when nothing
 *  was selected, and when the whole evaluation failed. */
export type OpenEvalWindowAction =
  | { type: "evalWindowResult"; window: SelectedWindow | null; outputs: CellOutput[]; generation: number }
  | { type: "evalWindowError"; window: SelectedWindow | null; error: IpcError; generation: number };

export interface OpenEvalDeps {
  openWorkbook: (idOrPath: string) => Promise<WorkbookHandle>;
  readWorkbook: (idOrPath: string) => Promise<{ markdown: string; hash: string; path: string; pending_migrations: RenamedFunction[] }>;
  evalWorkbookV2: (id: string, windows: SelectedWindow[]) => Promise<WindowEval[]>;
}

export type OpenEvalDispatch = (action: WorkbookAction | OpenEvalWindowAction) => void;

/** The answers come in the order of `windows`; for no windows there is one answer. */
function dispatchWindowResults(windows: SelectedWindow[], results: WindowEval[], dispatch: OpenEvalDispatch, generation: number): void {
  results.forEach((result, i) => {
    const window = windows.length === 0 ? null : windows[i];
    if ("ok" in result) {
      dispatch({ type: "evalWindowResult", window, outputs: result.ok, generation });
    } else {
      dispatch({ type: "evalWindowError", window, error: result.error, generation });
    }
  });
}

/** `generation` is the document's edit count when the run started ({@link WindowEvalState}). */
export async function runOpenAndEval(
  deps: OpenEvalDeps,
  workbookId: string,
  windows: SelectedWindow[],
  dispatch: OpenEvalDispatch,
  isStale: () => boolean,
  generation: number
): Promise<void> {
  let handle: WorkbookHandle;
  try {
    handle = await deps.openWorkbook(workbookId);
    if (isStale()) return;
    dispatch({ type: "handleOpened", handle });
  } catch (error) {
    if (!isStale()) {
      dispatch({ type: "markdownError", message: toIpcError(error).message });
    }
    return;
  }

  try {
    const source = await deps.readWorkbook(handle.id);
    if (isStale()) return;
    dispatch({ type: "markdownReady", markdown: source.markdown, hash: source.hash, pendingMigrations: source.pending_migrations });
  } catch (error) {
    if (!isStale()) {
      dispatch({ type: "markdownError", message: toIpcError(error).message });
    }
  }

  await runEval(deps, handle.id, windows, dispatch, isStale, generation);
}

/** Evaluates an already open workbook. */
export async function runEval(
  deps: Pick<OpenEvalDeps, "evalWorkbookV2">,
  id: string,
  windows: SelectedWindow[],
  dispatch: OpenEvalDispatch,
  isStale: () => boolean,
  generation: number
): Promise<void> {
  try {
    const results = await deps.evalWorkbookV2(id, windows);
    if (isStale()) return;
    dispatchWindowResults(windows, results, dispatch, generation);
  } catch (error) {
    // No window evaluated, for instance because the workbook doesn't parse.
    if (!isStale()) {
      dispatch({ type: "evalWindowError", window: null, error: toIpcError(error), generation });
    }
  }
}
