import { fileNameOf } from "../state/filePaths";
import type { ImportQueueState } from "../state/ImportQueue";
import type { JobStatus } from "../ipc/library_jobs";

/** How long a chip says that its work is done, ms: long enough to be seen by a
 *  user who was on another tab. */
export const DONE_CHIP_LINGER_MS = 60_000;

/** What the shell's import chip shows, or `null` for "show no chip"
 *  (nothing has been imported, or the done chip has lingered its minute).
 *  A pure projection of the queue — the chip component adds the pixels and
 *  the click, nothing else (CLAUDE.md §2). */
export interface ImportChip {
  /** The whole chip text, e.g. `"Importing 12 / 193 · ride-03.idl0"` or
   *  `"Import done · 190 ok, 3 failed"`. */
  text: string;
  /** The *current file's* own progress, `0`–`1`, or `null` when the running
   *  item has not reported a total yet (C3 §1 allows an unknown total; a
   *  fake fraction is worse than none). Always `null` once drained. */
  fraction: number | null;
  /** `"running"` while the queue is working, `"done"` when it drained with
   *  every item successful, `"failed"` when it drained with at least one
   *  failure — the chip's colour, not its text. */
  tone: "running" | "done" | "failed";
}

/** The chip for `state`, `msSinceDrain` milliseconds after the queue last
 *  drained (`null` when it has never drained, or has been refilled since).
 *
 *  Counting: the "12" of "Importing 12 / 193" is the file being worked on —
 *  the number of finished items plus one — not the number finished, so the
 *  chip reads the way a person counts a stack of files. Progress inside the
 *  chip is the running file's own fraction, per R201 item 3; the panel's
 *  own bar (`overallPercent`) remains the whole-queue view. */
export function importChip(state: ImportQueueState, msSinceDrain: number | null): ImportChip | null {
  if (state.items.length === 0) return null;

  const running = state.items.find((item) => item.status === "running") ?? null;
  const terminal = state.items.filter((item) => item.status === "done" || item.status === "failed");

  if (running !== null || terminal.length < state.items.length) {
    const position = Math.min(terminal.length + 1, state.items.length);
    const name = running === null ? "waiting" : fileNameOf(running.path);
    return {
      text: `Importing ${position} / ${state.items.length} · ${name}`,
      fraction: fractionOf(running),
      tone: "running",
    };
  }

  // Drained: every item is terminal.
  if (msSinceDrain === null || msSinceDrain >= DONE_CHIP_LINGER_MS) return null;

  const failed = terminal.filter((item) => item.status === "failed").length;
  const ok = terminal.length - failed;
  const counts = failed > 0 ? `${ok} ok, ${failed} failed` : `${ok} ok`;
  return { text: `Import done · ${counts}`, fraction: null, tone: failed > 0 ? "failed" : "done" };
}

/** What the chip of one background job says. */
export interface JobWords {
  running: string;
  done: string;
  failed: string;
  /** Says nothing about a run that had nothing to go through, for a job that
   *  starts by itself on every launch. */
  quietWhenEmpty?: boolean;
}

export const INDEX_WORDS: JobWords = { running: "Indexing", done: "Index complete", failed: "Indexing failed", quietWhenEmpty: true };
export const REBUILD_WORDS: JobWords = { running: "Rebuilding catalog", done: "Catalog rebuilt", failed: "Catalog rebuild failed" };

/** The chip for a background job, or `null` for none. `msSinceFinish` is
 *  `null` until a run has been seen to end. A failure stays until the next
 *  run, because nothing else reports it. The count is the item being worked
 *  on, not the number finished. */
export function jobChip(words: JobWords, status: JobStatus<unknown> | null, msSinceFinish: number | null): ImportChip | null {
  if (status === null) return null;
  if (status.last_error !== null) {
    return { text: `${words.failed} · ${status.last_error.message}`, fraction: null, tone: "failed" };
  }
  if (!status.running) {
    if (msSinceFinish === null || msSinceFinish >= DONE_CHIP_LINGER_MS) return null;
    if (words.quietWhenEmpty && status.total === 0) return null;
    return { text: words.done, fraction: null, tone: "done" };
  }
  if (status.total === 0) return null;
  return {
    text: `${words.running} ${Math.min(status.done + 1, status.total)} / ${status.total} · ${status.current_session_id ?? status.phase}`,
    fraction: status.done / status.total,
    tone: "running",
  };
}

/** The running item's own progress as `0`–`1`, or `null` when there is no
 *  running item or its total is unknown. A total of `0` counts as complete
 *  rather than dividing by zero. */
function fractionOf(running: { done: number; total: number | null } | null): number | null {
  if (running === null || running.total === null) return null;
  if (running.total === 0) return 1;
  return running.done / running.total;
}
