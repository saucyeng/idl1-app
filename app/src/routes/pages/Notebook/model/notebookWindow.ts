import type { SessionDetail } from "../../../../ipc/catalog";
import type { Window } from "../../../../ipc/workbook";
import { describeWindow, sessionLabel, venueLabel, windowKey, type SelectionWindow } from "../../../../state/selection";
import type { WindowDescriptor } from "../host/protocol";
import type { BindWindow } from "./timeCharts";
import { toWireWindow, windowSpanFor, type AbsoluteSpan } from "./viewportWindows";

/** One selected window and what is known of its session so far. */
export interface NotebookWindow {
  key: string;
  selection: SelectionWindow;
  /** As the engine takes it. */
  window: Window;
  descriptor: WindowDescriptor;
  /** Null until the session has loaded. */
  detail: SessionDetail | null;
  /** Its place in its session, µs; null until known. */
  span: AbsoluteSpan | null;
  /** The whole session's length, µs; null until known. */
  sessionSpanUs: number | null;
}

/** The selected windows, in selection order.
 *
 *  @param detailsByWindow what has loaded, by window key
 *  @param spanUsByWindow each window's whole session's length, µs */
export function notebookWindows(
  windows: readonly SelectionWindow[],
  detailsByWindow: ReadonlyMap<string, SessionDetail | null>,
  spanUsByWindow: ReadonlyMap<string, number | null>
): NotebookWindow[] {
  return windows.map((selection) => {
    const key = windowKey(selection);
    const detail = detailsByWindow.get(key) ?? null;
    const window = toWireWindow(selection);
    const label = describeWindow(selection, detail === null ? venueLabel("") : sessionLabel(detail));
    return {
      key,
      selection,
      window,
      descriptor: { sessionId: selection.sessionId, span: window.span, colour: selection.colour, label },
      detail,
      span: windowSpanFor(selection, detailsByWindow, spanUsByWindow),
      sessionSpanUs: spanUsByWindow.get(key) ?? null,
    };
  });
}

/** The windows a time chart can fetch. None until the primary's place is
 *  known, since the others are drawn relative to it. */
export function bindWindows(windows: readonly NotebookWindow[]): BindWindow[] {
  if (windows.length === 0 || windows[0].span === null) return [];
  return windows.flatMap(({ window, span, descriptor }) => (span === null ? [] : [{ window, span, descriptor }]));
}
