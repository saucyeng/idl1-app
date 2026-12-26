import { resolveLayout } from "../../../../shell/layout";

export type EditorPlacement = "panes" | "inline" | "sheet";

/** Where a cell's editor goes: beside the output, under the selected cell, or in a sheet. */
export function editorPlacement(widthPx: number): EditorPlacement {
  const layout = resolveLayout(widthPx);
  if (layout === "wide") return "panes";
  if (layout === "medium") return "inline";
  return "sheet";
}
