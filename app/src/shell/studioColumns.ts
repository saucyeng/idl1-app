import { asBoolean, asRecord, savedStore, savedValue } from "../state/savedValue";
import { DOCK_PANEL_IDS, type DockPanelId } from "./dockLayout";

/** Which of the studio's panels are open. */
export type StudioColumns = Readonly<Record<DockPanelId, boolean>>;

const DEFAULT_COLUMNS: StudioColumns = { graph: false, properties: true, cells: true };

/** The stored columns; one that isn't a boolean gets its default. */
export function parseStudioColumns(raw: unknown): StudioColumns {
  const stored = asRecord(raw) ?? {};
  const column = (id: DockPanelId) => asBoolean(stored[id]) ?? DEFAULT_COLUMNS[id];
  return { graph: column("graph"), properties: column("properties"), cells: column("cells") };
}

/** The one record of which panels are open: the dock, the ribbon, the menus
 *  and the page without a dock all follow it. */
export const studioColumns = savedStore(savedValue("idl1.notebook.columns.v1", DEFAULT_COLUMNS, parseStudioColumns));

/** Opens or closes one panel. */
export function setStudioColumnVisible(id: DockPanelId, visible: boolean): void {
  const columns = studioColumns.get();
  if (columns[id] !== visible) studioColumns.set({ ...columns, [id]: visible });
}

/** Opens a closed panel, or closes an open one. */
export const toggleStudioColumn = (id: DockPanelId) => setStudioColumnVisible(id, !studioColumns.get()[id]);

/** Opens exactly `open`, in one change. */
export function showOnlyStudioColumns(open: readonly DockPanelId[]): void {
  const columns = studioColumns.get();
  if (DOCK_PANEL_IDS.every((id) => columns[id] === open.includes(id))) return;
  studioColumns.set({ graph: open.includes("graph"), properties: open.includes("properties"), cells: open.includes("cells") });
}
