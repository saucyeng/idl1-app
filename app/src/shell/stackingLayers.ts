/**
 * The window's stacking model: **all chrome in one layer, above one content container, and content never declares a
 * z-index.**
 *
 * Every chrome region carries {@link CHROME_Z_INDEX} and nothing else does. The content region is one container with
 * `isolation: isolate`, which makes it a stacking context, so the sandbox iframe host (`position: fixed`, `zIndex: 0`)
 * and every z-index *inside* a route's own content is scoped to it and can never out-stack a chrome region.
 *
 * **Why `isolation: isolate` and not `contain: paint`.** `contain: paint` would make the container a *containing block
 * for fixed descendants*: the host's `inset: 0` would mean the content box rather than the viewport, and every chart
 * iframe — positioned from a viewport-relative `getBoundingClientRect` by `ChartCell.tsx`'s `sendLayout` — would be
 * offset by the activity bar's and title bar's size. Clipping is not needed: chrome and content tile the window, so
 * anything the host paints outside the content box is under a chrome region.
 *
 * {@link SHELL_ROOT_SCROLLS} and {@link SHELL_REGION_SCROLLS} state that the window is a frame rather than a page: the
 * content container is the only region that scrolls.
 */

/** One region of the window, in the stacking model. */
export type ShellRegionId =
  /** Title bar: app glyph, menu bar, drag region, window controls. */
  | "titleBar"
  /** The 48 px activity strip (and, narrow, the bottom tab bar). */
  | "activityBar"
  /** The sidebar frame: its header, its resize separator, its panel. */
  | "sidebar"
  /** The window-wide editor toolbar row (the Notebook toolbar portals in). */
  | "toolbarRow"
  /** The timeline / windowing strip under the toolbar. */
  | "timelineStrip"
  /** The status bar. */
  | "statusBar"
  /** The one content container: `RouteHost` and everything a route draws,
   *  including the sandbox iframe host. */
  | "content";

/** What a region is: part of the chrome layer, or the content it frames. */
export type ShellLayer = "chrome" | "content";

/** The z-index every chrome region carries, and the only stated z-index in
 *  the shell's own layout. `1` rather than a large number: the chrome layer
 *  competes with nothing but the content container at `auto`, and a number
 *  chosen to "win" is how a stack of ad hoc z-indexes starts. */
export const CHROME_Z_INDEX = 1;

/** Which layer each region belongs to. One table, so "is this chrome?" has
 *  exactly one answer and adding a region to the shell is a decision made
 *  here rather than in a class name. */
export const SHELL_REGION_LAYERS: Readonly<Record<ShellRegionId, ShellLayer>> = {
  titleBar: "chrome",
  activityBar: "chrome",
  sidebar: "chrome",
  toolbarRow: "chrome",
  timelineStrip: "chrome",
  statusBar: "chrome",
  content: "content",
};

/** Every region id. */
export const SHELL_REGION_IDS = Object.keys(SHELL_REGION_LAYERS) as ShellRegionId[];

/** Whether `region` is part of the chrome layer. */
export function isChrome(region: ShellRegionId): boolean {
  return SHELL_REGION_LAYERS[region] === "chrome";
}

/**
 * The z-index `region` declares: {@link CHROME_Z_INDEX} for chrome, and
 * `null` — meaning "declares none, stacks at `auto`" — for content.
 *
 * `null` is the load-bearing half. A content region that declared any
 * z-index, even a small one, would be back in the competition this model
 * exists to end.
 */
export function zIndexFor(region: ShellRegionId): number | null {
  return isChrome(region) ? CHROME_Z_INDEX : null;
}

/** The regions in the chrome layer. */
export function chromeRegions(): ShellRegionId[] {
  return SHELL_REGION_IDS.filter(isChrome);
}

/** The regions that are content. There is exactly one, by design: "ONE
 *  content scroll container" is what makes a single chrome z-index
 *  sufficient. */
export function contentRegions(): ShellRegionId[] {
  return SHELL_REGION_IDS.filter((region) => !isChrome(region));
}

/**
 * Whether the window itself scrolls. It does not; this constant is here to be asserted against. `html`, `body` and
 * `#root` are pinned in `styles/index.css`, the app root in `AppShell.tsx` — left at `height: auto`, or sized with
 * `100vh`/`100vw`, the whole shell would scroll whenever its contents grew past the viewport.
 */
export const SHELL_ROOT_SCROLLS = false;

/**
 * Which regions may scroll. Exactly one does — the content container —
 * and every chrome region holds its place by being a flex item that
 * neither grows nor shrinks.
 *
 * A chrome region that scrolled would be a bar whose contents moved out
 * from under the pointer; the sidebar's own list scrolls *inside* the
 * sidebar frame, which is a container within the region, not the region.
 */
export const SHELL_REGION_SCROLLS: Readonly<Record<ShellRegionId, boolean>> = {
  titleBar: false,
  activityBar: false,
  sidebar: false,
  toolbarRow: false,
  timelineStrip: false,
  statusBar: false,
  content: true,
};

/** The regions that scroll. Exactly one, by {@link SHELL_REGION_SCROLLS}. */
export function scrollingRegions(): ShellRegionId[] {
  return SHELL_REGION_IDS.filter((region) => SHELL_REGION_SCROLLS[region]);
}
