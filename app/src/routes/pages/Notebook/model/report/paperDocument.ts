/**
 * The screen (paper-view) filter over a {@link ReportDocument}: `cover` and `appendix` are **print furniture** and are
 * dropped on screen, everything else is kept, in order. Print and paper share one builder (`buildReportDocument`), so
 * what differs between them can only differ here.
 *
 * `cover` is a generated-at timestamp plus versions, which a live viewer already has in its own chrome. `appendix`
 * collects the reasons things are missing; on screen the same reasons are already in place, as `absence` blocks sitting
 * where the missing content would have been, and every one of those is kept.
 */
import type { ReportBlock, ReportDocument } from "./document";

/** The block kinds that exist only for the printed page. */
const PRINT_ONLY_KINDS: ReadonlySet<ReportBlock["kind"]> = new Set<ReportBlock["kind"]>(["cover", "appendix"]);

/**
 * Whether `block` belongs on screen — false for the print-only furniture
 * named above, true for every other kind.
 *
 * @param block - The block to classify.
 */
export function blockShowsOnScreen(block: ReportBlock): boolean {
  return !PRINT_ONLY_KINDS.has(block.kind);
}

/**
 * The cell `document`'s block came from, or `null` for a block that belongs to the document rather than to any one cell
 * (`session`, `selection`, `windowSection`, `windowFailure`, `comparison`, and the two print-furniture kinds).
 *
 * Paper's tap-to-edit gesture is one delegated handler over this value: a block that has a cell id is tappable and
 * carries it in `data-cell-id`; a block without one is inert.
 *
 * @param block - The block to read.
 */
export function blockCellId(block: ReportBlock): string | null {
  switch (block.kind) {
    case "prose":
    case "defTable":
    case "table":
    case "absence":
    case "chartSlot":
      return block.cellId;
    case "cover":
    case "session":
    case "selection":
    case "windowSection":
    case "windowFailure":
    case "comparison":
    case "appendix":
      return null;
  }
}

/**
 * `document` with its print-only blocks removed, block order otherwise
 * untouched. Returns a new document; `document` itself is never mutated
 * (the same value is still being rendered into `#report-print-root` for
 * printing while paper shows this one).
 *
 * @param document - The document `buildReportDocument` produced.
 */
export function toPaperDocument(document: ReportDocument): ReportDocument {
  return { blocks: document.blocks.filter(blockShowsOnScreen) };
}
