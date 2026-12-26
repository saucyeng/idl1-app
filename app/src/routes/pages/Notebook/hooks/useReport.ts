import { useCallback, useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";

import { listSessions, type SessionSummary } from "../../../../ipc/catalog";
import type { WindowEval } from "../../../../ipc/workbook";
import { windowKey, type SelectionWindow } from "../../../../state/selection";
import { paperLiveDecision } from "../model/paperLive";
import { buildReportDocument, type ReportDocument } from "../model/report/document";
import type { ProseBlock } from "../model/proseBlocks";
import { isWindowStale, type WorkbookState } from "../model/workbookState";
import type { XMode } from "../model/xMode";
import type { ChartData } from "./useChartData";

export interface ReportInput {
  state: WorkbookState;
  windows: readonly SelectionWindow[];
  /** Every session in the library, for the report's session details. */
  sessions: readonly SessionSummary[];
  proseBlocks: ReadonlyMap<string, ProseBlock>;
  charts: ChartData;
  xMode: XMode;
  /** The phone's screen shows the report itself. */
  paperActive: boolean;
}

export interface Report {
  /** The report as the phone shows it; null until there is something to show. */
  paper: ReportDocument | null;
  /** What is being printed. */
  printing: ReportDocument | null;
  /** Prints it, once it is drawn. */
  onPrintReady: () => void;
  exporting: boolean;
  exportPdf: () => Promise<void>;
}

/** The notebook as a document: live on a phone, printed anywhere. */
export function useReport({ state, windows, sessions, proseBlocks, charts, xMode, paperActive }: ReportInput): Report {
  const { cells, markdown, evalRequestGeneration } = state;
  const { timeCharts, revision } = charts;

  const build = useCallback(
    (library: readonly SessionSummary[], appVersion: string, generatedAtMs: number) =>
      buildReportDocument({
        cells,
        markdown: markdown ?? "",
        proseBlocks,
        evals: windows.map((w): WindowEval | undefined => {
          const result = state.windows.get(windowKey(w));
          if (result === undefined) return undefined;
          return result.kind === "ok" ? { ok: [...result.outputs.values()] } : { error: result.error };
        }),
        windows,
        sessions: library,
        chartChannelData: new Map(timeCharts.cellIds().map((id) => [id, timeCharts.data(id)])),
        xMode,
        appVersion,
        generatedAtMs,
      }),
    [cells, markdown, proseBlocks, windows, state.windows, timeCharts, xMode]
  );

  const [paper, setPaper] = useState<ReportDocument | null>(null);
  const workbookReady = state.handle !== null && markdown !== null;
  const settledWindowCount = windows.filter((w) => {
    const result = state.windows.get(windowKey(w));
    return result !== undefined && !isWindowStale(result, evalRequestGeneration);
  }).length;
  useEffect(() => {
    if (!paperActive) return;
    setPaper((last) => {
      const decision = paperLiveDecision({ workbookReady, windowCount: windows.length, settledWindowCount, hasLastDocument: last !== null });
      if (decision === "keep-last") return last;
      // The cover's version and date only print, and today's date would make every rebuild a new document.
      return decision === "empty" ? null : build(sessions, "", 0);
    });
    // `revision` stands for the data inside `timeCharts`.
  }, [paperActive, workbookReady, windows, settledWindowCount, build, sessions, revision]);

  const [printing, setPrinting] = useState<ReportDocument | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportPdf = async () => {
    if (markdown === null) return;
    setExporting(true);
    try {
      const [library, appVersion] = await Promise.all([listSessions(), getVersion()]);
      setPrinting(build(library, appVersion, Date.now()));
    } finally {
      setExporting(false);
    }
  };
  useEffect(() => {
    if (printing === null) return;
    const done = () => setPrinting(null);
    window.addEventListener("afterprint", done);
    return () => window.removeEventListener("afterprint", done);
  }, [printing]);

  return { paper, printing, onPrintReady: () => requestAnimationFrame(() => window.print()), exporting, exportPdf };
}
