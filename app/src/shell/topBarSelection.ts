import type { Selection } from "../state/AppState";
import { describeWindow, windowKey, type SelectionWindow } from "../state/selection";

/**
 * Past this many selected windows, the bar collapses to one "n windows" chip instead of n individually dismissable
 * chips: four chips fit the medium/wide layouts, and with five or more laps a user is likelier to want "clear the
 * selection" than one chip's close.
 */
export const CHIP_COLLAPSE_THRESHOLD = 4;

/** One top-bar selection chip — a display projection of one
 *  `AppState.selection` entry, keyed by its position so a dismiss click can
 *  find its way back to `state/selection.ts`'s array. */
export interface SelectionChip {
  /**
   * React key: `windowKey` is not unique alone (the same session/lap may be selected twice, in two colours), so this
   * combines it with the entry's array index, the same convention `windowKey`'s own doc comment calls for.
   */
  key: string;
  label: string;
  /** The window's `colour` token (`--chart-1…8`) — the chip's own accent,
   *  never a hex literal. */
  colour: string;
  /** This window's position in `AppState.selection` — what a dismiss click
   *  passes to {@link removeWindowAt}. */
  index: number;
}

/**
 * Projects `selection` into the top bar's chips, in selection order (order is meaningful — it is the same order every
 * other consumer reads `AppState.selection` in). `sessionNameFor` resolves each window's `sessionId` to a display name
 * — **the caller's responsibility**: a raw 32-char session id must never reach a label (`state/selection.ts`'s
 * `describeWindow` takes the same contract), so this module has no path to leak one even if `sessionNameFor` is wired
 * wrong upstream — the worst it can do is pass a bad string through.
 */
export function selectionChips(selection: Selection, sessionNameFor: (sessionId: string) => string): SelectionChip[] {
  return selection.map((w, index) => ({
    key: `${windowKey(w)}::${index}`,
    label: describeWindow(w, sessionNameFor(w.sessionId)),
    colour: w.colour,
    index,
  }));
}

/** Whether {@link TopBar} should render the collapsed "n windows" chip
 *  instead of one chip per window, per {@link CHIP_COLLAPSE_THRESHOLD}. */
export function shouldCollapseChips(count: number): boolean {
  return count > CHIP_COLLAPSE_THRESHOLD;
}

/** The collapsed chip's label. */
export function collapsedChipLabel(count: number): string {
  return `${count} windows`;
}

/**
 * Drops the window at `index` — a chip's dismiss button's whole job. Unlike `nextWindows`'s `"toggle"`, this always
 * removes exactly the clicked chip's own window, never every window sharing its `windowKey` (the same lap can be
 * selected twice, in two colours).
 */
export function removeWindowAt(windows: readonly SelectionWindow[], index: number): SelectionWindow[] {
  return windows.filter((_, i) => i !== index);
}
