import { useCallback, useEffect, useRef, useState } from "react";

import { listWorkbooks } from "../../../../ipc/catalog";
import { toIpcError, type IpcError } from "../../../../ipc/ipcError";
import { rebuildJob, whenRebuildFinishes, type RebuildRunSummary } from "../../../../ipc/library_jobs";
import { createWorkbook } from "../../../../ipc/workbook";
import { noteWorkbookOpened } from "../../../../shell/recentWorkbooks";
import { useCatalogRevision } from "../../../../state/catalogRevision";
import { notebookPrefs, updateNotebookPrefs } from "../model/notebookPrefs";
import { chooseWorkbookEntry, type WorkbookEntry } from "../model/workbookEntry";

export interface Workbooks {
  /** The library's workbooks and the chosen one; null until first listed. */
  entry: WorkbookEntry | null;
  /** The chosen workbook. */
  workbookId: string | null;
  creating: boolean;
  /** The catalog is being rebuilt. */
  rescanning: boolean;
  /** Why the last create or rescan failed. */
  error: IpcError | null;
  lastRebuild: RebuildRunSummary | null;
  create: (name: string) => Promise<void>;
  rescan: () => Promise<void>;
  select: (workbookId: string) => void;
}

/** The library's workbooks, and which one the notebook has open. */
export function useWorkbooks(): Workbooks {
  const [entry, setEntry] = useState<WorkbookEntry | null>(null);
  const [creating, setCreating] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  const [error, setError] = useState<IpcError | null>(null);
  const [lastRebuild, setLastRebuild] = useState<RebuildRunSummary | null>(null);

  const rescan = useCallback(async () => {
    setRescanning(true);
    setError(null);
    try {
      await rebuildJob.start();
      setLastRebuild(await whenRebuildFinishes());
    } catch (thrown) {
      setError(toIpcError(thrown));
    } finally {
      setRescanning(false);
    }
  }, []);

  const catalogRevision = useCatalogRevision();
  const autoRebuilt = useRef(false);
  useEffect(() => {
    let stale = false;
    void listWorkbooks().then((workbooks) => {
      if (stale) return;
      setEntry(chooseWorkbookEntry(workbooks, notebookPrefs.get().last_workbook_id));
      // An empty catalog may only be a deleted one, so look on disk once.
      if (workbooks.length === 0 && !autoRebuilt.current) {
        autoRebuilt.current = true;
        void rescan();
      }
    });
    return () => {
      stale = true;
    };
  }, [catalogRevision, rescan]);

  const create = async (name: string) => {
    setCreating(true);
    setError(null);
    try {
      const { id } = await createWorkbook(name);
      updateNotebookPrefs({ last_workbook_id: id });
      setEntry({ kind: "single", workbookId: id });
    } catch (thrown) {
      setError(toIpcError(thrown));
    } finally {
      setCreating(false);
    }
  };

  const select = (workbookId: string) => {
    updateNotebookPrefs({ last_workbook_id: workbookId });
    // Listed again: the agent may have only just written this one.
    void listWorkbooks().then((workbooks) => {
      setEntry(chooseWorkbookEntry(workbooks, workbookId));
      const choice = workbooks.find((w) => w.workbook_id === workbookId);
      if (choice !== undefined) noteWorkbookOpened({ id: choice.workbook_id, name: choice.name, fileName: choice.file_name, openedAtMs: Date.now() });
    });
  };

  return { entry, workbookId: entry === null || entry.kind === "empty" ? null : entry.workbookId, creating, rescanning, error, lastRebuild, create, rescan, select };
}
