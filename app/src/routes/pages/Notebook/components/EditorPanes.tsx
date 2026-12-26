import { useRef, useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { CellKindToken } from "../model/cells";
import { editorContentFor } from "../model/editorContent";
import { isEditorEcho } from "../model/editorEcho";
import type { ChannelOption } from "../plotForm/formats/format";
import CodeColumnActions from "./CodeColumnActions";
import CodePane from "./CodePane";
import PropertiesForm from "./PropertiesForm";
import { useDisplayUnits } from "../readout/useDisplayUnits";
import WorkbookCodePane from "./WorkbookCodePane";

export interface EditorPanesProps {
  /** The open workbook's id, for "Ask an agent"; undefined when none is chosen. */
  workbook?: string;
  /** The open cell's id, or null when none is open: the document can still be edited. */
  cellId: string | null;
  kind: CellKindToken | null;
  /** The open cell's body. */
  code: string | null;
  /** Called once per edit, whichever pane made it. */
  onChange: (nextCode: string) => void;
  /** Offered as completions. */
  channelIds: string[];
  definitionNames: string[];
  /** What a `js` cell's Properties pickers offer. */
  channels: ChannelOption[];
  laps: { number: number }[];
  /** Whether the code side shows the whole workbook or only the open cell. */
  wholeDocumentCode: boolean;
  markdown: string;
  onMarkdownChange: (nextMarkdown: string) => void;
  /** The caret in the whole-workbook editor moved into another cell. */
  onSelectCell: (cellId: string | null) => void;
  /** The open cell's display name, or null when none is open. */
  displayName: string | null;
  /** Whether the open cell can be renamed here. */
  renameable: boolean;
  onRenameCell: (cellId: string, label: string) => void;
  /** Where a `video` cell portals its own controls, which act on its `<video>`
   *  element; null when the slot goes away. */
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
export default function EditorPanes({
  workbook,
  cellId,
  kind,
  code,
  onChange,
  channelIds,
  definitionNames,
  channels,
  laps,
  wholeDocumentCode,
  markdown,
  onMarkdownChange,
  onSelectCell,
  displayName,
  renameable,
  onRenameCell,
  onVideoPropertiesSlot,
}: EditorPanesProps) {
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
    onChange(nextCode);
  }

  const identityBar =
    cellId !== null && displayName !== null ? (
      <CellIdentityBar cellId={cellId} displayName={displayName} renameable={renameable} onRename={onRenameCell} />
    ) : null;

  const codeElement =
    wholeDocumentCode || kind === null || code === null ? (
      <WorkbookCodePane
        markdown={markdown}
        selectedCellId={cellId}
        onSelectCell={onSelectCell}
        onChange={onMarkdownChange}
        channelIds={channelIds}
        definitionNames={definitionNames}
      />
    ) : (
      <CodePane kind={kind} code={code} onChange={handleChange} channelIds={channelIds} definitionNames={definitionNames} />
    );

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
