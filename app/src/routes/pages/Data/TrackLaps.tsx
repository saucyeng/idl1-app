import { useEffect, useMemo, useState } from "react";

import { SectionHead } from "../../../components/brand/SectionHead";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { listTrackLaps, type TrackLap } from "../../../ipc/catalog";
import { runCommand } from "../../../shell/commandRegistry";
import { MENU_COMMAND_IDS } from "../../../shell/menuModel";
import { useAppState } from "../../../state/AppState";
import { useCatalogRevision } from "../../../state/catalogRevision";
import { formatLapTimeMs, plural } from "../../../state/format";
import { lapKindMark } from "../../../state/lapKind";
import { describeLibraryError } from "../../../state/libraryErrors";
import type { Fetched } from "./useCatalogList";
import { compareWindows, trackLapRows, type LapOrder, type TrackLapRow } from "./trackLaps";

const NO_LAPS: TrackLap[] = [];

/** Every lap on a track across rides, to pick from and compare in the
 *  workbook. `onLeave` runs as the workbook opens. */
export function TrackLaps({ trackId, onLeave }: { trackId: string; onLeave: () => void }) {
  const [state, setState] = useState<Fetched<TrackLap[]>>({ status: "loading" });
  const [order, setOrder] = useState<LapOrder>("fastest");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [, dispatch] = useAppState();
  const catalogRevision = useCatalogRevision();

  useEffect(() => setPicked(new Set()), [trackId]);
  useEffect(() => {
    let stale = false;
    listTrackLaps(trackId)
      .then((value) => !stale && setState({ status: "ready", value }))
      .catch((thrown: unknown) => !stale && setState({ status: "error", text: describeLibraryError(thrown) }));
    return () => {
      stale = true;
    };
  }, [trackId, catalogRevision]);

  const laps = state.status === "ready" ? state.value : NO_LAPS;
  const rows = useMemo(() => trackLapRows(laps, order), [laps, order]);

  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    setPicked(next);
  };
  const compare = () => {
    dispatch({ type: "SET_WINDOWS", windows: compareWindows(rows, picked) });
    onLeave();
    runCommand(MENU_COMMAND_IDS.goNotebook);
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <SectionHead>Laps</SectionHead>
        {rows.length > 1 && (
          <Button type="button" className="h-9 max-[599px]:h-11" onClick={() => setOrder(order === "fastest" ? "newest" : "fastest")}>
            {order === "fastest" ? "Fastest first" : "Newest first"}
          </Button>
        )}
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-brand-accent">
          {state.text}
        </p>
      )}
      {state.status === "ready" && rows.length === 0 && <p className="text-sm text-fg-dim">No laps on this track yet.</p>}
      <ul className="flex flex-col">
        {rows.map((row) => (
          <LapRow key={row.key} row={row} picked={picked.has(row.key)} onToggle={() => toggle(row.key)} />
        ))}
      </ul>
      {rows.length > 0 && (
        <Button type="button" emphasis="good" filled className="sticky bottom-0 h-12 text-base" disabled={picked.size === 0} onClick={compare}>
          {picked.size === 0 ? "Tick laps to compare" : picked.size === 1 ? "Open 1 lap in the workbook" : `Compare ${plural(picked.size, "lap")}`}
        </Button>
      )}
    </section>
  );
}

function LapRow({ row: { lap, gapMs }, picked, onToggle }: { row: TrackLapRow; picked: boolean; onToggle: () => void }) {
  const date = lap.timestamp_utc_ms === 0 ? "No date" : new Date(lap.timestamp_utc_ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const mark = lap.ignored ? "Ignored" : lapKindMark(lap.kind);
  return (
    <li>
      <label className="flex min-h-12 cursor-pointer items-center gap-3 border-b border-rule py-1 hover:bg-control">
        <Checkbox checked={picked} onCheckedChange={onToggle} aria-label={`Lap ${lap.lap_number}, ${date}`} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex justify-between gap-2 text-base text-fg tabular-nums">
            <span>{formatLapTimeMs(lap.lap_time_ms)}</span>
            <span className={gapMs === 0 ? "text-good" : "text-fg-dim"}>{gapMs === null ? mark : gapMs === 0 ? "Best" : `+${(gapMs / 1000).toFixed(3)} s`}</span>
          </span>
          <span className="flex justify-between gap-2 text-sm text-fg-dim">
            <span className="truncate">
              {date}, lap {lap.lap_number}
            </span>
            <span className="truncate">{lap.bike}</span>
          </span>
        </span>
      </label>
    </li>
  );
}
