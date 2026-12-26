import { listDeviceFiles, listRecentDeviceFiles } from "../../../ipc/device";
import type { DeviceFile } from "../../../ipc/device";
import { listSessions } from "../../../ipc/catalog";
import { links } from "../../../shell/links";
import { dispatchRideFlow, fileStartMs } from "../../../shell/rideFlow";
import type { Transfer, TransferBatch } from "../../../shell/rideFlow";
import { createStore } from "../../../state/createStore";
import { describeLoggerError } from "../../../state/loggerErrors";
import { prefsStore } from "../../../state/prefs";
import { downloadRides, isTransferring } from "./transfers";
import type { RideFile } from "./transfers";

/** The last look for rides on a logger that the library doesn't have. */
export type Check = { deviceId: string | null } & (
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "ready"; files: RideFile[] }
  | { phase: "failed"; error: string }
);

export const check = createStore<Check>({ deviceId: null, phase: "idle" });

/** The files the library has no session for. One the logger gave no session id
 *  can't be in it. */
export function newFiles(files: DeviceFile[], known: ReadonlySet<string>): DeviceFile[] {
  return files.filter((file) => file.session_id === null || !known.has(file.session_id));
}

/** Looks for new rides over Bluetooth. Firmware that can't list its files that
 *  way lists them over WiFi, but not when `automatic`: that would put the
 *  logger in WiFi mode by itself. */
export async function checkLogger(deviceId: string, automatic = false): Promise<void> {
  const last = check.get();
  if (last.deviceId === deviceId && last.phase === "checking") return;
  check.set({ deviceId, phase: "checking" });
  let next: Check;
  try {
    const files = await listRecentDeviceFiles(deviceId)
      .then((recent) => recent.files)
      .catch((error: unknown) => (automatic ? Promise.reject(error) : listDeviceFiles(deviceId)));
    const known = new Set((await listSessions()).map((session) => session.session_id));
    next = { deviceId, phase: "ready", files: newFiles(files, known).map((f) => ({ name: f.name, sizeBytes: f.size_bytes })) };
  } catch (error) {
    next = { deviceId, phase: "failed", error: describeLoggerError(error) };
  }
  if (check.get().deviceId === deviceId) check.set(next);
}

/** Puts away the result of a finished check and download. */
export function dismiss(deviceId: string): void {
  check.set({ deviceId, phase: "idle" });
  dispatchRideFlow({ type: "BATCH_DISMISS" });
}

/** Loggers whose automatic download failed. It stays off for them until one
 *  succeeds or the app restarts: a transfer that fails each time must not put
 *  the logger in WiFi mode on every reconnect. */
const held = new Set<string>();

/** Downloads new rides found on `deviceId`. */
export async function downloadNew(deviceId: string, files: RideFile[]): Promise<boolean> {
  if (isTransferring()) return false;
  check.set({ deviceId, phase: "idle" });
  const whole = await downloadRides(deviceId, files);
  if (whole) held.delete(deviceId);
  return whole;
}

/** The logger has connected, or stopped recording: with automatic download on,
 *  fetches what is new. */
export async function loggerIdle(deviceId: string): Promise<void> {
  dismiss(deviceId);
  const { auto_download } = (await prefsStore.get()).ui;
  if (!auto_download || held.has(deviceId) || isTransferring()) return;
  await checkLogger(deviceId, true);
  const found = check.get();
  const recording = links.get().views.get(deviceId)?.status?.logging === true;
  if (found.deviceId !== deviceId || found.phase !== "ready" || found.files.length === 0 || recording) return;
  if (!(await downloadNew(deviceId, found.files))) held.add(deviceId);
}

/** What the banner's button does. */
export type BannerAction = "check" | "download" | "dismiss" | "cancel";

/** What the banner shows. */
export interface BannerView {
  text: string;
  /** Second, dimmer line, or null. */
  detail: string | null;
  /** The button, or null while busy. */
  action: { kind: BannerAction; label: string } | null;
  /** 0–1 through the whole download, or null when there is none. */
  fraction: number | null;
  /** `accent` something to do, `good` finished cleanly, `warn` finished with
   *  something to read, `bad` the check failed. */
  tone: "accent" | "good" | "warn" | "bad" | "plain";
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Bytes as MB (10^6) with one decimal. */
export function mb(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

const totalBytes = (files: { sizeBytes: number }[]) => files.reduce((sum, f) => sum + f.sizeBytes, 0);

/** When a ride was recorded, in `timeZone` (this device's when omitted). */
export function rideWhen(name: string, timeZone?: string): string {
  const startMs = fileStartMs(name);
  return startMs === null ? "No GPS time" : new Date(startMs).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone });
}

/** The banner: the download if there is one to show, else the check. */
export function bannerView(state: Check, batch: TransferBatch | null, rows: Transfer[]): BannerView {
  if (batch !== null) return batch.state === "running" ? runningView(rows) : endedView(batch, rows);
  switch (state.phase) {
    case "idle":
      return { text: "Check the logger for new sessions", detail: null, action: { kind: "check", label: "Check" }, fraction: null, tone: "plain" };
    case "checking":
      return { text: "Checking the logger…", detail: null, action: null, fraction: null, tone: "plain" };
    case "failed":
      return { text: "Couldn't check the logger", detail: state.error, action: { kind: "check", label: "Retry" }, fraction: null, tone: "bad" };
    case "ready":
      if (state.files.length === 0) {
        return { text: "Everything on the logger is in your library", detail: null, action: { kind: "dismiss", label: "OK" }, fraction: null, tone: "good" };
      }
      return {
        text: `${plural(state.files.length, "new session", "new sessions")} on the logger`,
        detail: mb(totalBytes(state.files)),
        action: { kind: "download", label: "Download" },
        fraction: null,
        tone: "accent",
      };
  }
}

function runningView(rows: Transfer[]): BannerView {
  const current = ["downloading", "queued", "importing"].map((status) => rows.find((r) => r.status === status)).find((r) => r !== undefined);
  const received = rows.reduce((sum, r) => sum + (r.status === "queued" || r.status === "downloading" ? Math.min(r.doneBytes, r.sizeBytes) : r.sizeBytes), 0);
  const total = totalBytes(rows);
  const count = `${current === undefined ? rows.length : rows.indexOf(current) + 1} of ${rows.length}`;
  const importing = current === undefined || current.status === "importing";
  return {
    text: `${importing ? "Importing" : "Downloading"} ${count}`,
    detail: current === undefined ? null : importing ? current.name : `${current.name} · ${mb(current.doneBytes)} of ${mb(current.sizeBytes)}`,
    action: { kind: "cancel", label: "Cancel" },
    fraction: total > 0 ? received / total : null,
    tone: "plain",
  };
}

function endedView({ state, left, warnings }: TransferBatch, rows: Transfer[]): BannerView {
  const failed = rows.filter((r) => r.status === "failed");
  const details = [
    failed.length > 0 && `${plural(failed.length, "file", "files")} failed: ${failed.map((f) => `${f.name} (${f.failedStep === "import" ? "import failed: " : ""}${f.error})`).join("; ")}`,
    ...warnings,
    state === "stopped"
      ? "Download stopped; the rest stay on the logger for next time"
      : left > 0 && `${plural(left, "file wasn't", "files weren't")} downloaded; ${left === 1 ? "it stays" : "they stay"} on the logger for next time`,
  ].filter((text) => typeof text === "string");
  return {
    text: `${plural(rows.length - failed.length, "ride", "rides")} added · notes in the Data tab`,
    detail: details.join(" · ") || null,
    action: { kind: "dismiss", label: "OK" },
    fraction: null,
    tone: details.length > 0 ? "warn" : "good",
  };
}
