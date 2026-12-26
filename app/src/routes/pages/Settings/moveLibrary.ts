import type { MoveProgress } from "../../../ipc/app";

/** The confirmation shown before a move runs. Says the three things a user
 *  needs to decide with: that this is a real move rather than a copy (C4
 *  §1 as amended by ruling R197 — the disk may not hold two libraries),
 *  that each file is only removed from the old folder once it has verified
 *  in the new one, and that a failure stops without switching.
 *
 * @param currentPath - The `<data>` root in use right now.
 * @param newRoot - The folder chosen to move to.
 * @returns The confirmation paragraph. Not localized. */
export function describeMove(currentPath: string, newRoot: string): string {
  return (
    `idl1 will move your whole library from "${currentPath}" to "${newRoot}", one file at a time, and then start ` +
    "using the new location. " +
    "Each file is removed from the old folder only after it has arrived and been checked against its own " +
    "checksum, so only one file is ever in both places at once. " +
    "If anything fails to check out, the move stops there, that file stays where it is, and idl1 keeps using " +
    "the current location — run the move again to pick up where it left off."
  );
}

/** Human-readable name for a `move_data_dir` progress phase (C3 §3.10 as
 *  amended by R197: `"move"`, then `"catalog"`). An unrecognised phase
 *  falls through as itself rather than being hidden — a new phase should
 *  look unfamiliar, not invisible.
 *
 * @param phase - The `phase` field of a {@link MoveProgress} tick. */
export function movePhaseLabel(phase: string): string {
  switch (phase) {
    case "move":
      return "Moving and verifying files";
    case "catalog":
      return "Rebuilding the index";
    default:
      return phase;
  }
}

/** One line of progress text for a move in flight, or `null` before the
 *  first tick arrives (there is nothing honest to say yet).
 *
 *  `done`/`total` count files. A `total` of `null` or `0` prints the phase
 *  alone rather than a "0 of 0" or a divide-by-zero percentage — an empty
 *  library is a real case, not an error.
 *
 * @param progress - The most recent tick, or `null`. */
export function describeMoveProgress(progress: MoveProgress | null): string | null {
  if (progress === null) {
    return null;
  }
  const label = movePhaseLabel(progress.phase);
  if (progress.total === null || progress.total === 0) {
    return `${label}…`;
  }
  return `${label}: ${progress.done} of ${progress.total} files`;
}

/** Fraction complete, 0–1, for a progress bar, or `null` when there is no
 *  meaningful fraction (no tick yet, or an unknown/zero total). Clamped, so
 *  a `done` that overshoots `total` cannot render past the end.
 *
 * @param progress - The most recent tick, or `null`. */
export function moveProgressFraction(progress: MoveProgress | null): number | null {
  if (progress === null || progress.total === null || progress.total === 0) {
    return null;
  }
  return Math.min(1, Math.max(0, progress.done / progress.total));
}

/** The result line after a successful move (C3 §3.10 returns `DataDirInfo`;
 *  `restart_required` is true because the running process still holds the
 *  old root, resolved once at startup per C4 §1).
 *
 * @param newRoot - The folder moved to.
 * @param oldPath - The `<data>` root the app is still running against. */
export function describeMoveResult(newRoot: string, oldPath: string): string {
  return (
    `Your library was moved to "${newRoot}" and every file verified, and idl1 will use it after you restart. ` +
    `Nothing of it is left at "${oldPath}"; the empty folders there are yours to remove.`
  );
}
