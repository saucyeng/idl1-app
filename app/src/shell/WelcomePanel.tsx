import { useMemo } from "react";
import * as icons from "lucide-react";

import { cn } from "@/lib/utils";
import AskAnAgentButton from "./AskAnAgentButton";
import { runCommand, useRegisteredCommands } from "./commandRegistry";
import { libraryRoot } from "./libraryRoot";
import { recentWorkbooks } from "./recentWorkbooks";
import { welcomeContent, type WelcomeItem } from "./welcomeItems";

/**
 * The Welcome panel: what to do when there is nothing on screen yet. Shown in three places:
 *
 * 1. **An empty dock** — Dockview's watermark slot (`DockFrame.tsx`): every panel may close, and this is what is behind
 *   them.
 * 2. **No workbook open** — the Notebook panel's own content, portalled by `routes/pages/Notebook/index.tsx`.
 * 3. **Help ▸ Welcome** — the same panel in the shell's dialog (`AppShell.tsx`).
 *
 * It contains no logic: every row runs an existing command id, and which rows exist is decided by `welcomeItems.ts`.
 * The one exception is "Ask an agent", the embedded {@link AskAnAgentButton}, which has its own async handling and busy
 * state.
 */

/** Props for {@link WelcomePanel}. */
export interface WelcomePanelProps {
  /** Extra classes for the host's own sizing — the watermark, the
   *  Notebook panel's slot and the dialog frame it differently. */
  className?: string;
}

/** One `lucide-react` component by name, or a neutral dot for a name this
 *  build does not have. Resolved here rather than in `welcomeItems.ts` so
 *  that module stays free of `react` (`commandTiers.ts`'s own split). */
function Glyph({ name }: { name: string }) {
  const Component = (icons as unknown as Record<string, icons.LucideIcon | undefined>)[name] ?? icons.Circle;
  return <Component className="size-4 shrink-0" aria-hidden />;
}

/** One clickable row. A disabled row stays on the page and says why. */
function WelcomeRow({ item }: { item: WelcomeItem }) {
  return (
    <button
      type="button"
      disabled={!item.enabled}
      title={item.enabled ? (item.detail ?? item.label) : "Not available right now."}
      onClick={() => runCommand(item.command)}
      className={cn(
        "flex w-full items-start gap-2 rounded-[var(--radius-structural)] px-2 py-1.5 text-left",
        "hover:bg-control-active disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent"
      )}
    >
      <span className="mt-0.5 text-fg-dim">
        <Glyph name={item.icon} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-body-small text-fg">{item.label}</span>
        {item.detail !== null && <span className="block truncate font-mono text-label-2 text-fg-faint">{item.detail}</span>}
      </span>
    </button>
  );
}

export default function WelcomePanel({ className }: WelcomePanelProps) {
  const registered = useRegisteredCommands();
  const dataRootPath = libraryRoot.use();

  // Subscribed, not read on mount: `Help ▸ Welcome` opens this panel in a dialog that stays open when a row is clicked,
  // so a workbook created from that dialog has to appear in the list beside the button that created it.
  const recent = recentWorkbooks.use();

  // No missing-file check is issued from here: `exists` would be a filesystem round trip per row on every render of an
  // idle panel. A row is greyed when the caller already knows the file is gone; nothing does yet, so the set is empty
  // and every recent row is live.
  const content = useMemo(
    () => welcomeContent({ registered, recent, missingIds: new Set<string>(), dataRootPath }),
    [registered, recent, dataRootPath]
  );

  return (
    <div className={cn("h-full overflow-auto bg-bg p-6", className)}>
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <header>
          <h1 className="text-body text-fg">idl1</h1>
          <p className="font-mono text-label-2 text-fg-faint">Open a workbook, or bring some sessions in.</p>
        </header>

        {content.sections.map((section) => (
          <section key={section.id} className="flex flex-col gap-1">
            <h2 className="font-mono text-label-2 uppercase tracking-wide text-fg-dim">{section.label}</h2>
            {section.items.map((item) => (
              <WelcomeRow key={item.id} item={item} />
            ))}
            {section.id === "learn" && <AskAnAgentButton className="self-start" />}
          </section>
        ))}

        {content.dataRootPath !== null && (
          <footer className="border-t border-rule pt-3">
            <p className="font-mono text-label-2 text-fg-faint">
              Library: <span className="text-fg-dim">{content.dataRootPath}</span>
            </p>
          </footer>
        )}
      </div>
    </div>
  );
}
