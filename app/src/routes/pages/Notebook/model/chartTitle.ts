/** What a cell is called: a chart's own `title`, else the cell's `# label:` line, which a `js` body
 *  can't have. */
import { parse } from "../plotForm/parse";
import { cellLabelFromBody } from "../graph/cellDisplayName";

/**
 * The title to show above `code`'s plot, or `null` for none.
 *
 * **An explicit `title` wins**, when `code` parses as C2 §5.3's `plotForm` subset *and* states one.
 *
 * **Otherwise the `# label:` line applies**: a `math` cell's label names its chart, and a `js` cell with custom code
 * outside the grammar keeps whatever that rule gives it (`parse` returning `null` is the ordinary custom-code case, not
 * an error).
 *
 * @param code - The cell's body text, exactly as authored inside its fence.
 */
export function chartTitleFor(code: string): string | null {
  const props = parse(code);
  if (props !== null && props.title !== undefined) return props.title;
  return cellLabelFromBody(code);
}
