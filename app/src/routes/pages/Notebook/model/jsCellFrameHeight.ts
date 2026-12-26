/**
 * Default height reserved for a plain-mount `js` cell before its first `cellRendered`; matches the fallback height any
 * bound cell starts at.
 *
 * Not in `components/JsCellFrame.tsx`: that component imports {@link resolveJsCellFrameHeightPx} from here, and the
 * import cycle would have this file read the constant before it is initialised. `JsCellFrame.tsx` re-exports it for its
 * importers.
 */
export const DEFAULT_JS_CELL_HEIGHT_PX = 240;

/**
 * Minimum height, in pixels, reserved for a plain-mount `js` cell's frame when it carries a visible note or error. A
 * cell with no session channel to chart reports a near-zero `cellRendered` height from its empty Plot, which would
 * otherwise clip the text this frame overlays on top of it.
 *
 * This is the height the chart would have been, not the smallest height the text fits in, so a selection change doesn't
 * move everything below the cell. Tracks {@link DEFAULT_JS_CELL_HEIGHT_PX}.
 */
export const JS_CELL_FRAME_MIN_HEIGHT_WITH_NOTE_PX = DEFAULT_JS_CELL_HEIGHT_PX;

/**
 * Resolves the height, in pixels, a {@link JsCellFrame} renders at.
 *
 * `null` (no `cellRendered` yet) falls back to
 * {@link DEFAULT_JS_CELL_HEIGHT_PX}. Otherwise the sandbox's own reported
 * height is used, except when a note or error is present: then the height
 * is floored at {@link JS_CELL_FRAME_MIN_HEIGHT_WITH_NOTE_PX} so the note
 * or error text is never clipped by a tiny reported height.
 */
export function resolveJsCellFrameHeightPx(heightPx: number | null, hasNoteOrError: boolean): number {
  if (heightPx === null) return DEFAULT_JS_CELL_HEIGHT_PX;
  if (hasNoteOrError) return Math.max(heightPx, JS_CELL_FRAME_MIN_HEIGHT_WITH_NOTE_PX);
  return heightPx;
}
