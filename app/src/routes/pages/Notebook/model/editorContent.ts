/** Which editor a kind of cell gets: the form beside the code for a `js` cell, the code alone for
 *  others. */
import type { CellKindToken } from "./cells";

/** What an open cell's editor holds.
 *
 *  - `properties` — a Properties tab (and the code editor beside it, as
 *    `EditorPanes` tabs): a `js` cell's form, the only kind `plotForm`
 *    covers, or a `video` cell's alignment and file controls.
 *  - `code` — the code editor alone. */
export type EditorContent = "properties" | "code";

/**
 * Which editor content `kind` gets.
 *
 * @param kind - The open cell's fence-language token (C2 §2.1).
 */
export function editorContentFor(kind: CellKindToken): EditorContent {
  return kind === "js" || kind === "video" ? "properties" : "code";
}

/**
 * The narrow sheet's title for `content` — what the sheet actually holds,
 * rather than one fixed word that would be wrong for two of the three
 * kinds now that every kind opens it (R185 item 1).
 *
 * @param content - The decision from {@link editorContentFor}.
 */
export function sheetTitleFor(content: EditorContent): string {
  return content === "properties" ? "Cell properties" : "Cell code";
}
