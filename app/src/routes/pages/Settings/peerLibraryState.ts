import type { AutoSync, PeerLibrary, PeerStatus, SyncResult, SyncSelection } from "../../../ipc/sync";
import { formatSyncBytes } from "./peerLibraryView";

/** Where the browse panel's fetch of a peer's library stands. */
export type LibraryLoadState =
  | { status: "loading" }
  | { status: "ready"; library: PeerLibrary }
  | { status: "error"; message: string };

/** An event for {@link libraryLoadReducer}. */
export type LibraryLoadAction =
  | { type: "refreshing" }
  | { type: "loaded"; library: PeerLibrary }
  | { type: "failed"; message: string };

/** Pure reducer over {@link LibraryLoadState}. A refresh keeps showing the
 *  library it already has (so the list does not flash empty after a pull); only
 *  a refresh from loading/error goes back to "loading". */
export function libraryLoadReducer(state: LibraryLoadState, action: LibraryLoadAction): LibraryLoadState {
  switch (action.type) {
    case "refreshing":
      return state.status === "ready" ? state : { status: "loading" };
    case "loaded":
      return { status: "ready", library: action.library };
    case "failed":
      return { status: "error", message: action.message };
  }
}

/** One-line summary of what a selective sync moved, e.g. "2 sessions, 1
 *  workbook · 3 MB". Size is the session, workbook and blob bytes together. */
export function describeTransferred(result: SyncResult): string {
  const parts: string[] = [];
  if (result.sessions_updated > 0) parts.push(`${result.sessions_updated} session${result.sessions_updated === 1 ? "" : "s"}`);
  if (result.workbooks_merged > 0) parts.push(`${result.workbooks_merged} workbook${result.workbooks_merged === 1 ? "" : "s"}`);
  if (parts.length === 0) return "Nothing new to transfer";

  const bytes = result.session_bytes + result.workbook_bytes + result.blob_bytes;
  return `${parts.join(", ")} · ${formatSyncBytes(bytes)}`;
}

/** The peers a push can go to right now. */
export function onlinePeers(peers: readonly PeerStatus[]): PeerStatus[] {
  return peers.filter((p) => p.online);
}

/** The automatic-rule choices, in menu order. */
export const AUTO_SYNC_OPTIONS: readonly { value: AutoSync; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "send_new", label: "Send new" },
  { value: "mirror", label: "Mirror" },
];

/** The `SyncSelection` for pushing `sessionIds`: duplicates removed and
 *  `workbooks` sent as an empty list, because an omitted list means "all of
 *  them" and a session push must not carry workbooks. */
export function buildPushSelection(sessionIds: readonly string[]): SyncSelection {
  return { direction: "push", sessions: [...new Set(sessionIds)], workbooks: [] };
}

/** The ticked session ids that are also in `visibleIds` (after filters and
 *  search), in tick order and without duplicates. Ticks hidden by a filter
 *  stay ticked elsewhere but are not pushed. */
export function visibleSelectedIds(selectedIds: readonly string[], visibleIds: readonly string[]): string[] {
  const visible = new Set(visibleIds);
  return [...new Set(selectedIds)].filter((id) => visible.has(id));
}
