import type { TrackLap } from "../../../ipc/catalog";
import { countsForFastest } from "../../../state/lapKind";
import { assignColour, type SelectionWindow } from "../../../state/selection";

export type LapOrder = "fastest" | "newest";

/** One lap in a track's list. */
export interface TrackLapRow {
  /** Unique within the track. */
  key: string;
  lap: TrackLap;
  /** Behind the track's fastest lap, ms; null for a lap that can't be the
   *  fastest. */
  gapMs: number | null;
}

/** `laps`, given newest first, in `order`. An out, in, long or ignored lap
 *  comes after the others when the fastest come first. */
export function trackLapRows(laps: readonly TrackLap[], order: LapOrder): TrackLapRow[] {
  const counts = (lap: TrackLap) => countsForFastest(lap.kind, lap.ignored);
  const best = Math.min(...laps.filter(counts).map((lap) => lap.lap_time_ms));
  const rows = laps.map((lap) => ({ key: `${lap.session_id} ${lap.lap_number}`, lap, gapMs: counts(lap) ? lap.lap_time_ms - best : null }));
  if (order === "newest") return rows;
  return rows.sort((a, b) => Number(a.gapMs === null) - Number(b.gapMs === null) || a.lap.lap_time_ms - b.lap.lap_time_ms);
}

/** The picked laps as the notebook's selection, each with its own colour. */
export function compareWindows(rows: readonly TrackLapRow[], picked: ReadonlySet<string>): SelectionWindow[] {
  return rows
    .filter((row) => picked.has(row.key))
    .reduce<SelectionWindow[]>(
      (windows, { lap }) => [...windows, { sessionId: lap.session_id, span: { kind: "lap", lapNumber: lap.lap_number }, colour: assignColour(windows) }],
      [],
    );
}
