import type { AbsoluteSpan } from "./viewportWindows";

/** Carries the time range all charts share to a new primary window, at the
 *  same distance from its start: a zoom into the first corner of lap 1 shows
 *  the first corner of lap 3. Null, the whole window, when it doesn't fit or
 *  either window's place isn't known. */
export function rebaseSharedViewport(shared: AbsoluteSpan | null, previous: AbsoluteSpan | null, next: AbsoluteSpan | null): AbsoluteSpan | null {
  if (shared === null || previous === null || next === null) return null;
  if (previous.startUs === next.startUs && previous.endUs === next.endUs) return shared;
  const offsetStartUs = shared.startUs - previous.startUs;
  const offsetEndUs = shared.endUs - previous.startUs;
  if (offsetStartUs < 0 || offsetEndUs > next.endUs - next.startUs || !(offsetStartUs < offsetEndUs)) return null;
  return { startUs: next.startUs + offsetStartUs, endUs: next.startUs + offsetEndUs };
}
