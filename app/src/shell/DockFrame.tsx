import { useCallback, useEffect, useRef } from "react";
import { DockviewReact, type DockviewApi, type DockviewReadyEvent, type IDockviewPanelProps, type DockviewTheme } from "dockview-react";

import { runCommand } from "./commandRegistry";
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
import { MENU_COMMAND_IDS } from "./menuModel";
import { slots, studioDockMounted } from "./slots";
import { studioColumns } from "./studioColumns";
import WelcomePanel from "./WelcomePanel";

/** The Notebook page's command that shows or hides each panel. Closing a tab
 *  runs the same one the ribbon's button does, so the two always agree. */
const TOGGLE_COMMAND: Readonly<Record<DockPanelId, string>> = {
  graph: MENU_COMMAND_IDS.viewToggleGraph,
  properties: MENU_COMMAND_IDS.viewToggleProperties,
  cells: MENU_COMMAND_IDS.viewToggleCells,
};

/** idl1's Dockview theme: the class `styles/dock.css` declares, plus the
 *  behavioural choices that are theme-level rather than CSS.
 *
 *  `colorScheme` is deliberately omitted — the app's palette is the
 *  document's (`tokens.css`), and naming one here would pin the dock to
 *  dark while the rest of the shell followed a light `data-theme`. */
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

/** The panels the page's toggles currently ask for, in reference order. */
const desiredPanels = (): DockPanelId[] => DOCK_PANEL_IDS.filter((id) => studioColumns.get()[id]);

/** The panels the dock actually holds, in reference order. */
function presentPanels(api: DockviewApi): DockPanelId[] {
  const ids = new Set(api.panels.map((panel) => panel.id));
  return DOCK_PANEL_IDS.filter((id) => ids.has(id));
}

/** Runs `id`'s toggle unless the page already agrees: the commands are flips,
 *  so asking twice would undo the first. */
function requestVisibility(id: DockPanelId, next: boolean): void {
  if (studioColumns.get()[id] !== next) runCommand(TOGGLE_COMMAND[id]);
}

/**
 * The studio: Notebook, Maths and Code as Dockview panels the user drags,
 * splits, resizes and closes.
 *
 * Layout comes in from `layoutPreset.ts` on a new epoch only (a named layout
 * picked, or the viewport changing shape) and goes out after every settled
 * gesture. Which panels exist is the Notebook page's to say
 * (`studioColumns.ts`); a tab closed here asks the page by running its toggle.
 */
export default function DockFrame() {
  const apiRef = useRef<DockviewApi | null>(null);
  const { layout, epoch } = useStudioLayout();
  // The epoch already pushed into the dock. Starts at -1 so the first
  // render always applies, whatever epoch the store is on by then.
  const appliedEpochRef = useRef(-1);
  // True while `fromJSON` is tearing the grid down and rebuilding it.
  // Dockview reports every panel of the old layout as removed during that,
  // and acting on those would toggle off panels the new layout is about to
  // re-add.
  const applyingRef = useRef(false);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reconcileTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  /** Adds or removes panels until the dock holds exactly what the page's
   *  toggles ask for. A no-op in the common case, which is every
   *  notification about a panel that is already where it belongs. */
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
        // See `dockLayout.ts`'s `panelStates`: overlay rendering is what
        // keeps a moved panel from being reparented, and with it the
        // scroll offsets and iframes inside.
        renderer: "always",
        ...(where.referencePanel === null
          ? {}
          : { position: { referencePanel: where.referencePanel, direction: where.direction } }),
      });
      docked = presentPanels(api);
    }
  }, []);

  /**
   * Checks the dock against the page again once the current task is over. The
   * page may decline a close: its toggles are unregistered while it shows
   * paper, and Dockview has already removed the panel. Deferred because the
   * page's answer goes through React state, which is flushed at the end of the
   * event; asked any earlier, it would put back a panel the user did close.
   */
  const scheduleReconcile = useCallback(() => {
    clearTimeout(reconcileTimerRef.current);
    reconcileTimerRef.current = setTimeout(reconcile, 0);
  }, [reconcile]);

  const onReady = useCallback((event: DockviewReadyEvent) => {
    apiRef.current = event.api;
    // The layout is applied by the effect below rather than here, so
    // start-up and a later change take exactly one path.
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
      // `sanitizeDockLayout` has already rejected everything this build
      // cannot construct, so reaching here means Dockview refused a
      // document that passed validation. The dock is left holding whatever
      // it had; losing a remembered arrangement is not worth a blank
      // studio, and the next gesture persists a good one over it.
    } finally {
      applyingRef.current = false;
    }

    // The applied layout is now the authority on which panels exist, so
    // the toggles follow it rather than the other way round — a stored
    // arrangement with Maths closed must leave the ribbon's Maths button
    // unpressed, not immediately re-open the panel.
    const applied = dockLayoutPanelIds(layout) ?? [];
    for (const id of DOCK_PANEL_IDS) requestVisibility(id, applied.includes(id));
  }, [layout, epoch]);

  // Panel presence in: the page's toggles.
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
      // Tested here, at *schedule* time, not inside the callback:
      // `applyingRef` is back to false within the same tick `fromJSON`
      // ran in, so a check 200 ms later would always pass and the guard
      // would guard nothing (reviewer, 2026-09-20). A layout change the
      // restore itself caused is not a gesture and must not be persisted
      // back over the document it came from.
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
        if (applyingRef.current || !isDockPanelId(panel.id)) return;
        // A tab's close button, or a drag that emptied a group. The page
        // owns whether a panel is "on", so tell it rather than recording
        // it here — and then ask it again, because the page may not have
        // been in a position to act (see `scheduleReconcile`).
        requestVisibility(panel.id, false);
        scheduleReconcile();
      }),
    ];

    return () => {
      clearTimeout(settleTimerRef.current);
      clearTimeout(reconcileTimerRef.current);
      for (const disposable of disposables) disposable.dispose();
    };
    // `onReady` has set `apiRef` by the time this first runs. Following `layout`
    // attaches the listeners even if it ever lands later.
  }, [layout, scheduleReconcile]);

  return (
    <DockviewReact
      className="h-full w-full"
      components={DOCK_COMPONENTS}
      theme={IDL1_THEME}
      onReady={onReady}
      watermarkComponent={DockWatermark}
      defaultRenderer="always"
      // R218, kept by R239: dock zones, not free windowing. Panels never
      // float, never pop out into their own window and never overlap.
      disableFloatingGroups
      hideBorders
      singleTabMode="fullwidth"
      // R244: an empty dock shows Welcome, never a blank — and never
      // Dockview's own "empty group" placeholder, which is a tab strip
      // with nothing under it.
      noPanelsOverlay="watermark"
    />
  );
}
