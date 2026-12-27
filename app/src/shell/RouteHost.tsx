import { useEffect } from "react";

import { ROUTES } from "../routes/types";
import DevicePage from "../routes/pages/Device";
import DataPage from "../routes/pages/Data";
import ChatPage from "../routes/pages/Chat";
import NotebookPage from "../routes/pages/Notebook";
import SettingsPage from "../routes/pages/Settings";
import SimulatePage from "../routes/pages/Simulate";
import { useAppState } from "../state/AppState";
import { setActiveRoute } from "./routeVisibility";
import { usesColumns, type ShellLayout } from "./layout";
import DockFrame from "./DockFrame";
import { RouteErrorBoundary } from "./RouteErrorBoundary";

/** Every destination's element, built once per render but reconciled by
 *  React against the same position (`RouteHost`'s `.map` below) every time
 *  — a route's page component instance survives a tab switch because
 *  neither its element type nor its position in the tree ever changes. */
const ROUTE_ELEMENTS = {
  device: <DevicePage />,
  data: <DataPage />,
  chat: <ChatPage />,
  notebook: <NotebookPage />,
  simulate: <SimulatePage />,
  settings: <SettingsPage />,
} as const;

/**
 * Renders every destination's page, always mounted, and hides every page but the active one with the `hidden`
 * attribute, so each keeps its state. `hidden` (plus the `[hidden]` CSS rule in `shell.css`, needed because a page's
 * own layout classes can otherwise out-specificity the attribute's UA style) also removes the inactive subtree from the
 * accessibility tree and tab order.
 *
 * Also keeps `shell/routeVisibility.tsx`'s module-scope "active route" store current.
 *
 * On the `wide` layout the active Notebook route docks inside the studio layout. The Notebook page element is still the
 * single instance this function always renders; only where it sits changes. The maths and properties panels are empty
 * containers that publish their DOM node (`graphSlot.ts`, `editorSlot.ts`) for the Notebook page to portal its real
 * `GraphCanvas`/`EditorPanes` into, since every value either one needs lives in that page. Every other route fills the
 * full width at every layout.
 *
 * Each route's element is wrapped in its own {@link RouteErrorBoundary}, so one tab's failure never takes another tab,
 * or the shell chrome, down with it.
 */
export default function RouteHost({ layout }: { layout: ShellLayout }) {
  const [state] = useAppState();

  useEffect(() => {
    setActiveRoute(state.route);
  }, [state.route]);

  const notebookInColumns = state.route === "notebook" && usesColumns(layout);

  return (
    <>
      {ROUTES.map((r) => {
        const isActive = state.route === r.id;
        const content =
          r.id === "notebook" && notebookInColumns ? (
            // The page is still this one element, rendered at this one position, and the dock beside it holds nothing
            // but the three containers the page portals into (`outputSlot.ts`). That is why the page keeps its state
            // through a re-dock and through a panel being closed — it is never inside a panel. Its own root is `flex
            // h-full flex-col`, so it takes only the height its banners need once the main content has left for the
            // dock, and the dock takes the rest.
            <div className="flex h-full min-h-0 flex-col">
              {ROUTE_ELEMENTS.notebook}
              <div className="min-h-0 flex-1">
                <DockFrame />
              </div>
            </div>
          ) : (
            ROUTE_ELEMENTS[r.id]
          );
        return (
          <div key={r.id} hidden={!isActive} data-route={r.id} className="shell-route-panel h-full">
            <RouteErrorBoundary routeLabel={r.label}>{content}</RouteErrorBoundary>
          </div>
        );
      })}
    </>
  );
}
