import type { Notebook } from "../hooks/useNotebook";
import { CanvasPanel, CanvasPanelBoundary } from "./CanvasPanel";

/** The video overlay's canvas, for a workbook with a video and readouts. */
export function OverlayCanvas({ notebook }: { notebook: Notebook }) {
  const { document, sessions, playback, jsCells } = notebook;
  const { handle, markdown } = document.state;
  const { masterCellId } = playback.video;
  const primary = sessions.windows.length === 0 ? null : sessions.windows[0];
  if (primary === null || masterCellId === null || handle === null || markdown === null) return null;
  if (!jsCells.some((cell) => /\bReadout\s*\./.test(cell.code))) return null;
  return (
    <CanvasPanelBoundary>
      <CanvasPanel
        markdown={markdown}
        workbookId={handle.id}
        workbookName={handle.name}
        videoCellId={masterCellId}
        jsCells={jsCells}
        sessionId={primary.selection.sessionId}
        windowUs={primary.span}
        videos={notebook.videos}
        cursorUs={playback.cursorTUs === null ? null : Number(playback.cursorTUs)}
        playing={playback.playing}
        frames={notebook.readoutFrames}
        onMarkdownChange={document.edit.document}
        onTogglePlay={playback.toggle}
        onSeek={playback.seek}
      />
    </CanvasPanelBoundary>
  );
}
