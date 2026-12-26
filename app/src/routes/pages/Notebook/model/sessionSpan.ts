/** A session's length from its coarsest tile, for a session whose summary has none. Never the
 *  sample count over the rate, which isn't how the samples were timed. */
import { COLUMN_T_US_EMPTY, type DecodedTile } from "../../../../ipc/tiles";

/**
 * The recorded span covered by `tile`'s non-empty columns, in µs since
 * session start -- `[first non-empty columnTUs, last non-empty
 * columnTUs]`. `null` when every column is `COLUMN_T_US_EMPTY` (an
 * entirely empty tile, e.g. a channel with no samples in this range).
 */
export function spanFromCoarsestTile(tile: DecodedTile): { startUs: number; endUs: number } | null {
  let firstUs: bigint | null = null;
  let lastUs: bigint | null = null;

  for (let i = 0; i < tile.columnTUs.length; i++) {
    const tUs = tile.columnTUs[i];
    if (tUs === COLUMN_T_US_EMPTY) continue;
    if (firstUs === null) firstUs = tUs;
    lastUs = tUs;
  }

  if (firstUs === null || lastUs === null) return null;
  return { startUs: Number(firstUs), endUs: Number(lastUs) };
}
