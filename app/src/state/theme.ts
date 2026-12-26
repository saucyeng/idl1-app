/** The app's theme: dark, or whatever the system uses. */
export type ThemeChoice = "dark" | "system";

/** The notebook paper's own theme; `"app"` follows the app's. Paper is read
 *  in daylight, where the app's dark palette can be unreadable. */
export type PaperTheme = "app" | "light" | "dark";

/** How the notebook shows its output: `paper` reads like a page, `studio` is
 *  dense. */
export type OutputRegister = "paper" | "studio";

/** Window width in pixels from which an unchosen register is `studio`. */
const WIDE_REGISTER_BREAKPOINT_PX = 1200;

/** The document's `data-theme` for `choice`, or `null` for none. There are no
 *  light colours yet, so a light system only leaves the attribute off. */
export function themeAttribute(choice: ThemeChoice, prefersLight: boolean): string | null {
  return choice === "system" && prefersLight ? null : "dark";
}

/** The register to use in a window `widthPx` pixels wide: the stored choice,
 *  else `studio` when there is room for it. */
export function resolveRegister(stored: OutputRegister | null, widthPx: number): OutputRegister {
  return stored ?? (widthPx >= WIDE_REGISTER_BREAKPOINT_PX ? "studio" : "paper");
}
