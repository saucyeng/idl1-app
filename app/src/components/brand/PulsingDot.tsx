import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

/** A ~0.9 s opacity pulse, the recording dash light. Colour is `currentColor`, owned by the call site. */
export function PulsingDot({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 rounded-full bg-current animate-pulse-dot", className)}
      {...props}
    />
  )
}
