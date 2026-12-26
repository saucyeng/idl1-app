import { EllipsisVertical } from "lucide-react";

import { Button } from "../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import type { DeviceControlCommand } from "../../../ipc/device";
import { pickLogger, unpairLogger } from "../../../shell/links";
import type { KnownLogger } from "../../../shell/links";
import type { Scan } from "./useScan";

/** The long sections the ⋮ menu opens. */
export type LoggerSubView = "files" | "config";

/** Which loggers there are, and what finds and connects another. */
export interface LoggerChoice {
  known: KnownLogger[];
  active: KnownLogger | null;
  scan: Scan;
  onScan: () => void;
  onConnect: (deviceId: string) => void;
}

/** A logger's advertised name, or its id when it advertised none. */
export function loggerName({ info, device_id }: KnownLogger): string {
  return info.name.trim() || device_id;
}

/** The ⋮ menu: everything rare. */
export default function LoggerMenu({ known, active, scan, busy, onScan, onConnect, onControl, onOpen }: LoggerChoice & {
  busy: boolean;
  onControl: (command: DeviceControlCommand) => void;
  onOpen: (view: LoggerSubView) => void;
}) {
  const others = scan.found.filter((d) => !known.some((logger) => logger.device_id === d.device_id));
  const wifiOn = active?.status?.wifi_on === true;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="sm" className="size-11 shrink-0 p-0" aria-label="Logger menu">
          <EllipsisVertical className="size-5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {active && (
          <>
            <DropdownMenuItem onSelect={() => onOpen("files")}>Sessions on logger</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpen("config")}>Logger settings</DropdownMenuItem>
            <DropdownMenuItem disabled={busy || active.status?.logging === true} onSelect={() => onControl(wifiOn ? "wifi_off" : "wifi_on")}>
              {wifiOn ? "Turn WiFi off" : "Turn WiFi on"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {known.length > 1 && (
          <>
            <DropdownMenuLabel>Switch logger</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={active?.device_id} onValueChange={pickLogger}>
              {known.map((logger) => (
                <DropdownMenuRadioItem key={logger.device_id} value={logger.device_id}>
                  {loggerName(logger)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        )}
        {others.length > 0 && <DropdownMenuLabel>Found nearby</DropdownMenuLabel>}
        {others.map((device) => (
          <DropdownMenuItem
            key={device.device_id}
            disabled={busy}
            onSelect={(e) => {
              e.preventDefault(); // keep the menu open: connecting can take a moment
              onConnect(device.device_id);
            }}
          >
            {device.name || device.device_id} ({device.rssi_dbm} dBm)
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem
          disabled={scan.scanning}
          onSelect={(e) => {
            e.preventDefault();
            onScan();
          }}
        >
          {scan.scanning ? "Scanning…" : "Scan for loggers"}
        </DropdownMenuItem>
        {active && (
          <DropdownMenuItem disabled={busy} onSelect={() => unpairLogger(active.device_id)}>
            Disconnect {loggerName(active)}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
