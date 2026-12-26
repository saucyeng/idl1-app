import { advanceViewportByTime } from "./cursorFollow";
import type { Viewport } from "../model/viewport";

/**
 * The two playback modes: which one applies to a mounted chart's own viewport as the shared cursor advances.
 *
 * - `"cursor-fixed"` — the chart pans under a cursor that stays fixed on screen (`cursorFollow.ts`'s
 *   `advanceViewportByTime`).
 * - `"scroll-at-edge"` — the default: the viewport holds still while the cursor crosses it, then pages forward by
 *   exactly one viewport-width the instant the cursor reaches its right edge.
 */
export type PlaybackMode = "cursor-fixed" | "scroll-at-edge";

/**
 * Advances `viewport` for one playback frame under `mode`.
 *
 * @param viewport The chart's own viewport before this frame, in the same time coordinate frame as `cursorTUs`.
 * @param cursorTUs The shared cursor's own current time, in `viewport`'s frame, *after* this frame's advance.
 * @param deltaUs How far the cursor advanced this frame. Only `"cursor-fixed"` reads it: a page jump depends only on
 *   where the cursor now is.
 * @param mode Which of the two modes to apply.
 */
export function advanceForMode(viewport: Viewport, cursorTUs: number, deltaUs: number, mode: PlaybackMode): Viewport {
  if (mode === "cursor-fixed") {
    return advanceViewportByTime(viewport, deltaUs);
  }

  const span = viewport.endUs - viewport.startUs;
  if (span <= 0) {
    return viewport;
  }

  // Page forward one viewport-width at a time until the cursor is back
  // within (or exactly at the left edge of) the visible range. A `while`,
  // not a single jump: a long frame gap (a stalled tab, a high speed
  // multiple) can advance the cursor by more than one page's worth in a
  // single tick, and the picture must still land on the page that actually
  // contains the cursor, not one page behind it.
  let next = viewport;
  while (cursorTUs >= next.endUs) {
    next = { ...next, startUs: next.startUs + span, endUs: next.endUs + span };
  }
  return next;
}
