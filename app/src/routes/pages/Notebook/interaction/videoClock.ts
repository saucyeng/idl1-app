/** Who drives playback. While playing over footage, the first `video` cell does: each frame it
 *  presents sets the cursor. Without footage at the cursor, the animation clock does. While paused,
 *  the cursor drives the video, but hovering never does. */
import type { ScannedCell } from "../model/cells";
import type { VideoAtTime } from "../model/videoSpan";

export type ClockSource = { kind: "raf" } | { kind: "video"; cellId: string; blobSha256: string };

/** The cell that drives playback, or null. */
export function masterVideoCellId(cells: readonly ScannedCell[]): string | null {
  for (const cell of cells) {
    if (cell.kind === "video" && cell.id !== null) return cell.id;
  }
  return null;
}

/** `unplayable` are the videos this device has no decoder for; the animation clock runs over them. */
export function clockSourceFor(playing: boolean, masterCellId: string | null, at: VideoAtTime, unplayable: ReadonlySet<string> = new Set()): ClockSource {
  if (!playing || masterCellId === null || at.kind !== "video" || unplayable.has(at.link.blob_sha256)) return { kind: "raf" };
  return { kind: "video", cellId: masterCellId, blobSha256: at.link.blob_sha256 };
}

/** Session µs of a presented frame, or null for a bad time, on which `BigInt` would throw. */
export function mediaTimeToSessionUs(mediaTimeS: number, offsetS: number): bigint | null {
  const us = Math.round((mediaTimeS + offsetS) * 1e6);
  return Number.isFinite(us) ? BigInt(us) : null;
}

/** Seconds. */
export function sessionUsToS(tUs: bigint | number): number {
  return Number(tUs) / 1e6;
}

export type SeekTrigger = "hover" | "pin" | "drag" | "settle";

/** `fast` lands on the nearest keyframe. `videoTimeS` in seconds. */
export interface SeekCommand {
  mode: "fast" | "exact";
  videoTimeS: number;
}

/** What the video should do when the cursor moves, or null. */
export function seekFor(trigger: SeekTrigger, playing: boolean, at: VideoAtTime): SeekCommand | null {
  if (playing || trigger === "hover" || at.kind !== "video") return null;
  return { mode: trigger === "drag" ? "fast" : "exact", videoTimeS: at.videoTimeS };
}
