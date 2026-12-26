import type { ChannelSummary } from "../../../../ipc/catalog";
import type { UnitLabel, Window } from "../../../../ipc/workbook";
import type { HostVarPayload, WindowDescriptor } from "../host/protocol";
import { extractCalls } from "../model/jsCellCalls";
import type { DataCall } from "../plotForm/grammar";
import type { ChartKind } from "../plotForm/types";

/** One selected window's data, ready to draw. */
export interface WindowPart<D> {
  descriptor: WindowDescriptor;
  data: D;
}

/** The workbook's definitions that have an axis, with their units where the
 *  last evaluation gave one. */
export interface Definitions {
  names: ReadonlySet<string>;
  units: ReadonlyMap<string, UnitLabel>;
}

/** How one chart kind gets its data: `A` is what the cell asks for, `Q` the
 *  request for one session, `D` one window's answer. A kind whose cell draws
 *  time series tiles instead (`time`) has no entry. */
export interface ChartType<A extends unknown[], Q, D> {
  kind: ChartKind;
  /** What the cell asks for, or null when it isn't this kind. */
  argsOf: (code: string) => A | null;
  /** The sandbox variable the cell's data call reads. */
  hostVar: (...args: A) => string;
  /** The session channels it draws; a session lacking one can't draw it. */
  channels: (...args: A) => string[];
  /** Everything the answer depends on: a changed request is fetched again.
   *  `channels` are the session's own, in the order {@link channels} names them. */
  request: (args: A, channels: ChannelSummary[], definitions: Definitions) => Q;
  /** Why the request can't be made, for the person to read, or null. */
  refusal?: (request: Q) => string | null;
  fetch: (request: Q, window: Window, workbookId: string) => Promise<D>;
  /** All selected windows' answers as one sandbox variable. */
  payload: (request: Q, parts: readonly WindowPart<D>[]) => HostVarPayload;
}

/** `argsOf` and `hostVar` for a kind named by a data call. A cell with several
 *  of the call binds the first. */
export function fromCall<A extends unknown[]>(call: DataCall<A>): Pick<ChartType<A, unknown, unknown>, "argsOf" | "hostVar"> {
  return { argsOf: (code) => extractCalls(code, call)[0] ?? null, hostVar: call.key };
}

/** CSS px. Data is sized for this rather than a cell's measured width, so a
 *  resize never fetches. */
export const NOMINAL_CELL_WIDTH_PX = 800;
