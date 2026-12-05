import type { CellDefResult } from "../../../../ipc/workbook";
import { formatCellValue } from "./lapTable";

/** The value text of one `math`-cell definition, shared by `MathCell.tsx`'s
 *  row and the report's definition tables so the screen and the report never
 *  disagree. A rank-0 definition (one value on no axis) shows its value,
 *  formatted as a table cell is ([[formatCellValue]]); every other shape
 *  shows its sample count; a failed definition shows its error. */
export function defValueText(def: Pick<CellDefResult, "value" | "error">): string {
  if (def.error !== null) return `${def.error.kind}: ${def.error.message}`;
  if (def.value === null) return "—";
  if (def.value.scalar !== undefined) return formatCellValue(def.value.scalar);
  const plural = def.value.length === 1 ? "" : "s";
  const t = def.value.has_t ? " (t)" : "";
  return `${def.value.length} sample${plural}${t}`;
}
