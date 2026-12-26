import { SendIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useSyncStatus } from "../../../state/syncStatus";
import { onlinePeers } from "../Settings/peerLibraryState";
import { pushSessions } from "./pushSessions";

/** Props for {@link PushMenu}. */
export interface PushMenuProps {
  /** The sessions it pushes. */
  sessionIds: readonly string[];
  /** Its text; without one it is an icon. */
  label?: string;
}

/** A menu of the paired devices visible now to push sessions to; nothing when
 *  there are none. Events are stopped from reaching a session row's own
 *  handlers (React bubbles through the menu's portal), so choosing a device
 *  does not also select the row. */
export function PushMenu({ sessionIds, label }: PushMenuProps) {
  const targets = onlinePeers(useSyncStatus().status?.paired_peers ?? []);
  if (targets.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size={label === undefined ? "icon-xs" : "sm"}
          aria-label="Push to another device"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <SendIcon aria-hidden /> {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <DropdownMenuLabel>Push to</DropdownMenuLabel>
        {targets.map((peer) => (
          <DropdownMenuItem key={peer.peer_id} disabled={peer.state.kind === "running"} onSelect={() => void pushSessions(peer, sessionIds)}>
            {peer.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
