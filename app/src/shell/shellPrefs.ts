import { ROUTES, type RouteId } from "../routes/types";
import { asRecord, savedValue } from "../state/savedValue";
import { ASPECT_CLASSES, type AspectClass } from "./aspectClass";
import { DOCK_LAYOUT_VERSION, dockLayoutPanelIds, type DockLayoutDocument } from "./dockLayout";
import { asActivePreset, DEFAULT_PRESET_BY_CLASS, type ActivePreset } from "./layoutPresets";
import { DEFAULT_SIDEBAR_PREFS, sanitizeSidebarPrefs, type SidebarPrefs } from "./sidebarPrefs";

/** How the window's frame was left on this device. */
export interface ShellPrefs {
  /** The screen the app reopens on. */
  lastRoute: RouteId | null;
  /** The named layout each viewport shape is on; `"custom"` once dragged. */
  presets: Record<AspectClass, ActivePreset>;
  sidebar: SidebarPrefs;
  /** Each shape's dock layout. Missing until it has been touched, or when
   *  this build can't apply what is stored: use the shape's default then. */
  dock: Partial<Record<AspectClass, DockLayoutDocument>>;
}

/** {@link ShellPrefs} before anything has been stored. */
export const DEFAULT_SHELL_PREFS: ShellPrefs = {
  lastRoute: null,
  presets: { ...DEFAULT_PRESET_BY_CLASS },
  sidebar: DEFAULT_SIDEBAR_PREFS,
  dock: {},
};

function sanitizePresets(raw: unknown): Record<AspectClass, ActivePreset> {
  const record = asRecord(raw);
  const presets = {} as Record<AspectClass, ActivePreset>;
  for (const cls of ASPECT_CLASSES) presets[cls] = asActivePreset(record?.[cls], DEFAULT_PRESET_BY_CLASS[cls]);
  return presets;
}

function sanitizeDock(raw: unknown): ShellPrefs["dock"] {
  const record = asRecord(raw);
  const dock: ShellPrefs["dock"] = {};
  for (const cls of ASPECT_CLASSES) {
    const entry = asRecord(record?.[cls]);
    if (entry === undefined || entry.version !== DOCK_LAYOUT_VERSION) continue;
    if (dockLayoutPanelIds(entry.layout) === null) continue;
    dock[cls] = entry as unknown as DockLayoutDocument;
  }
  return dock;
}

/** A stored document as this build can use it; each part that it can't falls
 *  back to that part's default. */
export function sanitizeShellPrefs(raw: unknown): ShellPrefs | undefined {
  const record = asRecord(raw);
  if (record === undefined) return undefined;
  return {
    lastRoute: ROUTES.find((route) => route.id === record.lastRoute)?.id ?? null,
    presets: sanitizePresets(record.presets),
    sidebar: sanitizeSidebarPrefs(record.sidebar),
    dock: sanitizeDock(record.dock),
  };
}

/** This device's {@link ShellPrefs}. The key dates from when it held column
 *  widths. */
export const shellPrefs = savedValue<ShellPrefs>("idl1.shell.columns.v1", DEFAULT_SHELL_PREFS, sanitizeShellPrefs);

/** Saves `patch` over what is stored. */
export function updateShellPrefs(patch: Partial<ShellPrefs>): void {
  shellPrefs.write({ ...shellPrefs.read(), ...patch });
}
