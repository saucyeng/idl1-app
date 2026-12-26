import { Channel, invoke } from "@tauri-apps/api/core";

import type { ConnectionInfo, DeviceStatus } from "./device";
import type { IpcError } from "./ipcError";

/** What a logger's link is doing (C3 §3.8). `idle`: no longer wanted. */
export type LinkPhase = "idle" | "seeking" | "returning" | "connecting" | "ready" | "wifi" | "handed_off";

/** One logger's link, as its owner in Rust reports it. */
export interface LinkView {
  device_id: string;
  /** What connect reported, once it has connected. */
  info: ConnectionInfo | null;
  phase: LinkPhase;
  /** The last status the logger sent. */
  status: DeviceStatus | null;
  /** When `status` arrived, ms since the Unix epoch. */
  status_at_ms: number | null;
  /** Record was asked for and isn't carried out yet. */
  pending_record: boolean;
  /** The last connect failure, cleared on connect. */
  error: IpcError | null;
}

/** Every logger's view now, then each change. */
export async function linkWatch(onView: (view: LinkView) => void): Promise<void> {
  const channel = new Channel<LinkView>();
  channel.onmessage = onView;
  return invoke<void>("link_watch", { onView: channel });
}

/** Connects to this logger and keeps it connected until `disconnectDevice`. */
export async function linkPair(deviceId: string): Promise<void> {
  return invoke<void>("link_pair", { deviceId });
}

/** Every logger that isn't connected tries now. */
export async function linkKick(): Promise<void> {
  return invoke<void>("link_kick");
}
