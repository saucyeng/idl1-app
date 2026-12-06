/**
 * Whether a `math` cell's result is only "there is no ride to read from" —
 * the case that belongs to the notebook's existing no-session state
 * (`cellStatus`'s `"idle"`, ruling R250; decision 61's "clearing the
 * selection empties everything that depended on it with one honest
 * message").
 *
 * With nothing selected the engine still evaluates the workbook, and every
 * `[Channel]` reference comes back as a per-definition `math_unknown_channel`
 * (C3 §3.4). Shown as-is, every definition row read "not in this session"
 * about a session that does not exist, and the cell counted as done in the
 * status bar. A cell this function accepts is drawn as idle instead, and
 * not counted: its reserved slot with the one "No session selected" line,
 * or, for a cell that also has definitions needing no ride
 * ({@link mathRowsAwaitingSelection}), those definitions with the one line
 * in place of the rest.
 *
 * Pure.
 */
import type { CellDefResult, CellOutput } from "../../../../ipc/workbook";

/** The per-definition error kind a channel reference gets with no session
 *  bound (C3 §2's `MathEvalErrorKind::UnknownChannel`). */
const UNKNOWN_CHANNEL_KIND = "math_unknown_channel";

/**
 * `true` when nothing is selected and this `math` output's only failures
 * are unknown-channel references, of which there is at least one.
 *
 * Any other failure — a structural error on the cell, a definition failing
 * with another kind — keeps the output on screen: that is a real problem
 * with the cell, not the missing ride, and hiding it until a ride is picked
 * would hide something to fix. With a selection this is always `false`: an
 * unknown channel then really is not in that session.
 *
 * A cell mixing a channel reference with a definition that needs no ride
 * (`g = 9.81`) is accepted too: it still waits on a ride, so it is not
 * counted as done. {@link mathRowsAwaitingSelection} says what it draws.
 *
 * @param output This cell's `CellOutput`, or `undefined` before one lands.
 * @param hasSelection Whether any window is selected.
 */
export function mathAwaitsSelection(output: CellOutput | undefined, hasSelection: boolean): boolean {
  if (hasSelection || output === undefined || output.kind !== "math") return false;
  if (output.errors.length > 0) return false;

  const failed = output.defs.filter((def) => def.error !== null);
  return failed.length > 0 && failed.every((def) => def.error?.kind === UNKNOWN_CHANNEL_KIND);
}

/** One row a waiting `math` cell draws (see {@link mathRowsAwaitingSelection}). */
export type MathAwaitingRow =
  /** A definition that evaluated with no ride, drawn as it always is.
   *  `index` is its position in `CellOutput.defs`, for a stable key. */
  | { kind: "def"; def: CellDefResult; index: number }
  /** The one "No session selected" line, standing in for every
   *  channel-bound definition of the cell. */
  | { kind: "awaitingSelection" };

/**
 * The rows a waiting cell that mixes ride-free definitions with channel
 * references draws: every definition that evaluated, in document order,
 * and one `awaitingSelection` row at the place of the first channel-bound
 * definition, standing in for all of them — one line per cell, never one
 * per definition.
 *
 * `null` when {@link mathAwaitsSelection} is `false` (the cell draws its
 * output as usual) and when no definition evaluated (every definition is
 * channel-bound: the cell keeps its reserved slot with the frame's idle
 * line, as before).
 *
 * @param output This cell's `CellOutput`, or `undefined` before one lands.
 * @param hasSelection Whether any window is selected.
 */
export function mathRowsAwaitingSelection(output: CellOutput | undefined, hasSelection: boolean): MathAwaitingRow[] | null {
  if (output === undefined || !mathAwaitsSelection(output, hasSelection)) return null;
  if (output.defs.every((def) => def.error !== null)) return null;

  const rows: MathAwaitingRow[] = [];
  let lineShown = false;
  output.defs.forEach((def, index) => {
    if (def.error === null) {
      rows.push({ kind: "def", def, index });
    } else if (!lineShown) {
      rows.push({ kind: "awaitingSelection" });
      lineShown = true;
    }
  });
  return rows;
}
