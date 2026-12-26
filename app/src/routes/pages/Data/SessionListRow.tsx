import { Badge } from "../../../components/ui/badge";
import { DenseRow } from "../../../components/brand/DenseRow";
import { Checkbox } from "../../../components/ui/checkbox";
import type { PeerStatus } from "../../../ipc/sync";
import { formatLapTimeMs } from "../../../state/format";
import { lapKindMark } from "../../../state/lapKind";
import { PushMenu } from "./PushMenu";
import type { DetailView } from "./sessionDetail";
import type { ClickModifiers, SessionRow } from "./sessionRow";

/** One session in the list, with its laps under it while it is the one open
 *  in the detail pane. A click selects it and opens it; the checkbox only
 *  adds it to the selection or takes it out. */
export function SessionListRow({
  row,
  checked,
  expanded,
  onSelect,
  onToggle,
  laps,
  lapsErrorText,
  selectedLapNumbers,
  onLapSelect,
  pushTargets,
  pushBusy,
  onPush,
  phone,
}: {
  row: SessionRow;
  /** Phone widths: the row is two lines of text, and tapping it opens the
   *  ride, whose laps are there rather than under the row. */
  phone: boolean;
  /** Whether this session's own `{ kind: "session" }` window is currently
   *  selected — drives the checkbox and the gutter bar. */
  checked: boolean;
  /** Whether this row's detail pane is the one open on the right — drives
   *  the inline lap sub-rows. */
  expanded: boolean;
  onSelect: (e: ClickModifiers) => void;
  /** The checkbox was ticked or unticked: toggle this session's window only. */
  onToggle: () => void;
  /** Non-null only when `expanded` and the detail fetch for this session has
   *  resolved with laps. */
  laps: DetailView["laps"] | null;
  lapsErrorText: string | null;
  /** Lap numbers of this session selected as `{ kind: "lap" }` windows. */
  selectedLapNumbers: ReadonlySet<number>;
  /** A lap sub-row was clicked, with the click's modifier keys. */
  onLapSelect: (lapNumber: number, e: ClickModifiers) => void;
  /** Online paired devices a push can go to; empty hides the push icon. */
  pushTargets: readonly PeerStatus[];
  /** True while a push is running. */
  pushBusy: boolean;
  /** Pushes this row's session to the chosen device. */
  onPush: (peerId: string) => void;
}) {
  return (
    <div className="flex flex-col">
      <DenseRow
        selected={checked}
        role="row"
        tabIndex={0}
        aria-selected={checked}
        className="cursor-pointer px-3"
        onClick={(e) => onSelect(e)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          onSelect(e);
        }}
      >
        <Checkbox
          checked={checked}
          onCheckedChange={() => onToggle()}
          onClick={(e) => e.stopPropagation()}
          aria-label={checked ? "Selected" : "Select session"}
          className="shrink-0 data-[state=unchecked]:opacity-50"
        />
        {phone ? (
          <span className="flex min-h-14 min-w-0 flex-1 flex-col justify-center">
            <span className="flex justify-between gap-2 text-base text-fg">
              <span>{row.timeText}</span>
              <span>{row.lapCountText === "1" ? "1 lap" : `${row.lapCountText} laps`}</span>
            </span>
            <span className="flex justify-between gap-2 text-sm text-fg-dim">
              <span className="truncate">{row.bikeText === "" ? "No bike set" : row.bikeText}</span>
              <span>{row.durationText}</span>
            </span>
          </span>
        ) : (
          <>
            <span className="w-16 shrink-0 font-mono text-sm text-fg">{row.timeText}</span>
            <span className="flex-[2] font-mono text-sm text-fg">{row.riderText === "" ? "—" : row.riderText}</span>
            <span className="flex-[2] font-mono text-sm text-fg-dim">{row.bikeText === "" ? "—" : row.bikeText}</span>
            <span className="w-20 shrink-0 font-mono text-sm text-fg-dim">{row.durationText}</span>
            <span className="w-14 shrink-0 font-mono text-sm text-fg-dim">{row.lapCountText}</span>
            <Badge className="shrink-0">.{row.sourceFormat}</Badge>
            <PushMenu targets={pushTargets} busy={pushBusy} variant="icon" onPush={onPush} />
          </>
        )}
      </DenseRow>
      {!phone && expanded && laps !== null && (
        <div className="flex flex-col bg-surface-2 pl-9">
          {lapsErrorText !== null ? (
            <p role="alert" className="px-3 py-1.5 font-mono text-xs text-brand-accent">
              {lapsErrorText}
            </p>
          ) : laps.length === 0 ? (
            <p className="px-3 py-1.5 font-mono text-xs text-fg-dim">No laps recorded for this session.</p>
          ) : (
            laps.map((lap) => (
              <div
                key={lap.lapNumber}
                role="row"
                tabIndex={0}
                aria-selected={selectedLapNumbers.has(lap.lapNumber)}
                className={`flex cursor-pointer items-center gap-2 border-l-[3px] px-3 py-1 font-mono text-xs hover:text-fg ${selectedLapNumbers.has(lap.lapNumber) ? "border-l-good text-fg" : "border-l-transparent text-fg-dim"}`}
                onClick={(e) => onLapSelect(lap.lapNumber, e)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  onLapSelect(lap.lapNumber, e);
                }}
              >
                <span className="w-10 shrink-0">Lap {lap.lapNumber}</span>
                <span className="w-16 shrink-0">{lap.lapTimeMs === null ? "—" : formatLapTimeMs(lap.lapTimeMs)}</span>
                {lapKindMark(lap.kind) !== null && <Badge className="shrink-0">{lapKindMark(lap.kind)}</Badge>}
                {lap.isReference && <Badge className="shrink-0">best</Badge>}
                {lap.ignored && <Badge className="shrink-0">ignored</Badge>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
