/** Values cells can use by name: every definition, and the ambient `laps`,
 *  `session` and `cursor`. The engine can't send a value of rank 2 or more,
 *  so such a definition stays unbound. */

import type { SessionDetail } from "../../../../ipc/catalog";
import type { AxisKindValue, DecodedHostChannel } from "../../../../ipc/hostChannel";
import type { CellOutput, Window as SelectedWindow } from "../../../../ipc/workbook";
import type { Definitions } from "../charts/chartType";
import { combineChannelWindows, type WindowDescriptor } from "../host/protocol";

/** One selected window's fetch request: the wire window plus the descriptor
 *  its samples are tagged with when several windows are combined. */
export interface DefinitionWindow {
  window: SelectedWindow;
  descriptor: WindowDescriptor;
}

export interface DefinitionBindDeps {
  fetchHostChannel: (window: SelectedWindow | null, defName: string, budget: number) => Promise<DecodedHostChannel>;
}

/** What to bind for one definition. */
export type DefinitionBinding =
  /** A bare number, from the first window that answered. */
  | { kind: "scalar"; value: number }
  /** Every window's series. */
  | {
      kind: "series";
      length: number;
      t: Float64Array;
      v: Float64Array;
      tr: Float64Array;
      w: Float64Array;
      windows: WindowDescriptor[];
      axisKind: AxisKindValue;
    }
  /** An axis-less vector, or no window answered. */
  | { kind: "unbound" };

/** One window's decoded answer. */
export interface DefinitionWindowResult {
  descriptor: WindowDescriptor;
  decoded: DecodedHostChannel;
}

/** Decides what the windows' answers, in selection order, bind to. The first
 *  fixes the shape; a window that disagrees failed or is out of date. */
export function planDefinitionBinding(results: readonly DefinitionWindowResult[]): DefinitionBinding {
  if (results.length === 0) return { kind: "unbound" };
  const first = results[0].decoded;
  if (!first.hasT) {
    return first.v.length === 1 ? { kind: "scalar", value: first.v[0] } : { kind: "unbound" };
  }
  const same = results.filter((r) => r.decoded.hasT && r.decoded.axisKind === first.axisKind);
  const combined = combineChannelWindows(same.map((r) => ({ descriptor: r.descriptor, t: r.decoded.t, v: r.decoded.v })));
  return {
    kind: "series",
    length: combined.length,
    t: combined.t,
    v: combined.v,
    tr: combined.tr,
    w: combined.w,
    windows: combined.windows,
    axisKind: first.axisKind,
  };
}

/** One completed (non-stale) bind. */
export interface DefinitionBindAction {
  /** The definition's name — the identifier it is bound under. */
  name: string;
  binding: DefinitionBinding;
}

/** The `names` that appear as whole identifiers in `sources`: fetching one can
 *  evaluate a whole session per window, and most only feed tables. */
export function referencedDefinitionNames(names: readonly string[], sources: readonly string[]): string[] {
  const identifiers = new Set<string>();
  for (const source of sources) {
    for (const match of source.matchAll(/[A-Za-z_$][\w$]*/g)) identifiers.add(match[0]);
  }
  return names.filter((name) => identifiers.has(name));
}

/** Fetches `defName` over `windows`, one at a time to bound memory, and
 *  dispatches what they bind to, if anything.
 *
 *  @param budget the most points per window, up to 65536 */
export async function runDefinitionBind(
  deps: DefinitionBindDeps,
  windows: readonly DefinitionWindow[],
  defName: string,
  budget: number,
  dispatch: (action: DefinitionBindAction) => void,
  isStale: () => boolean
): Promise<void> {
  const results: DefinitionWindowResult[] = [];
  for (const w of windows) {
    try {
      results.push({ descriptor: w.descriptor, decoded: await deps.fetchHostChannel(w.window, defName, budget) });
    } catch {
      // This window contributes nothing.
    }
    if (isStale()) return;
  }
  const binding = planDefinitionBinding(results);
  if (binding.kind === "unbound") return;
  dispatch({ name: defName, binding });
}

/** One entry of `laps`. */
export interface HostLap {
  /** 1-based lap number. */
  number: number;
  /** Lap start, seconds, session-relative. */
  startT: number;
  /** Lap end, seconds, session-relative. */
  endT: number;
}

/** `laps`, in file order; empty with no session. */
export function hostLaps(detail: SessionDetail | null): HostLap[] {
  if (detail === null) return [];
  return detail.laps.map((l) => ({ number: l.lap_number, startT: l.start_time_secs, endT: l.end_time_secs }));
}

/** `session`. */
export interface HostSession {
  /** Session id. */
  id: string;
  /** Display name; omitted when empty. */
  name?: string;
  /** Session start, Unix epoch ms; 0 = unknown. */
  timestampUtcMs: number;
}

/** The `session` host variable's value for `detail` (named `name`), or `null`
 *  when there is no session (the sandbox's own startup default). */
export function hostSession(detail: SessionDetail | null, name: string): HostSession | null {
  if (detail === null) return null;
  return name === ""
    ? { id: detail.session_id, timestampUtcMs: detail.timestamp_utc_ms }
    : { id: detail.session_id, name, timestampUtcMs: detail.timestamp_utc_ms };
}

/** The `cursor` host variable's value (C2 §5.1, video overlay spec §3). */
export interface HostCursor {
  /** The shared cursor, seconds on the primary window's session clock (the
   *  same `t` a `channel(...)` row carries); `null` with no cursor. */
  t: number | null;
  /** Whether playback is running. */
  playing: boolean;
}

/** The `cursor` host variable's value for the shared cursor `tUs`
 *  (session-relative µs, `null` with none) and playback's `playing` flag. */
export function hostCursor(tUs: bigint | null, playing: boolean): HostCursor {
  return { t: tUs === null ? null : Number(tUs) / 1e6, playing };
}

/** What the primary window's evaluated cells define that a chart can draw. */
export function evaluatedDefinitions(outputs: ReadonlyMap<string, CellOutput>): Definitions {
  const defs = [...outputs.values()].flatMap((o) => (o.kind === "math" ? o.defs : []));
  return {
    names: new Set(defs.filter((d) => d.value !== null && d.value.has_t).map((d) => d.name)),
    units: new Map(defs.map((d) => [d.name, d.unit])),
  };
}
