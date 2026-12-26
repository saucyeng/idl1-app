/**
 * What the Welcome panel offers, as a value: the sections and their items, built from `commandTiers.ts`'s id table and
 * the registry's view of what is registered right now. Every button runs an existing command id; `WelcomePanel.tsx`
 * only renders what comes back.
 *
 * An item whose command has no handler registered is kept and marked {@link WelcomeItem.enabled} `false` rather than
 * dropped, so the panel's shape doesn't change under the user.
 *
 * "Ask an agent" is not in this table: the panel embeds `AskAnAgentButton.tsx`, which has its own IPC and busy state.
 */

import { COMMAND_IDS, type CommandId } from "./commandTiers";
import type { RecentWorkbook } from "./recentWorkbooks";

/** The panel's sections, in the order it stacks them. */
export type WelcomeSectionId = "start" | "recent" | "panels" | "learn";

/** One clickable row. */
export interface WelcomeItem {
  /** Unique within the panel; also the React key. */
  id: string;
  /** The words on the row. */
  label: string;
  /** One line under the label saying what it does, or `null` for a row
   *  whose label is the whole story. */
  detail: string | null;
  /** A `lucide-react` icon name, resolved to a component by the panel —
   *  kept a string here so this module stays free of `react`, exactly as
   *  `commandTiers.ts` keeps its own icons. */
  icon: string;
  /** The `commandRegistry.ts` id this row runs. */
  command: CommandId;
  /** Passed through `runCommand(command, arg)` — `workbook.openPath`'s one
   *  use, a Recent row's catalog id. `undefined` for every other row,
   *  which every other handler ignores. */
  arg?: string;
  /** False when nothing has registered {@link command} right now; the row
   *  renders disabled with its reason as a tooltip. */
  enabled: boolean;
}

/** One section and its rows. A section with no rows is not returned at
 *  all — an empty heading says nothing the user can act on. */
export interface WelcomeSection {
  id: WelcomeSectionId;
  /** The heading above the rows. */
  label: string;
  items: WelcomeItem[];
}

/** Everything the panel renders. */
export interface WelcomeContent {
  sections: WelcomeSection[];
  /** The `<data>` root in use, or `null` before `DataRootGate` has resolved it. */
  dataRootPath: string | null;
}

/** The rows of the Start section, before the registry is consulted. */
const START_ITEMS: readonly Omit<WelcomeItem, "enabled">[] = [
  {
    id: "start.new",
    label: "New workbook",
    detail: "Start an empty notebook in the library.",
    icon: "FilePlus2",
    command: COMMAND_IDS.workbookNew,
  },
  {
    id: "start.open",
    label: "Open workbook",
    detail: "Pick one of the library's existing notebooks.",
    icon: "FolderOpen",
    command: COMMAND_IDS.workbookOpen,
  },
  {
    id: "start.importFiles",
    label: "Import sessions",
    detail: "Bring `.idl0` files into the library.",
    icon: "FileDown",
    command: COMMAND_IDS.libraryImportFiles,
  },
  {
    id: "start.importFolder",
    label: "Import a folder",
    detail: "Scan a folder and import everything in it.",
    icon: "FolderDown",
    command: COMMAND_IDS.libraryImportFolder,
  },
  {
    id: "start.revealFolder",
    label: "Open library folder",
    detail: "Reveal the data root in the file manager.",
    icon: "FolderSearch2",
    command: COMMAND_IDS.libraryRevealFolder,
  },
];

/**
 * The rows of the Panels section: the same three toggle commands the ribbon's panel buttons and the View menu run, with
 * labels from the same table.
 */
const PANEL_ITEMS: readonly Omit<WelcomeItem, "enabled">[] = [
  {
    id: "panels.cells",
    label: "Notebook",
    detail: "The cells and their output.",
    icon: "Rows3",
    command: COMMAND_IDS.viewToggleCells,
  },
  {
    id: "panels.graph",
    label: "Maths",
    detail: "The workbook's maths graph.",
    icon: "Workflow",
    command: COMMAND_IDS.viewToggleGraph,
  },
  {
    id: "panels.properties",
    label: "Code",
    detail: "The selected cell's properties and code.",
    icon: "Code2",
    command: COMMAND_IDS.viewToggleProperties,
  },
];

/**
 * The rows of the Learn section. "Ask an agent" is the embedded component the caller renders after this section (see
 * the module doc), not a row.
 */
const LEARN_ITEMS: readonly Omit<WelcomeItem, "enabled">[] = [
  {
    id: "learn.workbookReference",
    label: "Workbook reference",
    detail: "Every math builtin, annotation and host variable.",
    icon: "BookOpen",
    command: COMMAND_IDS.helpWorkbookReference,
  },
  {
    id: "learn.cliReference",
    label: "CLI reference",
    detail: "The idl-rs command-line grammar.",
    icon: "Terminal",
    command: COMMAND_IDS.helpCliReference,
  },
  {
    id: "learn.releaseNotes",
    label: "Release notes",
    detail: "What changed in this build.",
    icon: "FileText",
    command: COMMAND_IDS.helpReleaseNotes,
  },
  {
    id: "learn.updates",
    label: "Check for updates",
    detail: "See what is new, and install it.",
    icon: "Download",
    command: COMMAND_IDS.helpCheckForUpdates,
  },
  {
    id: "learn.about",
    label: "About idl1",
    detail: "Version, engine build and licences.",
    icon: "Info",
    command: COMMAND_IDS.helpAbout,
  },
];

/** `items` with each row's {@link WelcomeItem.enabled} decided by whether
 *  its command has a handler right now. */
function withAvailability(items: readonly Omit<WelcomeItem, "enabled">[], registered: ReadonlySet<string>): WelcomeItem[] {
  return items.map((item) => ({ ...item, enabled: registered.has(item.command) }));
}

/**
 * One row per recent workbook, newest first.
 *
 * Each runs `workbook.openPath` with the entry's catalog id — the id argument the registry now carries through
 * `runCommand`, rather than `workbook.open`'s bare picker dialog a Recent row would otherwise have to reopen and then
 * click through. The row's detail carries the file name so the user can tell two same-named workbooks apart, and a
 * workbook whose file is missing renders disabled with a reason rather than vanishing ("missing files greyed").
 *
 * @param entries The stored list, newest first (`recentWorkbooks.ts`).
 * @param missingIds Ids whose file is known to be gone. Callers that have not checked pass an empty set, and every row
 *   is enabled.
 * @param registered The command registry's current ids.
 */
export function recentWorkbookItems(
  entries: readonly RecentWorkbook[],
  missingIds: ReadonlySet<string>,
  registered: ReadonlySet<string>
): WelcomeItem[] {
  const openAvailable = registered.has(COMMAND_IDS.workbookOpenPath);
  return entries.map((entry) => ({
    id: `recent.${entry.id}`,
    label: entry.name,
    detail: missingIds.has(entry.id) ? `Missing — ${entry.fileName}` : entry.fileName,
    icon: "NotebookPen",
    command: COMMAND_IDS.workbookOpenPath,
    arg: entry.id,
    enabled: openAvailable && !missingIds.has(entry.id),
  }));
}

/** What {@link welcomeContent} needs from the world. */
export interface WelcomeInputs {
  /** `commandRegistry.ts`'s current ids. */
  registered: ReadonlySet<string>;
  /** This machine's recent list, newest first. */
  recent: readonly RecentWorkbook[];
  /** Recent ids whose file is known to be gone. */
  missingIds: ReadonlySet<string>;
  /** The resolved `<data>` root, or `null` if not known yet. */
  dataRootPath: string | null;
}

/** The whole panel's content: Start, Recent workbooks, Panels, Learn. A section with no rows is omitted. */
export function welcomeContent(inputs: WelcomeInputs): WelcomeContent {
  const sections: WelcomeSection[] = [
    { id: "start", label: "Start", items: withAvailability(START_ITEMS, inputs.registered) },
    { id: "recent", label: "Recent workbooks", items: recentWorkbookItems(inputs.recent, inputs.missingIds, inputs.registered) },
    { id: "panels", label: "Panels", items: withAvailability(PANEL_ITEMS, inputs.registered) },
    { id: "learn", label: "Learn", items: withAvailability(LEARN_ITEMS, inputs.registered) },
  ];
  return { sections: sections.filter((section) => section.items.length > 0), dataRootPath: inputs.dataRootPath };
}
