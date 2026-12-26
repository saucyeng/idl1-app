import { createStore } from "../state/createStore";

/** How full the chart tile cache is, for the status bar's meter. */
export interface MemoryUse {
  /** Bytes currently held. */
  usedBytes: number;
  /** The cap those bytes are measured against; `0` before anything is
   *  published. */
  capBytes: number;
  /** `usedBytes / capBytes`, clamped to `0`–`1`. */
  fraction: number;
}

const percent = (use: MemoryUse) => Math.round(use.fraction * 100);

/** Notifies only when the whole percent or the cap changes: a long pan puts
 *  hundreds of tiles a second. */
export const memoryUse = createStore<MemoryUse>(
  { usedBytes: 0, capBytes: 0, fraction: 0 },
  (a, b) => percent(a) === percent(b) && a.capBytes === b.capBytes,
);

/** `usedBytes / capBytes` clamped to `0`–`1`; `0` for a cap of zero or a
 *  non-finite input. */
export function memoryFraction(usedBytes: number, capBytes: number): number {
  if (!Number.isFinite(usedBytes) || !Number.isFinite(capBytes) || capBytes <= 0) return 0;
  return Math.min(1, Math.max(0, usedBytes / capBytes));
}

/** The meter's accessible name, e.g. `"Chart memory: 12.4 MB of 30.0 MB"`
 *  (decimal MB). */
export function memoryLabel(used: MemoryUse): string {
  const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);
  return `Chart memory: ${mb(used.usedBytes)} MB of ${mb(used.capBytes)} MB`;
}

/** Publishes the bytes the cache holds against its cap. */
export function publishMemoryUse(usedBytes: number, capBytes: number): void {
  memoryUse.set({ usedBytes, capBytes, fraction: memoryFraction(usedBytes, capBytes) });
}
