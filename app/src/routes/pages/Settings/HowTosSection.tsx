import { useState } from "react";
import { ChevronRightIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import FirstSetup from "./howtos/FirstSetup";
import GpsLapGate from "./howtos/GpsLapGate";
import MathChannels from "./howtos/MathChannels";
import WifiDownload from "./howtos/WifiDownload";

/** One how-to article's list entry. */
interface HowToArticle {
  /** Stable id, used as the React key and the selection state. */
  id: string;
  /** Title shown in the article list. */
  title: string;
  /** One-line description shown under the title. */
  subtitle: string;
  /** The article's content component. */
  Content: () => React.JSX.Element;
}

/** The guides, bundled so they open offline. */
const ARTICLES: readonly HowToArticle[] = [
  {
    id: "first-setup",
    title: "First setup",
    subtitle: "Connect the logger, record a ride and see it.",
    Content: FirstSetup,
  },
  {
    id: "wifi-download",
    title: "Downloading rides",
    subtitle: "What happens over WiFi, and what to do if it stops.",
    Content: WifiDownload,
  },
  {
    id: "gps-lap-gate",
    title: "Tracks and laps",
    subtitle: "Draw gates on a map so rides split into laps.",
    Content: GpsLapGate,
  },
  {
    id: "math-channels",
    title: "Math channels",
    subtitle: "Work out new signals and numbers in a workbook.",
    Content: MathChannels,
  },
];

/** The how-tos section: a list of short guides, each opening in place. */
export default function HowTosSection() {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-1.5">
        {ARTICLES.map((article) => {
          const isOpen = openId === article.id;
          return (
            <li key={article.id} className="border-b border-rule pb-2">
              <button
                type="button"
                className="flex w-full items-start gap-2 text-left"
                onClick={() => setOpenId(isOpen ? null : article.id)}
                aria-expanded={isOpen}
              >
                <ChevronRightIcon
                  aria-hidden
                  className={cn("mt-1 size-4 shrink-0 text-fg-dim transition-transform", isOpen && "rotate-90")}
                />
                <span className="flex flex-col">
                  <strong className="font-mono text-sm text-fg">{article.title}</strong>
                  <span className="font-mono text-xs text-fg-dim">{article.subtitle}</span>
                </span>
              </button>
              {isOpen ? (
                <div className="mt-2 border-l border-rule pl-5">
                  <article.Content />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
