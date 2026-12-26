import { useRef, useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { displayNameFor } from "../graph/cellDisplayName";
import type { Notebook } from "../hooks/useNotebook";
import { editorContentFor } from "../model/editorContent";
import { isEditorEcho } from "../model/editorEcho";
import CodeColumnActions from "./CodeColumnActions";
import CodePane from "./CodePane";
import PropertiesForm from "./PropertiesForm";
import { useDisplayUnits } from "../readout/useDisplayUnits";
import WorkbookCodePane from "./WorkbookCodePane";

export interface EditorPanesProps {
  notebook: Notebook;
  /** The open cell, or null. */
  selectedCellId: string | null;
  onSelectCell: (cellId: string | null) => void;
  /** The Code tab shows the whole workbook with the cell's part highlighted, not the cell alone. */
  wholeDocumentCode: boolean;
  /** Gets the element a video cell puts its controls in. */
  onVideoPropertiesSlot: (slot: HTMLDivElement | null) => void;
}

/** The open cell's name, id and "Rename", above whichever editor it gets. */
function CellIdentityBar({ cellId, displayName, renameable, onRename }: { cellId: string; displayName: string; renameable: boolean; onRename: (cellId: string, label: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);

  function commit(): void {
    const value = draft;
    setDraft(null);
    if (value === null || value.trim() === displayName) return;
    onRename(cellId, value);
  }

  return (
    <div className="flex items-center gap-2 border-b border-rule px-[var(--nb-pad)] py-[var(--nb-pad)] text-[length:var(--nb-text-label)]">
      {draft !== null ? (
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            else if (e.key === "Escape") setDraft(null);
          }}
          className="min-w-0 flex-1 rounded-[var(--radius-structural)] border border-rule bg-control px-1 text-fg"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate text-fg">{displayName}</span>
      )}
      <span className="shrink-0 font-mono text-fg-faint" title="This cell's id in the file">
        {cellId}
      </span>
      {renameable && draft === null && (
        <button type="button" onClick={() => setDraft(displayName)} className="shrink-0 text-fg-dim hover:text-fg">
          Rename
        </button>
      )}
    </div>
  );
}

/**
 * The editor of the open cell: Properties and Code tabs for a cell that has a
 * form, Code alone for the rest.
 *
 * An edit in one pane changes the `code` the other receives, and CodeMirror
 * reports that sync as if it had been typed. `lastAppliedRef` holds the last
 * code this cell was given here, so its echo is dropped.
 */
export default function EditorPanes({ notebook, selectedCellId, onSelectCell, wholeDocumentCode, onVideoPropertiesSlot }: EditorPanesProps) {
  const { document, sessions, outputs, displayNames } = notebook;
  const { cells, markdown } = document.state;
  const cell = cells.find((c) => c.id !== null && c.id === selectedCellId);
  const cellId = cell?.id ?? null;
  const kind = cell?.kind ?? null;
  const code = cellId === null ? null : (notebook.code.get(cellId) ?? null);
  const detail = sessions.windows.length === 0 ? null : sessions.windows[0].detail;
  const channels = detail?.channels.map((c) => ({ id: c.channel_id, label: c.channel_id, unit: c.unit })) ?? [];
  const channelIds = channels.map((c) => c.id);
  const laps = detail?.laps.map((l) => ({ number: l.lap_number })) ?? [];
  const definitionNames = [...outputs.values()].flatMap((o) => (o.kind === "math" ? o.defs.map((d) => d.name) : []));

  const displayUnits = useDisplayUnits();
  const openCellIdRef = useRef(cellId);
  const lastAppliedRef = useRef<string | null>(null);
  if (openCellIdRef.current !== cellId) {
    openCellIdRef.current = cellId;
    lastAppliedRef.current = null;
  }

  function handleChange(nextCode: string): void {
    if (isEditorEcho(lastAppliedRef.current, nextCode)) return;
    lastAppliedRef.current = nextCode;
    if (cellId !== null) document.edit.cell(cellId, nextCode);
  }

  const identityBar =
    cellId === null ? null : (
      <CellIdentityBar cellId={cellId} displayName={displayNameFor(displayNames, cellId)} renameable={kind === "math"} onRename={document.edit.renameCell} />
    );

  const codeElement =
    wholeDocumentCode || kind === null || code === null ? (
      <WorkbookCodePane
        markdown={markdown ?? ""}
        selectedCellId={cellId}
        onSelectCell={onSelectCell}
        onChange={document.edit.document}
        channelIds={channelIds}
        definitionNames={definitionNames}
      />
    ) : (
      <CodePane kind={kind} code={code} onChange={handleChange} channelIds={channelIds} definitionNames={definitionNames} />
    );

  const workbook = notebook.workbooks.workbookId ?? undefined;
  if (kind === null || code === null || editorContentFor(kind) === "code") {
    return (
      <div className="editor-panes flex h-full flex-col" data-cell-id={cellId ?? undefined}>
        <CodeColumnActions workbook={workbook} />
        {identityBar}
        {codeElement}
      </div>
    );
  }

  return (
    <Tabs defaultValue="properties" className="editor-panes flex h-full flex-col" data-cell-id={cellId ?? undefined}>
      <CodeColumnActions workbook={workbook} />
      {identityBar}
      <TabsList>
        <TabsTrigger value="properties">Properties</TabsTrigger>
        <TabsTrigger value="code">Code</TabsTrigger>
      </TabsList>
      <TabsContent value="properties" className="overflow-auto">
        {kind === "video" ? (
          <div ref={onVideoPropertiesSlot} className="video-cell-properties p-[var(--nb-pad)]" />
        ) : (
          <PropertiesForm code={code} channels={channels} laps={laps} displayUnits={displayUnits} onChange={handleChange} />
        )}
      </TabsContent>
      <TabsContent value="code" className="flex min-h-0 overflow-auto">
        {codeElement}
      </TabsContent>
    </Tabs>
  );
}
