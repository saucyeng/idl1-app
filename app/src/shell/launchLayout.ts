import type { RouteId } from "../routes/types";

/**
 * Which destination the app opens on: the last route used, whatever the current width; on a first run (`remembered` is
 * `null`) Device below 1200 px and the Notebook above it.
 */
export function initialRoute(widthPx: number, remembered: RouteId | null): RouteId {
  if (remembered !== null) return remembered;
  return widthPx < 1200 ? "device" : "notebook";
}
