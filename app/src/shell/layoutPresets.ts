/**
 * The four named studio arrangements: their ids, labels, glyphs and tooltips. What each one arranges is
 * `dockLayout.ts`'s `namedDockLayout`; the active preset is persisted by `shell/layoutPreset.ts`.
 *
 * Changing by hand anything a preset set moves the active preset to `"custom"` ({@link presetAfterColumnChange}), so
 * the toggles and the preset picker can't disagree. The output register (Paper · Studio) is an independent switch.
 */

import type { AspectClass } from "./aspectClass";

/** The four presets, in cycle order. */
export type LayoutPresetId = "output" | "maths" | "split" | "stacked";

/**
 * What a class's remembered preset can be: one of the four, or `"custom"` — the state a hand-thrown column toggle
 * leaves behind until a preset is picked again.
 */
export type ActivePreset = LayoutPresetId | "custom";

/** The order `Ctrl+Shift+L` walks ("Output → Maths → Split → Stacked → …"). */
export const LAYOUT_PRESET_CYCLE: readonly LayoutPresetId[] = ["output", "maths", "split", "stacked"];

/** The Notebook panel's narrowest width in a named layout, in CSS px. */
export const OUTPUT_COLUMN_MIN_WIDTH_PX = 320;

/**
 * One preset's picker entry: the id, the word on the button, the mono glyph shown in its place once the toolbar row
 * drops labels, and the sentence its tooltip says.
 */
export interface LayoutPresetSpec {
  id: LayoutPresetId;
  label: string;
  /** A single mono character that draws the arrangement (box-drawing, not an icon font). */
  glyph: string;
  title: string;
}

/** The four presets, in {@link LAYOUT_PRESET_CYCLE} order. */
export const LAYOUT_PRESETS: readonly LayoutPresetSpec[] = [
  {
    id: "output",
    label: "Output",
    glyph: "▭",
    title: "Output — the notebook full width, maths and properties hidden",
  },
  {
    id: "maths",
    label: "Maths",
    glyph: "◫",
    title: "Maths — graph, properties and cells, with the output at its narrowest",
  },
  {
    id: "split",
    label: "Split",
    glyph: "▥",
    title: "Split — the studio's side-by-side columns",
  },
  {
    id: "stacked",
    label: "Stacked",
    glyph: "▤",
    title: "Stacked — the maths graph as a row above the output",
  },
];

/**
 * Each class's preset before anything has been stored for it ("ultrawide → Split, wide → Stacked, narrow → Output").
 */
export const DEFAULT_PRESET_BY_CLASS: Readonly<Record<AspectClass, LayoutPresetId>> = {
  ultrawide: "split",
  wide: "stacked",
  narrow: "output",
};

/** Whether `raw` names one of the four presets. */
export function isLayoutPresetId(raw: unknown): raw is LayoutPresetId {
  return typeof raw === "string" && LAYOUT_PRESET_CYCLE.includes(raw as LayoutPresetId);
}

/** Narrows a restored `localStorage` value to an {@link ActivePreset},
 *  falling back to `fallback` for anything else (absent, wrong type, a
 *  preset id this version no longer has). Total over `raw`. */
export function asActivePreset(raw: unknown, fallback: ActivePreset): ActivePreset {
  if (raw === "custom") return "custom";
  return isLayoutPresetId(raw) ? raw : fallback;
}

/**
 * The next preset in {@link LAYOUT_PRESET_CYCLE} — what `Ctrl+Shift+L` applies. From `"custom"` the cycle restarts at
 * its first entry, so the shortcut always lands somewhere nameable rather than needing a remembered position inside a
 * state that has none.
 */
export function nextPreset(active: ActivePreset): LayoutPresetId {
  if (active === "custom") return LAYOUT_PRESET_CYCLE[0]!;
  const index = LAYOUT_PRESET_CYCLE.indexOf(active);
  return LAYOUT_PRESET_CYCLE[(index + 1) % LAYOUT_PRESET_CYCLE.length]!;
}

/**
 * Where the "thrown by hand" bookkeeping went. `presetMatches` and `presetAfterColumnChange` lived here and compared a
 * visibility record plus one orientation flag; a dock has neither. `dockLayout.ts`'s `matchingNamedLayout` asks the
 * same question of the whole layout document instead, and `layoutPreset.ts` applies the same "still active unless it
 * left" rule to the answer.
 */
