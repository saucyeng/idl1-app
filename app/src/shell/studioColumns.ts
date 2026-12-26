import { createStore } from "../state/createStore";
import type { DockPanelId } from "./dockLayout";

/** Which dock panels the Notebook page's toggles ask for. */
export const studioColumns = createStore<Readonly<Record<DockPanelId, boolean>>>({ graph: true, properties: true, cells: true });

/** Shows or hides one panel. */
export function setStudioColumnVisible(id: DockPanelId, next: boolean): void {
  const columns = studioColumns.get();
  if (columns[id] !== next) studioColumns.set({ ...columns, [id]: next });
}
