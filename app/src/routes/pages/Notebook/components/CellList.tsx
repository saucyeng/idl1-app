import type { ReactNode } from "react";

import type { CellOutput } from "../../../../ipc/workbook";
import type { ProseBlock as ProseBlockData } from "../model/proseBlocks";
import type { ScannedCell } from "../model/cells";
import CellPendingSlot from "./CellPendingSlot";
import MathCell from "./MathCell";
import { mathAwaitsSelection, mathRowsAwaitingSelection } from "../model/mathAwaitsSelection";
import TableCell from "./TableCell";
import type { LapTimeLookup } from "../model/lapTable";
import ProseBlock from "./ProseBlock";

function identityFrame(_cell: ScannedCell, output: ReactNode, _index: number): ReactNode {
  return output;
}

export interface CellListProps {
  cells: readonly ScannedCell[];
  /** By block id. */
  proseBlocks: ReadonlyMap<string, ProseBlockData>;
  /** By cell id. A cell with no entry hasn't been evaluated. */
  outputs: ReadonlyMap<string, CellOutput>;
  /** By span id. */
  inlineResults: ReadonlyMap<string, string>;
  /** By span id. */
  spanErrors: ReadonlyMap<string, string>;
  /** The primary window's name when several are selected, for cells that show only its value. */
  windowNote?: string | null;
  noSelection?: boolean;
  renderJsCell: (cellId: string) => ReactNode;
  renderVideoCell?: (cellId: string) => ReactNode;
  /** Wraps a cell's output, but not the prose around it. */
  frame?: (cell: ScannedCell, output: ReactNode, index: number) => ReactNode;
  /** The prose block that shows {@link CellListProps.proseEditor} in its place. */
  editingProseBlockId?: string | null;
  proseEditor?: ReactNode;
  /** Without it prose can't be edited. */
  onEditProseBlock?: (blockId: string) => void;
  /** Also set as `data-dense`, through which `notebook.css` reaches the rendered prose. */
  dense?: boolean;
  /** Finds a table's fastest row. */
  lapTimeSecs?: LapTimeLookup;
  /** A table over the workbook's session set, or null when the cell is another table. */
  renderSessionTable?: (cellId: string) => ReactNode | null;
}

/** A workbook in document order. A cell without a result keeps a slot the size its output will be,
 *  so nothing moves when it arrives. */
export default function CellList({
  cells,
  proseBlocks,
  outputs,
  inlineResults,
  spanErrors,
  renderJsCell,
  renderVideoCell,
  frame = identityFrame,
  windowNote = null,
  noSelection = false,
  editingProseBlockId = null,
  proseEditor = null,
  onEditProseBlock,
  dense = false,
  lapTimeSecs,
  renderSessionTable,
}: CellListProps) {
  function renderProse(block: ProseBlockData): ReactNode {
    if (block.blockId === editingProseBlockId && proseEditor !== null) return proseEditor;

    return (
      <ProseBlock
        content={block.content}
        inlineResults={inlineResults}
        spanErrors={spanErrors}
        windowNote={windowNote}
        noSelection={noSelection}
        onEdit={onEditProseBlock === undefined ? undefined : () => onEditProseBlock(block.blockId)}
      />
    );
  }

  return (
    <div className="cell-list" data-dense={dense ? "true" : "false"}>
      {cells.map((cell, index) => {
        const key = cell.id ?? `unresolved-${index}`;
        const before = cell.id !== null ? proseBlocks.get(`${cell.id}::before`) : undefined;
        const after = cell.id !== null ? proseBlocks.get(`${cell.id}::after`) : undefined;
        const output = cell.id !== null ? outputs.get(cell.id) : undefined;
        const sessionTable =
          cell.kind === "table" && cell.id !== null && renderSessionTable !== undefined ? renderSessionTable(cell.id) : null;
        // A video cell is never evaluated. A math cell waiting for a ride still shows the
        // definitions that need none.
        const awaitingRows = mathRowsAwaitingSelection(output, !noSelection);
        const rendered =
          sessionTable !== null ? (
            sessionTable
          ) : cell.kind === "video" && cell.id !== null && renderVideoCell !== undefined ? (
            renderVideoCell(cell.id)
          ) : output !== undefined && awaitingRows !== null ? (
            <MathCell output={output} rows={awaitingRows} />
          ) : output === undefined || mathAwaitsSelection(output, !noSelection) ? (
            <CellPendingSlot kind={cell.kind} />
          ) : output.kind === "math" ? (
            <MathCell output={output} windowNote={windowNote} />
          ) : output.kind === "video" ? null : output.kind === "table" ? (
            <TableCell output={output} windowNote={windowNote} dense={dense} lapTimeSecs={lapTimeSecs} />
          ) : (
            renderJsCell(cell.id as string)
          );

        return (
          <div className="cell-list-item" key={key}>
            {before !== undefined && renderProse(before)}
            {frame(cell, rendered, index)}
            {after !== undefined && renderProse(after)}
          </div>
        );
      })}
    </div>
  );
}
