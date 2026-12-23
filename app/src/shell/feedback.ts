import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";

import type { AboutRow } from "../routes/pages/Settings/about";

/** Where feedback goes: a private repository, so a report may name rides
 *  and riders. The opener capability admits this address
 *  (`src-tauri/capabilities/default.json`). */
const NEW_ISSUE_URL = "https://github.com/saucyeng/idl1-feedback/issues/new";

/**
 * The address of a new feedback issue with its text started: blank lines
 * for the person to fill in, then what the app knows about itself.
 *
 * @param screen - The screen the person was on, or `null` when unknown
 *  (they went to Settings to report it).
 * @param rows - The About section's rows (`aboutRows`).
 * @param device - The webview's user agent, which names the system.
 */
export function feedbackUrl(screen: string | null, rows: readonly AboutRow[], device: string): string {
  const body = [
    "**What happened, or what do you want?**",
    "",
    "",
    "**Screenshots and files**",
    "Add them here. For a ride log over 25 MB, paste a link to it (Google Drive, for example).",
    "",
    "---",
    `Screen: ${screen ?? ""}`,
    ...rows.map((row) => `${row.label}: ${row.value}`),
    `Device: ${device}`,
  ].join("\n");
  return `${NEW_ISSUE_URL}?${new URLSearchParams({ body }).toString()}`;
}

/** "Send feedback": opens {@link feedbackUrl} in the browser. Nothing is
 *  sent until the person submits it there. */
export function sendFeedback(screen: string | null, rows: readonly AboutRow[]): void {
  void openUrl(feedbackUrl(screen, rows, navigator.userAgent)).catch((e: unknown) => {
    toast.error("Could not open the feedback page", { description: e instanceof Error ? e.message : String(e) });
  });
}
