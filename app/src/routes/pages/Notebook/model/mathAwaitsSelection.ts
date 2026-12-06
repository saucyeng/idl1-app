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
 * status bar. A cell this function accepts is drawn as idle instead: its
 * reserved slot with the one "No session selected" line, and nothing
 * counted.
 *
 * Pure.
 */
import type { CellOutput } from "../../../../ipc/workbook";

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
 * (`g = 9.81`) is accepted too, and waits whole: one line per cell, never a
 * cell half-drawn around the rows that cannot be.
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
