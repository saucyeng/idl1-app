/**
 * A node's port shape label (C2 §3.7.4), read from a completed evaluation's `CellDefResult.value` — never guessed. The
 * wire carries only `HostChannelRef`'s `{length, has_t}`, so this module resolves the two shapes that pair
 * distinguishes — `[]` (one sample) and `[t]` (a time series) — and reports `"unknown"` for everything else, including
 * "no evaluation yet".
 *
 * **One shape per node, not one per selected window** (C2 §3.7.4). `GraphCanvas.tsx` decides which window's
 * `CellOutput[]` to read that `CellDefResult` from.
 */

import type { HostChannelRef } from "../../../../ipc/workbook";

/** The port shape labels this module can currently resolve. `"unknown"`
 *  covers both "not yet evaluated" and "core hasn't implemented the real
 *  §3.6 shape this value would carry" — the port never distinguishes the
 *  two, since neither can honestly display anything more specific. */
export type PortShape = "[]" | "[t]" | "unknown";

/**
 * Resolves `value` — a completed evaluation's `CellDefResult.value`, or
 * `null` for a definition with no result yet — to the port shape it
 * displays.
 */
export function shapeOf(value: HostChannelRef | null): PortShape {
  if (value === null) return "unknown";
  if (value.length === 1) return "[]";
  if (value.has_t && value.length > 1) return "[t]";
  return "unknown";
}
