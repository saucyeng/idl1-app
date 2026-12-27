import { useState } from "react";
import { EllipsisIcon, LinkIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BrandSheet } from "@/components/brand/BrandSheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusDot } from "@/components/brand/StatusDot";
import { toastFor } from "@/components/toasts/events";
import {
  cancelSync,
  pairPeer,
  setPeerAutoSync,
  setSyncDeviceName,
  startPairing,
  syncNow,
  unpairPeer,
  type AutoSync,
  type PairingCode,
  type PeerStatus,
  type SyncResult,
} from "../../../ipc/sync";
import { useSyncStatus } from "../../../state/syncStatus";
import { describeIpcError } from "./errors";
import { normalizePairCode, validatePairCode } from "./pairCode";
import { deviceToPair, pairButtonLabel, pairingCodeState, pairingCodeStatusText, showCodeButtonLabel } from "./pairForm";
import { PeerLibraryPanel } from "./PeerLibraryPanel";
import { AUTO_SYNC_OPTIONS } from "./peerLibraryState";
import { QrPairPanel } from "./QrPairPanel";
import { describeProblem, describeProgress, describeSyncResult } from "./syncState";
import { useSecondsClock } from "./useSecondsClock";

/** Says in a toast how a full sync went. */
function announceSyncFinished(result: SyncResult): void {
  const changed =
    result.blobs_transferred +
    result.workbooks_merged +
    result.sessions_updated +
    result.tracks_updated +
    result.profiles_updated +
    result.bike_log_updated;
  const descriptor = toastFor({ kind: "syncFinished", changed, problem: describeProblem(result) });
  const raise = descriptor.tone === "good" ? toast.success : descriptor.tone === "info" ? toast.info : toast.error;
  raise(descriptor.title, { description: descriptor.detail });
}

/** Pairing, this device's name, and every paired device with what syncing with
 *  it is doing. */
export default function SyncSection() {
  const { status, error: watchError } = useSyncStatus();
  /** The nearby device picked to pair with. */
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [pairing, setPairing] = useState(false);
  /** Why the last thing asked for here failed. */
  const [error, setError] = useState<string | null>(null);
  const [myCode, setMyCode] = useState<PairingCode | null>(null);
  const [showingCode, setShowingCode] = useState(false);
  const nowMs = useSecondsClock(myCode !== null);
  /** The rename field's text, or `null` when not editing. */
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  /** The paired device whose library the Browse sheet shows. */
  const [browsePeerId, setBrowsePeerId] = useState<string | null>(null);

  const thisDevice = status?.this_device ?? null;
  const peers = status?.paired_peers ?? [];
  const nearby = status?.discovered_peers ?? [];
  const browsePeer = peers.find((p) => p.peer_id === browsePeerId);

  /** Runs one request, showing why if it fails. */
  async function attempt(request: () => Promise<void>): Promise<void> {
    setError(null);
    try {
      await request();
    } catch (thrown) {
      setError(describeIpcError(thrown));
    }
  }

  async function handleShowCode(): Promise<void> {
    setShowingCode(true);
    await attempt(async () => {
      try {
        setMyCode(await startPairing());
      } catch (thrown) {
        setShowingCode(false);
        throw thrown;
      }
    });
  }

  const normalizedCode = normalizePairCode(codeInput);
  const codeIssues = validatePairCode(normalizedCode);
  const toPair = deviceToPair(nearby, pickedId);

  async function handlePair(peerId: string): Promise<void> {
    setPairing(true);
    await attempt(async () => {
      await pairPeer(peerId, normalizedCode);
      setPickedId(null);
      setCodeInput("");
      setMyCode(null);
      setShowingCode(false);
    });
    setPairing(false);
  }

  /** A failure is also in the device's state, so its row goes on showing it. */
  async function handleSyncNow(peer: PeerStatus): Promise<void> {
    try {
      announceSyncFinished(await syncNow(peer.peer_id));
    } catch (thrown) {
      toast.error(`Sync with ${peer.name} failed`, { description: describeIpcError(thrown) });
    }
  }

  /** Keeps the text when the name is refused, so it can be corrected. */
  async function handleRename(): Promise<void> {
    if (nameDraft === null || renaming) return;
    setRenaming(true);
    await attempt(async () => {
      await setSyncDeviceName(nameDraft);
      setNameDraft(null);
    });
    setRenaming(false);
  }

  return (
    <div className="flex flex-col gap-4">
      <QrPairPanel />

      <div className="flex flex-col gap-2">
        <h3 className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">This device</h3>
        {thisDevice === null ? (
          <p className="font-mono text-xs text-fg-faint">{watchError ?? "Reading this device’s identity…"}</p>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <Input
                aria-label="This device’s name"
                className="w-64 font-mono text-sm"
                value={nameDraft ?? thisDevice.name}
                disabled={renaming}
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleRename();
                  if (e.key === "Escape") setNameDraft(null);
                }}
              />
              <Button
                type="button"
                size="sm"
                onClick={() => void handleRename()}
                disabled={renaming || nameDraft === null || nameDraft.trim() === "" || nameDraft === thisDevice.name}
              >
                {renaming ? "Renaming…" : "Rename"}
              </Button>
            </div>
            <p className="font-mono text-xs text-fg-faint">
              A device already paired with this one keeps the name it was given then.
            </p>
          </>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">Paired devices</h3>
        {peers.length === 0 ? (
          <p className="font-mono text-xs text-fg-faint">No devices paired yet.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {peers.map((peer) => (
              <li key={peer.peer_id} className="flex flex-wrap items-center gap-3">
                <span className="font-mono text-sm text-fg">{peer.name}</span>
                <StatusDot className={peer.online ? "text-good" : "text-fg-faint"}>
                  {peer.online ? "Online" : "Offline"}
                </StatusDot>
                <Select value={peer.auto_sync} onValueChange={(v) => void attempt(() => setPeerAutoSync(peer.peer_id, v as AutoSync))}>
                  <SelectTrigger size="sm" aria-label={`Automatic sync with ${peer.name}`}>
                    <span className="text-fg-faint">Auto</span>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {AUTO_SYNC_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {peer.state.kind === "running" ? (
                  <Button type="button" size="sm" onClick={() => void attempt(() => cancelSync(peer.peer_id))}>
                    Stop
                  </Button>
                ) : (
                  <Button type="button" size="sm" emphasis="info" filled disabled={!peer.online} onClick={() => void handleSyncNow(peer)}>
                    Sync now
                  </Button>
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" size="icon-sm" aria-label={`More actions for ${peer.name}`}>
                      <EllipsisIcon aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem disabled={!peer.online} onSelect={() => setBrowsePeerId(peer.peer_id)}>
                      Browse its library
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => void attempt(() => unpairPeer(peer.peer_id))}>
                      Unpair
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <PeerActivity peer={peer} />
              </li>
            ))}
          </ul>
        )}

        {error !== null && (
          <p role="alert" className="font-mono text-xs text-brand-accent">
            {error}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">Pair a new device</h3>

        <Button type="button" size="sm" onClick={() => void handleShowCode()} className="w-fit">
          <LinkIcon aria-hidden />
          {showCodeButtonLabel(pairingCodeState(myCode, nowMs))}
        </Button>
        {showingCode ? (
          myCode ? (
            <>
              <p className={`font-mono text-sm ${pairingCodeState(myCode, nowMs).kind === "expired" ? "text-fg-faint" : "text-fg"}`}>
                Code: <span className="tracking-[0.2em]">{myCode.code}</span>
              </p>
              <p className="font-mono text-xs text-fg-dim">{pairingCodeStatusText(pairingCodeState(myCode, nowMs))}</p>
            </>
          ) : (
            <p className="font-mono text-xs text-fg-faint">Minting a code…</p>
          )
        ) : null}

        {nearby.length === 0 ? (
          <p className="font-mono text-xs text-fg-faint">
            No new device is visible. Open idl1 on both, on the same network. Where the network hides devices from each
            other, the QR code still works.
          </p>
        ) : (
          <>
            <p className="font-mono text-xs text-fg-faint">Or press “Show my code” on the other device, and type its code here.</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Device to pair with">
              {nearby.map((peer) => (
                <Button
                  key={peer.peer_id}
                  type="button"
                  size="sm"
                  aria-pressed={toPair === peer}
                  emphasis={toPair === peer ? "info" : undefined}
                  filled={toPair === peer}
                  onClick={() => setPickedId(peer.peer_id)}
                >
                  {peer.name || peer.peer_id}
                </Button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Input
                aria-label="Pairing code"
                type="text"
                inputMode="numeric"
                className="max-w-40"
                value={codeInput}
                onChange={(event) => setCodeInput(event.target.value)}
                placeholder="123 456"
              />
              <Button
                type="button"
                emphasis="info"
                filled
                onClick={() => toPair && void handlePair(toPair.peer_id)}
                disabled={toPair === undefined || codeIssues.length > 0 || pairing}
              >
                {pairButtonLabel(pairing)}
              </Button>
            </div>
            {codeInput.length > 0 &&
              codeIssues.map((issue) => (
                <p key={issue.path} className="font-mono text-xs text-brand-accent">
                  {issue.message}
                </p>
              ))}
          </>
        )}
      </div>
      {browsePeer !== undefined && (
        <BrandSheet
          open
          onOpenChange={(open) => {
            if (!open) setBrowsePeerId(null);
          }}
          title={`Browse ${browsePeer.name}`}
          className="sm:max-w-2xl"
        >
          <PeerLibraryPanel peer={browsePeer} />
        </BrandSheet>
      )}
    </div>
  );
}

/** The line under a paired device: its sync's progress, why the last one
 *  failed, or what it did. */
function PeerActivity({ peer: { state, last_result } }: { peer: PeerStatus }) {
  if (state.kind === "failed") return <p className="w-full font-mono text-xs text-brand-accent">{state.reason}</p>;
  if (state.kind === "running") return <p className="w-full font-mono text-xs text-fg-dim">Syncing: {describeProgress(state.progress)}</p>;
  if (last_result === null) return null;
  return <p className="w-full font-mono text-xs text-fg-dim">{describeSyncResult(last_result)}</p>;
}
