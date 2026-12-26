import { useMemo, useState, type Dispatch, type RefObject } from "react";

import type { SessionVideo } from "../../../../ipc/video";
import type { CellOutput } from "../../../../ipc/workbook";
import { useAppState, type AppAction } from "../../../../state/AppState";
import type { SessionSetResult } from "../../../../ipc/sessionSet";
import { createStore, type Store } from "../../../../state/createStore";
import type { SelectionWindow } from "../../../../state/selection";
import { useRouteVisible } from "../../../../shell/routeVisibility";
import type { Definitions } from "../charts/chartType";
import { documentCellDisplayNames } from "../graph/cellDisplayName";
import { decodeByteRange } from "../model/cells";
import { evaluatedDefinitions } from "../model/definitionBind";
import { proseBlocksFor, spansToEvaluate, type ProseBlock } from "../model/proseBlocks";
import { NO_WINDOW_KEY } from "../model/workbookState";
import type { ReadoutFrame } from "../readout/frame";
import { useReadoutHost } from "../readout/useReadoutHost";
import { useCellStatus, type CellStatuses } from "./useCellStatus";
import { useChartData, type ChartData } from "./useChartData";
import { useHostVariables } from "./useHostVariables";
import { useNotebookDocument, type NotebookDocument } from "./useNotebookDocument";
import { useNotebookWindows, useStableSelection, type NotebookWindows } from "./useNotebookWindows";
import { useOpeningSelection } from "./useOpeningSelection";
import { usePlayback, type Playback } from "./usePlayback";
import { useSandbox, type Sandbox } from "./useSandbox";
import { useSessionSet } from "./useSessionSet";
import { useWorkbooks, type Workbooks } from "./useWorkbooks";

const NO_OUTPUTS: ReadonlyMap<string, CellOutput> = new Map();

/** Everything the notebook's parts share. */
export interface Notebook {
  /** False while another screen is showing; nothing runs then. */
  active: boolean;
  workbooks: Workbooks;
  document: NotebookDocument;
  /** The app's selected windows; the same array until the selection changes. */
  selection: readonly SelectionWindow[];
  dispatch: Dispatch<AppAction>;
  sessions: NotebookWindows;
  sessionSet: SessionSetResult | null;
  /** The primary window's evaluated cells; the same map until they change. */
  outputs: ReadonlyMap<string, CellOutput>;
  definitions: Definitions;
  /** Each cell's code, by cell id. */
  code: ReadonlyMap<string, string>;
  /** The `js` cells, which the sandbox draws. */
  jsCells: readonly { id: string; code: string }[];
  displayNames: ReadonlyMap<string, string>;
  /** By block id. */
  proseBlocks: ReadonlyMap<string, ProseBlock>;
  /** The primary session's; null until it has loaded. */
  videos: readonly SessionVideo[] | null;
  playback: Playback;
  /** The latest values the overlay readouts show. */
  readoutFrames: Store<ReadoutFrame | null>;
  sandbox: Sandbox;
  charts: ChartData;
  statuses: CellStatuses;
}

/** Opens, evaluates and plays the notebook. The parts that draw it only read
 *  this and call what it offers.
 *
 *  @param sandboxContainer where the cells' iframe goes
 *  @param isMobile fetches half as many points per pixel */
export function useNotebook(sandboxContainer: RefObject<HTMLElement | null>, isMobile: boolean): Notebook {
  const [appState, dispatch] = useAppState();
  const selection = useStableSelection(appState.selection);
  const active = useRouteVisible("notebook");
  const workbooks = useWorkbooks();
  const document = useNotebookDocument(workbooks.workbookId, selection, active);
  const { handle, markdown, cells, windows: results } = document.state;
  const workbookId = handle?.id ?? null;
  const sessionSet = useSessionSet(document.state);
  useOpeningSelection(handle, sessionSet, selection.length > 0, dispatch);
  const sessions = useNotebookWindows(selection);
  const { windows } = sessions;
  const primary = windows.length === 0 ? null : windows[0];

  const result = results.get(primary?.key ?? NO_WINDOW_KEY);
  const outputs = result?.kind === "ok" ? result.outputs : NO_OUTPUTS;
  const definitions = useMemo(() => evaluatedDefinitions(outputs), [outputs]);
  const code = useMemo(() => new Map(cells.flatMap(({ id, bodyRange }) => (id === null ? [] : [[id, decodeByteRange(markdown ?? "", bodyRange)] as const]))), [cells, markdown]);
  const jsCells = useMemo(() => cells.flatMap(({ id, kind }) => (kind === "js" && id !== null ? [{ id, code: code.get(id) ?? "" }] : [])), [cells, code]);
  const displayNames = useMemo(() => documentCellDisplayNames(markdown ?? ""), [markdown]);
  const proseBlocks = useMemo(() => new Map(proseBlocksFor(cells, markdown ?? "", outputs).map((block) => [block.blockId, block])), [cells, markdown, outputs]);
  const spans = useMemo(() => spansToEvaluate([...proseBlocks.values()]), [proseBlocks]);

  const videos = primary === null || primary.detail === null ? null : (primary.detail.videos ?? []);
  const playback = usePlayback(active, primary?.span ?? null, cells, videos ?? []);
  const sandbox = useSandbox(sandboxContainer, active, jsCells);
  const { host } = sandbox;
  const charts = useChartData({ host, cells: jsCells, windows, workbookId, definitions, isMobile });
  const { cursorTUs, playing } = playback;
  useHostVariables({ host, markdown, cells: jsCells, spans, windows, workbookId, outputs, definitions, bindings: charts.bindings, cursorTUs, playing });

  const [readoutFrames] = useState(() => createStore<ReadoutFrame | null>(null));
  useReadoutHost({
    host,
    workbookId,
    sessionId: primary?.selection.sessionId ?? null,
    markdown,
    jsCells,
    cursorTUs,
    fps: videos?.find((v) => v.unlinked !== true)?.fps ?? 60,
    onFrame: readoutFrames.set,
  });

  const statuses = useCellStatus({ document, windows, outputs, displayNames, sandbox, charts });

  return { active, workbooks, document, selection, dispatch, sessions, sessionSet, outputs, definitions, code, jsCells, displayNames, proseBlocks, videos, playback, readoutFrames, sandbox, charts, statuses };
}
