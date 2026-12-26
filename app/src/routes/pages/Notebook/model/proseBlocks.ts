/** The prose blocks of a document. Before a cell has a result its prose is shown as typed; after
 *  that as the engine rendered it, even when the engine found none. */
import type { CellOutput } from "../../../../ipc/workbook";
import { decodeByteRange, type ScannedCell } from "./cells";

/** One `${…}` span a prose block's HTML contains, to be evaluated and its
 *  result spliced into that span's `<span data-span-id>` placeholder. */
export interface ProseSpanRef {
  /** Matches a placeholder's `data-span-id` attribute exactly (C3 §3.4's `ProseSpan.id`). */
  id: string;
  /** The JavaScript expression text between `${` and `}`, verbatim (C2 §5.2). */
  expr: string;
}

/** What one prose block shows right now. */
export type ProseBlockContent =
  | { kind: "html"; html: string; spans: ProseSpanRef[] }
  | { kind: "raw"; text: string };

/** One prose block: a cell's `prose_before` or `prose_after` (C2 §2.4). */
export interface ProseBlock {
  /** Stable id, `"{cellId}::before"` / `"{cellId}::after"` — a lookup key
   *  for `Notebook/components/CellList.tsx`, never a C2 fence id and never
   *  a `data-span-id`. */
  blockId: string;
  /** The C2 fence-string id of the cell this block is attached to. */
  cellId: string;
  /** Which side of the cell this block sits on. */
  position: "before" | "after";
  content: ProseBlockContent;
}

/** The subset of `spans` whose id actually appears as a `data-span-id` inside `html` — matched on the literal substring, never by parsing the HTML or inventing an id-naming convention (C3 §3.4's example id is illustrative only). */
function spansIn(html: string, spans: readonly ProseSpanRef[]): ProseSpanRef[] {
  return spans.filter((span) => html.includes(`data-span-id="${span.id}"`));
}

/** Builds one block for one side of one cell, or `null` when there is none. */
function blockFor(
  cellId: string,
  position: "before" | "after",
  range: [number, number] | null,
  markdown: string,
  output: CellOutput | undefined,
  allSpans: readonly ProseSpanRef[]
): ProseBlock | null {
  const html = output === undefined ? undefined : position === "before" ? output.prose_before_html : output.prose_after_html;

  if (output !== undefined) {
    // An evaluated cell is authoritative: `html === null` means no such
    // block exists, even if the TS fence scan found a byte range for it.
    if (html === null || html === undefined) return null;
    return { blockId: `${cellId}::${position}`, cellId, position, content: { kind: "html", html, spans: spansIn(html, allSpans) } };
  }

  if (range === null) return null;
  return { blockId: `${cellId}::${position}`, cellId, position, content: { kind: "raw", text: decodeByteRange(markdown, range) } };
}

/**
 * Every prose block in `cells`, in document order (before then after, per
 * cell). A cell with no `id` (an unresolved or malformed fence, ruling R21)
 * can never have a `CellOutput` and never yields a block — the pending
 * placeholder `Notebook/components/CellList.tsx` already renders for it
 * covers its prose too, once the fence is corrected.
 */
export function proseBlocksFor(
  cells: readonly ScannedCell[],
  markdown: string,
  outputs: ReadonlyMap<string, CellOutput>
): ProseBlock[] {
  const blocks: ProseBlock[] = [];

  for (const cell of cells) {
    if (cell.id === null) continue;
    const output = outputs.get(cell.id);
    const allSpans: readonly ProseSpanRef[] = output?.prose_spans ?? [];

    const before = blockFor(cell.id, "before", cell.proseBeforeRange, markdown, output, allSpans);
    if (before !== null) blocks.push(before);

    const after = blockFor(cell.id, "after", cell.proseAfterRange, markdown, output, allSpans);
    if (after !== null) blocks.push(after);
  }

  return blocks;
}

/** Every `${…}` to evaluate, in document order. */
export function spansToEvaluate(blocks: readonly ProseBlock[]): ProseSpanRef[] {
  const spans: ProseSpanRef[] = [];
  for (const block of blocks) {
    if (block.content.kind === "html") spans.push(...block.content.spans);
  }
  return spans;
}
