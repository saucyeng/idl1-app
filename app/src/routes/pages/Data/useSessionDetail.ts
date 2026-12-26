import { useEffect, useState } from "react";

import { getSession, listLaps, type LapSummary, type SessionDetail } from "../../../ipc/catalog";
import { toIpcError } from "../../../ipc/ipcError";
import { describeLibraryError } from "../../../state/libraryErrors";
import type { Fetched } from "./useCatalogList";

/** One session and its laps. */
export interface LoadedDetail {
  detail: SessionDetail;
  laps: LapSummary[];
  /** Why the laps are missing; `null` when they aren't, or were never indexed. */
  lapsErrorText: string | null;
}

async function fetchLaps(sessionId: string): Promise<Pick<LoadedDetail, "laps" | "lapsErrorText">> {
  try {
    return { laps: await listLaps(sessionId), lapsErrorText: null };
  } catch (e) {
    return { laps: [], lapsErrorText: toIpcError(e).kind === "not_found" ? null : describeLibraryError(e) };
  }
}

async function fetchDetail(sessionId: string): Promise<Fetched<LoadedDetail>> {
  try {
    const [detail, laps] = await Promise.all([getSession(sessionId), fetchLaps(sessionId)]);
    return { status: "ready", value: { detail, ...laps } };
  } catch (e) {
    return { status: "error", text: describeLibraryError(e) };
  }
}

/** The session open in the detail pane; `null` with none. `reload` reads the
 *  open one again, `replace` takes a detail a save has just returned. */
export function useSessionDetail(sessionId: string | null) {
  const [state, setState] = useState<Fetched<LoadedDetail> | null>(null);
  const [reads, setReads] = useState(0);

  useEffect(() => {
    if (sessionId === null) {
      setState(null);
      return;
    }
    let live = true;
    setState({ status: "loading" });
    void fetchDetail(sessionId).then((next) => live && setState(next));
    return () => {
      live = false;
    };
  }, [sessionId, reads]);

  return {
    state,
    reload: () => setReads((n) => n + 1),
    replace: (detail: SessionDetail) => setState((s) => (s?.status === "ready" && s.value.detail.session_id === detail.session_id ? { ...s, value: { ...s.value, detail } } : s)),
  };
}
