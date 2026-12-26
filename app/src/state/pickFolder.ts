import { open } from "@tauri-apps/plugin-dialog";

/** The dialog plugin's `open` for one folder. */
export type OpenFolderDialogFn = (options: { defaultPath?: string; directory: true; multiple?: false }) => Promise<string | null>;

/** Asks for a folder, starting in `startingFolder` unless it is blank.
 *  Resolves `null` when cancelled. */
export function pickFolder(startingFolder: string, openDialog: OpenFolderDialogFn = open): Promise<string | null> {
  return openDialog({ defaultPath: startingFolder.trim() || undefined, directory: true, multiple: false });
}
