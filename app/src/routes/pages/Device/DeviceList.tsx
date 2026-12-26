import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { isLinkLost, pickLogger } from "../../../shell/links";
import type { LoggerChoice } from "./LoggerMenu";

/** The Device screen's sidebar: the loggers connected, those in range, and the
 *  scan that finds more. Connected ones come first and keep their place; the
 *  rest move as their signal changes. */
export default function DeviceList({ known, active, scan, error, onScan, onConnect }: LoggerChoice & { error: string | null }) {
  const inRange = scan.found.filter((device) => !known.some((logger) => logger.device_id === device.device_id));
  const { scanning } = scan;

  return (
    <div className="flex flex-col gap-3 p-2 font-mono text-sm">
      <Button type="button" size="sm" onClick={onScan} disabled={scanning}>
        {scanning ? "Scanning…" : "Scan for devices"}
      </Button>

      {known.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="px-1 text-label-2 tracking-[var(--tracking-label)] text-fg-dim uppercase">Connected</h3>
          {known.map((logger) => {
            const shown = logger === active;
            return (
              <button
                key={logger.device_id}
                type="button"
                aria-current={shown ? "true" : undefined}
                onClick={() => pickLogger(logger.device_id)}
                className={cn(
                  "flex items-center gap-2 rounded-[var(--radius-structural)] px-2 py-1.5 text-left hover:bg-control",
                  shown && "bg-control-active",
                )}
              >
                <span aria-hidden className={cn("size-2 shrink-0 rounded-full", isLinkLost(logger) ? "bg-hivis" : "bg-good")} />
                <span className="min-w-0 flex-1 truncate text-fg">{logger.device_id}</span>
                <span className="shrink-0 text-label-2 text-fg-dim">{logger.info.firmware_version}</span>
              </button>
            );
          })}
        </section>
      )}

      <section className="flex flex-col gap-1">
        <h3 className="px-1 text-label-2 tracking-[var(--tracking-label)] text-fg-dim uppercase">In range</h3>
        {inRange.length === 0 ? (
          <p className="px-2 py-1 text-xs text-fg-dim">
            {scanning ? "Looking for devices…" : "Nothing found yet. Scan to look for devices in range."}
          </p>
        ) : (
          inRange.map((device) => (
            <button
              key={device.device_id}
              type="button"
              onClick={() => onConnect(device.device_id)}
              className="flex items-center gap-2 rounded-[var(--radius-structural)] px-2 py-1.5 text-left hover:bg-control"
            >
              <span className="min-w-0 flex-1 truncate text-fg">{device.name.trim() || device.device_id}</span>
              <span className="shrink-0 text-label-2 text-fg-dim">{device.rssi_dbm} dBm</span>
            </button>
          ))
        )}
      </section>

      {error !== null && (
        <p role="alert" className="px-2 text-xs text-brand-accent">
          {error}
        </p>
      )}
    </div>
  );
}
