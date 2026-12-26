import { dispatchRideFlow, rideFlow, sessionKey, transferText } from "../../../shell/rideFlow";
import type { RideFlowState, Transfer } from "../../../shell/rideFlow";

/** The ride form's key for `row`: its session once it is one. */
function draftKey(row: Transfer): string {
  return row.sessionId === null ? row.name : sessionKey(row.sessionId);
}

/** Where a download is, and whether the rider has typed notes for it. */
export function rowStatusText(row: Transfer, flow: RideFlowState, nowMs: number): string {
  const noted = row.status !== "failed" && (flow.drafts[draftKey(row)]?.notes.trim() ?? "") !== "";
  return `${transferText(row, nowMs)}${noted ? " · notes started" : ""}`;
}

/** "New from the logger", at the top of the Data tab: the rides being
 *  downloaded or just downloaded. Notes can be added while one comes in. */
export function NewRidesSection() {
  const flow = rideFlow.use();
  if (flow.rows.length === 0) return null;
  return (
    <section aria-label="New from the logger" className="flex flex-col gap-1.5 border-b border-rule px-3 py-2">
      <span className="text-label-2 tracking-[var(--tracking-label)] text-fg-dim uppercase">New from the logger</span>
      <div className="flex flex-col gap-px border border-rule bg-rule">
        {flow.rows.map((row) => {
          const status = rowStatusText(row, flow, Date.now());
          const live = row.status === "queued" || row.status === "downloading" || row.status === "importing";
          return (
            <div key={row.name} className="flex min-h-14 items-center justify-between gap-2 bg-surface px-3 py-1.5">
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm text-fg">{row.name}</span>
                <span className={`font-mono text-xs ${row.status === "failed" ? "text-brand-accent" : live ? "text-hivis" : "text-fg-dim"}`}>{status}</span>
              </span>
              {row.status !== "failed" && (
                <button
                  type="button"
                  className="min-h-10 shrink-0 border border-good px-3 text-sm font-semibold whitespace-nowrap text-good"
                  onClick={() => dispatchRideFlow({ type: "OPEN", key: draftKey(row), expanded: row.sessionId !== null })}
                >
                  Add notes
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
