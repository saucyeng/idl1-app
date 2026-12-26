import { createStore } from "../state/createStore";
import { formatBytes } from "../state/format";
import { asRecord, savedValue } from "../state/savedValue";

/** Where one file from the logger is. */
export type TransferStatus = "queued" | "downloading" | "importing" | "imported" | "failed";

/** One ride on its way from the logger into the library. */
export interface Transfer {
  /** The logger's file name; also the ride's draft key until it imports. */
  name: string;
  /** Bytes. */
  sizeBytes: number;
  status: TransferStatus;
  /** Bytes received so far. */
  doneBytes: number;
  /** When its download began, ms since the Unix epoch. */
  startedAtMs: number | null;
  /** Set once imported. */
  sessionId: string | null;
  /** Set when it failed, with the step that did. */
  error: string | null;
  failedStep: "download" | "import" | null;
}

/** The rides being downloaded together, or the last ones that were. */
export interface TransferBatch {
  deviceId: string;
  state: "running" | "stopped" | "finished";
  /** Files neither downloaded nor failed when it ended: still on the logger. */
  left: number;
  /** What needs saying about rides that did import. */
  warnings: string[];
}

/** What the rider has typed for one ride. */
export interface RideDraft {
  title: string;
  notes: string;
  /** Written to the session since the last edit. */
  saved: boolean;
}

/** The rides coming in from the logger, and the ride form that slides up over
 *  any screen to take notes on them. */
export interface RideFlowState {
  /** The latest batch's files; they stay listed after it ends. */
  rows: Transfer[];
  /** Null once the rider has seen how it ended. */
  batch: TransferBatch | null;
  /** By key: a download's file name, or `session:<id>` for a ride opened
   *  from the library. */
  drafts: Record<string, RideDraft>;
  /** The ride the form shows, by key, or null when closed. */
  open: string | null;
  /** Full screen (true) or the bottom half (false). */
  expanded: boolean;
  /** A bike name the form asked to make the logger's default; the Logger
   *  screen puts it in its settings draft and clears it. */
  pendingLoggerBike: string | null;
  /** The ride the form will slide up for once its first bytes arrive: a
   *  download that fails before then opens nothing. */
  autoOpen: string | null;
}

export const initialRideFlow: RideFlowState = { rows: [], batch: null, drafts: {}, open: null, expanded: false, pendingLoggerBike: null, autoOpen: null };

/** Actions. */
export type RideFlowAction =
  | { type: "BATCH_START"; deviceId: string; files: { name: string; sizeBytes: number }[] }
  | { type: "BATCH_END"; stopped: boolean }
  | { type: "BATCH_DISMISS" }
  | { type: "STARTED"; name: string; atMs: number }
  | { type: "PROGRESS"; name: string; doneBytes: number }
  | { type: "IMPORTING"; name: string }
  | { type: "IMPORTED"; name: string; sessionId: string; warnings: string[] }
  | { type: "FAILED"; name: string; error: string; step: "download" | "import" }
  | { type: "OPEN"; key: string; expanded: boolean }
  | { type: "CLOSE" }
  | { type: "EXPAND"; expanded: boolean }
  | { type: "DRAFT"; key: string; title?: string; notes?: string }
  | { type: "DRAFT_SAVED"; key: string; title: string; notes: string }
  | { type: "LOGGER_BIKE"; name: string | null };

/** The key for a ride opened from the library. */
export function sessionKey(sessionId: string): string {
  return `session:${sessionId}`;
}

/** The session behind `key`, once there is one. */
export function sessionIdFor(state: RideFlowState, key: string): string | null {
  if (key.startsWith("session:")) return key.slice("session:".length);
  return state.rows.find((r) => r.name === key)?.sessionId ?? null;
}

/** A logger file's start, UTC ms, from its name: the firmware renames each
 *  file to its UTC start (`2026-10-16_14-05-12.idl1`) once GPS gives the
 *  time. `null` for a file still named `tmp_…` (no GPS fix). */
export function fileStartMs(name: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})\./.exec(name);
  if (m === null) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, s);
}

/** Local calendar day of a UTC-ms instant, as `YYYY-M-D`. */
function localDay(ms: number): string {
  const t = new Date(ms);
  return `${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()}`;
}

/** The form slides up by itself for a single ride, or for rides all from
 *  the same local day; anything else waits in the Data tab. */
export function autoOpens(files: { name: string }[]): boolean {
  if (files.length === 1) return true;
  const starts = files.map((f) => fileStartMs(f.name));
  if (files.length === 0 || starts.some((t) => t === null)) return false;
  return new Set(starts.map((t) => localDay(t as number))).size === 1;
}

/** Which ride the form opens on: the latest by start time (the one just
 *  ridden), else the last listed. */
function autoOpenTarget(files: { name: string }[]): string {
  const timed = files.map((f) => ({ name: f.name, t: fileStartMs(f.name) ?? -Infinity }));
  return timed.reduce((a, b) => (b.t >= a.t ? b : a)).name;
}

/** Drafts with unsaved edits whose session exists, ready to write. */
export function draftsToSave(state: RideFlowState): { key: string; sessionId: string; draft: RideDraft }[] {
  return Object.entries(state.drafts)
    .filter(([, d]) => !d.saved)
    .flatMap(([key, draft]) => {
      const sessionId = sessionIdFor(state, key);
      return sessionId === null ? [] : [{ key, sessionId, draft }];
    });
}

function setRow(state: RideFlowState, name: string, patch: Partial<Transfer>): RideFlowState {
  return { ...state, rows: state.rows.map((r) => (r.name === name ? { ...r, ...patch } : r)) };
}

/** Pure reducer. */
export function rideFlowReducer(state: RideFlowState, action: RideFlowAction): RideFlowState {
  switch (action.type) {
    case "BATCH_START": {
      const rows = action.files.map(({ name, sizeBytes }): Transfer => ({
        name, sizeBytes, status: "queued", doneBytes: 0, startedAtMs: null, sessionId: null, error: null, failedStep: null,
      }));
      const batch: TransferBatch = { deviceId: action.deviceId, state: "running", left: 0, warnings: [] };
      const autoOpen = autoOpens(action.files) && state.open === null ? autoOpenTarget(action.files) : null;
      return { ...state, rows, batch, autoOpen };
    }
    case "BATCH_END": {
      if (state.batch === null) return state;
      const rows = state.rows.filter((r) => r.status !== "queued" && r.status !== "downloading");
      const left = state.rows.length - rows.length;
      return { ...state, rows, batch: { ...state.batch, state: action.stopped ? "stopped" : "finished", left }, autoOpen: null };
    }
    case "BATCH_DISMISS":
      return state.batch?.state === "running" ? state : { ...state, batch: null };
    case "STARTED":
      return setRow(state, action.name, { status: "downloading", startedAtMs: action.atMs });
    case "PROGRESS": {
      const next = setRow(state, action.name, { status: "downloading", doneBytes: action.doneBytes });
      if (action.name !== state.autoOpen || action.doneBytes <= 0 || state.open !== null) return next;
      return { ...next, open: action.name, expanded: false, autoOpen: null };
    }
    case "IMPORTING":
      return setRow(state, action.name, { status: "importing" });
    case "IMPORTED": {
      // From here the ride is a session: its draft and the open form follow
      // the session key, so a draft kept across a restart still finds it.
      const next = setRow(state, action.name, { status: "imported", sessionId: action.sessionId });
      const batch = next.batch && { ...next.batch, warnings: [...next.batch.warnings, ...action.warnings] };
      const key = sessionKey(action.sessionId);
      const { [action.name]: draft, ...rest } = next.drafts;
      const drafts = draft === undefined ? next.drafts : { ...rest, [key]: draft };
      return { ...next, batch, drafts, open: next.open === action.name ? key : next.open };
    }
    case "FAILED": {
      const next = setRow(state, action.name, { status: "failed", error: action.error, failedStep: action.step });
      return action.name === state.autoOpen ? { ...next, autoOpen: null } : next;
    }
    case "OPEN":
      return { ...state, open: action.key, expanded: action.expanded };
    case "CLOSE":
      return { ...state, open: null, expanded: false };
    case "EXPAND":
      return { ...state, expanded: action.expanded };
    case "DRAFT": {
      const prev = state.drafts[action.key] ?? { title: "", notes: "", saved: true };
      const next = { title: action.title ?? prev.title, notes: action.notes ?? prev.notes, saved: false };
      return { ...state, drafts: { ...state.drafts, [action.key]: next } };
    }
    case "DRAFT_SAVED": {
      const cur = state.drafts[action.key];
      // Typed again while the save was in flight: still unsaved.
      if (cur === undefined || cur.title !== action.title || cur.notes !== action.notes) return state;
      return { ...state, drafts: { ...state.drafts, [action.key]: { ...cur, saved: true } } };
    }
    case "LOGGER_BIKE":
      return { ...state, pendingLoggerBike: action.name };
  }
}

/** Unsaved drafts only: once a draft is in its session's `session.json`
 *  the disk copy is the truth, and the phone keeps nothing. */
export function draftsToKeep(state: RideFlowState): Record<string, RideDraft> {
  return Object.fromEntries(Object.entries(state.drafts).filter(([, d]) => !d.saved));
}

/** Notes typed before their ride finished importing survive the app closing. */
const keptDrafts = savedValue<Record<string, RideDraft>>("idl1.rideDrafts", {}, (raw) => asRecord(raw) as Record<string, RideDraft> | undefined);

/** The transfers and the ride form, shared by every screen. */
export const rideFlow = createStore<RideFlowState>({ ...initialRideFlow, drafts: keptDrafts.read() });

/** Applies `action` to {@link rideFlow}. */
export function dispatchRideFlow(action: RideFlowAction): void {
  const before = rideFlow.get();
  const next = rideFlowReducer(before, action);
  if (next.drafts !== before.drafts) keptDrafts.write(draftsToKeep(next));
  rideFlow.set(next);
}

/** Speed over `elapsedMs`, or "—" when no time has passed. */
export function formatTransferRate(doneBytes: number, elapsedMs: number): string {
  if (elapsedMs <= 0) return "—";
  return `${(doneBytes / 1024 / (elapsedMs / 1000)).toFixed(1)} KB/s`;
}

/** Where `row` is, in words. */
export function transferText(row: Transfer, nowMs: number): string {
  switch (row.status) {
    case "queued":
      return `Waiting · ${formatBytes(row.sizeBytes)}`;
    case "downloading": {
      const percent = row.sizeBytes > 0 ? Math.min(99, Math.floor((row.doneBytes / row.sizeBytes) * 100)) : 0;
      return `Downloading ${percent}%${row.startedAtMs === null ? "" : ` · ${formatTransferRate(row.doneBytes, nowMs - row.startedAtMs)}`}`;
    }
    case "importing":
      return "Importing";
    case "imported":
      return "Downloaded";
    case "failed":
      return `${row.failedStep === "import" ? "Import" : "Download"} failed: ${row.error ?? "unknown error"}`;
  }
}
