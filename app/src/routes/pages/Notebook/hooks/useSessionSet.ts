import { useEffect, useState } from "react";

import { evalSessionSet, type SessionSetResult } from "../../../../ipc/sessionSet";
import { declaresSessionSet } from "../model/sessionTable";
import type { WorkbookState } from "../model/workbookState";

/** The tables a workbook computes over its declared sessions, whatever is
 *  selected. Null until the first run returns, or when it declares none. */
export function useSessionSet({ handle, markdown, hash }: WorkbookState): SessionSetResult | null {
  const [result, setResult] = useState<SessionSetResult | null>(null);
  const workbookId = markdown !== null && declaresSessionSet(markdown) ? (handle?.id ?? null) : null;
  useEffect(() => {
    if (workbookId === null) {
      setResult(null);
      return;
    }
    let stale = false;
    evalSessionSet(workbookId).then(
      (next) => {
        if (!stale && !next.cancelled) setResult(next);
      },
      (error: unknown) => {
        if (!stale) console.error("[notebook] evaluating the session set failed:", error);
      }
    );
    return () => {
      stale = true;
    };
    // The engine reads the file, so its hash is what says to run again.
  }, [workbookId, hash]);
  return result;
}
