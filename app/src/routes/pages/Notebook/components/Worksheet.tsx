import { useEffect, useMemo, useState, type ReactNode } from "react";

import type { DockPanelId } from "../../../../shell/dockLayout";
import { countsForFastest } from "../../../../state/lapKind";
import type { Notebook } from "../hooks/useNotebook";
import { selectOnly } from "../hooks/useOpeningSelection";
import { useProseEdit } from "../hooks/useProseEdit";
import type { InputMapPreset } from "../interaction/inputMap";
import type { ScannedCell } from "../model/cells";
import { chartTitleFor } from "../model/chartTitle";
import { cellLegend } from "../model/cellLegend";
import { denseChromeMode, denseMode, sharesXAxisAbove } from "../model/denseMode";
import { definitionCellIds } from "../model/graphModel";
import { mathRowsAwaitingSelection } from "../model/mathAwaitsSelection";
import { withMember } from "../model/mapState";
import { isShowCodeShortcut } from "../model/plotChrome";
import { sessionTableView } from "../model/sessionTable";
import CellFrame from "./CellFrame";
import CellList from "./CellList";
import { JsCell, type ChartControls } from "./JsCell";
import ProseEditor from "./ProseEditor";
import SessionTableCell from "./SessionTableCell";
import VideoCell from "./VideoCell";

export interface WorksheetProps {
  notebook: Notebook;
  selectedCellId: string | null;
  onSelectCell: (cellId: string) => void;
  /** Selects a cell and opens one panel on it. */
  onOpenIn: (cellId: string, panel: DockPanelId) => void;
  inputMapPreset: InputMapPreset;
  /** Which window the values shown are of, when several are selected. */
  windowNote: string | null;
  /** The selected cell's editor, when it goes under the cell. */
  inlineEditor: ReactNode;
  /** Where the selected video cell puts its controls. */
  videoControlsSlot: HTMLElement | null;
}

/** The notebook's cells, one under another. */
export function Worksheet({ notebook, selectedCellId, onSelectCell, onOpenIn, inputMapPreset, windowNote, inlineEditor, videoControlsSlot }: WorksheetProps) {
  const { document, sessions, outputs, definitions, code, proseBlocks, playback, sandbox, charts, statuses } = notebook;
  const { cells, markdown } = document.state;
  const { windows } = sessions;
  const primary = windows.length === 0 ? null : windows[0];
  const dense = denseMode.use();
  const prose = useProseEdit(document);

  const [shownCode, setShownCode] = useState<ReadonlySet<string>>(new Set());
  const toggleCode = (cellId: string) => setShownCode((shown) => withMember(shown, cellId, !shown.has(cellId)));
  useEffect(() => {
    if (selectedCellId === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!isShowCodeShortcut(e) || target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "")) return;
      e.preventDefault();
      setShownCode((shown) => withMember(shown, selectedCellId, !shown.has(selectedCellId)));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedCellId]);

  const kinds = useMemo(() => cells.map((cell) => cell.kind), [cells]);
  const titles = useMemo(() => new Map([...code].map(([id, text]) => [id, chartTitleFor(text) ?? undefined])), [code]);
  const legends = useMemo(() => new Map(notebook.jsCells.map((cell) => [cell.id, cellLegend(cell.code, windows, definitions)])), [notebook.jsCells, windows, definitions]);
  const declaredIn = useMemo(() => definitionCellIds(markdown ?? ""), [markdown]);
  const evaluatedNames = useMemo(() => [...outputs.values()].flatMap((o) => (o.kind === "math" ? o.defs.map((d) => d.name) : [])), [outputs]);

  const controls: ChartControls = {
    cursorTUs: playback.cursorTUs,
    playing: playback.playing,
    playbackMode: playback.mode,
    onSetCursor: playback.pin,
    onClearCursor: () => playback.pin(null),
    onScrubbingChange: playback.setScrubbing,
    cursorBus: playback.cursorBus,
    inputMapPreset,
  };

  const renderJsCell = (cellId: string) => (
    <JsCell
      cellId={cellId}
      code={code.get(cellId) ?? ""}
      windows={windows}
      sandbox={sandbox}
      charts={charts}
      controls={controls}
      definitions={definitions}
      definitionCellIds={declaredIn}
      evaluatedNames={evaluatedNames}
      error={statuses.errorOf(cellId)}
      onSelectCell={onSelectCell}
      onToggleCode={() => toggleCode(cellId)}
    />
  );

  const { video } = playback;
  const renderVideoCell = (cellId: string) => (
    <VideoCell
      sessionId={primary?.selection.sessionId ?? null}
      videos={notebook.videos}
      cursorUs={playback.cursorTUs === null ? null : Number(playback.cursorTUs)}
      pinnedCursorUs={playback.pinnedTUs === null ? null : Number(playback.pinnedTUs)}
      playing={playback.playing}
      scrubbing={playback.scrubbing}
      controlsSlot={cellId === selectedCellId ? videoControlsSlot : null}
      speed={playback.speed}
      isMaster={cellId === video.masterCellId && video.drivesClock}
      onMasterFrame={video.onMasterFrame}
      onUnplayable={video.onUnplayable}
      onVideosChanged={sessions.refreshSession}
      onMountedChange={(mounted) => video.onMountedChange(cellId, mounted)}
    />
  );

  const renderSessionTable = (cellId: string) => {
    const view = notebook.sessionSet === null ? null : sessionTableView(notebook.sessionSet, cellId);
    if (view === null) return null;
    return (
      <SessionTableCell
        view={view}
        dense={dense}
        focusedSessionId={primary?.selection.sessionId ?? null}
        onFocusSession={(sessionId) => notebook.dispatch(selectOnly(sessionId))}
      />
    );
  };

  /** A lap's time, s; null when it isn't one that can be fastest. */
  const lapTimeSecs = ({ sessionId, lapNumber }: { sessionId: string; lapNumber?: number }): number | null => {
    const detail = windows.find((w) => w.selection.sessionId === sessionId && w.detail !== null)?.detail;
    const lap = detail?.laps.find((l) => l.lap_number === lapNumber);
    if (detail == null || lap === undefined || !countsForFastest(lap.kind, detail.ignored_lap_numbers.includes(lap.lap_number))) return null;
    return lap.lap_time_ms / 1000;
  };

  const frame = (cell: ScannedCell, output: ReactNode, index: number) => {
    const { id, kind } = cell;
    const common = {
      cell,
      index,
      status: statuses.of(cell),
      chrome: denseChromeMode(dense, kind),
      dense,
      sharesXAxisAbove: sharesXAxisAbove(kinds, index, dense),
    };
    // A cell whose id couldn't be read can be shown, but not addressed.
    if (id === null) {
      return (
        <CellFrame {...common} selected={false} onSelect={() => undefined} codeVisible={false} onToggleCode={() => undefined}>
          {output}
        </CellFrame>
      );
    }
    const blockedBy = statuses.blockedBy.get(id) ?? null;
    return (
      <CellFrame
        {...common}
        selected={id === selectedCellId}
        onSelect={() => onSelectCell(id)}
        decodeFraction={statuses.decodeFraction(id)}
        decodingChannel={statuses.decodingChannel(id)}
        blockedBy={blockedBy}
        onGoToBlocker={() => {
          if (blockedBy !== null && blockedBy.cellId !== null) onSelectCell(blockedBy.cellId);
        }}
        error={statuses.errorOf(id)}
        codeVisible={shownCode.has(id)}
        onToggleCode={() => toggleCode(id)}
        code={code.get(id)}
        title={titles.get(id)}
        legend={legends.get(id)}
        onOpenProperties={() => onOpenIn(id, "properties")}
        onTidyInGraph={() => onOpenIn(id, "graph")}
        stateLineInChildren={mathRowsAwaitingSelection(outputs.get(id), windows.length > 0) !== null}
      >
        {output}
        {id === selectedCellId && inlineEditor}
      </CellFrame>
    );
  };

  const target = prose.session?.target ?? null;
  return (
    <CellList
      cells={cells}
      proseBlocks={proseBlocks}
      outputs={outputs}
      inlineResults={sandbox.inlineResults}
      spanErrors={sandbox.spanErrors}
      windowNote={windowNote}
      noSelection={windows.length === 0}
      dense={dense}
      lapTimeSecs={lapTimeSecs}
      renderSessionTable={renderSessionTable}
      renderVideoCell={renderVideoCell}
      renderJsCell={renderJsCell}
      frame={frame}
      editingProseBlockId={target?.blockId ?? null}
      proseEditor={
        prose.session === null || target === null ? null : (
          <ProseEditor
            source={target.source}
            status={statuses.of({ id: target.cellId, kind: "prose" })}
            error={prose.session.error}
            onCommit={prose.commit}
            onCancel={prose.cancel}
          />
        )
      }
      onEditProseBlock={prose.open}
    />
  );
}
