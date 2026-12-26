import { panBy, zoomAt, type Viewport } from "../model/viewport";

/**
 * Drag-rectangle zoom: the viewport that shows exactly the time range under `[x0, x1]` CSS px of `viewport`'s own
 * plotted area. Composes `model/viewport.ts`'s {@link zoomAt} (scale about the rectangle's left edge, `x0`, until the
 * rectangle's width fills the whole plotted width) and {@link panBy} (slide that picture left by `x0` px so the
 * rectangle's left edge lands at pixel `0`). The caller applies `clampTo` afterward, as every other `zoomAt`/`panBy`
 * caller does.
 *
 * @param viewport The chart's viewport the rectangle was dragged within.
 * @param x0 The rectangle's left edge, in CSS px (must be `< x1`).
 * @param x1 The rectangle's right edge, in CSS px.
 */
export function zoomToRect(viewport: Viewport, x0: number, x1: number): Viewport {
  const factor = viewport.pixelWidth / (x1 - x0);
  const zoomed = zoomAt(viewport, x0, factor);
  return panBy(zoomed, -x0);
}
