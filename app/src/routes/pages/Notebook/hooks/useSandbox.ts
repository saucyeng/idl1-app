import { useEffect, useState, type RefObject } from "react";

import { SandboxHost } from "../host/SandboxHost";
import { keepEntries, withEntry, withoutEntry } from "../model/mapState";

/** What the sandbox last said about each cell and prose expression. */
export interface SandboxOutput {
  /** Rendered height by cell id, CSS px; a cell that hasn't drawn has none. */
  heights: ReadonlyMap<string, number>;
  cellErrors: ReadonlyMap<string, string>;
  /** Text by prose span id. */
  inlineResults: ReadonlyMap<string, string>;
  spanErrors: ReadonlyMap<string, string>;
}

export interface Sandbox extends SandboxOutput {
  host: SandboxHost;
  /** The sandbox never started: no cell can draw. */
  unavailable: boolean;
  retry: () => void;
}

/** Runs `cells` in the page's sandbox, an iframe in `container`, while
 *  `running`; a hidden notebook holds no JavaScript runtime. */
export function useSandbox(container: RefObject<HTMLElement | null>, running: boolean, cells: readonly { id: string; code: string }[]): Sandbox {
  const [output, setOutput] = useState<SandboxOutput>({ heights: new Map(), cellErrors: new Map(), inlineResults: new Map(), spanErrors: new Map() });
  const [unavailable, setUnavailable] = useState(false);
  const [host] = useState(
    () =>
      new SandboxHost({
        onCellRendered: (cellId, heightPx) =>
          setOutput((o) => {
            const heights = withEntry(o.heights, cellId, heightPx);
            const cellErrors = withoutEntry(o.cellErrors, cellId);
            return heights === o.heights && cellErrors === o.cellErrors ? o : { ...o, heights, cellErrors };
          }),
        onCellError: (cellId, message) => setOutput((o) => ({ ...o, cellErrors: withEntry(o.cellErrors, cellId, message) })),
        onInlineResult: (spanId, text) =>
          setOutput((o) => ({ ...o, inlineResults: withEntry(o.inlineResults, spanId, text), spanErrors: withoutEntry(o.spanErrors, spanId) })),
        onSpanError: (spanId, message) =>
          setOutput((o) => ({ ...o, spanErrors: withEntry(o.spanErrors, spanId, message), inlineResults: withoutEntry(o.inlineResults, spanId) })),
        onSandboxUnavailable: () => setUnavailable(true),
      })
  );

  useEffect(() => {
    if (container.current === null || !running) return;
    setUnavailable(false);
    host.start(container.current);
    return () => host.stop();
  }, [container, host, running]);

  useEffect(() => {
    host.setCells([...cells]);
    setOutput((o) => {
      const heights = keepEntries(o.heights, (id) => cells.some((cell) => cell.id === id));
      return heights === o.heights ? o : { ...o, heights };
    });
  }, [host, cells]);

  return {
    ...output,
    host,
    unavailable,
    retry: () => {
      setUnavailable(false);
      host.retry();
    },
  };
}
