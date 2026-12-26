import type { ComponentProps, ReactNode } from "react"
import { cn } from "@/lib/utils"

/** `KEY .... VALUE`. The leader dots are a `repeating-radial-gradient` on the flexible middle element. */
export function SpecRow({
  label,
  value,
  className,
  ...props
}: ComponentProps<"div"> & { label: ReactNode; value: ReactNode }) {
  return (
    <div className={cn("flex items-baseline gap-2 font-mono text-sm", className)} {...props}>
      <span className="shrink-0 text-fg-dim">{label}</span>
      <span
        aria-hidden
        className="h-[3px] flex-1 self-end"
        style={{
          backgroundImage:
            "repeating-radial-gradient(circle at 1px 1px, var(--fg-faint) 0 1px, transparent 1px 6px)",
        }}
      />
      <span className="shrink-0 text-fg">{value}</span>
    </div>
  )
}
