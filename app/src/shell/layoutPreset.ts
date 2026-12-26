import type { SerializedDockview } from "dockview";

import { createStore } from "../state/createStore";
import type { AspectClass } from "./aspectClass";
import { defaultDockLayoutFor, dockLayoutDocument, matchingNamedLayout, namedDockLayout, sanitizeDockLayout } from "./dockLayout";
import { DEFAULT_PRESET_BY_CLASS, LAYOUT_PRESET_CYCLE, nextPreset, type ActivePreset, type LayoutPresetId } from "./layoutPresets";
import { shellPrefs, updateShellPrefs } from "./shellPrefs";

/** The studio dock's layout, as last applied or dragged. */
interface StudioLayout {
  /** The viewport's shape. Each shape remembers its own layout. */
  aspectClass: AspectClass;
  /** Which named layout `layout` still is. */
  active: ActivePreset;
  layout: SerializedDockview;
  /** Counts the layouts the dock must apply. A layout the dock itself
   *  reported leaves it alone: applying that again would rebuild the grid
   *  under the pointer. */
  epoch: number;
}

const studioLayout = createStore<StudioLayout>({
  aspectClass: "wide",
  active: DEFAULT_PRESET_BY_CLASS.wide,
  layout: defaultDockLayoutFor("wide"),
  epoch: 0,
});

function save({ aspectClass, active, layout }: StudioLayout): void {
  const { presets, dock } = shellPrefs.read();
  updateShellPrefs({ presets: { ...presets, [aspectClass]: active }, dock: { ...dock, [aspectClass]: dockLayoutDocument(layout) } });
}

/** Applies the layout stored for `aspectClass`. */
export function restoreStoredLayout(aspectClass: AspectClass): void {
  const { presets, dock } = shellPrefs.read();
  studioLayout.set({
    aspectClass,
    active: presets[aspectClass],
    layout: sanitizeDockLayout(dock[aspectClass], defaultDockLayoutFor(aspectClass)),
    epoch: studioLayout.get().epoch + 1,
  });
}

/** Called when the viewport's shape may have changed; a new shape brings back
 *  its own layout. */
export function setAspectClass(aspectClass: AspectClass): void {
  if (studioLayout.get().aspectClass !== aspectClass) restoreStoredLayout(aspectClass);
}

/** Applies a named layout and remembers it for the current shape. Picking the
 *  one already active undoes whatever was dragged since. */
export function setActiveLayoutPreset(id: LayoutPresetId): void {
  const current = studioLayout.get();
  const next: StudioLayout = { ...current, active: id, layout: namedDockLayout(id), epoch: current.epoch + 1 };
  save(next);
  studioLayout.set(next);
}

/** Applies the next named layout. */
export function cycleLayoutPreset(): void {
  setActiveLayoutPreset(nextPreset(studioLayout.get().active));
}

/** Records the layout the dock has after the user dragged, resized or closed
 *  something. It keeps its name while it still matches one, the active one
 *  first: some named layouts differ only in a width. */
export function noteDockLayoutChanged(layout: SerializedDockview): void {
  const current = studioLayout.get();
  const candidates: LayoutPresetId[] = current.active === "custom" ? [...LAYOUT_PRESET_CYCLE] : [current.active, ...LAYOUT_PRESET_CYCLE];
  const next: StudioLayout = { ...current, active: matchingNamedLayout(layout, candidates) ?? "custom", layout };
  save(next);
  studioLayout.set(next);
}

/** React hook: the active named layout. */
export const useActiveLayoutPreset = () => studioLayout.use((s) => s.active);

/** React hook: the layout and epoch the dock follows. */
export const useStudioLayout = () => studioLayout.use();
