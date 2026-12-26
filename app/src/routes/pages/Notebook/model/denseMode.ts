import { asBoolean, savedStore, savedValue } from "../../../../state/savedValue";
import { cellChromeMode, type CellChromeMode } from "./plotChrome";

/** Whether cells stack with no gap, padding or chrome between them. It
 *  changes no chart's data or axes. */
export const denseMode = savedStore(savedValue("idl1.notebook.dense.v1", false, asBoolean));

/** The per-cell spacing a stacking mode uses, in CSS px. */
export interface DenseGeometry {
  /** Vertical gap between two cells. */
  gapPx: number;
  /** The cell's own horizontal padding. */
  paddingXPx: number;
  /** The cell's own vertical padding. */
  paddingYPx: number;
}

export const LOOSE_GEOMETRY: DenseGeometry = { gapPx: 8, paddingXPx: 16, paddingYPx: 12 };

export const DENSE_GEOMETRY: DenseGeometry = { gapPx: 0, paddingXPx: 0, paddingYPx: 0 };

/** The geometry for a stacking mode. */
export const denseGeometry = (dense: boolean): DenseGeometry => (dense ? DENSE_GEOMETRY : LOOSE_GEOMETRY);

/** Which chrome a cell gets. Dense overlays every kind: a band is a row, and
 *  dense has none between outputs. */
export const denseChromeMode = (dense: boolean, kind: string): CellChromeMode => (dense ? "overlay" : cellChromeMode(kind));

/** Whether the cell at `index` hides its top margin so it reads as sharing
 *  the x axis of the chart above it: a chart directly under a chart, in dense. */
export function sharesXAxisAbove(kinds: readonly string[], index: number, dense: boolean): boolean {
  return dense && index > 0 && kinds[index] === "js" && kinds[index - 1] === "js";
}
