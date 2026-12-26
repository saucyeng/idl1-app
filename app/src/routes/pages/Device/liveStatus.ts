import type { DeviceStatus } from "../../../ipc/device";
import type { LinkPhase } from "../../../ipc/link";

/** Where {@link recordingDuration} got its value from. */
export type DurationSource = "device" | "client" | "none";

/** The recording-duration reading for the hero timer and live status pane. */
export interface RecordingDuration {
  /** Milliseconds, or `null` when neither source has a value yet. */
  ms: number | null;
  source: DurationSource;
}

/** How long the recording has run: the larger of the logger's own count and
 *  `clientElapsedMs`, measured since this app first saw it recording. The
 *  logger's wins after an app restart, the app's when the logger's is stale or
 *  stuck at 0. */
export function recordingDuration(status: DeviceStatus | null, clientElapsedMs: number | null): RecordingDuration {
  const deviceS = status?.logging_elapsed_s ?? null;
  const deviceMs = deviceS === null ? null : deviceS * 1000;
  if (deviceMs !== null && (clientElapsedMs === null || deviceMs >= clientElapsedMs)) return { ms: deviceMs, source: "device" };
  if (clientElapsedMs !== null) return { ms: clientElapsedMs, source: "client" };
  return { ms: null, source: "none" };
}

/** What the dashboard says while the link is not simply up, or null. */
export function linkNote(phase: LinkPhase, downloading: boolean): { text: string; lost: boolean } | null {
  switch (phase) {
    case "seeking":
    case "connecting":
      return { text: "Lost the logger. Reconnecting…", lost: true };
    case "returning":
      return { text: "The logger is coming back. Reconnecting…", lost: false };
    case "handed_off":
      return {
        text: downloading
          ? "Downloading over WiFi · Bluetooth paused. Record stops the download and starts once the logger is back."
          : "Working over WiFi · Bluetooth paused.",
        lost: false,
      };
    default:
      return null;
  }
}
