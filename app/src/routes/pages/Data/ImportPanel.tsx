import { getCurrentWebview } from "@tauri-apps/api/webview";
import { UploadIcon } from "lucide-react";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useCommand } from "../../../shell/commandRegistry";
import { MENU_COMMAND_IDS } from "../../../shell/menuModel";

import { toastFor } from "../../../components/toasts/events";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { Input } from "../../../components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../components/ui/select";
import { importFile, listImporters, type ImporterInfo } from "../../../ipc/import";
import { scanFolder } from "../../../ipc/library";
import { describeLibraryError } from "../../../state/libraryErrors";
import { pickImportFile, pickImportFolder, resolvePastedPath } from "./FilePicker";
import {
  defaultSelectedPaths,
  importableRows,
  selectedRows,
  summarizeScanPreview,
  toScanPreviewRows,
  togglePath,
  type ScanPreviewRow,
} from "./libraryPanel";
import { nextItemToStart, runImport } from "./importDriver";
import { canStopAfterCurrent, overallPercent, type ImportItem, useImportQueue, type ImportQueueAction } from "../../../state/ImportQueue";
import { useVideoDrop, VideoRideChooser } from "./VideoRideChooser";
import { isPhotoPath } from "@/routes/pages/Simulate/model";
import { isVideoPath } from "./videoDrop";

/** One line of the queue: path, status, and (while running) phase + a
 *  count. Dismiss is only offered once the item is terminal — the reducer
 *  refuses to remove a `"queued"`/`"running"` item. */
function ImportRow({ item, onDismiss }: { item: ImportItem; onDismiss: () => void }) {
  const countText = item.total !== null ? `${item.done}/${item.total}` : `${item.done}`;

  return (
    <li className="flex flex-col gap-0.5 border-b border-rule py-1.5 font-mono text-sm last:border-b-0">
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate text-fg">{item.path}</span>
        <span className="shrink-0 text-fg-dim">
          {item.status}
          {item.status === "running" ? ` — ${item.phase} (${countText})` : ""}
        </span>
        {(item.status === "done" || item.status === "failed") && (
          <Button type="button" size="xs" onClick={onDismiss}>
            Dismiss
          </Button>
        )}
      </div>
      {item.status === "failed" && item.error !== undefined && (
        <span role="alert" className="text-brand-accent">
          {item.error}
        </span>
      )}
      {item.status === "done" && item.warnings !== undefined && item.warnings.length > 0 && (
        <ul className="pl-3 text-fg-dim">
          <li>
            imported with {item.warnings.length} warning{item.warnings.length === 1 ? "" : "s"}
          </li>
          {item.warnings.map((warning, index) => (
            // Warning text has no stable id of its own — index is safe here
            // because this list is only ever rendered once, on a terminal,
            // no-longer-mutating item.
            <li key={index}>{warning}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

function showImportFailedToast(fileName: string, message: string): void {
  const descriptor = toastFor({ kind: "importFailed", fileName, message });
  const show = descriptor.tone === "accent" ? toast.error : descriptor.tone === "good" ? toast.success : toast.info;
  show(descriptor.title, { description: descriptor.detail });
}

/** The "Import folder…" preview. */
type ScanState =
  | { status: "idle" }
  | { status: "scanning"; folder: string }
  | { status: "ready"; folder: string; rows: ScanPreviewRow[]; selected: string[] }
  | { status: "error"; text: string };

/** One preview row. A file nothing can import is shown greyed, without a
 *  checkbox: the preview answers "what is in this folder". */
function ScanPreviewLine({ row, checked, onToggle }: { row: ScanPreviewRow; checked: boolean; onToggle: () => void }) {
  return (
    <li className={`flex items-center gap-2 border-b border-rule py-1 last:border-b-0 ${row.importable ? "text-fg" : "text-fg-dim"}`}>
      {row.importable ? (
        <Checkbox checked={checked} onCheckedChange={onToggle} aria-label={`Import ${row.fileName}`} />
      ) : (
        <span className="size-4 shrink-0" aria-hidden />
      )}
      <span className="flex-1 truncate">{row.fileName}</span>
      <span className="shrink-0">{row.sizeText}</span>
      <span className="w-16 shrink-0">{row.importerText}</span>
      <span className="w-40 shrink-0 truncate">{row.startText}</span>
      <span className="w-32 shrink-0">{row.skipReason ?? row.alreadyText}</span>
    </li>
  );
}

/** The Data screen's way in for files: a pasted path, the file and folder
 *  pickers, and files dropped anywhere on the window. All of them feed one
 *  queue, which this panel runs one file at a time. */
export function ImportPanel({ phone = false }: { phone?: boolean }) {
  const [state, dispatch] = useImportQueue();
  const [importers, setImporters] = useState<ImporterInfo[]>([]);
  const [importersErrorText, setImportersErrorText] = useState<string | null>(null);
  const [pastedPath, setPastedPath] = useState("");
  const [importerId, setImporterId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [scanState, setScanState] = useState<ScanState>({ status: "idle" });
  const importerIdRef = useRef(importerId);
  importerIdRef.current = importerId;
  // Dropped MP4s are linked to the ride they overlap, not imported as logs.
  const videoDrop = useVideoDrop();
  const handleVideosRef = useRef(videoDrop.handleVideos);
  handleVideosRef.current = videoDrop.handleVideos;

  // Without this list only the choice of importer is missing; auto-detect works.
  useEffect(() => {
    let cancelled = false;

    listImporters()
      .then((list) => {
        if (cancelled) return;
        setImporters(list);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setImportersErrorText(describeLibraryError(e));
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // A Tauri drop is for the whole window, so there is no element to drop on.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "enter" || event.payload.type === "over") {
          setDragActive(true);
        } else if (event.payload.type === "leave") {
          setDragActive(false);
        } else if (event.payload.type === "drop") {
          setDragActive(false);
          const videos = event.payload.paths.filter(isVideoPath);
          // a photo is the Simulate tab's (a bike's side view), never a log
          for (const path of event.payload.paths.filter((p) => !isVideoPath(p) && !isPhotoPath(p))) {
            dispatch({ type: "ENQUEUE", path, importerId: importerIdRef.current });
          }
          if (videos.length > 0) void handleVideosRef.current(videos);
        }
      })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Outside Tauri there is nothing to drop on; the other ways in work.
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [dispatch]);

  // Starts the next file whenever none is running. No cleanup: each dispatch
  // re-runs this effect, so cancelling here would cancel every import.
  useEffect(() => {
    const item = nextItemToStart(state);
    if (item === null) return;

    const dispatchAndToast = (action: ImportQueueAction) => {
      dispatch(action);
      if (action.type === "FAILED") {
        showImportFailedToast(item.path, describeLibraryError(action.error));
      }
    };

    runImport(item, importFile, dispatchAndToast);
  }, [state, dispatch]);

  const handleImportClick = () => {
    const path = resolvePastedPath(pastedPath);
    if (path === null) return;
    dispatch({ type: "ENQUEUE", path, importerId });
    setPastedPath("");
  };

  const handleBrowseClick = () => {
    pickImportFile(pastedPath)
      .then((path) => {
        if (path === null) return; // cancelled
        dispatch({ type: "ENQUEUE", path, importerId });
        setPastedPath("");
      })
      .catch((e: unknown) => {
        setImportersErrorText(describeLibraryError(e));
      });
  };

  const handleFolderClick = () => {
    pickImportFolder(pastedPath)
      .then((folder) => {
        if (folder === null) return; // cancelled
        setScanState({ status: "scanning", folder });
        return scanFolder(folder).then((entries) => {
          const rows = toScanPreviewRows(entries);
          setScanState({ status: "ready", folder, rows, selected: defaultSelectedPaths(rows) });
        });
      })
      .catch((e: unknown) => {
        setScanState({ status: "error", text: describeLibraryError(e) });
      });
  };

  // The File menu's entries, live from launch because every screen stays mounted.
  useCommand(MENU_COMMAND_IDS.libraryImportFiles, true, handleBrowseClick);
  useCommand(MENU_COMMAND_IDS.libraryImportFolder, true, handleFolderClick);

  /** Each row keeps the importer its scan found; the single-file choice above
   *  can't describe a folder of two formats. */
  const handleImportPreviewClick = () => {
    if (scanState.status !== "ready") return;
    for (const row of selectedRows(scanState.rows, scanState.selected)) {
      dispatch({ type: "ENQUEUE", path: row.path, importerId: row.importerId });
    }
    setScanState({ status: "idle" });
  };

  const handleToggleRow = (path: string) => {
    setScanState((prev) => (prev.status === "ready" ? { ...prev, selected: togglePath(prev.selected, path) } : prev));
  };

  const percent = overallPercent(state);
  const failed = state.items.filter((item) => item.status === "failed");

  /** A phone's importer choice: the failed files again, read as `id`. */
  const handleImportAs = (id: string) => {
    for (const item of failed) {
      dispatch({ type: "DISMISS", id: item.id });
      dispatch({ type: "ENQUEUE", path: item.path, importerId: id });
    }
  };

  return (
    <div className="relative flex flex-col gap-2">
      <VideoRideChooser choice={videoDrop.choices[0]} onChoose={(path, sessionId) => void videoDrop.choose(path, sessionId)} />
      {dragActive && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center border-2 border-dashed border-good bg-bg/80"
        >
          <p className="font-mono text-sm text-good">Drop to import</p>
        </div>
      )}
      {/* On a phone Import and Import folder are in the Data menu, and there is no path to paste.
          The importer choice is under the list, once a file fails. */}
      {!phone && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="text"
            className="w-64"
            value={pastedPath}
            onChange={(e) => setPastedPath(e.target.value)}
            placeholder="C:\path\to\file.idl0"
            aria-label="Paste a file path"
          />
          <Select value={importerId ?? "auto"} onValueChange={(v) => setImporterId(v === "auto" ? null : v)}>
            <SelectTrigger size="sm" aria-label="Importer">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Auto-detect</SelectItem>
              {importers.map((importer) => (
                <SelectItem key={importer.id} value={importer.id}>
                  {importer.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" size="sm" onClick={handleImportClick} disabled={pastedPath.trim().length === 0}>
            Import
          </Button>
          <Button type="button" size="sm" onClick={handleFolderClick} className="ml-auto">
            Import folder…
          </Button>
          <Button type="button" size="sm" emphasis="good" filled onClick={handleBrowseClick}>
            <UploadIcon /> Browse…
          </Button>
        </div>
      )}
      {scanState.status === "scanning" && (
        <p className="font-mono text-sm text-fg-dim">Scanning {scanState.folder}…</p>
      )}
      {scanState.status === "error" && (
        <p role="alert" className="font-mono text-sm text-brand-accent">
          {scanState.text}
        </p>
      )}
      {scanState.status === "ready" && (
        <div role="region" aria-label="Folder import preview" className="flex flex-col gap-1 border border-rule p-2">
          <div className="flex items-center gap-2 font-mono text-sm">
            <span className="flex-1 truncate text-fg-dim">{summarizeScanPreview(scanState.rows)}</span>
            <Button
              type="button"
              size="xs"
              onClick={() =>
                setScanState((prev) =>
                  prev.status === "ready"
                    ? { ...prev, selected: prev.selected.length === 0 ? defaultSelectedPaths(prev.rows) : [] }
                    : prev,
                )
              }
              disabled={importableRows(scanState.rows).length === 0}
            >
              {scanState.selected.length === 0 ? "Select all" : "Select none"}
            </Button>
            <Button
              type="button"
              size="xs"
              emphasis="good"
              filled
              onClick={handleImportPreviewClick}
              disabled={selectedRows(scanState.rows, scanState.selected).length === 0}
            >
              Import selected ({selectedRows(scanState.rows, scanState.selected).length})
            </Button>
            <Button type="button" size="xs" onClick={() => setScanState({ status: "idle" })}>
              Cancel
            </Button>
          </div>
          <ul className="flex max-h-64 flex-col overflow-y-auto font-mono text-sm">
            {scanState.rows.map((row) => (
              <ScanPreviewLine
                key={row.path}
                row={row}
                checked={scanState.selected.includes(row.path)}
                onToggle={() => handleToggleRow(row.path)}
              />
            ))}
          </ul>
        </div>
      )}
      {importersErrorText !== null && (
        <p role="alert" className="font-mono text-sm text-brand-accent">
          {importersErrorText}
        </p>
      )}
      {percent !== null && (
        <div className="flex items-center gap-2">
          <progress className="h-1 flex-1 accent-good" value={percent} max={100} />
          {canStopAfterCurrent(state) && (
            <Button type="button" size="xs" onClick={() => dispatch({ type: "STOP_AFTER_CURRENT" })}>
              Stop after current
            </Button>
          )}
        </div>
      )}
      {state.items.length > 0 && <ul className="flex flex-col">{state.items.map((item) => (
        <ImportRow key={item.id} item={item} onDismiss={() => dispatch({ type: "DISMISS", id: item.id })} />
      ))}</ul>}
      {/* The desktop row picks the importer first. A phone detects it, and
          asks only once a file could not be read. */}
      {phone && failed.length > 0 && (
        <Select value="" onValueChange={handleImportAs}>
          <SelectTrigger aria-label="Importer" className="mb-2 h-11 w-full text-base">
            <SelectValue placeholder="Import it as…" />
          </SelectTrigger>
          <SelectContent>
            {importers.map((importer) => (
              <SelectItem key={importer.id} value={importer.id} className="min-h-11 text-base">
                {importer.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}
