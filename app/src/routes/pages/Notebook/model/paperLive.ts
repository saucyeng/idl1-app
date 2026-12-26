/** What a phone's report shows while the workbook is evaluated again: the last complete one, until
 *  a new one is complete. Otherwise laps would vanish and come back on every edit. */

/** What the caller should do with paper this render.
 *
 *  - `rebuild` — every selected window has a current result; build a fresh
 *    document from it and show that.
 *  - `keep-last` — evaluation is in flight and a previously built document
 *    is still held; keep showing it rather than blanking or half-filling
 *    the page.
 *  - `empty` — there is nothing to show and nothing to keep: no workbook
 *    open, or the first evaluation of this workbook has not finished yet.
 */
export type PaperLiveDecision = "rebuild" | "keep-last" | "empty";

/** Everything {@link paperLiveDecision} reads, gathered by the caller. */
export interface PaperLiveInput {
  /** Whether a workbook is open with its markdown loaded — false while a
   *  notebook is opening, or with none selected. */
  readonly workbookReady: boolean;
  /** How many windows are selected. Zero is a legitimate state (decision
   *  48: "nothing selected" evaluates to an empty result), not an error. */
  readonly windowCount: number;
  /** How many of those windows have a result — `ok` or `error` — at the
   *  current evaluation generation. A window whose stored result predates
   *  the document's latest edit (`workbookState.ts`'s `isWindowStale`) is
   *  **not** counted: showing it would be showing a number for code that
   *  has since changed. */
  readonly settledWindowCount: number;
  /** Whether the caller is holding a paper document built by an earlier
   *  `rebuild`. */
  readonly hasLastDocument: boolean;
}

/**
 * Decides what paper shows this render.
 *
 * With no workbook there is nothing to show and nothing to keep, whatever
 * was on screen before — a closed workbook's laps must not linger.
 * Otherwise a complete, current evaluation rebuilds; an incomplete one
 * keeps the last good document, or shows nothing if this is the first
 * evaluation and there is no last good document yet.
 *
 * Zero selected windows counts as complete (`0 === 0`): that is a real,
 * settled state — the document that comes out has no window sections, and
 * showing it is correct, not a blank caused by waiting.
 *
 * @param input - This render's counts.
 */
export function paperLiveDecision(input: PaperLiveInput): PaperLiveDecision {
  if (!input.workbookReady) return "empty";
  if (input.settledWindowCount >= input.windowCount) return "rebuild";
  return input.hasLastDocument ? "keep-last" : "empty";
}
