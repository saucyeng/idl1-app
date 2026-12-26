/** What the page and the sandbox `<iframe>` that runs `js` cells say to each
 *  other. The sandbox bundles this file, so it may import types only from the
 *  modules that call the backend. */
import { AxisKind, type AxisKindValue } from "../../../../ipc/hostChannel";
import type { Span, UnitLabel } from "../../../../ipc/workbook";

/** One selected window, as a chart names and colours it. */
export interface WindowDescriptor {
  sessionId: string;
  span: Span;
  /** A colour token name, `--chart-1` to `--chart-8`. */
  colour: string;
  label: string;
}

/** A host variable's value. A table's columns and a raster's pixels are
 *  transferred, not copied, so building one uses up its buffers. The sandbox
 *  turns a table into an array of records and sets `props` and `windows` on
 *  that array. */
export type HostVarPayload =
  | { kind: "json"; value: unknown }
  | {
      kind: "table";
      length: number;
      /** `Float64Array` bytes by field name. */
      columns: Record<string, ArrayBuffer>;
      windows: WindowDescriptor[];
      props: Record<string, unknown>;
    }
  | { kind: "raster"; frames: RasterFramePayload[]; windows: WindowDescriptor[]; props: Record<string, unknown> };

/** One window's picture. */
export interface RasterFramePayload {
  /** Index into the payload's `windows`. */
  windowIndex: number;
  pixelWidth: number;
  pixelHeight: number;
  /** [min, max], seconds. */
  xDomain: [number, number];
  /** [min, max], Hz. */
  yDomain: [number, number];
  /** RGBA, row-major, top row first. */
  pixels: ArrayBuffer;
}

export interface SandboxCell {
  id: string;
  code: string;
}

export type HostToSandboxMessage =
  | { type: "init" }
  | { type: "setCells"; cells: SandboxCell[] }
  | { type: "setHostVar"; name: string; value: HostVarPayload }
  /** Evaluates one `${...}` in prose; `spanId` comes back with the answer. */
  | { type: "evalInline"; spanId: string; expr: string }
  /** One gesture frame, applied to the cell's picture as it stands. */
  | { type: "transform"; cellId: string; translateXPx: number; scaleX: number }
  /** Where the cell's picture goes, in viewport CSS px. */
  | { type: "layout"; cellId: string; top: number; left: number; width: number }
  | { type: "ping"; nonce: number }
  | { type: "teardown" };

export type SandboxToHostMessage =
  | { type: "ready" }
  | { type: "pong"; nonce: number }
  | { type: "cellRendered"; cellId: string; heightPx: number }
  | { type: "cellError"; cellId: string; message: string }
  | { type: "inlineResult"; spanId: string; text: string }
  | { type: "spanError"; spanId: string; message: string };

/** Checks what arrives from the sandbox, which runs untrusted code. */
export function isHostMessage(msg: unknown): msg is SandboxToHostMessage {
  if (typeof msg !== "object" || msg === null) return false;
  const m = msg as Record<string, unknown>;
  switch (m.type) {
    case "ready":
      return true;
    case "pong":
      return typeof m.nonce === "number";
    case "cellRendered":
      return typeof m.cellId === "string" && typeof m.heightPx === "number";
    case "cellError":
      return typeof m.cellId === "string" && typeof m.message === "string";
    case "inlineResult":
      return typeof m.spanId === "string" && typeof m.text === "string";
    case "spanError":
      return typeof m.spanId === "string" && typeof m.message === "string";
    default:
      return false;
  }
}

/** The buffers to move, not copy, when `payload` is posted. */
export function transferList(payload: HostVarPayload): ArrayBuffer[] {
  switch (payload.kind) {
    case "json":
      return [];
    case "table":
      return Object.values(payload.columns);
    case "raster":
      return payload.frames.map((frame) => frame.pixels);
  }
}

/** Several windows' rows as one set of columns. `w` is each row's index into
 *  `windows`. */
export interface JoinedColumns<K extends string> {
  length: number;
  columns: Record<K | "w", Float64Array>;
  windows: WindowDescriptor[];
}

/** Puts each window's columns end to end. With `breaks`, an all-NaN row
 *  between windows stops a line joining one window's end to the next one's
 *  start. A window's rows are as many as its shortest column. */
export function joinWindows<K extends string>(
  parts: readonly { descriptor: WindowDescriptor; columns: Record<K, Float64Array> }[],
  { breaks }: { breaks: boolean }
): JoinedColumns<K> {
  const names = Object.keys(parts[0]?.columns ?? {}) as K[];
  const lengths = parts.map(({ columns }) => Math.min(...names.map((name) => columns[name].length)));
  const gap = breaks ? 1 : 0;
  const length = lengths.reduce((sum, n) => sum + n, 0) + gap * Math.max(0, parts.length - 1);
  const joined = Object.fromEntries([...names, "w"].map((name) => [name, new Float64Array(length).fill(NaN)])) as Record<K | "w", Float64Array>;
  let at = 0;
  parts.forEach(({ columns }, windowIndex) => {
    for (const name of names) joined[name].set(columns[name].subarray(0, lengths[windowIndex]), at);
    joined.w.fill(windowIndex, at, at + lengths[windowIndex]);
    at += lengths[windowIndex] + gap;
  });
  return { length, columns: joined, windows: parts.map((p) => p.descriptor) };
}

/** `joined` as a host variable. The columns are copied, so the caller's stay
 *  readable after the send. */
export function tablePayload({ length, columns, windows }: JoinedColumns<string>, props: Record<string, unknown> = {}): HostVarPayload {
  const buffers = Object.entries(columns).map(([name, column]) => [name, column.slice().buffer as ArrayBuffer]);
  return { kind: "table", length, columns: Object.fromEntries(buffers), windows, props };
}

/** `unit` as cell code reads it: its text, and whether an empty text means
 *  dimensionless or not known. */
export function unitProps(unit: UnitLabel | null): { unit: string; unitState: UnitLabel["state"] } {
  return { unit: unit?.state === "known" ? unit.text : "", unitState: unit?.state ?? "unknown" };
}

/** One window of a channel. */
export interface WindowSeries {
  descriptor: WindowDescriptor;
  /** The axis: seconds, or whatever the channel's `AxisKind` says. */
  t: Float64Array;
  v: Float64Array;
}

/** Several windows of one channel, joined with breaks. */
export interface CombinedChannelSeries {
  length: number;
  t: Float64Array;
  v: Float64Array;
  /** `t` since its own window's first sample, so laps lie on top of each other. */
  tr: Float64Array;
  /** Index into `windows`; NaN in a break row. */
  w: Float64Array;
  windows: WindowDescriptor[];
}

export function combineChannelWindows(series: readonly WindowSeries[]): CombinedChannelSeries {
  const parts = series.map(({ descriptor, t, v }) => ({ descriptor, columns: { t, v, tr: t.map((at) => at - t[0]) } }));
  const { length, columns, windows } = joinWindows(parts, { breaks: true });
  return { length, t: columns.t ?? new Float64Array(0), v: columns.v ?? new Float64Array(0), tr: columns.tr ?? new Float64Array(0), w: columns.w, windows };
}

/** A channel as a host variable, its axis column named for what it holds: a
 *  lap number or a frequency isn't a time, and has no `tr`. */
export function channelPayload({ length, t, v, tr, w, windows }: CombinedChannelSeries, unit: UnitLabel, axisKind: AxisKindValue): HostVarPayload {
  const columns: Record<string, Float64Array> = axisKind === AxisKind.Lap ? { lap: t, v, w } : axisKind === AxisKind.Frequency ? { f: t, v, w } : { t, v, tr, w };
  return tablePayload({ length, columns, windows }, unitProps(unit));
}
