import { open } from "@tauri-apps/plugin-dialog";

/** The dialog plugin's `open` for one file. */
export type OpenDialogFn = (options: {
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
  multiple?: false;
}) => Promise<string | null>;

/** What the importers read; keep equal to `list_importers`' extensions. */
const IMPORT_EXTENSIONS = ["idl0", "idl1", "fit", "gpx", "csv"];

/** The pasted path as the file to import, or `null` when blank. */
export function resolvePastedPath(pastedPath: string): string | null {
  return pastedPath.trim() || null;
}

/** Asks for one ride file, starting in `startingFolder` unless it is blank.
 *  Resolves `null` when cancelled. */
export function pickImportFile(startingFolder: string, openDialog: OpenDialogFn = open): Promise<string | null> {
  return openDialog({
    defaultPath: startingFolder.trim() || undefined,
    filters: [{ name: "idl1 import sources", extensions: IMPORT_EXTENSIONS }],
    multiple: false,
  });
}
