/**
 * X is a **worksheet-level** setting, `"time"` or `"distance"`, never per chart. The control always shows every mode it
 * names, and a mode that cannot run says why. Persisted in `model/notebookPrefs.ts`'s `idl1.notebook.ui.v1` document.
 *
 * **Distance is present and disabled.** A naive cumulative distance axis is wrong for comparing two laps: line choice
 * makes each lap's arc length differ, so lap 2's "400 m" and lap 3's "400 m" are not the same point on the track.
 * Aligning laps by track position needs a per-venue reference-path projection in `core`.
 */

/** The worksheet's X-axis mode. */
export type XMode = "time" | "distance";

/** Whether `mode` can be selected right now — `true` only for the one entry
 *  in {@link X_MODE_OPTIONS} carrying no `disabledReason`. */
export function isXModeSelectable(mode: XMode): boolean {
  return X_MODE_OPTIONS.find((o) => o.value === mode)?.disabledReason === undefined;
}

/**
 * Resolves a stored X-mode value to one this build can actually run: `"time"` for anything that isn't exactly `"time"`
 * or `"distance"`, and for `"distance"` while it is unselectable (a value written by a newer build, read after a
 * downgrade), so the worksheet's axis always agrees with what {@link X_MODE_OPTIONS} shows as selected.
 *
 * @param stored The persisted value (`NotebookPrefs.x_mode`, or `null` before any document has ever recorded one).
 */
export function resolveXMode(stored: string | null): XMode {
  if (stored !== "time" && stored !== "distance") return "time";
  return isXModeSelectable(stored) ? stored : "time";
}

/** One entry in the worksheet's X-mode picker. */
export interface XModeOption {
  /** The mode this option selects. */
  value: XMode;
  /** Display label. */
  label: string;
  /** The reason, when this mode cannot be selected. `undefined` for a selectable mode. */
  disabledReason?: string;
}

/**
 * Distance's own disabled reason — named once here so the UI control and any test asserting it stay in sync with a
 * single string.
 */
export const DISTANCE_X_MODE_DISABLED_REASON =
  "Needs per-lap track-position alignment (a core feature, not yet built — see ruling R136); a naive cumulative-distance axis would silently misalign laps that took different lines through the same corner.";

/** Every mode the worksheet's X-mode control offers, in display order. */
export const X_MODE_OPTIONS: readonly XModeOption[] = [
  { value: "time", label: "Time" },
  { value: "distance", label: "Distance", disabledReason: DISTANCE_X_MODE_DISABLED_REASON },
];

/**
 * One entry in a **time chart's own** x-axis control, a different setting from the worksheet-level {@link XMode}: C2
 * §5.3 stores the time column each mark binds *in the cell's own code* (`x: "t"` or `x: "tr"`), so it is per cell.
 *
 * `value` is what `MarkProps.xField` carries: `undefined` for session time (the field absent), `"tr"` for lap-relative
 * time, and the literal `"distance"` for the mode that cannot be selected, which has no `MarkProps.xField` spelling at
 * all.
 */
export interface TimeChartXAxisOption {
  value: "t" | "tr" | "distance";
  label: string;
  /** A one-line description of what this axis does, for the control's hint. */
  blurb: string;
  /** The reason, when this mode cannot be selected. `undefined` for a selectable mode. */
  disabledReason?: string;
}

/**
 * Every option a time chart's x-axis control offers, in display order. Distance is **present and disabled**, with
 * {@link DISTANCE_X_MODE_DISABLED_REASON} as its reason.
 */
export const TIME_CHART_X_AXIS_OPTIONS: readonly TimeChartXAxisOption[] = [
  { value: "t", label: "Session time", blurb: "Seconds since the session's first sample." },
  { value: "tr", label: "Lap time", blurb: "Seconds since each selected window began, so laps superimpose." },
  { value: "distance", label: "Distance", blurb: "Distance along the lap.", disabledReason: DISTANCE_X_MODE_DISABLED_REASON },
];
