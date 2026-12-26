import { downloadFiles } from "../../../ipc/device";
import type { TransferEvent } from "../../../ipc/device";
import { attachBikeLog, bikeForName } from "../../../ipc/bikelog";
import { importFile } from "../../../ipc/import";
import { toIpcError } from "../../../ipc/ipcError";
import { describeLoggerError } from "../../../state/loggerErrors";
import { dispatchRideFlow, rideFlow } from "../../../shell/rideFlow";
import { autoSolveAfterImport } from "../Notebook/model/autoSolve";
import { loggerSettings } from "./loggerSettings";

/** Reads `.idl0` and `.idl1` alike; named because a downloaded file has no
 *  extension to go by. */
const LOGGER_IMPORTER_ID = "idl0";

/** One file on the logger. */
export interface RideFile {
  name: string;
  /** Bytes. */
  sizeBytes: number;
}

/** Whether rides are being downloaded; the logger's WiFi serves one batch at a time. */
export function isTransferring(): boolean {
  return rideFlow.get().batch?.state === "running";
}

/** Downloads `files` and imports each as it lands, reporting into `rideFlow`.
 *  Resolves with whether every one of them came in. */
export async function downloadRides(deviceId: string, files: RideFile[]): Promise<boolean> {
  if (isTransferring() || files.length === 0) return false;
  dispatchRideFlow({ type: "BATCH_START", deviceId, files });
  // One import at a time, while the next ride downloads.
  let imports = Promise.resolve();
  let stopped = false;
  const onEvent = (event: TransferEvent) => {
    switch (event.kind) {
      case "started":
        return dispatchRideFlow({ type: "STARTED", name: event.name, atMs: Date.now() });
      case "progress":
        return dispatchRideFlow({ type: "PROGRESS", name: event.name, doneBytes: event.done });
      case "failed":
        return dispatchRideFlow({ type: "FAILED", name: event.name, error: describeLoggerError(event.error), step: "download" });
      case "done":
        dispatchRideFlow({ type: "IMPORTING", name: event.name });
        imports = imports.then(() => importRide(event.name, event.result.path));
    }
  };
  try {
    stopped = await downloadFiles(deviceId, files.map((f) => ({ name: f.name, size_bytes: f.sizeBytes })), onEvent);
  } catch (error) {
    for (const row of rideFlow.get().rows) {
      if (row.status !== "queued" && row.status !== "downloading") continue;
      dispatchRideFlow({ type: "FAILED", name: row.name, error: describeLoggerError(error), step: "download" });
    }
  }
  await imports;
  dispatchRideFlow({ type: "BATCH_END", stopped });
  const { rows } = rideFlow.get();
  return rows.length === files.length && rows.every((row) => row.status === "imported");
}

/** Imports one downloaded ride and attaches it to the logger's bike. */
async function importRide(name: string, path: string): Promise<void> {
  try {
    const { session, warnings } = await importFile(path, LOGGER_IMPORTER_ID, () => {});
    const notes = [...warnings, ...(await attachBike(session.session_id))].map((warning) => `${name}: ${warning}`);
    dispatchRideFlow({ type: "IMPORTED", name, sessionId: session.session_id, warnings: notes });
    void autoSolveAfterImport(session.session_id);
  } catch (error) {
    const reason = toIpcError(error).message.trim() || "the file couldn't be read as a ride";
    dispatchRideFlow({ type: "FAILED", name, error: reason, step: "import" });
  }
}

/** Gives the ride its bike's notes and setup sheet. Without them it is still
 *  imported, and the ride form can attach them later. */
async function attachBike(sessionId: string): Promise<string[]> {
  const name = loggerSettings.get().draft?.bike_profile.name.trim();
  if (!name) return [];
  try {
    await attachBikeLog(sessionId, (await bikeForName(name)).bike_id);
    return [];
  } catch (error) {
    return [`bike log not attached: ${describeLoggerError(error)}`];
  }
}
