import { listWorkbooks } from "../../../ipc/catalog";
import { runCommand } from "../../../shell/commandRegistry";
import { MENU_COMMAND_IDS } from "../../../shell/menuModel";
import { nextWindows, assignColour, type SelectionWindow } from "../../../state/selection";

/** Opens the workbook `file` the agent wrote, on the ride `sessionId` the
 *  chat is about unless some of that ride is selected already. */
export async function openAnswer(
  file: string,
  sessionId: string | null,
  selection: SelectionWindow[],
  setWindows: (windows: SelectionWindow[]) => void,
): Promise<void> {
  const workbook = (await listWorkbooks()).find((w) => `${w.file_name}.idl1wb` === file);
  if (workbook === undefined) throw new Error(`${file} is no longer in the library.`);
  if (sessionId !== null && !selection.some((w) => w.sessionId === sessionId)) {
    setWindows(nextWindows(selection, { sessionId, span: { kind: "session" }, colour: assignColour([]) }, "replace"));
  }
  runCommand(MENU_COMMAND_IDS.workbookOpenPath, workbook.workbook_id);
  runCommand(MENU_COMMAND_IDS.goNotebook);
}
