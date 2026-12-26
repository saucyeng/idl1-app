import { Channel, invoke } from "@tauri-apps/api/core";

/** How far a long-running command is (C3 §1). */
export interface Progress {
  /** Units completed so far, in the unit of `phase`. */
  done: number;
  /** Units expected in total, or null when not known ahead of time. */
  total: number | null;
  /** Which part is running, e.g. "manifest", "blobs", "sessions" or
   *  "decoding" for a sync. Not localized. */
  phase: string;
}

/** What syncing with a paired device is doing. `docs/diagrams/sync.md` shows
 *  what leads from one to the next. */
export type PeerState =
  | { kind: "offline" }
  | { kind: "idle" }
  | { kind: "running"; progress: Progress }
  | { kind: "failed"; reason: string };

/** One paired device (C3 §3.9). */
export interface PeerStatus {
  peer_id: string;
  name: string;
  /** Visible on the network. */
  online: boolean;
  state: PeerState;
  auto_sync: AutoSync;
  /** What the last sync that finished did, manual or automatic, since the app
   *  started. */
  last_result: SyncResult | null;
}

/** What a paired device's rule does by itself: nothing, push what it lacks, or
 *  sync everything both ways. */
export type AutoSync = "off" | "send_new" | "mirror";

/** How a row of a peer's library compares with this library: not here,
 *  identical, or present on both with different content. */
export type Here = "absent" | "same" | "differs";

/** What one selective sync moves (library tiers §4a). Omitting `sessions`
 *  or `workbooks` means all of them. A selected session brings its raw log,
 *  processed data and videos; tracks, profiles and the bike log always
 *  travel in the chosen direction(s). */
export interface SyncSelection {
  direction: "both" | "pull" | "push";
  sessions?: string[];
  workbooks?: string[];
  /** Push only items the peer lacks entirely; never an update. Pushes only. */
  absent_only?: boolean;
}

/** One session in a peer's library (`peer_library`). */
export interface PeerLibrarySession {
  session_id: string;
  /** i64, recording start, ms since the Unix epoch, UTC. */
  timestamp_utc_ms: number;
  /** i64, ms; null when the peer's catalog has no value. */
  duration_ms: number | null;
  venue_name: string | null;
  event_name: string | null;
  rider: string | null;
  bike: string | null;
  tag: string | null;
  source_format: string;
  lap_count: number | null;
  /** Bytes on the peer: raw log + processed data + derived channels. */
  size_bytes: number;
  here: Here;
}

/** One workbook in a peer's library (`peer_library`). */
export interface PeerLibraryWorkbook {
  workbook_id: string;
  file_name: string;
  /** Bytes. */
  size_bytes: number;
  /** i64, ms since the Unix epoch. */
  updated_at_ms: number;
  here: Here;
}

/** `peer_library`'s return: the peer's sessions and workbooks, each marked
 *  against this library. */
export interface PeerLibrary {
  schema_version: number;
  sessions: PeerLibrarySession[];
  workbooks: PeerLibraryWorkbook[];
}

/** This device as others see it. */
export interface ThisDevice {
  peer_id: string;
  name: string;
}

/** One visible device this one is not paired with. */
export interface NearbyDevice {
  peer_id: string;
  /** As advertised. May be empty. */
  name: string;
  /** Shown only: pairing with an incompatible device fails in Rust. */
  protocol_version: number;
}

/** Everything the screens show about syncing (C3 §3.9). */
export interface SyncStatus {
  this_device: ThisDevice;
  paired_peers: PeerStatus[];
  /** Never holds a paired device. */
  discovered_peers: NearbyDevice[];
}

/** What one sync did (C3 §3.9). Counts and bytes are both directions together. */
export interface SyncResult {
  /** Raw logs and videos. */
  blobs_transferred: number;
  /** Workbooks merged here; one pushed is merged on the other device. */
  workbooks_merged: number;
  /** Conflict cells those merges made. */
  conflicts: number;
  sessions_updated: number;
  tracks_updated: number;
  profiles_updated: number;
  /** Bikes and bike-log entries. */
  bike_log_updated: number;
  blob_bytes: number;
  session_bytes: number;
  workbook_bytes: number;
  track_bytes: number;
  profile_bytes: number;
  bike_log_bytes: number;
  /** Length of the run, ms. */
  elapsed_ms: number;
  /** The user stopped it; the counts are what moved until then. */
  cancelled: boolean;
  /** Files that did not move, other than those in `sessions_incomplete`. */
  failed_items: number;
  /** Why the last of those did not. */
  last_failure: string | null;
  /** Sessions decoded here from their raw log because their `data.parquet`
   *  did not arrive. */
  sessions_decoded: number;
  /** Sessions this device should have received and does not hold in full,
   *  after decoding what it could. */
  sessions_incomplete: IncompleteSession[];
}

/** A session a sync did not fully deliver to this device (C3 §3.9). */
export interface IncompleteSession {
  session_id: string;
  /** Recording start, ms since epoch; `null` when the peer did not say. */
  start_utc_ms: number | null;
  /** `"data"` is the decoded file, without which the session is not listed. */
  missing: ("raw_log" | "data" | "notes")[];
  /** Why, from the last step that failed. */
  reason: string;
}

/** `start_pairing`'s return (C3 §3.9's `PairingCode`). */
export interface PairingCode {
  /** Six decimal digits, leading zeros preserved. */
  code: string;
  /** i64, ms since epoch after which the code no longer redeems. */
  expires_at_ms: number;
}

/** Sends the status now and after every change, for as long as the app runs. */
export async function watchSync(onStatus: (status: SyncStatus) => void): Promise<void> {
  const channel = new Channel<SyncStatus>();
  channel.onmessage = onStatus;
  return invoke<void>("sync_watch", { onStatus: channel });
}

/** Syncs with a paired device: `selection`, or everything both ways. Its
 *  progress is in the watched status. Rejects while one with it runs. */
export async function syncNow(peerId: string, selection?: SyncSelection): Promise<SyncResult> {
  return invoke<SyncResult>("sync_now", { peerId, selection });
}

/** Stops the sync running with a device, which keeps what has moved. */
export async function cancelSync(peerId: string): Promise<void> {
  return invoke<void>("cancel_sync", { peerId });
}

/** Reads `peerId`'s library: its sessions and workbooks, each marked
 *  against this library (library tiers §4a). Rejects `not_found` when the
 *  peer isn't visible, `sync` while it is still indexing. */
export async function peerLibrary(peerId: string): Promise<PeerLibrary> {
  return invoke<PeerLibrary>("peer_library", { peerId });
}

/** Sets what happens by itself while a paired device is visible. */
export async function setPeerAutoSync(peerId: string, rule: AutoSync): Promise<void> {
  return invoke<void>("set_peer_auto_sync", { peerId, rule });
}

/** A pairing offer as a QR code (C3 §3.9). */
export interface PairingLink {
  /** `idl1://pair?…`: the QR code's text. */
  link: string;
  /** Six decimal digits, for typing by hand. */
  code: string;
  /** i64, ms since epoch after which the code no longer redeems. */
  expires_at_ms: number;
  /** The `ip:port` addresses the link carries. */
  addrs: string[];
}

/** Starts a pairing offer and returns it as a QR link (C3 §3.9). */
export async function pairingLink(): Promise<PairingLink> {
  return invoke<PairingLink>("pairing_link");
}

/** Pairs with the device whose QR code said `link`, at the first address in it
 *  that answers. */
export async function pairWithLink(link: string): Promise<PeerStatus> {
  return invoke<PeerStatus>("pair_with_link", { link });
}

/** Offers a six-digit code, good once and briefly, for another device's
 *  {@link pairPeer}. */
export async function startPairing(): Promise<PairingCode> {
  return invoke<PairingCode>("start_pairing");
}

/** Pairs with the visible device `peerId`, which is showing `code`. */
export async function pairPeer(peerId: string, code: string): Promise<PeerStatus> {
  return invoke<PeerStatus>("pair_peer", { peerId, code });
}

/** Forgets a paired device, ending any sync with it. */
export async function unpairPeer(peerId: string): Promise<void> {
  return invoke<void>("unpair_peer", { peerId });
}

/** Renames this device and returns the name as stored. A device already paired
 *  with this one keeps the name it recorded then. Rejects a blank name. */
export async function setSyncDeviceName(name: string): Promise<string> {
  return invoke<string>("set_sync_device_name", { name });
}
