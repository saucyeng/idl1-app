import type { CursorReadout } from "../../../../ipc/cursor";
import { cursorRequestFor, describeCursorReadoutError, formatReadout, type ReadoutPanelState } from "./cursor";
import { isStaleSettleResult, makeSettle, type SettleTimer } from "./settle";
import type { Viewport } from "./viewport";

/** How long, ms, the pointer must rest before the readout is fetched. */
export const CURSOR_SETTLE_MS = 150;

export interface CursorReadoutDriverDeps {
  fetchCursorReadout(sessionId: string, channels: string[], tUs: number): Promise<CursorReadout>;
  onState(state: ReadoutPanelState): void;
  sessionId: string;
  channelId: string;
}

export interface CursorReadoutDriver {
  /** The pointer or cursor moved: fetches once it has stopped. */
  notify(viewport: Viewport, pixelX: number): void;
  /** The chart's window has settled: fetches now, for the pointer's last position. */
  dispatchNow(viewport: Viewport, pixelX: number | null): void;
  /** The pointer left: clears the panel and drops any answer still to come. */
  leave(): void;
  /** For unmount. */
  cancel(): void;
}

/** Fetches the recorded values under the pointer. Both triggers share one sequence, so the later
 *  one wins. */
export function makeCursorReadoutDriver(deps: CursorReadoutDriverDeps, delayMs: number, timer?: SettleTimer): CursorReadoutDriver {
  let seq = 0;

  function dispatch(viewport: Viewport, pixelX: number | null): void {
    seq += 1;
    const seqAtDispatch = seq;

    if (pixelX === null) {
      deps.onState(null);
      return;
    }
    const request = cursorRequestFor(viewport, pixelX, [deps.channelId]);
    if (request === null) {
      deps.onState(null);
      return;
    }

    deps
      .fetchCursorReadout(deps.sessionId, request.channels, request.tUs)
      .then((readout) => {
        if (isStaleSettleResult(seqAtDispatch, seq)) {
          return;
        }
        deps.onState({ kind: "rows", rows: formatReadout(readout) });
      })
      .catch((error: unknown) => {
        if (isStaleSettleResult(seqAtDispatch, seq)) {
          return;
        }
        deps.onState({ kind: "error", message: describeCursorReadoutError(error) });
      });
  }

  const settle = makeSettle<{ viewport: Viewport; pixelX: number }>(delayMs, ({ viewport, pixelX }) => dispatch(viewport, pixelX), timer);

  return {
    notify(viewport: Viewport, pixelX: number): void {
      settle.notify({ viewport, pixelX });
    },
    dispatchNow(viewport: Viewport, pixelX: number | null): void {
      dispatch(viewport, pixelX);
    },
    leave(): void {
      settle.cancel();
      seq += 1;
      deps.onState(null);
    },
    cancel(): void {
      settle.cancel();
    },
  };
}
