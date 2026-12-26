import { ROUTES, type RouteId } from "../routes/types";
import { createStore, type Store } from "../state/createStore";

/** A container the shell renders and a page portals its own content into, so
 *  the content's state stays in the page. `null` while it isn't on screen.
 *  Pass `set` as the container's `ref`. */
export type Slot = Store<HTMLDivElement | null>;

const slot = (): Slot => createStore<HTMLDivElement | null>(null);

/** The Notebook's slots: two rows above the content area, then the studio
 *  dock's three panels. The rows are there whichever screen is showing, so
 *  the page portals into them only while it is visible. */
export const slots = {
  toolbar: slot(),
  timeline: slot(),
  graph: slot(),
  properties: slot(),
  cells: slot(),
};

/** Whether the studio dock is on screen. Not the same as `slots.cells`
 *  holding a node: with that panel closed the dock still owns the page's
 *  content area. */
export const studioDockMounted = createStore(false);

/** Each screen's own sidebar panel. */
export const sidebarSlots = Object.fromEntries(ROUTES.map((route) => [route.id, slot()])) as Record<RouteId, Slot>;
