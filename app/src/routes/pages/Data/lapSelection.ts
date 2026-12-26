import { assignColour, nextWindows, type SelectionModifier, type SelectionWindow } from "../../../state/selection";

/**
 * Computes the next `AppState.selection` when a lap row (`DetailPane`'s `LapTable`) is clicked, minting a `{ kind:
 * "lap" }` window for `sessionId`/`lapNumber` and delegating the combination logic to `state/selection.ts`'s
 * `nextWindows` — the same function `sessionRow.ts`'s `sessionRowClicked` uses, so a session and one of its laps
 * combine in one selection.
 */
export function lapRowClicked(
  current: readonly SelectionWindow[],
  sessionId: string,
  lapNumber: number,
  modifier: SelectionModifier,
): SelectionWindow[] {
  // See `sessionRow.ts`'s `sessionRowClicked` for why "replace" colours
  // against `[]` rather than `current`.
  const colourBase = modifier === "replace" ? [] : current;
  const clicked: SelectionWindow = { sessionId, span: { kind: "lap", lapNumber }, colour: assignColour(colourBase) };
  return nextWindows(current, clicked, modifier);
}

/**
 * The lap numbers of `sessionId` that `selection` holds as `{ kind: "lap" }`
 * windows: which lap rows to draw as selected, in the results list's inline
 * lap sub-rows and `DetailPane`'s `LapTable` alike.
 */
export function selectedLapNumbersOf(selection: readonly SelectionWindow[], sessionId: string): Set<number> {
  const out = new Set<number>();
  for (const w of selection) {
    if (w.sessionId === sessionId && w.span.kind === "lap") out.add(w.span.lapNumber);
  }
  return out;
}
