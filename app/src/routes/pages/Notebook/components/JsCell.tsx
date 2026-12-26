import { cursorReadout } from "../../../../ipc/cursor";
import { fetchSeams } from "../../../../ipc/seams";
import { fetchTile } from "../../../../ipc/tiles";
import type { Definitions } from "../charts/chartType";
import type { ChartData } from "../hooks/useChartData";
import type { Sandbox } from "../hooks/useSandbox";
import { fixTargetCellId } from "../model/fixTarget";
import { unresolvedChannelId } from "../model/jsCellBinding";
import { readsData } from "../model/jsCellCalls";
import { jsCellNote } from "../model/jsCellNote";
import type { NotebookWindow } from "../model/notebookWindow";
import ChartCell, { type ChartCellProps } from "./ChartCell";
import JsCellFrame, { DEFAULT_JS_CELL_HEIGHT_PX } from "./JsCellFrame";

/** The cursor and gesture settings every time chart shares. */
export type ChartControls = Pick<ChartCellProps, "cursorTUs" | "playing" | "playbackMode" | "onSetCursor" | "onClearCursor" | "onScrubbingChange" | "cursorBus" | "inputMapPreset">;

export interface JsCellProps {
  cellId: string;
  code: string;
  windows: readonly NotebookWindow[];
  sandbox: Sandbox;
  charts: ChartData;
  controls: ChartControls;
  definitions: Definitions;
  /** Which cell declares each definition, by name, whether or not it evaluated. */
  definitionCellIds: ReadonlyMap<string, string>;
  /** Definitions the primary window evaluated, including those without an axis. */
  evaluatedNames: readonly string[];
  /** The first thing wrong with the cell. */
  error: string | undefined;
  onSelectCell: (cellId: string) => void;
  onToggleCode: () => void;
}

/** A `js` cell: the frame the sandbox draws its picture in, with gestures when
 *  it is a time chart of a session channel. */
export function JsCell({ cellId, code, windows, sandbox, charts, controls, definitions, definitionCellIds, evaluatedNames, error, onSelectCell, onToggleCode }: JsCellProps) {
  const { host } = sandbox;
  const primary = windows.length === 0 ? null : windows[0];
  const binding = charts.bindings.get(cellId) ?? null;
  const frame = {
    cellId,
    heightPx: sandbox.heights.get(cellId) ?? null,
    sendLayout: (id: string, rect: Parameters<typeof host.sendLayout>[1]) => host.sendLayout(id, rect),
  };
  const sandboxError = sandbox.cellErrors.get(cellId);
  const fixHere = () => onSelectCell(cellId);

  if (binding === null || primary === null) {
    const unresolved = primary === null || primary.detail === null ? null : unresolvedChannelId(code, primary.detail, definitions.names);
    const isAxisLess = unresolved !== null && evaluatedNames.includes(unresolved);
    const isFailed = unresolved !== null && !isAxisLess && definitionCellIds.has(unresolved);
    const note = jsCellNote({
      hasChannelReference: readsData(code),
      windowCount: windows.length,
      unresolvedName: unresolved,
      isAxisLessDefinition: isAxisLess,
      isDeclaredDefinitionFailed: isFailed,
    });
    const fixTarget = note?.fixable && unresolved !== null ? fixTargetCellId({ cellId, failedDefinitionName: isFailed ? unresolved : null, definitionCellIds }) : null;
    return <JsCellFrame {...frame} error={sandboxError} note={note?.text} onFix={fixTarget === null ? undefined : () => onSelectCell(fixTarget)} />;
  }

  if (binding.kind !== "time") {
    const note = binding.unrequestable ?? error;
    return <JsCellFrame {...frame} note={note} onFix={note === undefined ? undefined : fixHere} />;
  }

  const channel = binding.channels.find((c) => c.source === "session" && c.channelId === binding.mountedChannelId);
  if (channel === undefined || primary.span === null) {
    return <JsCellFrame {...frame} error={sandboxError} onFix={sandboxError === undefined ? undefined : fixHere} />;
  }

  const sessionId = primary.window.session_id;
  const window = charts.timeCharts.window(cellId);
  const { startUs, endUs } = charts.sharedViewport ?? window?.viewport ?? primary.span;
  return (
    <ChartCell
      {...frame}
      {...controls}
      tiles={window?.tiles ?? []}
      width={charts.widthPx}
      onMeasuredWidthPx={charts.measureWidth}
      height={DEFAULT_JS_CELL_HEIGHT_PX}
      viewport={{ startUs, endUs, pixelWidth: charts.widthPx }}
      sessionSpanUs={primary.sessionSpanUs ?? primary.span.endUs}
      sessionId={sessionId}
      channelId={channel.channelId}
      sampleRateHz={channel.sampleRateHz}
      sampleCount={channel.sampleCount}
      cache={charts.timeCharts.cache}
      fetchTile={(tier, tileIndex, columnCount) => fetchTile(sessionId, channel.channelId, tier, tileIndex, columnCount)}
      fetchSeams={fetchSeams}
      onViewportSettled={(viewport, _tier, tiles, origin) => charts.settle(cellId, { viewport, tiles }, origin)}
      fetchCursorReadout={cursorReadout}
      channelUnit={primary.detail?.channels.find((c) => c.channel_id === channel.channelId)?.unit}
      windowCount={windows.length}
      selectedWindowKeys={charts.windowKeys}
      combinedChannelData={charts.timeCharts.data(cellId).get(channel.channelId)}
      sendTransform={(id, translateXPx, scaleX) => host.sendTransform(id, translateXPx, scaleX)}
      primaryWindowSpan={primary.span}
      onToggleCode={onToggleCode}
    />
  );
}
