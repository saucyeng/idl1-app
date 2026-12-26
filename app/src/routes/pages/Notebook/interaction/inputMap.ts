/**
 * Gesture input-map presets: which action a given pointer/wheel event maps to on the chart surface, as a table selected
 * at runtime by preset name, so adding a preset never touches the handler (`interaction/gestureVerbs.ts`). A
 * **renderer-only preference** (no number depends on it): the chosen preset lives in user prefs, never in a workbook,
 * never synced.
 */

/**
 * The seven pointer/wheel input events a preset maps. `"drag"` is a plain left-button drag with no modifier;
 * `"shiftDrag"` is the same with Shift held. `"wheel"`/`"horizontalWheel"` are a mouse wheel's vertical/horizontal
 * deltas (a mouse's second wheel is an ordinary horizontal-wheel event). `"ctrlWheel"` is a vertical wheel delta with
 * Ctrl held, the universal zoom convention. `"pinch"`/`"twoFingerPan"` are trackpad-only gestures with no desktop DOM
 * event of their own (see `gestureVerbs.ts`).
 */
export type InputEventKind = "drag" | "shiftDrag" | "wheel" | "horizontalWheel" | "ctrlWheel" | "pinch" | "twoFingerPan";

/**
 * What an input event does to the chart's viewport. `"none"` means this preset does not bind that event at all —
 * distinct from omitting it from the map (every {@link InputMap} names all seven events explicitly, `"none"` included,
 * so a preset's intent is always visible rather than left to a fallback).
 */
export type GestureAction = "pan-x" | "zoom-x" | "zoom-region" | "none";

/** A complete input map: every {@link InputEventKind} bound to a {@link GestureAction}. */
export type InputMap = Readonly<Record<InputEventKind, GestureAction>>;

/** One named, selectable preset ("a few presets for me to try at runtime"). */
export interface InputMapPreset {
  /** Stable identifier — the value persisted in user prefs, never a display string. */
  id: string;
  /** Human-readable name for a preset picker. */
  label: string;
  map: InputMap;
}

/**
 * Trackpad preset: pinch zooms, a two-finger drag pans, a plain drag zooms to region. `wheel` is deliberately `"none"`:
 * a two-finger vertical scroll is delivered as a plain wheel event, which scrolls the notebook document. `ctrlWheel`
 * binds to zoom-x for a user who holds Ctrl while scrolling. Shift-drag/horizontal-wheel are unbound — a trackpad's own
 * gestures cover pan and zoom without them.
 */
export const TRACKPAD_PRESET: InputMapPreset = {
  id: "trackpad",
  label: "Trackpad",
  map: {
    drag: "zoom-region",
    shiftDrag: "none",
    wheel: "none",
    horizontalWheel: "none",
    ctrlWheel: "zoom-x",
    pinch: "zoom-x",
    twoFingerPan: "pan-x",
  },
};

/**
 * Two-wheel mouse preset (e.g. the MX Master): the horizontal wheel pans, drag zooms to region. The vertical `wheel` is
 * deliberately `"none"`: a notebook is a document, and the plain wheel must scroll past the chart under the pointer. Do
 * not bind `wheel` to zoom. `ctrlWheel` carries zoom instead. Shift-drag/pinch/two-finger-pan are unbound.
 */
export const TWO_WHEEL_MOUSE_PRESET: InputMapPreset = {
  id: "two-wheel-mouse",
  label: "Mouse (two wheels)",
  map: {
    drag: "zoom-region",
    shiftDrag: "none",
    wheel: "none",
    horizontalWheel: "pan-x",
    ctrlWheel: "zoom-x",
    pinch: "none",
    twoFingerPan: "none",
  },
};

/**
 * Basic mouse preset, the single-wheel case. Drag zooms to region, shift-drag pans. The plain `wheel` is deliberately
 * `"none"`: it must scroll the notebook past this chart. Do not bind `wheel` to zoom. `ctrlWheel` carries zoom instead.
 * Horizontal-wheel/pinch/two-finger-pan are unbound — a basic mouse has none of them.
 */
export const BASIC_MOUSE_PRESET: InputMapPreset = {
  id: "basic-mouse",
  label: "Mouse (basic)",
  map: {
    drag: "zoom-region",
    shiftDrag: "pan-x",
    wheel: "none",
    horizontalWheel: "none",
    ctrlWheel: "zoom-x",
    pinch: "none",
    twoFingerPan: "none",
  },
};

/** Every preset this build ships, in the order a picker should list them. */
export const INPUT_MAP_PRESETS: readonly InputMapPreset[] = [TRACKPAD_PRESET, TWO_WHEEL_MOUSE_PRESET, BASIC_MOUSE_PRESET];

/** The preset with a stored id; the basic mouse for none or an unknown one. */
export const inputMapPreset = (id: string | null): InputMapPreset => INPUT_MAP_PRESETS.find((preset) => preset.id === id) ?? BASIC_MOUSE_PRESET;

/** The action `preset` binds `eventKind` to — a plain lookup, so the gesture handler never branches on preset identity itself. */
export function actionFor(preset: InputMapPreset, eventKind: InputEventKind): GestureAction {
  return preset.map[eventKind];
}
