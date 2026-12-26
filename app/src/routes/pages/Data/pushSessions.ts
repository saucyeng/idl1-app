import { toast } from "sonner";

import type { PeerStatus } from "../../../ipc/sync";
import { syncStatusStore } from "../../../state/syncStatus";
import { buildPushSelection } from "../Settings/peerLibraryState";
import { syncSelection } from "../Settings/selectionSync";
import { describeProgress } from "../Settings/syncState";

/** Pushes `sessionIds` to `peer`, in a toast that follows its progress. */
export async function pushSessions(peer: PeerStatus, sessionIds: readonly string[]): Promise<void> {
  const title = `Pushing to ${peer.name}…`;
  const id = toast.loading(title);
  const stopFollowing = syncStatusStore.subscribe(() => {
    const state = syncStatusStore.get().status?.paired_peers.find((p) => p.peer_id === peer.peer_id)?.state;
    if (state?.kind === "running") toast.loading(title, { id, description: describeProgress(state.progress) });
  });
  try {
    await syncSelection(peer, buildPushSelection(sessionIds), id);
  } finally {
    stopFollowing();
  }
}
