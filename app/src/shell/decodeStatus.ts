import { useEffect, useState } from "react";

import { onDecodeProgress } from "../ipc/decode_progress";
import { applyDecodeProgress, decodeSummary, NO_DECODES, type DecodeProgressState, type DecodeSummary } from "../state/decodeProgress";

/** React hook: the channels the engine is reading now. It reports a read only
 *  once that has taken about 200 ms. */
export function useDecodeProgress(): DecodeProgressState {
  const [state, setState] = useState<DecodeProgressState>(NO_DECODES);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void onDecodeProgress((event) => setState((prev) => applyDecodeProgress(prev, event))).then((stop) => {
      if (cancelled) {
        stop();
        return;
      }
      unlisten = stop;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  return state;
}

/** React hook: those channels in one line for the status bar, or null. */
export const useDecodeStatus = (): DecodeSummary | null => decodeSummary(useDecodeProgress());
