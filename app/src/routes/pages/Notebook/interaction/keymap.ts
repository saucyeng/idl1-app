import type { ChartAction } from "./chartActions";

/**
 * The subset of a `KeyboardEvent` {@link actionForKey} reads — a plain record so every binding is tested with no DOM.
 * `altKey` is deliberately not part of it, so no binding uses Alt.
 */
export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/**
 * Keyboard zoom/pan bindings: a `KeyLike` in, an action or `null` out.
 *
 * The vertical arrows zoom (there is no Y-axis to pan) and the horizontal arrows pan, both with no modifier; `0`
 * resets; `z`/`Z` zooms to the pending drag-rectangle selection; `Ctrl+Shift+C` copies the cursor's readout values.
 *
 * @param e The key event's `key`/`ctrlKey`/`metaKey`/`shiftKey` fields.
 */
export function actionForKey(e: KeyLike): ChartAction | null {
  const noModifiers = !e.ctrlKey && !e.metaKey && !e.shiftKey;

  if (noModifiers) {
    switch (e.key) {
      case "ArrowUp":
        return "zoomIn";
      case "ArrowDown":
        return "zoomOut";
      case "ArrowLeft":
        return "panLeft";
      case "ArrowRight":
        return "panRight";
      case "0":
        return "resetZoom";
      case "z":
      case "Z":
        return "zoomToSelection";
    }
  }

  if (e.ctrlKey && e.shiftKey && !e.metaKey && (e.key === "c" || e.key === "C")) {
    return "copyValue";
  }

  return null;
}
