/**
 * How tall a cell's slot is before its first output arrives: the height the output is likely to have, so opening a
 * workbook doesn't move everything below every cell when the first evaluation lands. `model/jsCellFrameHeight.ts`
 * applies the same rule to a cell showing a note.
 */
import { DEFAULT_JS_CELL_HEIGHT_PX } from "./jsCellFrameHeight";

/**
 * Height reserved for a pending `math` or `table` cell, in pixels.
 *
 * A `math` cell renders one line of value and a `table` cell a short grid,
 * so reserving a chart's 240 px for either would open a hole the result
 * never fills — the same jump in the other direction. Two body lines: the
 * cell's own value row, and the state line drawn over it.
 */
export const DEFAULT_TEXT_CELL_HEIGHT_PX = 48;

/**
 * The height, in pixels, to reserve for `kind`'s not-yet-rendered output.
 *
 * `js` gets {@link DEFAULT_JS_CELL_HEIGHT_PX} — the same constant
 * `JsCellFrame` falls back to before its first `cellRendered`, so a chart
 * cell is one height from the first frame to the last and never moves.
 * Every other kind gets {@link DEFAULT_TEXT_CELL_HEIGHT_PX}.
 *
 * @param kind A `ScannedCell.kind` — `"js"`, `"math"`, `"table"` or `"video"`.
 */
export function pendingSlotHeightPx(kind: string): number {
  return kind === "js" ? DEFAULT_JS_CELL_HEIGHT_PX : DEFAULT_TEXT_CELL_HEIGHT_PX;
}
