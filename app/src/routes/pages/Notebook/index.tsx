import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { BrandSheet } from "@/components/brand/BrandSheet";
import { ColumnPlaceholder } from "../../../shell/ColumnPlaceholder";
import { setStudioColumnVisible, studioColumns } from "../../../shell/studioColumns";
import { sidebarSlots, slots, studioDockMounted } from "../../../shell/slots";
import WelcomePanel from "../../../shell/WelcomePanel";
import { prefsStore } from "../../../state/prefs";
import { windowKey } from "../../../state/selection";
import { resolveRegister } from "../../../state/theme";
import { windowWidth } from "../../../state/windowWidth";
import EditorPanes from "./components/EditorPanes";
import { DocumentBanners, NotebookErrors } from "./components/NotebookNotices";
import NotebookSidebar from "./components/NotebookSidebar";
import NotebookToolbar from "./components/NotebookToolbar";
import { OverlayCanvas } from "./components/OverlayCanvas";
import PaperView from "./components/PaperView";
import ReportView from "./components/ReportView";
import { SolveBar } from "./components/SolveBar";
import TimelineStrip from "./components/TimelineStrip";
import { WorkbookNotices } from "./components/WorkbookBar";
import { NewWorkbookDialog, OpenWorkbookDialog } from "./components/WorkbookMenuDialogs";
import { Worksheet } from "./components/Worksheet";
import { displayNameFor } from "./graph/cellDisplayName";
import GraphCanvas from "./graph/GraphCanvas";
import { useClipToPanel } from "./hooks/useClipToPanel";
import { useNotebook } from "./hooks/useNotebook";
import { useNotebookCommands } from "./hooks/useNotebookCommands";
import { useReport } from "./hooks/useReport";
import { inputMapPreset } from "./interaction/inputMap";
import { editorContentFor, sheetTitleFor } from "./model/editorContent";
import { editorPlacement } from "./model/editorPlacement";
import { primaryWindowNote } from "./model/jsCellNote";
import { notebookPrefs } from "./model/notebookPrefs";
import { registerStyle } from "./model/outputRegister";
import { readsSolverChannels } from "./model/physicsSolve";
import { effectivePaperTheme } from "./model/report/paperPalette";
import { timelineCommit } from "./model/timelineStrip";

/** The workbook screen. `useNotebook` runs the workbook; this lays it out:
 *  the studio's three panels on a wide window, one column on a narrower one,
 *  and the report itself on a phone. */
export default function NotebookPage() {
  const placement = windowWidth.use(editorPlacement);
  const isPhone = placement === "sheet";
  const sandboxLayer = useRef<HTMLDivElement>(null);
  const notebook = useNotebook(sandboxLayer, isPhone);
  const { active, workbooks, document, selection, sessions, displayNames, statuses, charts } = notebook;
  const { state } = document;

  const prefs = notebookPrefs.use();
  const ui = prefsStore.use((p) => p.ui);
  const register = windowWidth.use((width) => resolveRegister(ui.output_register, width));
  const columns = studioColumns.use();
  const docked = studioDockMounted.use();
  const report = useReport({ state, windows: selection, sessions: sessions.library, proseBlocks: notebook.proseBlocks, charts, xMode: prefs.x_mode, paperActive: isPhone });
  const [dialog, setDialog] = useNotebookCommands(notebook, report, !isPhone);

  const [selectedCellId, setSelectedCellId] = useState<string | null>(null);
  const selectedCell = state.cells.find((cell) => cell.id !== null && cell.id === selectedCellId);
  const [videoControlsSlot, setVideoControlsSlot] = useState<HTMLElement | null>(null);

  const toolbarSlot = slots.toolbar.use();
  const timelineSlot = slots.timeline.use();
  const sidebarSlot = sidebarSlots.notebook.use();
  const graphSlot = slots.graph.use();
  const editorSlot = slots.properties.use();
  const cellsSlot = slots.cells.use();
  useClipToPanel(sandboxLayer, cellsSlot);

  const primary = sessions.windows.length === 0 ? null : sessions.windows[0];
  const windowNote = primary === null ? null : primaryWindowNote(selection.length, primary.descriptor.label);

  const toolbar = (
    <>
      <NotebookToolbar
        notebook={notebook}
        report={report}
        register={register}
        onRegisterChange={(next) => prefsStore.setUi({ output_register: next })}
        hasPanels={!isPhone}
        followingWindowLabel={windowNote}
      />
      <WorkbookNotices entry={workbooks.entry} error={workbooks.error} lastRebuild={workbooks.lastRebuild} rescanning={workbooks.rescanning} />
      {document.saveError !== null && (
        <p role="alert" className="border-b border-rule bg-surface-2 px-2 py-1 font-mono text-[length:var(--nb-text-label)] text-accent">
          {document.saveNote}
        </p>
      )}
    </>
  );

  const timeline = (
    <TimelineStrip
      windows={selection}
      detailsByWindow={sessions.detailsByWindow}
      spanUsByWindow={sessions.spanUsByWindow}
      viewport={charts.sharedViewport}
      onCommit={(laneIndex, candidate) => notebook.dispatch({ type: "SET_WINDOWS", windows: timelineCommit(selection, laneIndex, candidate) })}
    />
  );

  const editor = state.markdown !== null && (
    <EditorPanes
      notebook={notebook}
      selectedCellId={selectedCellId}
      onSelectCell={setSelectedCellId}
      wholeDocumentCode={!isPhone}
      onVideoPropertiesSlot={setVideoControlsSlot}
    />
  );

  const graph = state.markdown !== null && (
    <GraphCanvas
      {...statuses.graph}
      markdown={state.markdown}
      windows={state.windows}
      onCommit={document.edit.document}
      onSelectCell={setSelectedCellId}
      colourCodeNodes={ui.graph_node_colour}
      selectedCellId={selectedCellId}
    />
  );

  let output: ReactNode;
  if (isPhone) {
    output =
      report.paper === null ? (
        <p className="paper-empty">No output yet -- this notebook has not finished evaluating.</p>
      ) : (
        <PaperView document={report.paper} onSelectCell={setSelectedCellId} scheme={effectivePaperTheme(ui.theme, ui.paper_theme)} />
      );
  } else if (!docked && columns.graph && graph) {
    output = graph;
  } else {
    output = (
      <Worksheet
        notebook={notebook}
        selectedCellId={selectedCellId}
        onSelectCell={setSelectedCellId}
        onOpenIn={(cellId, panel) => {
          setSelectedCellId(cellId);
          setStudioColumnVisible(panel, true);
        }}
        inputMapPreset={inputMapPreset(prefs.input_map_preset_id)}
        windowNote={windowNote}
        inlineEditor={!docked && columns.properties && editor}
        videoControlsSlot={videoControlsSlot}
      />
    );
  }

  return (
    // With the dock below holding the panels, the page itself is only its notices.
    <div className={docked ? "flex min-h-0 shrink-0 flex-col" : "flex h-full flex-col"}>
      {/* The shell's rows are there whichever screen is showing. */}
      {active && inSlot(toolbar, toolbarSlot)}
      {sidebarSlot !== null &&
        createPortal(
          <NotebookSidebar
            entry={workbooks.entry}
            onSelectWorkbook={workbooks.select}
            cells={state.cells}
            displayName={(cellId) => displayNameFor(displayNames, cellId)}
            selectedCellId={selectedCellId}
            onSelectCell={setSelectedCellId}
          />,
          sidebarSlot
        )}
      <NewWorkbookDialog open={dialog === "new"} onOpenChange={(open) => setDialog(open ? "new" : null)} creating={workbooks.creating} onCreate={(name) => void workbooks.create(name)} />
      <OpenWorkbookDialog open={dialog === "open"} onOpenChange={(open) => setDialog(open ? "open" : null)} entry={workbooks.entry} onSelect={workbooks.select} />
      {active && inSlot(timeline, timelineSlot)}

      <NotebookErrors notebook={notebook} />
      {primary !== null && readsSolverChannels(state.markdown) && (
        <SolveBar
          key={windowKey(primary.selection)}
          sessionId={primary.selection.sessionId}
          span={primary.span}
          isLap={primary.selection.span.kind === "lap"}
          onSolved={document.reevaluate}
        />
      )}
      <OverlayCanvas notebook={notebook} />
      <DocumentBanners notebook={notebook} />

      {cellsSlot !== null &&
        createPortal(
          state.handle === null ? (
            <WelcomePanel />
          ) : (
            <div className="h-full p-4" data-register={register} style={registerStyle(register)}>
              {output}
            </div>
          ),
          cellsSlot
        )}
      {editorSlot !== null && createPortal(editor || <ColumnPlaceholder>Select a cell to edit its properties and code.</ColumnPlaceholder>, editorSlot)}
      {graphSlot !== null && createPortal(graph || <ColumnPlaceholder>Open a workbook to see its maths graph.</ColumnPlaceholder>, graphSlot)}

      {state.handle !== null && !docked && (
        <div className="min-h-0 flex-1 overflow-auto p-4" data-register={register} style={registerStyle(register)}>
          {output}
        </div>
      )}
      {isPhone && (
        <BrandSheet
          open={selectedCell !== undefined}
          onOpenChange={(open) => {
            if (!open) setSelectedCellId(null);
          }}
          title={selectedCell === undefined ? "" : sheetTitleFor(editorContentFor(selectedCell.kind))}
        >
          {editor}
        </BrandSheet>
      )}

      {/* The cells' iframe. No z-index: it paints over the text around it, and
          the shell's own stacking context keeps it under the window's chrome. */}
      <div ref={sandboxLayer} style={{ position: "fixed", inset: 0, pointerEvents: "none", border: "none" }} />
      {/* The only thing `styles/report-print.css` lets print. */}
      <div id="report-print-root">{report.printing !== null && <ReportView document={report.printing} onReady={report.onPrintReady} />}</div>
    </div>
  );
}

/** `content` in the shell's container, or here until there is one. */
const inSlot = (content: ReactNode, slot: HTMLElement | null) => (slot === null ? content : createPortal(content, slot));
