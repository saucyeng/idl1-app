import { actionLabel, type ChartAction } from "../Notebook/interaction/chartActions";

/**
 * A titled group of chart-interaction shortcuts, e.g. "mouse wheel" or "keyboard". Each row is an `[action, keystroke]`
 * tuple.
 */
export interface ControlGroup {
  /** Group heading, e.g. `"keyboard"`. Rendered uppercase. */
  title: string;
  /** `[action, keystroke]` pairs, in display order. */
  rows: readonly (readonly [string, string])[];
}

/** The keyboard-bound `ChartAction`s, in the order the "keyboard" group
 *  should list them — the single place that order is declared, since
 *  {@link KEYBOARD_ROWS} below derives every row's label and keystroke
 *  from `interaction/chartActions.ts`'s {@link actionLabel} rather than
 *  hand-copying them. `interaction/chartActions.test.ts`'s "a hint exactly
 *  when keymap.ts binds it" test is what keeps this list itself honest
 *  against `interaction/keymap.ts` — a newly-bound action with no hint
 *  entry there fails that test before it could go silently missing here. */
const KEYBOARD_ACTIONS: readonly ChartAction[] = [
  "zoomIn",
  "zoomOut",
  "panLeft",
  "panRight",
  "resetZoom",
  "zoomToSelection",
  "copyValue",
];

/**
 * The "keyboard" group's rows, generated from {@link KEYBOARD_ACTIONS} via `chartActions.ts`'s {@link actionLabel}, so
 * they can't drift from the bindings.
 */
const KEYBOARD_ROWS: readonly (readonly [string, string])[] = KEYBOARD_ACTIONS.map((action) => {
  const { label, hint } = actionLabel(action);
  // `hint` is non-null for every action in this list — guaranteed by
  // `chartActions.test.ts`'s pairing test — but typed as nullable, so a
  // literal fallback keeps this module's own typing honest without a cast.
  return [label, hint ?? "(unbound)"] as const;
});

/**
 * The chart controls reference: mouse-wheel, mouse and keyboard shortcuts for the notebook chart. The "keyboard" group
 * is generated ({@link KEYBOARD_ROWS}); the "mouse wheel" and "mouse" groups are hand-written and may not match the
 * chart, which `ControlsSection.tsx`'s banner says.
 */
export const CONTROL_GROUPS: readonly ControlGroup[] = [
  {
    title: "mouse wheel",
    rows: [
      ["Zoom at cursor", "Ctrl + Wheel"],
      ["Pan", "Shift + Wheel"],
      ["Scroll worksheet", "Wheel"],
    ],
  },
  {
    title: "mouse",
    rows: [
      ["Place cursor", "Left-click"],
      ["Context menu", "Right-click"],
      ["Zoom to box", "Right-click + drag"],
      ["Reset view", "Double-click"],
    ],
  },
  {
    title: "keyboard",
    rows: KEYBOARD_ROWS,
  },
];
