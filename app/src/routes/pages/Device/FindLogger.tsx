import { Bluetooth } from "lucide-react";

import { PulsingDot } from "../../../components/brand/PulsingDot";
import { Button } from "../../../components/ui/button";
import type { Scan } from "./useScan";

/** No logger to show: one big Find button, then every logger the scan found. */
export default function FindLogger({ scan, connecting, onScan, onConnect }: {
  scan: Scan;
  /** A paired logger is being tried for the first time. */
  connecting: boolean;
  onScan: () => void;
  onConnect: (deviceId: string) => void;
}) {
  const label = connecting ? "Connecting to your logger…" : scan.scanning ? "Looking for loggers…" : "Find logger";
  return (
    <div className="flex flex-col gap-3">
      <Button type="button" emphasis="info" filled onClick={onScan} disabled={scan.scanning || connecting} className="h-20 w-full gap-3 text-xl">
        {(scan.scanning || connecting) && <PulsingDot className="text-bg" />}
        <Bluetooth className="size-6" aria-hidden />
        {label}
      </Button>
      {scan.found.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Loggers found nearby">
          {scan.found.map((device) => (
            <li key={device.device_id}>
              <Button type="button" onClick={() => onConnect(device.device_id)} disabled={connecting} className="h-14 w-full justify-between px-4 text-base">
                <span className="truncate font-mono">{device.name || device.device_id}</span>
                <span className="shrink-0 font-mono text-sm text-fg-dim">{device.rssi_dbm} dBm</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
