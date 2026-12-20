import { AxisKind } from "../../../../ipc/hostChannel";
import type { CellDefResult } from "../../../../ipc/workbook";
import { formatRate } from "./unitText";
import { formatCellValue } from "./lapTable";

/** The value text of one `math`-cell definition, shared by `MathCell.tsx`'s
 *  row and the report's definition tables so the screen and the report never
 *  disagree. A rank-0 definition (one value on no axis) shows its value,
 *  formatted as a table cell is ([[formatCellValue]]); every other shape
 *  shows its count on its axis (`samples (t)`, `bins (f)` for a spectrum,
 *  `samples (lap)`); a failed definition shows its error. */
export function defValueText(def: Pick<CellDefResult, "value" | "error">): string {
  if (def.error !== null) return `${def.error.kind}: ${def.error.message}`;
  if (def.value === null) return "—";
  if (def.value.scalar !== undefined) return formatCellValue(def.value.scalar);
  const plural = def.value.length === 1 ? "" : "s";
  switch (def.value.axis_kind) {
    case AxisKind.Frequency:
      return `${def.value.length} bin${plural} (f)`;
    case AxisKind.Lap:
      return `${def.value.length} sample${plural} (lap)`;
    case AxisKind.Time:
      return `${def.value.length} sample${plural} (t)`;
    default:
      return `${def.value.length} sample${plural}`;
  }
}

/** The rate text of one `math`-cell definition, shared like
 *  [[defValueText]]. A spectrum shows none: its `sample_rate_hz` is the
 *  source channel's rate, which says nothing about its bins (2026-12-20). */
export function defRateText(def: Pick<CellDefResult, "value" | "sample_rate_hz">): string | null {
  if (def.value?.axis_kind === AxisKind.Frequency) return null;
  return formatRate(def.sample_rate_hz);
}
