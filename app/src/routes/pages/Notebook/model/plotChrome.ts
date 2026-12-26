/**
 * What a chart cell's chrome shows, and when. A chart has no header row, so the plot is as big as possible: the status
 * glyph, title and legend are overlays inside the plot's own margins, and Show code is in the plot's right-click menu
 * and on a keyboard shortcut. This module decides all of that; `components/CellFrame.tsx` draws it. The caller passes
 * elapsed milliseconds in.
 */
import type { CellStatus } from "./cellStatus";

/** Which chrome a cell kind gets. */
export type CellChromeMode =
  /** Overlaid inside the output: chart cells, whose output fills the frame. */
  | "overlay"
  /** The status band above the output: every other kind. */
  | "band";

/**
 * `js` cells render a plot that wants every pixel; everything else (`math`, `table`) renders a line or two of text
 * under a status band.
 *
 * Keyed on the cell *kind* rather than on whether a particular `js` cell resolved to a bound `ChartCell` or to the
 * plain-mount `JsCellFrame`: a cell that is a chart when a session is selected and a note when it is not would
 * otherwise grow and lose a header row as the selection changes, moving everything below it on the page.
 *
 * @param kind A `ScannedCell.kind` — `"js"`, `"math"`, `"table"` or `"video"`.
 */
export function cellChromeMode(kind: string): CellChromeMode {
  return kind === "js" ? "overlay" : "band";
}

/** The status overlay's four states. `"none"` draws nothing at all — the
 *  resting state of a settled plot, which is the whole point. */
export type PlotStatusGlyph = "none" | "spinner" | "tick" | "cross";

/** How long a settled plot keeps its green ✓ before it fades out, in milliseconds ("fading out 2 s after a settle"). */
export const SETTLE_FADE_MS = 2000;

/**
 * The glyph to overlay on a plot's top-left corner.
 *
 * An error is shown **persistently**, with its text in the tooltip. A settle is shown briefly and then gets out of the
 * way. The waiting states spin for as long as they last, including `"stale"`, whose spinner sits over the greyed
 * previous result.
 *
 * **`"idle"` and `"blocked"` draw nothing**: a glyph implies the cell was asked to run, and neither of these was. Both
 * say what they are through `model/cellStateLine.ts` instead.
 *
 * @param status The cell's evaluation state (`model/cellStatus.ts`).
 * @param msSinceSettle Milliseconds since this cell last settled, or `null` when it has not settled since it was
 *   mounted — treated as "just now", so a cell that settles before its first frame still flashes its ✓.
 */
export function plotStatusGlyph(status: CellStatus, msSinceSettle: number | null): PlotStatusGlyph {
  if (status === "error") return "cross";
  if (status === "idle" || status === "blocked") return "none";
  if (status !== "done") return "spinner";
  if (msSinceSettle !== null && msSinceSettle >= SETTLE_FADE_MS) return "none";
  return "tick";
}

/** One line of a plot's legend: a series' name and the colour it is drawn in. */
export interface PlotLegendEntry {
  /** Stable React key — the series name, which is unique within a plot. */
  key: string;
  /** What the reader sees: the channel or definition label, with its unit
   *  in parentheses when there is one. */
  label: string;
  /** This series' colour: a CSS custom property name such as
   *  `"--chart-3"` (preferred — it re-themes with everything else), or a
   *  literal CSS colour when that is what the mark was given (`"#e07a3f"`).
   *  See {@link legendColourCss}. */
  colour: string;
}

/** The CSS for a {@link PlotLegendEntry.colour}: `var(--x)` for a token
 *  name, the colour itself otherwise. */
export function legendColourCss(colour: string): string {
  return colour.startsWith("--") ? `var(${colour})` : colour;
}

/** The token Plot draws an unstroked mark in: `currentColor`, which the
 *  notebook's plot theme sets to `--fg-dim` (`theme/plotTheme.ts`). */
export const DEFAULT_MARK_COLOUR = "--fg-dim";

/**
 * The colour a form mark is actually drawn in, for its legend swatch: its own `stroke` (a `var(--token)` becomes the
 * token name, any other colour is passed through), or {@link DEFAULT_MARK_COLOUR} when it has none. Never guessed from
 * the mark's position: a legend that names a colour the line isn't drawn in is worse than no legend.
 */
export function markColour(stroke: string | undefined | null): string {
  if (stroke === undefined || stroke === null || stroke.trim() === "") return DEFAULT_MARK_COLOUR;
  const token = /^var\(\s*(--[\w-]+)\s*\)$/.exec(stroke.trim());
  return token !== null ? token[1] : stroke.trim();
}

/** How many `--chart-N` tokens `tokens.css` defines. Series past the eighth
 *  wrap round rather than falling off the palette. */
export const CHART_COLOUR_COUNT = 8;

/** One series as its caller knows it, before this module names it. */
export interface PlotSeries {
  /** The channel id or definition name. */
  name: string;
  /**
   * The display label, when the binding resolved one; `name` is used otherwise (a raw id may reach a label, a raw
   * *32-char* id may not — a channel id is a readable name, not a hash).
   */
  label?: string | null;
  /** `CellDefResult.unit`, when the definition carries one. */
  unit?: string | null;
  /**
   * This series' own `--chart-N` token, when the caller already knows it — a lap-progression cell draws one series per
   * **selected window**, in the colour the selection chips and the plot itself use. Absent for a per-channel legend,
   * whose colours are assigned by mark order below.
   */
  colour?: string | null;
}

/**
 * The legend for a plot of `series`.
 *
 * **Empty for a single-series plot**: one line in one colour needs no key, and the axis label already names it. With
 * two or more every series is listed, including the first.
 *
 * Colours are assigned by position in `--chart-N` order, matching the selection swatches and the report's own palette.
 *
 * @param series The plot's series, in the order their marks are drawn. A series may carry its own `colour`; one that
 *   does not is assigned the `--chart-N` token its position names.
 */
export function plotLegendEntries(series: readonly PlotSeries[]): PlotLegendEntry[] {
  if (series.length < 2) return [];
  return series.map((one, index) => {
    const name = one.label !== undefined && one.label !== null && one.label !== "" ? one.label : one.name;
    const unit = one.unit !== undefined && one.unit !== null && one.unit !== "" ? ` (${one.unit})` : "";
    const colour = one.colour !== undefined && one.colour !== null && one.colour !== "" ? one.colour : `--chart-${(index % CHART_COLOUR_COUNT) + 1}`;
    return { key: one.name, label: `${name}${unit}`, colour };
  });
}

/*
 * A plot's title: the cell's `# label:` line (C2 §2.4), read through `graph/cellDisplayName.ts`'s `cellLabelFromBody`,
 * the single definition of C2's label rule. A cell with no label line shows no title row.
 */

/** The keyboard-event fields {@link isShowCodeShortcut} reads — a plain
 *  object so the test needs no `KeyboardEvent` constructor. */
export interface ShortcutEvent {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/**
 * Whether `event` is the show/hide-code shortcut ("Show code moves to the right-click context menu ... and to a
 * keyboard shortcut").
 *
 * `Alt`+`C`, chosen for what it does *not* collide with: the shell already owns `Ctrl/⌘-K` (palette) and
 * `Ctrl/⌘-Shift-L` (layout presets), the editor owns the `Ctrl/⌘` letter space generally, and `Alt` alone reaches no
 * CodeMirror binding. Case-insensitive, because `Alt` plus a letter reports differently across keyboard layouts.
 */
export function isShowCodeShortcut(event: ShortcutEvent): boolean {
  return event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === "c";
}
