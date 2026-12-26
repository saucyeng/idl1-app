/**
 * The paper view's palette, chosen by the user's own paper theme: `"app"` follows the app's live tokens, `"light"` and
 * `"dark"` force one regardless of what the app is set to. It has its own toggle because a notebook read on a phone in
 * daylight is a different problem from one read indoors.
 *
 * Never `buildPrintPalette`: print's palette is frozen for the printed page, and its grid, axis text and white page
 * belong to it. The series hues on a white ground are shared, from `seriesOnWhite.ts`, so a printed chart and the same
 * chart on light paper agree about which lap is which. The light *furniture* below is paper's own.
 *
 * DOM-free: the `CssVarReader` is injected, so every branch below is testable with no browser.
 */
import type { PaperTheme, ThemeChoice } from "../../../../../state/theme";
import type { CssVarReader } from "../../theme/series";
import type { PlotThemeOptions } from "../../theme/plotTheme";
import type { PrintPalette } from "./printPalette";
import { buildScreenPalette } from "./screenPalette";
import { SERIES_ON_WHITE, WHITE_CONTRAST_TARGET } from "./seriesOnWhite";

/** The two schemes paper can actually be drawn in — what {@link PaperTheme}
 *  resolves to once `"app"` has been followed. */
export type PaperScheme = "light" | "dark";

/** The contrast ratio {@link PAPER_LIGHT_SERIES_COLOURS} clears against white — `seriesOnWhite.ts`'s own target. */
export const PAPER_LIGHT_CONTRAST_TARGET = WHITE_CONTRAST_TARGET;

/**
 * The eight colours light paper draws series in, in `--chart-1`…`--chart-8` slot order: `seriesOnWhite.ts`'s shared
 * values, the same eight the printed report uses.
 */
export const PAPER_LIGHT_SERIES_COLOURS: readonly string[] = SERIES_ON_WHITE;

/** Matches a `--chart-N` token — the only colour shape this codebase emits for a window. */
const CHART_TOKEN_RE = /^--chart-([1-8])$/;

/** An unresolvable token's colour: the surrounding text colour, so one bad
 *  token degrades a swatch rather than aborting the page. */
const FALLBACK_COLOUR = "currentColor";

/** Tick/axis-label font size, in pixels — `plotTheme.ts`'s own value, so a
 *  light-paper chart's type scale matches the app's even though its
 *  colours do not. */
const TICK_FONT_SIZE_PX = 11;

/** Left margin sized for six tabular digits, mirroring `plotTheme.ts`'s
 *  estimate at the same font size. */
const MARGIN_LEFT_PX = Math.round(6 * TICK_FONT_SIZE_PX * 0.6) + 12;

/** Axis text and rules on light paper — near-black, so a hairline grid at
 *  this colour does not read heavier than the body text beside it. */
const PAPER_LIGHT_AXIS_COLOUR = "#1a1a1a";

/** A grid line light enough to read through, dark enough to see on white. */
const PAPER_LIGHT_GRID_COLOUR = "#b3b3b3";

/** Light paper's mono stack, matching what `styles/paper.css` sets on the
 *  light scope. Hardcoded rather than read from `--font-mono`: a forced
 *  scheme reads no live token, or it would not be forced. */
const PAPER_LIGHT_FONT_FAMILY = '"IBM Plex Mono", monospace';

/** The plot theme light paper draws charts with. */
const PAPER_LIGHT_PLOT_THEME: PlotThemeOptions = {
  style: {
    background: "white",
    color: PAPER_LIGHT_AXIS_COLOUR,
    fontFamily: PAPER_LIGHT_FONT_FAMILY,
    fontVariantNumeric: "tabular-nums",
    fontSize: `${TICK_FONT_SIZE_PX}px`,
  },
  grid: PAPER_LIGHT_GRID_COLOUR,
  marginLeft: MARGIN_LEFT_PX,
};

/**
 * Which scheme paper is actually drawn in, from the two stored choices.
 *
 * `"light"` and `"dark"` force, ignoring `appTheme` entirely. `"app"` follows, and following lands on dark either way
 * today: `"system"` degrades to dark, because `tokens.css` authors no light theme (asserted by
 * `styles/tokenSheet.test.ts`). `appTheme` is a parameter so the `"app"` branch can return `"light"` once light tokens
 * exist, with no stored choice rewritten.
 *
 * @param appTheme - The app's own theme choice (`Settings/prefs.ts`'s `ui.theme`).
 * @param paperTheme - The user's stored paper theme (`ui.paper_theme`).
 */
export function effectivePaperTheme(appTheme: ThemeChoice, paperTheme: PaperTheme): PaperScheme {
  if (paperTheme === "light") return "light";
  if (paperTheme === "dark") return "dark";
  return appThemeScheme(appTheme);
}

/** What the app itself currently resolves to. Always `"dark"` today; the
 *  one place that fact lives, so light tokens landing is a change here and
 *  nowhere else. */
function appThemeScheme(_appTheme: ThemeChoice): PaperScheme {
  return "dark";
}

/**
 * The palette paper draws with in `scheme`.
 *
 * `"light"` gets this module's own fixed values, read from no token at all
 * — a forced scheme that read the app's tokens would not be forced.
 * `"dark"` reads the app's live tokens through `buildScreenPalette`, since
 * the app's own palette *is* the dark one, and reading it live means a
 * retuned `--chart-N` reaches paper with no second edit here.
 *
 * @param scheme - {@link effectivePaperTheme}'s result.
 * @param read - Resolves a CSS custom property (`documentVars()` in the app).
 */
export function buildPaperPalette(scheme: PaperScheme, read: CssVarReader): PrintPalette {
  if (scheme === "dark") return buildScreenPalette(read);

  return {
    theme: PAPER_LIGHT_PLOT_THEME,
    seriesColours: PAPER_LIGHT_SERIES_COLOURS,
    resolve: (token: string) => {
      const match = CHART_TOKEN_RE.exec(token);
      if (match === null) return FALLBACK_COLOUR;
      return PAPER_LIGHT_SERIES_COLOURS[Number(match[1]) - 1];
    },
  };
}
