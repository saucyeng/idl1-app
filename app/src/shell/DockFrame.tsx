import { useCallback, useEffect, useRef } from "react";
import { DockviewReact, type DockviewApi, type DockviewReadyEvent, type IDockviewPanelProps, type DockviewTheme } from "dockview-react";

import {
  DOCK_PANEL_COMPONENT,
  DOCK_PANEL_IDS,
  DOCK_PANEL_TITLES,
  dockLayoutPanelIds,
  dockPanelDiff,
  dockPanelInsertion,
  isDockPanelId,
  type DockPanelId,
} from "./dockLayout";
import { noteDockLayoutChanged, useStudioLayout } from "./layoutPreset";
import { slots, studioDockMounted } from "./slots";
import { setStudioColumnVisible, showOnlyStudioColumns, studioColumns } from "./studioColumns";
import WelcomePanel from "./WelcomePanel";

/** The class `styles/dock.css` declares. Without `colorScheme`, which would
 *  keep the dock dark under a light `data-theme`. */
const IDL1_THEME: DockviewTheme = {
  name: "idl1",
  className: "dockview-theme-idl1",
  dndPanelOverlay: "group",
  dndTabIndicator: "line",
};

/** How long the dock must sit still before its layout is saved, ms. Dockview
 *  reports a change per pointer move. */
const LAYOUT_SETTLE_MS = 200;

/** One dock panel: an empty container the Notebook page portals into, so
 *  Dockview can move a panel between groups without React re-rendering it. */
function DockPanel(props: IDockviewPanelProps) {
  const id = props.api.id;
  return <div ref={isDockPanelId(id) ? slots[id].set : undefined} className="h-full w-full overflow-auto" data-dock-panel={id} />;
}

const DOCK_COMPONENTS = { [DOCK_PANEL_COMPONENT]: DockPanel };

/** What an empty dock shows. Its Panels section is the way back. */
function DockWatermark() {
  return <WelcomePanel />;
}

/** The panels that should be open, in reference order. */
const desiredPanels = (): DockPanelId[] => DOCK_PANEL_IDS.filter((id) => studioColumns.get()[id]);

/** The panels the dock actually holds, in reference order. */
function presentPanels(api: DockviewApi): DockPanelId[] {
  const ids = new Set(api.panels.map((panel) => panel.id));
  return DOCK_PANEL_IDS.filter((id) => ids.has(id));
}

/**
 * The studio: Notebook, Maths and Code as Dockview panels the user drags,
 * splits, resizes and closes.
 *
 * Layout comes in from `layoutPreset.ts` on a new epoch only (a named layout
 * picked, or the viewport changing shape) and goes out after every settled
 * gesture. Which panels are open is `studioColumns.ts`'s to say, both ways.
 */
export default function DockFrame() {
  const apiRef = useRef<DockviewApi | null>(null);
  const { layout, epoch } = useStudioLayout();
  // The epoch already pushed into the dock. Starts at -1 so the first
  // render always applies, whatever epoch the store is on by then.
  const appliedEpochRef = useRef(-1);
  // True while `fromJSON` is tearing the grid down and rebuilding it.
  // Dockview reports every panel of the old layout as removed during that.
  const applyingRef = useRef(false);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  /** Adds or removes panels until the dock holds exactly the open ones. */
  const reconcile = useCallback(() => {
    const api = apiRef.current;
    if (api === null || applyingRef.current) return;

    const present = presentPanels(api);
    const { add, remove } = dockPanelDiff(present, desiredPanels());

    for (const id of remove) {
      const panel = api.getPanel(id);
      if (panel !== undefined) api.removePanel(panel);
    }
    // Re-read after the removals: an insertion's reference panel has to be
    // one that is still docked.
    let docked = presentPanels(api);
    for (const id of add) {
      const where = dockPanelInsertion(id, docked);
      api.addPanel({
        id,
        component: DOCK_PANEL_COMPONENT,
        title: DOCK_PANEL_TITLES[id],
        // A moved panel isn't reparented, so it keeps its scroll offset.
        renderer: "always",
        ...(where.referencePanel === null
          ? {}
          : { position: { referencePanel: where.referencePanel, direction: where.direction } }),
      });
      docked = presentPanels(api);
    }
  }, []);

  const onReady = useCallback((event: DockviewReadyEvent) => {
    apiRef.current = event.api;
    // The effect below applies the layout, at start-up as on any change.
    appliedEpochRef.current = -1;
  }, []);

  // Layout in: only on a new epoch, only from the store.
  useEffect(() => {
    const api = apiRef.current;
    if (api === null || appliedEpochRef.current === epoch) return;
    appliedEpochRef.current = epoch;

    applyingRef.current = true;
    try {
      api.fromJSON(layout);
    } catch {
      // Dockview refused a layout `sanitizeDockLayout` passed. The dock keeps
      // what it had, and the next gesture saves that over it.
    } finally {
      applyingRef.current = false;
    }

    showOnlyStudioColumns(dockLayoutPanelIds(layout) ?? []);
  }, [layout, epoch]);

  // Panel presence in: the ribbon, the menus and the status bar.
  useEffect(() => studioColumns.subscribe(reconcile), [reconcile]);

  useEffect(() => {
    studioDockMounted.set(true);
    return () => studioDockMounted.set(false);
  }, []);

  // Layout out: every settled gesture, and every panel closed by its tab.
  useEffect(() => {
    const api = apiRef.current;
    if (api === null) return;

    const persistSettled = () => {
      // Checked now, not when the timer fires: `applyingRef` is only true
      // while `fromJSON` runs, and what that reports is not a gesture.
      if (applyingRef.current) return;
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = setTimeout(() => {
        const live = apiRef.current;
        if (live === null) return;
        noteDockLayoutChanged(live.toJSON());
      }, LAYOUT_SETTLE_MS);
    };

    const disposables = [
      api.onDidLayoutChange(persistSettled),
      api.onDidRemovePanel((panel) => {
        if (!applyingRef.current && isDockPanelId(panel.id)) setStudioColumnVisible(panel.id, false);
      }),
    ];

    return () => {
      clearTimeout(settleTimerRef.current);
      for (const disposable of disposables) disposable.dispose();
    };
    // `onReady` has set `apiRef` by the time this first runs. Following `layout`
    // attaches the listeners even if it ever lands later.
  }, [layout]);

  return (
    <DockviewReact
      className="h-full w-full"
      components={DOCK_COMPONENTS}
      theme={IDL1_THEME}
      onReady={onReady}
      watermarkComponent={DockWatermark}
      defaultRenderer="always"
      disableFloatingGroups
      hideBorders
      singleTabMode="fullwidth"
      // An empty dock shows Welcome, not a tab strip with nothing under it.
      noPanelsOverlay="watermark"
    />
  );
}
