import { useCallback, useEffect, useMemo, useState } from "react";

import { getSession, listSessions, type SessionDetail, type SessionSummary } from "../../../../ipc/catalog";
import { fetchTile } from "../../../../ipc/tiles";
import { useCatalogRevision } from "../../../../state/catalogRevision";
import { windowKey, windowsKey, type SelectionWindow } from "../../../../state/selection";
import { keepEntries, withEntry } from "../model/mapState";
import { notebookWindows, type NotebookWindow } from "../model/notebookWindow";
import { runSessionSpan } from "../model/sessionSpanDriver";
import { toWireWindow } from "../model/viewportWindows";

/** `selection`, keeping its identity until the selected windows change. */
export function useStableSelection(selection: readonly SelectionWindow[]): readonly SelectionWindow[] {
  const [stable, setStable] = useState(selection);
  if (stable === selection || windowsKey(stable) === windowsKey(selection)) return stable;
  setStable(selection);
  return selection;
}

export interface NotebookWindows {
  /** In selection order; the first is the primary window. */
  windows: readonly NotebookWindow[];
  /** What has loaded, by window key; null when a session couldn't be read. */
  detailsByWindow: ReadonlyMap<string, SessionDetail | null>;
  /** Each window's whole session's length, µs, by window key. */
  spanUsByWindow: ReadonlyMap<string, number | null>;
  /** Every session in the library; empty with nothing selected. */
  library: readonly SessionSummary[];
  /** Reads a session again after its videos changed. */
  refreshSession: (sessionId: string) => void;
}

/** Loads the sessions behind the selected windows.
 *
 *  @param selection must keep its identity until the selected windows change */
export function useNotebookWindows(selection: readonly SelectionWindow[]): NotebookWindows {
  const [detailsByWindow, setDetails] = useState<ReadonlyMap<string, SessionDetail | null>>(new Map());
  const [spanUsByWindow, setSpans] = useState<ReadonlyMap<string, number | null>>(new Map());

  useEffect(() => {
    const selected = new Set(selection.map(windowKey));
    setDetails((details) => keepEntries(details, (key) => selected.has(key)));
    setSpans((spans) => keepEntries(spans, (key) => selected.has(key)));

    let stale = false;
    for (const w of selection) {
      const key = windowKey(w);
      void runSessionSpan(
        { getSession, listSessions, fetchTile },
        toWireWindow(w),
        (action) => {
          if (action.type === "sessionDetail") setDetails((details) => withEntry(details, key, action.detail));
          else setSpans((spans) => withEntry(spans, key, action.spanUs));
        },
        () => stale
      );
    }
    return () => {
      stale = true;
    };
  }, [selection]);

  const refreshSession = useCallback((sessionId: string) => {
    getSession(sessionId).then(
      (detail) => setDetails((details) => new Map([...details].map(([key, old]) => [key, old?.session_id === sessionId ? detail : old]))),
      () => undefined
    );
  }, []);

  const [library, setLibrary] = useState<readonly SessionSummary[]>([]);
  const hasSelection = selection.length > 0;
  const catalogRevision = useCatalogRevision();
  useEffect(() => {
    if (!hasSelection) {
      setLibrary([]);
      return;
    }
    let stale = false;
    void listSessions().then((all) => {
      if (!stale) setLibrary(all);
    });
    return () => {
      stale = true;
    };
  }, [hasSelection, catalogRevision]);

  const windows = useMemo(() => notebookWindows(selection, detailsByWindow, spanUsByWindow), [selection, detailsByWindow, spanUsByWindow]);
  return { windows, detailsByWindow, spanUsByWindow, library, refreshSession };
}
