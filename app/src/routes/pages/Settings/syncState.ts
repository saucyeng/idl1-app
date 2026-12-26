import type { IncompleteSession, Progress, SyncResult } from "../../../ipc/sync";

/** A running sync's progress, e.g. "sessions (3/10)". */
export function describeProgress({ phase, done, total }: Progress): string {
  return total === null ? `${phase} (${done})` : `${phase} (${done}/${total})`;
}

/** What a sync did in one sentence, e.g. "12 blobs, 3 workbooks merged, 1
 *  conflict cell to resolve." */
export function describeSyncResult(result: SyncResult): string {
  const parts: string[] = [
    `${result.blobs_transferred} blob${result.blobs_transferred === 1 ? "" : "s"}`,
    `${result.workbooks_merged} workbook${result.workbooks_merged === 1 ? "" : "s"} merged`,
  ];
  if (result.sessions_updated > 0) {
    parts.push(`${result.sessions_updated} session${result.sessions_updated === 1 ? "" : "s"}`);
  }
  if (result.tracks_updated > 0) {
    parts.push(`${result.tracks_updated} track${result.tracks_updated === 1 ? "" : "s"} updated`);
  }
  if (result.profiles_updated > 0) {
    parts.push(`${result.profiles_updated} profile${result.profiles_updated === 1 ? "" : "s"} updated`);
  }
  if (result.bike_log_updated > 0) {
    parts.push(`${result.bike_log_updated} bike log ${result.bike_log_updated === 1 ? "entry" : "entries"} updated`);
  }

  if (result.sessions_decoded > 0) {
    parts.push(`${result.sessions_decoded} decoded here`);
  }

  if (result.conflicts > 0) {
    parts.push(`${result.conflicts} conflict cell${result.conflicts === 1 ? "" : "s"} to resolve`);
  }

  const problem = describeProblem(result);
  const cleanly = result.conflicts === 0 && problem === null ? " cleanly" : "";
  return `${parts.join(", ")}${cleanly}.${problem === null ? "" : ` ${problem}`}`;
}

/** What a sync did not do, or `null` when it did everything. */
export function describeProblem(result: SyncResult): string | null {
  const parts: string[] = [];
  if (result.cancelled) parts.push("Stopped before the end.");
  const incomplete = describeIncomplete(result.sessions_incomplete);
  if (incomplete !== null) parts.push(incomplete);
  if (result.failed_items > 0) {
    parts.push(`${result.failed_items} file${result.failed_items === 1 ? "" : "s"} could not be copied: ${result.last_failure}.`);
  }
  return parts.length === 0 ? null : parts.join(" ");
}

/** What {@link IncompleteSession.missing}'s entries are called on screen. */
const MISSING_LABEL: Record<IncompleteSession["missing"][number], string> = {
  raw_log: "raw log",
  data: "ride data",
  notes: "notes",
};

/** Names the rides a sync did not fully deliver, what each lacks and why,
 *  e.g. "1 ride did not fully arrive: 12/13/2026 (ride data missing: timed
 *  out)." Rides are named by local date, or by the start of their id when
 *  the date is unknown.
 *
 * @param sessions - `SyncResult.sessions_incomplete`.
 * @returns The sentence, or `null` when every ride arrived. */
export function describeIncomplete(sessions: readonly IncompleteSession[]): string | null {
  if (sessions.length === 0) return null;
  const rides = sessions.map((s) => {
    const name = s.start_utc_ms === null ? s.session_id.slice(0, 8) : new Date(s.start_utc_ms).toLocaleDateString();
    return `${name} (${s.missing.map((m) => MISSING_LABEL[m]).join(", ")} missing: ${s.reason})`;
  });
  return `${sessions.length} ride${sessions.length === 1 ? "" : "s"} did not fully arrive: ${rides.join("; ")}.`;
}
