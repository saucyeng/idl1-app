import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import type { IpcError } from "../../../../ipc/ipcError";
import { evalWorkbookV2, openWorkbook, readWorkbook, saveWorkbook, unwatchWorkbook, watchWorkbook } from "../../../../ipc/workbook";
import { windowKey, type SelectionWindow } from "../../../../state/selection";
import { setCellLabelLine } from "../graph/cellDisplayName";
import { decodeByteRange, replaceCellBody } from "../model/cells";
import { changedCellIds } from "../model/documentRanges";
import { runEval, runOpenAndEval } from "../model/openEvalDriver";
import { isSelfWrite, saveDocument, type LastSave } from "../model/saveFlow";
import { toWireWindow } from "../model/viewportWindows";
import { generationAfterWatchEvent, initialWorkbookState, workbookReducer, type WorkbookState } from "../model/workbookState";

/** How long after a save a watch event may still be that save, ms. */
const SELF_WRITE_TTL_MS = 5000;

/** How long typing must pause before an edit is saved and evaluated, ms. */
const AUTOSAVE_DELAY_MS = 400;

export interface NotebookDocument {
  state: WorkbookState;
  /** An evaluation is in progress. */
  evaluating: boolean;
  /** Why the last save failed; a conflict is in `state` instead. */
  saveError: IpcError | null;
  /** The document's text couldn't be read, so there is nothing to save over. */
  saveUnavailable: boolean;
  /** Either of those, for a person to read. */
  saveNote: string | null;
  save: () => Promise<void>;
  /** Drops the edits for the file on disk. */
  reload: () => Promise<void>;
  /** Saves the edits over a file that changed on disk. */
  overwrite: () => Promise<void>;
  /** Opens and evaluates the workbook again. */
  reevaluate: () => void;
  edit: {
    /** Replaces the whole text; only the cells that changed are evaluated. */
    document: (markdown: string) => void;
    cell: (cellId: string, code: string) => void;
    /** Replaces the text for an edit to the prose around one cell. */
    prose: (cellId: string, markdown: string) => void;
    /** Changes the text without evaluating anything. */
    frontMatter: (markdown: string) => void;
    renameCell: (cellId: string, label: string) => void;
  };
}

/** The open workbook: its text, edits, saves and evaluation.
 *
 *  @param windows must keep its identity until the selection changes
 *  @param active false while the notebook is hidden: nothing is watched or autosaved */
export function useNotebookDocument(workbookId: string | null, windows: readonly SelectionWindow[], active: boolean): NotebookDocument {
  const [state, dispatch] = useReducer(workbookReducer, initialWorkbookState);
  const [saveError, setSaveError] = useState<IpcError | null>(null);

  const latest = useRef({ state, windows });
  latest.current = { state, windows };
  const generation = useRef(0);
  generation.current = state.evalRequestGeneration;
  const lastSave = useRef<LastSave | null>(null);
  const saving = useRef(false);

  const [running, setRunning] = useState(0);
  const track = useCallback((run: Promise<unknown>) => {
    setRunning((n) => n + 1);
    void run.finally(() => setRunning((n) => n - 1));
  }, []);

  // Counted apart: an evaluation started while the workbook opens must not
  // cancel the opening.
  const openRun = useRef(0);
  const evalRun = useRef(0);

  const evaluate = useCallback(
    (id: string) => {
      const run = ++evalRun.current;
      track(runEval({ evalWorkbookV2 }, id, latest.current.windows.map(toWireWindow), dispatch, () => evalRun.current !== run, generation.current));
    },
    [track]
  );

  const [reopened, setReopened] = useState(0);
  useEffect(() => {
    if (workbookId === null) return;
    dispatch({ type: "pruneWindows", keep: new Set(windows.map(windowKey)) });
    const run = ++openRun.current;
    track(runOpenAndEval({ openWorkbook, readWorkbook, evalWorkbookV2 }, workbookId, windows.map(toWireWindow), dispatch, () => openRun.current !== run, generation.current));
  }, [workbookId, windows, reopened, track]);

  const openId = state.handle?.id ?? null;
  useEffect(() => {
    if (openId === null || !active) return;
    let disposed = false;
    void watchWorkbook(openId, (event) => {
      if (disposed || isSelfWrite(event, lastSave.current, Date.now(), SELF_WRITE_TTL_MS)) return;
      dispatch({ type: "watchEvent", event });
      // Ahead of the render that would set it: this evaluation belongs to the event.
      generation.current = generationAfterWatchEvent(generation.current, event);
      evaluate(openId);
    });
    return () => {
      disposed = true;
      void unwatchWorkbook(openId);
    };
  }, [openId, active, evaluate]);

  const write = useCallback(
    async (id: string, markdown: string, basedOnHash: string, needsEval: boolean) => {
      const result = await saveDocument({ save: saveWorkbook, now: Date.now }, id, markdown, basedOnHash);
      setSaveError(result.status === "error" ? result.error : null);
      if (result.status === "conflict") dispatch({ type: "saveConflict" });
      if (result.status !== "saved") return;
      lastSave.current = { hash: result.hash, atMs: result.savedAtMs };
      dispatch({ type: "saveResult", hash: result.hash, migrations: result.migrations, markdown });
      if (needsEval) evaluate(id);
    },
    [evaluate]
  );

  const save = useCallback(async () => {
    const { handle, markdown, hash, dirtyCellIds } = latest.current.state;
    if (handle === null || markdown === null || hash === null || saving.current) return;
    saving.current = true;
    try {
      await write(handle.id, markdown, hash, dirtyCellIds.size > 0);
    } finally {
      saving.current = false;
    }
  }, [write]);

  const { markdown, savedMarkdown, hash, conflict } = state;
  const unsaved = openId !== null && markdown !== null && hash !== null && !conflict && markdown !== savedMarkdown;
  useEffect(() => {
    if (!unsaved || !active) return;
    // A save already under way changes `savedMarkdown`, which comes back here.
    const timer = setTimeout(() => void save(), AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [unsaved, markdown, savedMarkdown, active, save]);

  const readFailed = (thrown: unknown) => dispatch({ type: "markdownError", message: thrown instanceof Error ? thrown.message : String(thrown) });

  const reload = async () => {
    if (openId === null) return;
    try {
      const source = await readWorkbook(openId);
      dispatch({ type: "markdownReady", markdown: source.markdown, hash: source.hash, pendingMigrations: source.pending_migrations });
    } catch (thrown) {
      readFailed(thrown);
    }
    setSaveError(null);
  };

  const overwrite = async () => {
    if (openId === null || markdown === null) return;
    try {
      const { hash: onDisk } = await readWorkbook(openId);
      await write(openId, markdown, onDisk, true);
    } catch (thrown) {
      readFailed(thrown);
    }
  };

  const editCell = (cellId: string, code: string) => {
    if (markdown === null) return;
    const next = replaceCellBody(markdown, cellId, code);
    if (next !== markdown) dispatch({ type: "editCell", cellId, markdown: next });
  };

  const saveUnavailable = hash === null || markdown === null;
  const failedNote = saveError === null ? null : `Save failed: ${saveError.message}`;

  return {
    state,
    evaluating: running > 0,
    saveError,
    saveUnavailable,
    saveNote: saveUnavailable ? "Save is not available yet -- the document's text could not be read." : failedNote,
    save,
    reload,
    overwrite,
    reevaluate: () => setReopened((n) => n + 1),
    edit: {
      document: (next) => {
        if (markdown === null || next === markdown) return;
        const changed = changedCellIds(markdown, next);
        if (changed.length === 0) dispatch({ type: "editFrontMatter", markdown: next });
        changed.forEach((cellId, i) => dispatch({ type: "editCell", cellId, markdown: i === 0 ? next : undefined }));
      },
      cell: editCell,
      prose: (cellId, next) => dispatch({ type: "editCell", cellId, markdown: next }),
      frontMatter: (next) => dispatch({ type: "editFrontMatter", markdown: next }),
      renameCell: (cellId, label) => {
        const cell = state.cells.find((c) => c.id === cellId);
        if (markdown === null || cell?.kind !== "math") return;
        editCell(cellId, setCellLabelLine(decodeByteRange(markdown, cell.bodyRange), label));
      },
    },
  };
}
