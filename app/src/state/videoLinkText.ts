import type { Progress } from "../ipc/import";
import { isVideoIpcError, type VideoNoOverlapDetail } from "../ipc/video";

/** Why `fileName` couldn't be linked to a ride. `formatTime` turns UTC
 *  milliseconds into text. */
export function linkErrorText(fileName: string, error: unknown, formatTime: (utcMs: number) => string): string {
  if (!isVideoIpcError(error)) return `${fileName}: could not be linked.`;
  const detail = error.detail ?? {};
  switch (error.kind) {
    case "video_parse":
      return `${fileName} isn't an MP4 this app can read${typeof detail.reason === "string" ? ` (${detail.reason})` : ""}.`;
    case "video_no_overlap": {
      const d = detail as Partial<VideoNoOverlapDetail>;
      const span = (a?: number, b?: number) => (typeof a === "number" && typeof b === "number" ? `${formatTime(a)}–${formatTime(b)}` : "unknown");
      return `${fileName} was recorded at ${span(d.video_start_utc_ms, d.video_end_utc_ms)}, outside this session (${span(d.session_start_utc_ms, d.session_end_utc_ms)}).`;
    }
    case "video_no_time":
      return `${fileName} has no recording time, so it can't be matched to a session.`;
    default:
      return `${fileName}: ${error.message}`;
  }
}

/** How far linking `fileName` has got. */
export function linkProgressText(fileName: string, progress: Progress): string {
  if (progress.phase === "copying") {
    const pct = progress.total !== null && progress.total > 0 ? ` ${Math.floor((progress.done / progress.total) * 100)}%` : "";
    return `Copying ${fileName}${pct}`;
  }
  if (progress.phase === "probing") return `Reading ${fileName}`;
  return `${fileName}: ${progress.phase}`;
}
