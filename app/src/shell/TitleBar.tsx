import { ChevronLeft, Settings } from "lucide-react";

import { cn } from "@/lib/utils";
import type { RouteId } from "../routes/types";
import MenuBar from "./MenuBar";
import { PHONE_SCREENS } from "./menuModel";
import WindowControls from "./WindowControls";
import { usesCustomTitleBar } from "./windowChrome";

/** Props for {@link TitleBar}. */
export interface TitleBarProps {
  /** Set at phone widths: the screen showing. The strip then names it and
   *  carries its "⋯" and the Settings button instead of the menu titles. */
  phone?: { route: RouteId; onNavigate: (route: RouteId) => void };
}

/**
 * The window's title bar (ruling R216 item 1, extended by R220 item 1): the
 * app glyph, the menu bar, the drag region, and the window controls, 32 px
 * tall on every platform.
 *
 * This replaces the old `TopBar`, whose four jobs all moved on: the
 * destination tabs became the activity bar, the selection chips and the
 * device dot went to the status bar, and the palette trigger became
 * `View ▸ Command palette` with the same `Ctrl/⌘-K` it always had. What is
 * left is what a title bar is for — the window's identity, its menus, and
 * its controls.
 *
 * `data-tauri-drag-region` sits on the glyph and the spacer only, never on
 * the header itself, so a press that lands on a menu title or a window
 * control is a click on that control and not a drag. The attribute is
 * present or absent, never `"false"` — Tauri tests for presence.
 *
 * At phone widths the strip is a touch target tall and reads like a phone
 * app's: a back arrow on a screen opened from a tab, the screen's title,
 * its "⋯", and Settings, which is the one destination without a tab.
 */
export default function TitleBar({ phone }: TitleBarProps) {
  const customTitleBar = typeof navigator !== "undefined" && usesCustomTitleBar(navigator.userAgent);
  const dragRegion = customTitleBar ? "" : undefined;

  const screen = phone === undefined ? null : PHONE_SCREENS[phone.route];
  const parentTab = phone !== undefined && screen !== null && screen.tab !== phone.route ? screen.tab : null;

  return (
    /* `shell-chrome` is the whole stacking story now (ruling R221.1): one
       class, one z-index, shared by every chrome region. It replaces the
       `relative z-10` this bar carried since R209 — the patch that started
       the one-element-at-a-time habit R221.1 ends. */
    <header
      className={cn(
        "shell-chrome flex shrink-0 items-center border-b border-rule bg-surface text-body-small",
        phone === undefined ? "h-[var(--shell-title-bar-h)] pl-3" : "h-[var(--hit-target)]",
        phone !== undefined && parentTab === null && "pl-3",
        !customTitleBar && phone === undefined && "pr-3",
      )}
    >
      {phone !== undefined && parentTab !== null && (
        <button type="button" aria-label={`Back to ${PHONE_SCREENS[parentTab].title}`} className="grid size-11 place-items-center" onClick={() => phone.onNavigate(parentTab)}>
          <ChevronLeft aria-hidden size={22} />
        </button>
      )}
      {screen === null ? (
        <span
          data-tauri-drag-region={dragRegion}
          className="mr-2 font-mono text-title-2 font-semibold tracking-[var(--tracking-kicker)] text-fg"
        >
          idl1
        </span>
      ) : (
        <h1 data-tauri-drag-region={dragRegion} className="truncate text-lg font-semibold text-fg">
          {screen.title}
        </h1>
      )}

      {phone === undefined && <MenuBar />}

      <div data-tauri-drag-region={dragRegion} className="h-full flex-1" />

      {phone !== undefined && (
        <>
          <MenuBar phoneRoute={phone.route} />
          {phone.route !== "settings" && (
            <button type="button" aria-label="Settings" className="grid size-11 place-items-center text-fg" onClick={() => phone.onNavigate("settings")}>
              <Settings aria-hidden size={20} />
            </button>
          )}
        </>
      )}

      {customTitleBar && <WindowControls className="-mr-px ml-1" />}
    </header>
  );
}
