/**
 * The single Observable Plot option object every `Plot.plot` call merges in, host side and inside the sandbox realm.
 * Type-only import of `@observablehq/plot`'s own `PlotOptions` keeps this module free of runtime dependencies, so it
 * can be imported from both the host bundle and the sandbox's separate Vite entry.
 *
 * Plot exposes the **grid** line colour as a top-level option, but not the implicit axis mark's tick-vector stroke. The
 * tick vector and every text element (tick labels, axis titles) inherit `style.color` via `currentColor`, so with
 * `style.color` at `--fg-dim` the short tick marks are `--fg-dim` too, not `--rule` like the grid. Separating them
 * would need an explicit `Plot.axisX`/`Plot.axisY` mark at every call site.
 *
 * Axis titles are not uppercase or letter-spaced: Plot has no such option on its text marks, and setting either in
 * `style` would cascade to the tick labels too.
 */
import type { PlotOptions } from "@observablehq/plot";

/** A CSS custom property reader (`theme/series.ts`'s `CssVarReader`),
 *  injected so this module needs no DOM to test. */
export type CssVarReader = (name: string) => string;

/** The subset of Plot's own options this theme sets. */
export type PlotThemeOptions = Pick<PlotOptions, "style" | "grid" | "marginLeft">;

/**
 * The tick/label font size, in pixels. Also the basis for {@link MARGIN_LEFT_PX}'s six-tabular-digit estimate below.
 */
const TICK_FONT_SIZE_PX = 11;

/**
 * A tabular-numeral digit's approximate advance width, as a fraction of its font size — a standard monospace-digit rule
 * of thumb, not measured per font.
 */
const TABULAR_DIGIT_WIDTH_EM = 0.6;

/** Padding reserved outside the six digits for the axis's own tick mark and
 *  a small gutter before the plot area, in pixels. */
const MARGIN_LEFT_PADDING_PX = 12;

/**
 * `marginLeft` sized for six tabular digits: `6 × TICK_FONT_SIZE_PX × TABULAR_DIGIT_WIDTH_EM`, plus {@link
 * MARGIN_LEFT_PADDING_PX}, rounded to a whole pixel.
 */
const MARGIN_LEFT_PX = Math.round(6 * TICK_FONT_SIZE_PX * TABULAR_DIGIT_WIDTH_EM) + MARGIN_LEFT_PADDING_PX;

/**
 * The theme's mono font stack, read from `--font-mono` (`tokens.css`) so no font name is hardcoded outside the token
 * sheet.
 */
function monoFontFamily(read: CssVarReader): string {
  return read("--font-mono");
}

/**
 * Builds the theme options object every `Plot.plot` call merges in. `read` is the injected {@link CssVarReader}
 * (`theme/series.ts`'s `documentVars()` at real call sites, host or sandbox). No `marks` field, and no top-level option
 * that would add a frame mark — this theme never draws a frame (plot area is the page background, not a bordered
 * panel).
 */
export function plotTheme(read: CssVarReader): PlotThemeOptions {
  return {
    style: {
      background: read("--bg"),
      color: read("--fg-dim"),
      fontFamily: monoFontFamily(read),
      fontVariantNumeric: "tabular-nums",
      fontSize: `${TICK_FONT_SIZE_PX}px`,
    },
    grid: read("--rule"),
    marginLeft: MARGIN_LEFT_PX,
  };
}
