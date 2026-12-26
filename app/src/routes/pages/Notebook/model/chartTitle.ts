/** What a cell is called: a chart's own `title`, else the cell's `# label:` line, which a `js` body
 *  can't have. */
import { parse } from "../plotForm/parse";
import { cellLabelFromBody } from "../graph/cellDisplayName";

/**
 * The title to show above `code`'s plot, or `null` for none.
 *
 * **An explicit `title` wins.** When `code` parses as C2 §5.3's `plotForm`
 * subset *and* states a `title`, that is the answer — the document said it,
 * in the same object that states the rest of the picture.
 *
 * **Otherwise the `# label:` line still applies**, unchanged: a `math`
 * cell's label names its chart exactly as it did before this field existed
 * (R216), and a `js` cell with custom code outside the grammar keeps
 * whatever that rule gives it. Nothing that had a title loses one.
 *
 * A cell whose code is outside the grammar simply has no `title` to find,
 * so it takes the fallback — `parse` returning `null` is not an error here,
 * it is the ordinary custom-code case.
 *
 * @param code - The cell's body text, exactly as authored inside its fence.
 */
export function chartTitleFor(code: string): string | null {
  const props = parse(code);
  if (props !== null && props.title !== undefined) return props.title;
  return cellLabelFromBody(code);
}
