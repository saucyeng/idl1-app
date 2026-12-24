import { Ellipsis } from "lucide-react";
import { useState } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { runCommand, useRegisteredCommands } from "./commandRegistry";
import type { RouteId } from "../routes/types";
import { PHONE_SCREENS, phoneMenu, resolveMenus, usesCommandGlyph } from "./menuModel";

/**
 * The title bar's menu bar (ruling R220 item 1): File, Edit, View, Go,
 * Help, each a dropdown of commands that exist today, each with its
 * shortcut label.
 *
 * The tree, the shortcut labels and the enabled/disabled decision all come
 * from the pure `shell/menuModel.ts` resolved against
 * `shell/commandRegistry.ts`; this component owns the pixels, the open
 * state and the click, and nothing else (CLAUDE.md §2, and the same split
 * `ImportStatusChip.tsx` already makes against `importStatus.ts`).
 *
 * One behaviour is copied from VS Code deliberately rather than taken from
 * Radix's defaults: once any menu is open, moving the pointer across a
 * neighbouring title lets go of the first and opens that one, with no click.
 * A menu bar where each title needs its own click is the single clearest
 * tell that a bar is not a real one.
 */
export default function MenuBar({ className, phoneRoute }: { className?: string; phoneRoute?: RouteId }) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const available = useRegisteredCommands();
  const commandGlyph = typeof navigator !== "undefined" && usesCommandGlyph(navigator.userAgent);
  const menus = resolveMenus(available, commandGlyph);

  // Phone widths: one "⋯" holding the commands of the screen it sits on
  // (`PHONE_SCREENS`), and nothing when that screen has none.
  if (phoneRoute !== undefined) {
    const items = phoneMenu(phoneRoute, available);
    if (items.length === 0) return null;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`${PHONE_SCREENS[phoneRoute].title} menu`}
          className={cn("grid size-11 place-items-center text-fg outline-none", className)}
        >
          <Ellipsis aria-hidden size={20} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={0} className="min-w-60">
          {items.map((item) => (
            <DropdownMenuItem key={item.id} disabled={!item.enabled} className="min-h-11 text-base" onSelect={() => runCommand(item.id)}>
              {item.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <div className={cn("flex items-center", className)} role="menubar" aria-label="Application">
      {menus.map((menu) => (
        <DropdownMenu
          key={menu.id}
          open={openMenuId === menu.id}
          onOpenChange={(open) => setOpenMenuId(open ? menu.id : null)}
        >
          <DropdownMenuTrigger
            className={cn(
              "h-[var(--shell-title-bar-h)] px-2 text-body-small text-fg-dim outline-none",
              "hover:text-fg focus-visible:text-fg",
              openMenuId === menu.id && "bg-surface-2 text-fg",
            )}
            // The cross-title hover hand-off. Guarded on "some menu is
            // already open", so a pointer merely crossing the title bar on
            // its way to the window controls never opens anything.
            onPointerEnter={() => setOpenMenuId((current) => (current === null ? current : menu.id))}
          >
            {menu.label}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={0} className="min-w-56">
            {menu.items.map((item) =>
              item.kind === "separator" ? (
                <DropdownMenuSeparator key={item.id} />
              ) : (
                <DropdownMenuItem
                  key={item.id}
                  disabled={!item.enabled}
                  onSelect={() => {
                    runCommand(item.id);
                  }}
                >
                  {item.label}
                  {item.shortcutLabel !== null && <DropdownMenuShortcut>{item.shortcutLabel}</DropdownMenuShortcut>}
                </DropdownMenuItem>
              )
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ))}
    </div>
  );
}
