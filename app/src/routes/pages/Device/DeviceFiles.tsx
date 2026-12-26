import { useEffect, useState } from "react";

import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { listSessions } from "../../../ipc/catalog";
import { listDeviceFiles } from "../../../ipc/device";
import type { DeviceFile } from "../../../ipc/device";
import { rideFlow, transferText } from "../../../shell/rideFlow";
import { useCatalogRevision } from "../../../state/catalogRevision";
import { describeLoggerError } from "../../../state/loggerErrors";
import { downloadNew, newFiles } from "./newSessions";

/** The library's session ids, kept current; empty until read. */
function useLibrarySessionIds(): ReadonlySet<string> {
  const revision = useCatalogRevision();
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    listSessions()
      .then((sessions) => live && setIds(new Set(sessions.map((s) => s.session_id))))
      .catch(() => {}); // the marks stay as they were
    return () => {
      live = false;
    };
  }, [revision]);
  return ids;
}

/** Every file on the logger, listed over WiFi when asked, each with a button
 *  that downloads and imports it. */
export default function DeviceFiles({ deviceId }: { deviceId: string }) {
  const [files, setFiles] = useState<DeviceFile[] | null>(null);
  const [listing, setListing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const known = useLibrarySessionIds();
  const { batch, rows } = rideFlow.use();
  const fresh = new Set(newFiles(files ?? [], known));

  function onListFiles(): void {
    setListing(true);
    setError(null);
    listDeviceFiles(deviceId)
      .then(setFiles)
      .catch((e: unknown) => setError(describeLoggerError(e)))
      .finally(() => setListing(false));
  }

  return (
    <section className="device-files flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button type="button" className="h-11" onClick={onListFiles} disabled={listing}>
          {listing ? "Listing…" : "List files"}
        </Button>
        {files !== null && (
          <Badge role="status">
            {fresh.size} new of {files.length}
          </Badge>
        )}
      </div>
      {error !== null && <p role="alert" className="font-mono text-sm text-brand-accent">{error}</p>}
      <ul className="device-files__list flex flex-col">
        {files?.map((file) => (
          <li key={file.name} className="flex h-11 items-center justify-between gap-2 border-b border-rule font-mono text-sm text-fg last:border-b-0">
            <span className="truncate">
              {file.name} <span className="text-fg-dim">({file.size_bytes} bytes){fresh.has(file) ? " — new" : " — in library"}</span>
            </span>
            <Button
              type="button"
              size="sm"
              className="h-11 shrink-0"
              onClick={() => void downloadNew(deviceId, [{ name: file.name, sizeBytes: file.size_bytes }])}
              disabled={batch?.state === "running"}
            >
              Download
            </Button>
          </li>
        ))}
      </ul>
      <ul className="device-files__queue flex flex-col gap-1">
        {rows.map((row) => (
          <li key={row.name} role={row.status === "failed" ? "alert" : undefined} className={`font-mono text-sm ${row.status === "failed" ? "text-brand-accent" : "text-fg-dim"}`}>
            {row.name}: {transferText(row, Date.now())}
          </li>
        ))}
      </ul>
    </section>
  );
}
