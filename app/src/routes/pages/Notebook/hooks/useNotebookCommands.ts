import { useState } from "react";

import { useCommand } from "../../../../shell/commandRegistry";
import { MENU_COMMAND_IDS } from "../../../../shell/menuModel";
import { toggleStudioColumn } from "../../../../shell/studioColumns";
import { hex8FromBytes, insertVideoCell } from "../model/cells";
import { denseMode } from "../model/denseMode";
import type { Notebook } from "./useNotebook";
import type { Report } from "./useReport";

/** Which of the workbook menu's dialogs is open. */
export type WorkbookDialog = "new" | "open" | null;

/** Answers the menus' and shortcuts' notebook commands. Returns the dialog
 *  they opened, and its setter.
 *
 *  @param hasPanels false on a phone, which has no panels to toggle */
export function useNotebookCommands({ workbooks, document }: Notebook, report: Report, hasPanels: boolean): [WorkbookDialog, (dialog: WorkbookDialog) => void] {
  const [dialog, setDialog] = useState<WorkbookDialog>(null);
  const { handle, markdown } = document.state;

  useCommand(MENU_COMMAND_IDS.workbookNew, true, () => setDialog("new"));
  useCommand(MENU_COMMAND_IDS.workbookOpen, true, () => setDialog("open"));
  useCommand(MENU_COMMAND_IDS.workbookOpenPath, true, (id) => {
    if (id !== undefined) workbooks.select(id);
  });
  useCommand(MENU_COMMAND_IDS.libraryRescan, !workbooks.rescanning, () => void workbooks.rescan());
  useCommand(MENU_COMMAND_IDS.workbookSave, handle !== null && !document.saveUnavailable, () => void document.save());
  useCommand(MENU_COMMAND_IDS.workbookExportReport, handle !== null && markdown !== null && !report.exporting, () => void report.exportPdf());
  useCommand(MENU_COMMAND_IDS.editInsertVideoCell, markdown !== null, () => {
    if (markdown !== null) document.edit.frontMatter(insertVideoCell(markdown, hex8FromBytes(crypto.getRandomValues(new Uint8Array(4)))));
  });
  useCommand(MENU_COMMAND_IDS.viewToggleDense, true, () => denseMode.set(!denseMode.get()));
  useCommand(MENU_COMMAND_IDS.viewToggleGraph, hasPanels, () => toggleStudioColumn("graph"));
  useCommand(MENU_COMMAND_IDS.viewToggleProperties, hasPanels, () => toggleStudioColumn("properties"));
  useCommand(MENU_COMMAND_IDS.viewToggleCells, hasPanels, () => toggleStudioColumn("cells"));

  return [dialog, setDialog];
}
