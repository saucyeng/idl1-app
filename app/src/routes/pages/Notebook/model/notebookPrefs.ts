import { asRecord, savedStore, savedValue } from "../../../../state/savedValue";
import { resolveXMode, type XMode } from "./xMode";

/** What the notebook remembers on this device. */
export interface NotebookPrefs {
  last_workbook_id: string | null;
  input_map_preset_id: string | null;
  x_mode: XMode;
}

const DEFAULT_PREFS: NotebookPrefs = { last_workbook_id: null, input_map_preset_id: null, x_mode: "time" };

/** The stored preferences, or undefined when they aren't readable. The last
 *  two are missing from older documents. */
export function parseNotebookPrefs(raw: unknown): NotebookPrefs | undefined {
  const { last_workbook_id, input_map_preset_id = null, x_mode = null } = asRecord(raw) ?? {};
  if (typeof last_workbook_id !== "string" && last_workbook_id !== null) return undefined;
  if (typeof input_map_preset_id !== "string" && input_map_preset_id !== null) return undefined;
  if (typeof x_mode !== "string" && x_mode !== null) return undefined;
  return { last_workbook_id, input_map_preset_id, x_mode: resolveXMode(x_mode) };
}

export const notebookPrefs = savedStore(savedValue("idl1.notebook.ui.v1", DEFAULT_PREFS, parseNotebookPrefs));

/** Changes and saves some of the preferences. */
export const updateNotebookPrefs = (change: Partial<NotebookPrefs>) => notebookPrefs.set({ ...notebookPrefs.get(), ...change });
