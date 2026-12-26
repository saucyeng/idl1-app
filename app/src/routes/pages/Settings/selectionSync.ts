import { toast } from "sonner";

import { toIpcError } from "../../../ipc/ipcError";
import { syncNow, type PeerStatus, type SyncSelection } from "../../../ipc/sync";
import { describeTransferred } from "./peerLibraryState";
import { describeProblem } from "./syncState";

/** Syncs the chosen items with `peer` and says in a toast, `toastId` if given,
 *  how it went. Resolves to whether it ran, never rejects. */
export async function syncSelection(peer: PeerStatus, selection: SyncSelection, toastId?: string | number): Promise<boolean> {
  const [verb, past] = selection.direction === "push" ? ["Push to", "Pushed to"] : ["Pull from", "Pulled from"];
  try {
    const result = await syncNow(peer.peer_id, selection);
    const problem = describeProblem(result);
    if (problem === null) toast.success(`${past} ${peer.name}`, { id: toastId, description: describeTransferred(result) });
    else toast.error(`${past} ${peer.name}, but not everything was copied`, { id: toastId, description: problem });
    return true;
  } catch (thrown) {
    toast.error(`${verb} ${peer.name} failed`, { id: toastId, description: toIpcError(thrown).message });
    return false;
  }
}
