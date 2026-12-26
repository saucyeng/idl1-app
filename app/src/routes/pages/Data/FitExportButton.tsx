import { FolderOpenIcon } from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { toast } from "sonner";

import { IconBtn } from "../../../components/brand/ToolGroup";
import { Button } from "../../../components/ui/button";
import { exportSessionsFit } from "../../../ipc/catalog";
import { isAndroid } from "../../../ipc/appUpdate";
import { describeLibraryError } from "../../../state/libraryErrors";
import { withFitExtension } from "./fitExport";

/**
 * "Export .fit" (C3 §3.2 `export_sessions_fit`): idl0's `FitExportControls`,
 * ported, and since 2026-12-01 for several sessions at once, written as one
 * activity. Asks where to save, then Rust writes the FIT file there; a "Show
 * in folder" button follows a successful export. Renders nothing on Android,
 * where the save dialog hands back a content URI the engine cannot write to:
 * phone export is a later step. The caller decides whether the sessions can
 * be exported (the detail pane hides it for a ride without GPS; a
 * multi-session export leaves those out and says so).
 */
export function FitExportButton({
  sessionIds,
  defaultName,
  label = "Export .fit",
}: {
  /** The sessions to write, as one activity. */
  sessionIds: readonly string[];
  /** The save dialog's suggested file name. */
  defaultName: string;
  /** The button's text when idle. */
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);

  if (sessionIds.length === 0 || (typeof navigator !== "undefined" && isAndroid(navigator.userAgent))) return null;

  const handleExport = async () => {
    setBusy(true);
    try {
      const chosen = await save({
        title: sessionIds.length === 1 ? "Export session to FIT" : `Export ${sessionIds.length} sessions to one FIT`,
        defaultPath: defaultName,
        filters: [{ name: "FIT activity", extensions: ["fit"] }],
      });
      if (chosen === null) return;
      const report = await exportSessionsFit([...sessionIds], withFitExtension(chosen));
      setSavedPath(report.path);
      const laps = report.laps === 1 ? "one lap" : `${report.laps} laps`;
      const skipped = report.skipped_session_ids.length;
      const skippedText = skipped === 0 ? "" : `; ${skipped} without GPS left out`;
      toast.success("Saved .fit", { description: `${report.path} (${Math.round(report.bytes / 1024)} kB, ${laps}${skippedText})` });
    } catch (e: unknown) {
      toast.error("FIT export failed", { description: describeLibraryError(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <Button type="button" size="sm" onClick={() => void handleExport()} disabled={busy}>
        {busy ? "Exporting…" : label}
      </Button>
      {savedPath !== null && (
        <IconBtn
          icon={FolderOpenIcon}
          label="Show in folder"
          onClick={() => {
            void revealItemInDir(savedPath).catch((e: unknown) => {
              toast.error("Could not open the folder", { description: e instanceof Error ? e.message : String(e) });
            });
          }}
        />
      )}
    </div>
  );
}
