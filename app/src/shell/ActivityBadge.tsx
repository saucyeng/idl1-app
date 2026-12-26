import { cn } from "@/lib/utils";
import { badgeLabel, type ActivityBadge as Badge } from "./activityBadges";

const TONE_CLASS = {
  neutral: "bg-surface-2 text-fg-dim border-rule",
  good: "bg-good text-bg border-good",
  warn: "bg-hivis text-bg border-hivis",
} as const;

/** A screen's badge: a number in a pill, or a dot. The caller places it. */
export function ActivityBadge({ badge, className }: { badge: Badge | null; className: string }) {
  if (badge === null) return null;
  return (
    <span
      title={badge.title}
      className={cn(
        "absolute rounded-full border",
        badge.kind === "dot" ? "size-2" : "min-w-4 px-1 text-center font-mono text-[length:var(--nb-text-label)] leading-4",
        TONE_CLASS[badge.tone],
        className,
      )}
    >
      <span className="sr-only">{badge.title}</span>
      {badge.kind === "count" && <span aria-hidden>{badgeLabel(badge)}</span>}
    </span>
  );
}
