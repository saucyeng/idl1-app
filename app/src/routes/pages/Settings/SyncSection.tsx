import { useEffect, useReducer, useState } from "react";
import { EllipsisIcon, LinkIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BrandSheet } from "@/components/brand/BrandSheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusDot } from "@/components/brand/StatusDot";
import { toastFor } from "@/components/toasts/events";
import { composeVisibility, getActiveRoute, subscribeRouteVisible } from "../../../shell/routeVisibility";
import { describeIpcError, type IpcErrorLike } from "./errors";
import {
  isSyncNowDisabled,
  pairButtonLabel,
  pairingCodeState,
  pairingCodeStatusText,
  showCodeButtonLabel,
  syncNowButtonLabel,
  validatePairForm,
} from "./pairForm";
import { normalizePairCode } from "./pairCode";
import type { PrefsStore } from "./prefsStore";
import type { RouteId } from "../../types";
import { startPeerAppearedWatch, startSyncStatusPoll, type PeerAppearedWatchDeps, type SyncStatusPollDeps } from "./syncPoll";
import { describeIncomplete, describeSyncResult, peerDisplayName, syncStateReducer, type SyncState } from "./syncState";
import {
  onPeerAppeared,
  pairPeer,
  setPeerAutoSync,
  setSyncDeviceName,
  startPairing,
  syncNow,
  syncStatus,
  unpairPeer,
  type AutoSync,
  type PairingCode,
  type SyncResult,
} from "../../../ipc/sync";
import { QrPairPanel } from "./QrPairPanel";
import { PeerLibraryPanel } from "./PeerLibraryPanel";
import { AUTO_SYNC_OPTIONS } from "./peerLibraryState";

/** Raises the "sync finished" toast (UI-DIRECTION decision 21) for a
 *  completed `sync_now` transfer — the lane's one toast call site. `changed`
 *  is the total number of items the transfer actually touched (blobs,
 *  merged workbooks, and every other class ruling R102 added to
 *  `SyncResult`) — the result has no single "changed" field of its own. */
function announceSyncFinished(result: SyncResult): void {
  const changed =
    result.blobs_transferred +
    result.workbooks_merged +
    result.sessions_updated +
    result.tracks_updated +
    result.profiles_updated +
    result.bike_log_updated;
  const descriptor = toastFor({ kind: "syncFinished", changed, incomplete: describeIncomplete(result.sessions_incomplete) });
  const raise = descriptor.tone === "good" ? toast.success : descriptor.tone === "info" ? toast.info : toast.error;
  raise(descriptor.title, { description: descriptor.detail });
}

/** Props for {@link SyncSection}. Follows {@link ProfileSection}'s
 *  `{ store: PrefsStore }` shape for consistency across sections, even
 *  though this section's content comes entirely from `sync_status`/
 *  `sync_now`/`pair_peer`/`start_pairing`/`unpair_peer` rather than `store`. */
export interface SyncSectionProps {
  /** Unused by this section's own content; kept for prop-shape consistency
   *  with the other sections. */
  store: PrefsStore;
  /** The route this section is shown on, which gates its poll and
   *  subscription (R95). Settings by default; the Data tab's Sync sheet
   *  passes `"data"` — gating that sheet on Settings left it waiting
   *  forever on "Reading this device's identity…". */
  routeId?: RouteId;
}

const INITIAL_STATE: SyncState = {
  status: null,
  peers: [],
  discovered: {},
  running: null,
  lastError: null,
};

/** Real deps for {@link startSyncStatusPoll}/{@link startPeerAppearedWatch}
 *  on one route (wave-2 operating brief §4's effects rule): `isVisible`
 *  composes the window's own visibility with whether `routeId` is the
 *  shell's active route (R95's route-visibility context,
 *  `shell/routeVisibility.tsx`) — under mount-and-hide every page stays
 *  mounted, so a hidden tab would otherwise keep polling `sync_status` and
 *  holding a live `peer_appeared` subscription forever. */
interface SyncSectionDeps {
  poll: SyncStatusPollDeps;
  watch: PeerAppearedWatchDeps;
}

function buildDeps(routeId: RouteId): SyncSectionDeps {
  const isVisible = () => composeVisibility(document.visibilityState === "visible", getActiveRoute() === routeId);
  const onVisibilityChange = (handler: () => void) => subscribeRouteVisible(routeId, handler);
  return {
    poll: {
      syncStatus,
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (handle) => window.clearTimeout(handle),
      isVisible,
      onVisibilityChange,
    },
    watch: { onPeerAppeared, isVisible, onVisibilityChange },
  };
}

/** One {@link SyncSectionDeps} per route, built on first use and kept at
 *  module scope so the effects below see a stable reference — the same
 *  shape `Device/index.tsx`'s `STATUS_POLL_DEPS` follows. */
const DEPS_BY_ROUTE = new Map<RouteId, SyncSectionDeps>();

export function depsFor(routeId: RouteId): SyncSectionDeps {
  let deps = DEPS_BY_ROUTE.get(routeId);
  if (deps === undefined) {
    deps = buildDeps(routeId);
    DEPS_BY_ROUTE.set(routeId, deps);
  }
  return deps;
}

/** Narrows an unknown rejection reason to C3 §2's `IpcError` shape, as this
 *  tab sees it (`errors.ts`'s {@link IpcErrorLike}). Same check
 *  `DataSection.tsx` uses. */
function isIpcErrorLike(error: unknown): error is IpcErrorLike {
  return (
    typeof error === "object" &&
    error !== null &&
    "kind" in error &&
    typeof (error as { kind: unknown }).kind === "string" &&
    "message" in error
  );
}

/** Turns a rejection from `syncStatus`/`syncNow`/`pairPeer`/`startPairing`/
 *  `unpairPeer` into user-facing text. A typed {@link IpcErrorLike}
 *  rejection is described via `describeIpcError`; anything else falls back
 *  to a generic message rather than surfacing a raw error. */
function describeSyncError(error: unknown): string {
  if (isIpcErrorLike(error)) {
    return describeIpcError(error);
  }
  return "LAN sync ran into a problem. Check that both devices are on the same network and try again.";
}

/** The Sync section: paired-peer list with online status and per-peer
 *  unpair/sync-now, a pairing flow (this device's own code via
 *  `start_pairing`, and a form that pairs against a peer named explicitly —
 *  see `pairForm.ts`'s doc comment for why the peer id is typed rather than
 *  picked from a discovered list), and the "sync finished" toast
 *  (UI-DIRECTION decision 21). Sync also triggers automatically when a
 *  paired peer comes back online (the Rust auto-trigger, `commands::sync::
 *  should_auto_sync`); `peer_appeared` refreshes that peer's row here
 *  without waiting for the next poll. */
export default function SyncSection({ store, routeId = "settings" }: SyncSectionProps) {
  void store;

  const deps = depsFor(routeId);

  const [state, dispatch] = useReducer(syncStateReducer, INITIAL_STATE);
  const [peerIdInput, setPeerIdInput] = useState<string>("");
  const [codeInput, setCodeInput] = useState<string>("");
  const [pairing, setPairing] = useState<boolean>(false);
  const [lastResultSummary, setLastResultSummary] = useState<string | null>(null);
  const [myCode, setMyCode] = useState<PairingCode | null>(null);
  const [showingCode, setShowingCode] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  /** The rename field's draft text, or `null` when not editing. `null`
   *  rather than "equal to the current name" so a poll landing mid-edit
   *  cannot silently overwrite what the user is typing. */
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<boolean>(false);
  /** The paired peer whose library the Browse sheet shows, or `null` when closed. */
  const [browsePeerId, setBrowsePeerId] = useState<string | null>(null);

  // The `sync_status` poll (wave-2 operating brief §4's effects rule: all
  // decision logic lives in the pure `startSyncStatusPoll` driver, gated on
  // R95's route-visibility signal). `deps` is stable per route (`depsFor`)
  // and `dispatch` is stable, so this reruns only if the host route changes.
  useEffect(() => {
    return startSyncStatusPoll(deps.poll, (action) => {
      if (action.type === "status") {
        dispatch({ type: "status", status: action.status });
      } else {
        dispatch({ type: "failure", message: describeSyncError(action.error) });
      }
    });
  }, [deps]);

  // The `peer_appeared` subscription (R95 item 2's pattern: torn down while
  // this route is hidden, re-primed on show).
  useEffect(() => {
    return startPeerAppearedWatch(deps.watch, (sighting) => {
      dispatch({ type: "peerAppeared", sighting });
    });
  }, [deps]);

  // The pairing-code expiry ticker: a local 1 Hz display timer, not an IPC
  // driver, so it does not need `syncPoll.ts`'s full pure-driver shape —
  // but it reuses the same route-visibility signal (R95) as the two effects
  // above so a hidden Settings route holds no live interval either. Data-only
  // deps (`showingCode`, `myCode`); cleanup always clears both the interval
  // and the visibility subscription (wave-2 operating brief §4).
  useEffect(() => {
    if (!showingCode || myCode === null) {
      return;
    }

    let intervalHandle: number | null = null;

    function startTicking(): void {
      if (intervalHandle !== null) return;
      intervalHandle = window.setInterval(() => setNowMs(Date.now()), 1000);
    }

    function stopTicking(): void {
      if (intervalHandle !== null) {
        window.clearInterval(intervalHandle);
        intervalHandle = null;
      }
    }

    function sync(): void {
      if (deps.poll.isVisible()) {
        startTicking();
      } else {
        stopTicking();
      }
    }

    sync();
    const unsubscribeVisibility = deps.poll.onVisibilityChange(sync);

    return () => {
      stopTicking();
      unsubscribeVisibility();
    };
  }, [showingCode, myCode, deps]);

  function handleShowCode(): void {
    setShowingCode(true);
    void startPairing()
      .then((code) => setMyCode(code))
      .catch((error: unknown) => {
        dispatch({ type: "failure", message: describeSyncError(error) });
        setShowingCode(false);
      });
  }

  const normalizedCode = normalizePairCode(codeInput);
  const formIssues = validatePairForm(peerIdInput, normalizedCode);
  const formHasErrors = formIssues.length > 0;

  function handlePair(): void {
    if (formHasErrors) {
      return;
    }
    setPairing(true);
    void pairPeer(peerIdInput.trim(), normalizedCode)
      .then((peer) => {
        dispatch({ type: "paired", peer });
        setPeerIdInput("");
        setCodeInput("");
        setMyCode(null);
        setShowingCode(false);
      })
      .catch((error: unknown) => {
        dispatch({ type: "failure", message: describeSyncError(error) });
      })
      .finally(() => {
        setPairing(false);
      });
  }

  function handleUnpair(peerId: string): void {
    void unpairPeer(peerId)
      .then(() => {
        dispatch({ type: "unpaired", peerId });
      })
      .catch((error: unknown) => {
        dispatch({ type: "failure", message: describeSyncError(error) });
      });
  }

  function handleAutoSync(peerId: string, rule: AutoSync): void {
    void setPeerAutoSync(peerId, rule)
      .then((peer) => {
        dispatch({ type: "paired", peer });
      })
      .catch((error: unknown) => {
        dispatch({ type: "failure", message: describeSyncError(error) });
      });
  }

  function handleSyncNow(peerId: string): void {
    setLastResultSummary(null);
    void syncNow(peerId, (progress) => {
      dispatch({ type: "progress", peerId, progress });
    })
      .then((result) => {
        dispatch({ type: "result", peerId, result });
        setLastResultSummary(describeSyncResult(result));
        announceSyncFinished(result);
      })
      .catch((error: unknown) => {
        dispatch({ type: "failure", message: describeSyncError(error) });
      });
  }

  /** Commits the rename draft. `set_sync_device_name` returns the name as
   *  stored, so the pane updates from that rather than from the draft (a
   *  trailing space is trimmed server-side — showing the draft would
   *  display something the device is not actually called). A blank name is
   *  rejected by the command with `invalid_argument`; the draft is kept so
   *  the user can correct it rather than losing what they typed. */
  function handleRename(): void {
    if (nameDraft === null || renaming) return;

    setRenaming(true);
    setSyncDeviceName(nameDraft)
      .then((stored) => {
        dispatch({ type: "renamed", name: stored });
        setNameDraft(null);
      })
      .catch((error: unknown) => {
        dispatch({ type: "failure", message: describeSyncError(error) });
      })
      .finally(() => {
        setRenaming(false);
      });
  }

  const thisDevice = state.status?.this_device ?? null;
  const runningPeerId = state.running?.peerId ?? null;
  const discoveredList = Object.values(state.discovered);

  /** Prefills the peer-id field from a "Nearby devices" row. Never pairs on
   *  click (R104) — the code still has to be typed, read off the other
   *  device's own pairing screen. */
  function handlePickDiscovered(peerId: string): void {
    setPeerIdInput(peerId);
  }

  return (
    <div className="flex flex-col gap-4">
      <QrPairPanel />

      <div className="flex flex-col gap-2">
        <h3 className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">This device</h3>
        {thisDevice === null ? (
          <p className="font-mono text-xs text-fg-faint">Reading this device’s identity…</p>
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
                  if (e.key === "Enter") handleRename();
                  if (e.key === "Escape") setNameDraft(null);
                }}
              />
              <Button
                type="button"
                size="sm"
                onClick={handleRename}
                disabled={renaming || nameDraft === null || nameDraft.trim() === "" || nameDraft === thisDevice.name}
              >
                {renaming ? "Renaming…" : "Rename"}
              </Button>
            </div>
            <p className="font-mono text-xs text-fg-dim">
              ID: <span className="select-all text-fg">{thisDevice.peer_id}</span>
            </p>
            <p className="font-mono text-xs text-fg-faint">
              Read this ID on the other device when pairing. Renaming affects new pairings only — a
              device already paired with this one keeps the name it recorded then.
            </p>
          </>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">Paired devices</h3>
        {state.peers.length === 0 ? (
          <p className="font-mono text-xs text-fg-faint">No devices paired yet.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {state.peers.map((peer) => (
              <li key={peer.peer_id} className="flex flex-wrap items-center gap-3">
                <span className="font-mono text-sm text-fg">{peer.name}</span>
                <StatusDot className={peer.online ? "text-good" : "text-fg-faint"}>
                  {peer.online ? "Online" : "Offline"}
                </StatusDot>
                <Select value={peer.auto_sync} onValueChange={(v) => handleAutoSync(peer.peer_id, v as AutoSync)}>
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
                {peer.online && (
                  <Button type="button" size="sm" emphasis="info" filled onClick={() => setBrowsePeerId(peer.peer_id)}>
                    Browse
                  </Button>
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" size="icon-sm" aria-label={`More actions for ${peer.name}`}>
                      <EllipsisIcon aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      disabled={isSyncNowDisabled(runningPeerId)}
                      onSelect={() => handleSyncNow(peer.peer_id)}
                    >
                      {syncNowButtonLabel(peer.peer_id, runningPeerId)}
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => handleUnpair(peer.peer_id)}>
                      Unpair
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            ))}
          </ul>
        )}

        {state.running ? (
          <p className="font-mono text-xs text-fg-dim">
            Syncing with {peerDisplayName(state.peers, state.running.peerId)} —{state.running.phase}
            {state.running.total !== null
              ? ` (${state.running.done}/${state.running.total})`
              : ` (${state.running.done})`}
          </p>
        ) : null}

        {lastResultSummary ? <p className="font-mono text-xs text-fg-dim">{lastResultSummary}</p> : null}

        {state.lastError ? <p className="font-mono text-xs text-brand-accent">{state.lastError}</p> : null}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">Pair a new device</h3>

        <Button type="button" size="sm" onClick={handleShowCode} className="w-fit">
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

        <div className="flex flex-col gap-1.5">
          <h4 className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">Nearby devices</h4>
          {discoveredList.length === 0 ? (
            <p className="font-mono text-xs text-fg-faint">No unpaired devices visible</p>
          ) : (
            // Full-size buttons, not a text link: picking the other device is
            // the step pairing starts with (Isaac 2026-10-27: "the smallest
            // thing on the screen").
            <ul className="flex flex-col gap-1.5">
              {discoveredList.map((peer) => (
                <li key={peer.peer_id}>
                  <Button
                    type="button"
                    size="sm"
                    emphasis={peerIdInput === peer.peer_id ? "info" : undefined}
                    filled={peerIdInput === peer.peer_id}
                    onClick={() => handlePickDiscovered(peer.peer_id)}
                  >
                    {peer.name || peer.peer_id} <span className="text-fg-faint">(v{peer.protocol_version})</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <label htmlFor="idl1-settings-peer-id" className="font-mono text-xs text-fg-dim">
          Device id
        </label>
        <Input
          id="idl1-settings-peer-id"
          type="text"
          className="max-w-64"
          value={peerIdInput}
          onChange={(event) => setPeerIdInput(event.target.value)}
          placeholder="the id shown on the other device"
        />

        <label htmlFor="idl1-settings-pair-code" className="font-mono text-xs text-fg-dim">
          Pairing code
        </label>
        <Input
          id="idl1-settings-pair-code"
          type="text"
          className="max-w-40"
          value={codeInput}
          onChange={(event) => setCodeInput(event.target.value)}
          placeholder="123 456"
        />
        {codeInput.length > 0 || peerIdInput.length > 0
          ? formIssues.map((issue) => (
              <p key={issue.path} className="font-mono text-xs text-brand-accent">
                {issue.message}
              </p>
            ))
          : null}
        <Button type="button" emphasis="info" filled onClick={handlePair} disabled={formHasErrors || pairing} className="w-fit">
          {pairButtonLabel(pairing)}
        </Button>
      </div>
      {browsePeerId !== null && (
        <BrandSheet
          open
          onOpenChange={(open) => {
            if (!open) setBrowsePeerId(null);
          }}
          title={`Browse ${state.peers.find((p) => p.peer_id === browsePeerId)?.name ?? "device"}`}
          className="sm:max-w-2xl"
        >
          <PeerLibraryPanel peerId={browsePeerId} peerName={state.peers.find((p) => p.peer_id === browsePeerId)?.name ?? "device"} />
        </BrandSheet>
      )}
    </div>
  );
}
