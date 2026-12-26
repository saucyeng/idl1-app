/**
 * Row-building for the cursor value card: a small card at the cursor showing each series' Y at that X, one row per
 * series and per overlaid lap. Hover never calls `cursor_readout`; only a pin does, via `model/cursor.ts`.
 *
 * `timeCharts.ts` builds one combined `{t, v, w, windows}` payload per (cell, channel) — every selected window's own
 * decimated samples, concatenated, `w[i]` naming which window sample `i` belongs to — and the caller retains it
 * (`CombinedChannelPayload`), so this module reads rows straight out of host memory with no fetch.
 */
import type { UnitLabel } from "../../../../ipc/workbook";
import { primaryWindowNote } from "./jsCellNote";
import type { CombinedChannelPayload } from "./timeCharts";
import { cursorTimeInWindow } from "./viewportWindows";
import { wireWindowKey } from "./workbookState";

/** One row of the cursor value card. */
export interface CursorCardRow {
  /**
   * Which window this row describes, or `null` when exactly one window is selected (no marker). `jsCellNote.ts`'s
   * `primaryWindowNote` supplies this for *every* row: a multi-row card shows more than one window and every row must
   * say which one.
   */
  windowLabel: string | null;
  /**
   * This window's chart token colour (`--chart-1`…`--chart-8`, never a hex literal) -- `WindowDescriptor.colour`
   * verbatim.
   */
  colour: string;
  /** This chart's own plotted series label (`ChartCell`'s existing `channelLabel` prop). */
  seriesLabel: string;
  /**
   * This channel's unit, three-state: "genuinely dimensionless" and "C1 gave us nothing" are different, and a card must
   * never present the second as the first. `model/unitLabel.ts`'s `rawUnitToLabel` turns `ChannelSummary.unit` (C1
   * §4.1's raw string) into this.
   */
  unit: UnitLabel;
  /** The nearest sample's value at the cursor within this window's own
   *  contiguous run of `payload`, or `null` -- no nearby sample (a gap, or
   *  the cursor sits past the window's own end and no row is built at all,
   *  see {@link cursorCardRows}'s own doc comment). */
  value: number | null;
}

/**
 * The nearest sample's value in `payload` for window index `windowIndex`, at `tSec` (seconds since that window's own
 * session start, matching `WindowSeries.t`'s own units). A linear nearest-neighbour scan restricted to that window's
 * own contiguous run (`combineChannelWindows` concatenates windows in order, with break rows between them), so cost is
 * proportional to one window's own point budget, never the whole payload. `null` when `payload` has no samples at all
 * for `windowIndex`.
 */
function nearestValue(payload: Pick<CombinedChannelPayload, "length" | "t" | "v" | "w">, windowIndex: number, tSec: number): number | null {
  let best: number | null = null;
  let bestDistance = Infinity;
  for (let i = 0; i < payload.length; i++) {
    if (payload.w[i] !== windowIndex) continue;
    const distance = Math.abs(payload.t[i] - tSec);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = payload.v[i];
    }
  }
  return best;
}

/**
 * Builds one cursor-card row per window in `payload.windows`, at `offsetUs` (an elapsed µs offset since the primary
 * window's own start, `cursorBus.ts`'s frame). A window is **skipped entirely** once `offsetUs` runs past that window's
 * own recorded end (`cursorTimeInWindow`): no row at all for that lap past where it stopped, never one holding a stale
 * value. A row *is* built with `value: null` when the cursor sits within the window's own span but no nearby sample
 * exists there (a real gap in the data).
 *
 * @param offsetUs `cursorBus.ts`'s current `CursorState.tUs`.
 * @param payload This chart's own retained combined payload.
 * @param seriesLabel This chart's own plotted series label.
 * @param unit This channel's own three-state unit -- `model/unitLabel.ts`'s `rawUnitToLabel` for a raw C1 channel.
 * @param totalWindowCount The total number of selected windows (`AppState.selection.length`); at 1 no row carries a
 *   window marker.
 * @param selectedWindowKeys `AppState.selection`'s own windows, as `model/workbookState.ts`'s `wireWindowKey` strings.
 *   `payload` is a *retained* map keyed by (cell, channel), so a window unchecked in the Data tab can still be in it
 *   until the next successful bind; every window in `payload.windows` is checked against the *current* selection here
 *   so its row never shows. `undefined` keeps every window.
 */
export function cursorCardRows(
  offsetUs: number,
  payload: Pick<CombinedChannelPayload, "length" | "t" | "v" | "w" | "windows" | "spans">,
  seriesLabel: string,
  unit: UnitLabel,
  totalWindowCount: number,
  selectedWindowKeys?: ReadonlySet<string>
): CursorCardRow[] {
  const rows: CursorCardRow[] = [];
  payload.windows.forEach((descriptor, windowIndex) => {
    if (selectedWindowKeys !== undefined && !selectedWindowKeys.has(wireWindowKey({ session_id: descriptor.sessionId, span: descriptor.span, colour: descriptor.colour }))) {
      return;
    }
    const span = payload.spans[windowIndex];
    if (span === undefined) return;
    const tUs = cursorTimeInWindow(offsetUs, span);
    if (tUs === null) return;
    rows.push({
      windowLabel: primaryWindowNote(totalWindowCount, descriptor.label),
      colour: descriptor.colour,
      seriesLabel,
      unit,
      value: nearestValue(payload, windowIndex, tUs / 1_000_000),
    });
  });
  return rows;
}
