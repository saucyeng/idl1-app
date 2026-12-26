/** Why a `js` cell draws no chart. */
export interface JsCellNote {
  text: string;
  /** Whether the reader can correct it in a cell, which the "Fix" button opens. */
  fixable: boolean;
}

export const NO_SELECTION_NOTE = "No session is selected — choose one in the Data tab.";

/** The note for a `js` cell with nothing to draw. An empty selection comes first: with no session
 *  no channel can be found, and saying so about each would send the reader to fix a correct cell. */
export function jsCellNote(input: {
  /** False for custom code that reads no channel, which needs no note. */
  hasChannelReference: boolean;
  windowCount: number;
  unresolvedName: string | null;
  /** A definition that is a single number. */
  isAxisLessDefinition: boolean;
  /** A definition the document has, but whose math cell failed. */
  isDeclaredDefinitionFailed: boolean;
}): JsCellNote | null {
  if (!input.hasChannelReference) return null;

  if (input.windowCount === 0) {
    return { text: NO_SELECTION_NOTE, fixable: false };
  }

  if (input.isAxisLessDefinition) {
    return { text: `Definition "${input.unresolvedName}" has no recorded axis.`, fixable: true };
  }

  if (input.isDeclaredDefinitionFailed) {
    return {
      text: `Definition "${input.unresolvedName}" failed to evaluate — check its math cell for an error.`,
      fixable: true,
    };
  }

  if (input.unresolvedName !== null) {
    return { text: `Channel "${input.unresolvedName}" is not part of this session.`, fixable: true };
  }

  return null;
}

/** The primary window's name, for a cell that shows only that window's value while several are
 *  selected; else null. */
export function primaryWindowNote(windowCount: number, primaryWindowLabel: string): string | null {
  if (windowCount <= 1) return null;
  return primaryWindowLabel;
}
