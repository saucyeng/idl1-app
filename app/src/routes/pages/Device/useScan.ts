import { useCallback, useState } from "react";

import { bleScan } from "../../../ipc/device";
import type { DeviceDiscovered } from "../../../ipc/device";
import { describeLoggerError } from "../../../state/loggerErrors";

const SCAN_TIMEOUT_MS = 10_000;

/** A search for Bluetooth devices nearby. */
export interface Scan {
  scanning: boolean;
  /** Strongest signal first, each device once. */
  found: DeviceDiscovered[];
  /** Why the last scan failed, or null. */
  error: string | null;
}

/** `found` with `device` added, or its newer reading in place of the older. */
export function withFound(found: DeviceDiscovered[], device: DeviceDiscovered): DeviceDiscovered[] {
  return [...found.filter((d) => d.device_id !== device.device_id), device].sort((a, b) => b.rssi_dbm - a.rssi_dbm);
}

/** The state of a scan, and what starts a new one. */
export function useScan(): [Scan, () => void] {
  const [scan, setScan] = useState<Scan>({ scanning: false, found: [], error: null });
  const start = useCallback(() => {
    setScan({ scanning: true, found: [], error: null });
    bleScan(SCAN_TIMEOUT_MS, (device) => setScan((s) => ({ ...s, found: withFound(s.found, device) })))
      .then(() => setScan((s) => ({ ...s, scanning: false })))
      .catch((error: unknown) => setScan((s) => ({ ...s, scanning: false, error: describeLoggerError(error) })));
  }, []);
  return [scan, start];
}
