import type { RouteId } from "../routes/types";
import { createStore } from "../state/createStore";

/** Every route stays mounted, so whether a page is on screen takes both: the
 *  window is visible, and the page's route is the active one. */
export function composeVisibility(windowVisible: boolean, routeActive: boolean): boolean {
  return windowVisible && routeActive;
}

const windowVisible = () => typeof document === "undefined" || document.visibilityState === "visible";

/** `activeRoute` is `null` before the shell has mounted. */
const visibility = createStore<{ activeRoute: RouteId | null; windowVisible: boolean }>(
  { activeRoute: null, windowVisible: windowVisible() },
  (a, b) => a.activeRoute === b.activeRoute && a.windowVisible === b.windowVisible,
);

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => visibility.set({ ...visibility.get(), windowVisible: windowVisible() }));
}

/** Called by `RouteHost` when the active route changes. */
export function setActiveRoute(activeRoute: RouteId): void {
  visibility.set({ ...visibility.get(), activeRoute });
}

/** The active route, for code outside React. */
export const getActiveRoute = () => visibility.get().activeRoute;

/** Calls `handler` whenever the active route or the window's visibility
 *  changes, which is at least as often as `_routeId`'s own visibility does. */
export const subscribeRouteVisible = (_routeId: RouteId, handler: () => void) => visibility.subscribe(handler);

/** React hook: whether `routeId`'s page is on screen. */
export const useRouteVisible = (routeId: RouteId) => visibility.use((v) => composeVisibility(v.windowVisible, v.activeRoute === routeId));
