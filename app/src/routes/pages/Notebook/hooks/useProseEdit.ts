import { useState } from "react";

import { commitProseEdit, draftProseEdit, openProseEdit, type ProseEditSession } from "../model/proseEdit";
import type { NotebookDocument } from "./useNotebookDocument";

export interface ProseEdit {
  /** The block being edited, or null. */
  session: ProseEditSession | null;
  open: (blockId: string) => void;
  /** Saves the draft; one that would break a cell stays open with its error. */
  commit: (draft: string) => void;
  cancel: () => void;
}

/** Editing one block of the notebook's prose in place. */
export function useProseEdit({ state: { markdown, cells }, edit }: NotebookDocument): ProseEdit {
  const [session, setSession] = useState<ProseEditSession | null>(null);
  return {
    session,
    open: (blockId) => {
      const opened = markdown === null ? null : openProseEdit(markdown, cells, blockId);
      if (opened !== null) setSession(opened);
    },
    commit: (draft) => {
      if (session === null || markdown === null) return;
      const result = commitProseEdit(markdown, cells, draftProseEdit(session, draft));
      setSession(result.status === "rejected" ? result.session : null);
      if (result.status === "committed") edit.prose(result.cellId, result.markdown);
    },
    cancel: () => setSession(null),
  };
}
