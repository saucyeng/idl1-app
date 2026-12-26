/**
 * Classifies a DOM pointer/wheel event on the chart surface into one of `interaction/inputMap.ts`'s {@link
 * InputEventKind}s, plus the one fallback rule the browser's own event shape forces (see {@link
 * horizontalWheelActionFor}). The event's already-read fields (`shiftKey`, `deltaX`, `deltaY`, `ctrlKey`) go in, an
 * {@link InputEventKind} or a {@link GestureAction} comes out.
 */
import { actionFor, type GestureAction, type InputEventKind, type InputMapPreset } from "./inputMap";

/** Which drag `inputMap.ts` key a pointerdown's modifier state selects.
 *  Right-click (context menu) and a rectangle already in progress are
 *  filtered out by the caller before this is used — a drag is always
 *  either plain or Shift-held, never anything else. */
export function classifyPointerDown(shiftKey: boolean): "drag" | "shiftDrag" {
  return shiftKey ? "shiftDrag" : "drag";
}

/** The action bound to a plain or Shift-held drag under `preset` — decision
 *  56's default (`"drag"` always resolves to `"zoom-region"` in every
 *  shipped preset, asserted in `inputMap.test.ts`) with the modifier's own
 *  preset-specific binding otherwise. */
export function dragActionFor(preset: InputMapPreset, shiftKey: boolean): GestureAction {
  return actionFor(preset, classifyPointerDown(shiftKey));
}

/**
 * Classifies a wheel/trackpad event's DOM fields into one of `inputMap.ts`'s wheel-family {@link InputEventKind}s.
 *
 * `event.ctrlKey` is the standard cross-browser signal for a trackpad pinch synthesized as a wheel event (there is no
 * separate pinch DOM event on desktop) — but it is also exactly what a real keyboard's held Ctrl key plus a mouse wheel
 * reports, and the two are **not reliably separable** from this event shape alone. So every ctrl-held wheel event
 * classifies as `"ctrlWheel"`, which makes `"pinch"` unreachable from this function; every preset binds both to the
 * same `"zoom-x"`.
 *
 * Absent `ctrlKey`, a `deltaX` that dominates `deltaY` reads as the horizontal-wheel family; anything else is the plain
 * vertical wheel.
 */
export function classifyWheelEvent(deltaX: number, deltaY: number, ctrlKey: boolean): InputEventKind {
  if (ctrlKey) return "ctrlWheel";
  return Math.abs(deltaX) > Math.abs(deltaY) ? "horizontalWheel" : "wheel";
}

/**
 * Resolves the action for a `"horizontalWheel"`-classified event.
 *
 * A trackpad's two-finger horizontal scroll and a mouse's physical second wheel arrive at the DOM as the exact same
 * `wheel` event shape (`deltaX`-dominant, no `ctrlKey`). So this looks up `"horizontalWheel"` first
 * (`TWO_WHEEL_MOUSE_PRESET`'s own binding) and falls back to `"twoFingerPan"` (`TRACKPAD_PRESET`'s) when the first is
 * unbound. Every preset must bind at most one of the two to a non-`"none"` action.
 */
export function horizontalWheelActionFor(preset: InputMapPreset): GestureAction {
  const primary = actionFor(preset, "horizontalWheel");
  return primary !== "none" ? primary : actionFor(preset, "twoFingerPan");
}

/**
 * The action for one already-classified wheel-family event under `preset`
 * — the single lookup `ChartCell.tsx`'s wheel handler calls, routing
 * `"horizontalWheel"` through {@link horizontalWheelActionFor}'s fallback
 * and every other kind through a plain `actionFor`.
 */
export function wheelActionFor(preset: InputMapPreset, eventKind: InputEventKind): GestureAction {
  if (eventKind === "horizontalWheel") return horizontalWheelActionFor(preset);
  return actionFor(preset, eventKind);
}
