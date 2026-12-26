import { useCallback, useEffect, useMemo } from "react";

import type { SessionDetail } from "../../../../ipc/catalog";
import type { CellOutput } from "../../../../ipc/workbook";
import { useDecodeProgress } from "../../../../shell/decodeStatus";
import { clearEvalSummary, publishEvalSummary } from "../../../../shell/evalStatus";
import { cellDecodeFraction, decodeKey, soleDecodingChannel } from "../../../../state/decodeProgress";
import { displayNameFor } from "../graph/cellDisplayName";
import { blockedCells, blockedEdgeIds, blockedNodes, failingNodes, type BlockedBy } from "../model/blockedCells";
import { cellStatus, type CellStatus } from "../model/cellStatus";
import { evalSummaryOf } from "../model/evalSummary";
import { computeNodeEvalViews, type NodeEvalView } from "../model/graphEvalView";
import { buildGraphModel, type GraphModel } from "../model/graphModel";
import { computeNodeStatuses } from "../model/graphStatus";
import { mathAwaitsSelection } from "../model/mathAwaitsSelection";
import type { NotebookWindow } from "../model/notebookWindow";
import { isWindowStale, NO_WINDOW_KEY } from "../model/workbookState";
import type { JsCellBinding } from "../model/jsCellBinding";
import type { ChartData } from "./useChartData";
import type { NotebookDocument } from "./useNotebookDocument";
import type { Sandbox } from "./useSandbox";

export interface CellStatusInput {
  document: NotebookDocument;
  windows: readonly NotebookWindow[];
  /** The primary window's evaluated cells; the same map until they change. */
  outputs: ReadonlyMap<string, CellOutput>;
  displayNames: ReadonlyMap<string, string>;
  sandbox: Sandbox;
  charts: ChartData;
}

export interface CellStatuses {
  of: (cell: { id: string | null; kind: string }) => CellStatus;
  /** What is wrong with a cell, at the first step that failed. */
  errorOf: (cellId: string) => string | undefined;
  /** The failed cell this one waits for. */
  blockedBy: ReadonlyMap<string, BlockedBy>;
  /** Progress reading the cell's channels, 0 to 1; null when nothing is slow. */
  decodeFraction: (cellId: string) => number | null;
  /** The one channel being read for the cell. */
  decodingChannel: (cellId: string) => string | null;
  /** The same answers as the maths map shows them. */
  graph: {
    model: GraphModel;
    outputs: CellOutput[];
    selectedWindows: NotebookWindow["window"][];
    /** By session id. */
    sessionDetails: Map<string, SessionDetail>;
    evalViews: ReadonlyMap<string, NodeEvalView>;
    blockedEdges: ReadonlySet<string>;
  };
}

/** How far along each cell is, what is wrong with it, and what it waits for;
 *  the counts go to the status bar. */
export function useCellStatus({ document, windows, outputs, displayNames, sandbox, charts }: CellStatusInput): CellStatuses {
  const { state, evaluating } = document;
  const { markdown, cells, evalRequestGeneration } = state;
  const primary = windows.length === 0 ? null : windows[0];
  const hasSelection = primary !== null;

  const graph = useMemo(() => {
    const cellOutputs = [...outputs.values()];
    return {
      model: buildGraphModel(markdown ?? "", cellOutputs),
      outputs: cellOutputs,
      selectedWindows: windows.map((w) => w.window),
      sessionDetails: new Map(windows.flatMap((w) => (w.detail === null ? [] : [[w.selection.sessionId, w.detail] as const]))),
    };
  }, [markdown, outputs, windows]);

  const nodes = useMemo(() => {
    const { model, selectedWindows, sessionDetails } = graph;
    const statuses = computeNodeStatuses({ model, selectedWindows, windows: state.windows, sessionDetails });
    const failing = failingNodes(model, statuses, outputs, (cellId) => displayNameFor(displayNames, cellId));
    const blocked = blockedNodes({ nodes: model.nodes, edges: model.edges, failing });
    return {
      statuses,
      failing: new Map(failing.map((f) => [f.nodeId, f])),
      blocked,
      blockedCells: blockedCells(model.nodes, blocked, new Set(failing.map((f) => f.nodeId))),
      blockedEdges: blockedEdgeIds(model.edges, blocked),
    };
  }, [graph, state.windows, outputs, displayNames]);

  const decodes = useDecodeProgress();
  const decodeKeys = useMemo(() => {
    const channelsOf = (binding: JsCellBinding) => (binding.kind === "time" ? binding.channels.map((c) => c.channelId) : binding.channels);
    return new Map(
      [...charts.bindings].flatMap(([cellId, binding]) =>
        binding === null ? [] : [[cellId, channelsOf(binding).flatMap((channel) => windows.map((w) => decodeKey(w.selection.sessionId, channel)))] as const]
      )
    );
  }, [charts.bindings, windows]);
  const decodeFraction = useCallback((cellId: string) => cellDecodeFraction(decodes, decodeKeys.get(cellId) ?? []), [decodes, decodeKeys]);

  const { cellErrors, heights } = sandbox;
  const chartErrors = charts.errors;
  const errorOf = useCallback(
    (cellId: string) => {
      const evalErrors = outputs.get(cellId)?.errors ?? [];
      return cellErrors.get(cellId) ?? chartErrors.get(cellId) ?? (evalErrors.length === 0 ? undefined : evalErrors.map((e) => e.message).join("; "));
    },
    [outputs, cellErrors, chartErrors]
  );

  const stale = isWindowStale(state.windows.get(primary?.key ?? NO_WINDOW_KEY), evalRequestGeneration);
  const statusOf = useCallback(
    ({ id, kind }: { id: string | null; kind: string }): CellStatus => {
      const base = { stale: false, evalInFlight: evaluating, hasError: false, decodeFraction: null, blockedBy: null, awaitingRender: false, hasSelection };
      if (id === null) return cellStatus({ ...base, hasOutput: false });
      const output = outputs.get(id);
      const hasOutput = kind === "video" || (output !== undefined && !mathAwaitsSelection(output, hasSelection));
      return cellStatus({
        ...base,
        hasOutput,
        stale,
        hasError: errorOf(id) !== undefined,
        decodeFraction: decodeFraction(id),
        blockedBy: nodes.blockedCells.get(id) ?? null,
        awaitingRender: kind === "js" && hasOutput && !heights.has(id),
      });
    },
    [evaluating, hasSelection, outputs, stale, errorOf, decodeFraction, nodes, heights]
  );
  const statuses = useMemo(() => new Map(cells.flatMap((cell) => (cell.id === null ? [] : [[cell.id, statusOf(cell)] as const]))), [cells, statusOf]);

  const evalViews = useMemo(
    () =>
      computeNodeEvalViews({
        model: graph.model,
        statuses: nodes.statuses,
        blocked: nodes.blocked,
        failing: nodes.failing,
        cellStatusOf: (cellId) => statuses.get(cellId) ?? null,
        cellFractionOf: decodeFraction,
      }),
    [graph, nodes, statuses, decodeFraction]
  );

  useEffect(() => publishEvalSummary(evalSummaryOf(statuses.values())), [statuses]);
  useEffect(() => clearEvalSummary, []);

  return {
    of: statusOf,
    errorOf,
    blockedBy: nodes.blockedCells,
    decodeFraction,
    decodingChannel: (cellId) => soleDecodingChannel(decodes, decodeKeys.get(cellId) ?? []),
    graph: { ...graph, evalViews, blockedEdges: nodes.blockedEdges },
  };
}
