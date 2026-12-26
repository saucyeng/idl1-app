import { createStore } from "../state/createStore";

/** Which bundled document the Docs panel shows. */
export type DocsPanelDoc = "workbook" | "cli";

/** What the Docs panel is asked to show. */
export interface DocsPanelState {
  open: boolean;
  doc: DocsPanelDoc;
  /** The anchor to scroll to, or `null` for wherever it already was. */
  anchor: string | null;
  /** Increments on every request, so asking for the same anchor twice scrolls
   *  twice. */
  nonce: number;
}

/** The Docs panel, which takes the sidebar's place while it is open. */
export const docsPanel = createStore<DocsPanelState>({ open: false, doc: "workbook", anchor: null, nonce: 0 });

/** Opens the panel at `doc`, scrolling to `anchor` when given. */
export function openDocs(anchor: string | null = null, doc: DocsPanelDoc = "workbook"): void {
  docsPanel.set({ open: true, doc, anchor, nonce: docsPanel.get().nonce + 1 });
}

/** Closes the panel. The document and anchor are kept, so reopening returns to
 *  where the reader was. */
export function closeDocs(): void {
  docsPanel.set({ ...docsPanel.get(), open: false });
}

/** Closes the panel when it is already open on `doc` and no anchor is asked
 *  for; opens it otherwise. */
export function toggleDocs(anchor: string | null = null, doc: DocsPanelDoc = "workbook"): void {
  const { open, doc: shown } = docsPanel.get();
  if (open && anchor === null && shown === doc) closeDocs();
  else openDocs(anchor, doc);
}
