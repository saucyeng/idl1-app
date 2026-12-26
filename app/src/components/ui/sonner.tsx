"use client"

import "sonner/dist/styles.css"

import type * as React from "react"
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { Toaster as Sonner } from "sonner"
import { sheetSideFor } from "@/components/overlays/sheetSide"
import { windowWidth } from "@/state/windowWidth"

/** The app's toasts: bottom centre where sheets dock at the bottom, bottom
 *  right elsewhere. The theme is fixed because the app has no light one. */
export function Toaster() {
  const side = windowWidth.use(sheetSideFor)
  return (
    <Sonner
      theme="dark"
      position={side === "bottom" ? "bottom-center" : "bottom-right"}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--surface-2)",
          "--normal-text": "var(--fg)",
          "--normal-border": "var(--rule)",
          "--border-radius": "var(--radius-card)",
        } as React.CSSProperties
      }
    />
  )
}
