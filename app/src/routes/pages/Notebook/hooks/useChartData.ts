import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { publishMemoryUse } from "../../../../shell/memoryBudget";
import { bindDataChart } from "../charts";
import type { Definitions } from "../charts/chartType";
import { PLAYBACK_SETTLE_MS, type SettleOrigin } from "../components/ChartCell";
import type { SandboxHost } from "../host/SandboxHost";
import { ChartDataLoop } from "../model/chartDataLoop";
import { resolveChartWidthPx } from "../model/chartWidth";
import { bindingFor, type JsCellBinding, type TimeCellBinding } from "../model/jsCellBinding";
import { bindWindows, type NotebookWindow } from "../model/notebookWindow";
import { rebaseSharedViewport } from "../model/sharedViewport";
import { DEFAULT_CACHE_BYTES, TileCache } from "../model/tileCache";
import { TimeCharts, type ChartWindow } from "../model/timeCharts";
import type { AbsoluteSpan } from "../model/viewportWindows";

export interface ChartDataInput {
  host: SandboxHost;
  cells: readonly { id: string; code: string }[];
  /** Must keep its identity until a window or its session changes. */
  windows: readonly NotebookWindow[];
  workbookId: string | null;
  definitions: Definitions;
  isMobile: boolean;
}

export interface ChartData {
  /** What each `js` cell draws from the primary window; null when it can't. */
  bindings: ReadonlyMap<string, JsCellBinding | null>;
  timeCharts: TimeCharts;
  /** Changes whenever {@link TimeCharts.data} does. */
  revision: number;
  /** Why a chart's data couldn't be fetched, by cell id. */
  errors: ReadonlyMap<string, string>;
  /** The time a gesture zoomed every chart to; null shows the whole window. */
  sharedViewport: AbsoluteSpan | null;
  /** CSS px, as the charts are fetched and drawn. */
  widthPx: number;
  measureWidth: (cellId: string, widthPx: number) => void;
  /** The selected windows' keys. */
  windowKeys: ReadonlySet<string>;
  /** One chart came to rest, or playback moved it on: every chart follows. */
  settle: (cellId: string, window: ChartWindow, origin: SettleOrigin) => void;
}

/** Keeps the data behind every chart in the notebook current. */
export function useChartData({ host, cells, windows, workbookId, definitions, isMobile }: ChartDataInput): ChartData {
  const [revision, setRevision] = useState(0);
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [loop] = useState(() => new ChartDataLoop((name, payload) => host.setHostVar(name, payload), setErrors));
  const [timeCharts] = useState(
    () => new TimeCharts(new TileCache(DEFAULT_CACHE_BYTES, publishMemoryUse), (name, payload) => host.setHostVar(name, payload), () => setRevision((n) => n + 1))
  );
  useEffect(
    () =>
      host.addTableSender(() => {
        loop.resend();
        timeCharts.resend();
      }),
    [host, loop, timeCharts]
  );

  const detail = windows[0]?.detail ?? null;
  const bindings = useMemo(() => new Map(cells.map(({ id, code }) => [id, bindingFor(code, detail, definitions.names, definitions.units)])), [cells, detail, definitions]);

  useEffect(() => {
    if (workbookId === null) return;
    loop.update({
      cells,
      windows,
      workbookId,
      bind: (code, session) => {
        const chart = bindDataChart(code, session, definitions);
        return chart === null || "missing" in chart ? null : chart;
      },
    });
  }, [loop, cells, windows, workbookId, definitions]);

  const primarySpan = windows[0]?.span ?? null;
  const [viewportSpan, setViewportSpan] = useState(primarySpan);
  const [sharedViewport, setSharedViewport] = useState<AbsoluteSpan | null>(null);
  if (viewportSpan !== primarySpan) {
    setViewportSpan(primarySpan);
    setSharedViewport(rebaseSharedViewport(sharedViewport, viewportSpan, primarySpan));
  }

  const [measuredWidthPx, setMeasuredWidthPx] = useState<number | null>(null);
  const widthPx = resolveChartWidthPx(measuredWidthPx);
  const measureWidth = useCallback((_cellId: string, px: number) => setMeasuredWidthPx(resolveChartWidthPx(px)), []);

  const timeCells = useMemo(
    () => [...bindings].flatMap(([id, binding]): { id: string; binding: TimeCellBinding }[] => (binding?.kind === "time" ? [{ id, binding }] : [])),
    [bindings]
  );
  const drawable = useMemo(() => bindWindows(windows), [windows]);
  const range = sharedViewport ?? primarySpan;
  const view = useMemo(
    () => (workbookId === null || range === null ? null : { workbookId, windows: drawable, range, widthPx, isMobile }),
    [workbookId, drawable, range, widthPx, isMobile]
  );
  useEffect(() => {
    if (view !== null) void timeCharts.update(timeCells, view);
  }, [timeCharts, timeCells, view]);

  const windowKeys = useMemo(() => new Set(windows.map((w) => w.key)), [windows]);

  const lastPlaybackSettleMs = useRef(Number.NEGATIVE_INFINITY);
  const settle = (cellId: string, window: ChartWindow, origin: SettleOrigin) => {
    // Playback moves every chart alike, so the first to report speaks for all.
    if (origin === "playback") {
      const nowMs = performance.now();
      if (nowMs - lastPlaybackSettleMs.current < PLAYBACK_SETTLE_MS / 2) return;
      lastPlaybackSettleMs.current = nowMs;
    }
    const { startUs, endUs } = window.viewport;
    timeCharts.setWindow(cellId, window);
    setSharedViewport({ startUs, endUs });
    if (view !== null) void timeCharts.show(timeCells, { ...view, range: { startUs, endUs } });
  };

  return { bindings, timeCharts, revision, errors, sharedViewport, widthPx, measureWidth, windowKeys, settle };
}
