import { useEffect, useRef, type Dispatch } from "react";

import type { SessionSetResult } from "../../../../ipc/sessionSet";
import type { WorkbookHandle } from "../../../../ipc/workbook";
import type { AppAction } from "../../../../state/AppState";
import type { SelectionWindow } from "../../../../state/selection";

/** Selects one window alone. */
export const selectOnly = (sessionId: string, span: SelectionWindow["span"] = { kind: "session" }): AppAction => ({
  type: "SET_WINDOWS",
  windows: [{ sessionId, span, colour: "--chart-1" }],
});

/** Selects what a workbook declares it opens on, once per opening; failing
 *  that, with nothing selected, the first session of its set, once per set. */
export function useOpeningSelection(handle: WorkbookHandle | null, sessionSet: SessionSetResult | null, hasSelection: boolean, dispatch: Dispatch<AppAction>): void {
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (handle === null || handle.id === opened.current) return;
    opened.current = handle.id;
    const on = handle.opens_on;
    if (on !== null) dispatch(selectOnly(on.session_id, on.lap_number === null ? undefined : { kind: "lap", lapNumber: on.lap_number }));
  }, [handle, dispatch]);

  const offered = useRef<string | null>(null);
  useEffect(() => {
    if (sessionSet === null || sessionSet.members.length === 0 || offered.current === sessionSet.set_key) return;
    offered.current = sessionSet.set_key;
    if (!hasSelection) dispatch(selectOnly(sessionSet.members[0].session_id));
  }, [sessionSet, hasSelection, dispatch]);
}
