import { useEffect, useState } from "react";

import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { BrandSheet } from "../../../components/brand/BrandSheet";
import { cn } from "../../../lib/utils";
import { cancelWifiTransfer } from "../../../ipc/device";
import { rideFlow } from "../../../shell/rideFlow";
import { bannerView, check, checkLogger, dismiss, downloadNew, loggerIdle, mb, rideWhen } from "./newSessions";

/** Edge colour per banner tone. */
const TONE_CLASS = {
  accent: "border-brand-accent",
  good: "border-good",
  warn: "border-hivis",
  bad: "border-brand-accent",
  plain: "border-rule",
} as const;

/** New rides on the connected logger: look for them, download them all or the
 *  ones picked by tapping the banner, and see how that goes. Shown while the
 *  logger isn't recording, so appearing is what starts an automatic download. */
export default function NewSessionsBanner({ deviceId }: { deviceId: string }) {
  const found = check.use();
  const { batch, rows } = rideFlow.use();
  const view = bannerView(found, batch, rows);
  const readyFiles = batch === null && found.phase === "ready" ? found.files : [];
  /** Names ticked in the ride picker, or null while it is closed. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const all = () => new Set(readyFiles.map((f) => f.name));

  useEffect(() => {
    void loggerIdle(deviceId);
  }, [deviceId]);

  function togglePicked(name: string): void {
    const next = new Set(picked);
    if (!next.delete(name)) next.add(name);
    setPicked(next);
  }

  function onAction(): void {
    switch (view.action?.kind) {
      case "check":
        void checkLogger(deviceId);
        return;
      case "download":
        void downloadNew(deviceId, readyFiles);
        return;
      case "dismiss":
        dismiss(deviceId);
        return;
      case "cancel":
        if (batch !== null) void cancelWifiTransfer(batch.deviceId);
    }
  }

  return (
    <section
      className={cn("new-sessions flex flex-col gap-1.5 rounded-[var(--radius-card)] border bg-surface px-3 py-1.5", TONE_CLASS[view.tone])}
      role="status"
      aria-live="polite"
    >
      <div className="flex min-h-11 items-center justify-between gap-3">
        {readyFiles.length > 0 ? (
          <button type="button" className="flex min-w-0 flex-col text-left" onClick={() => setPicked(all())} aria-label="Choose which rides to download">
            <span className="text-sm font-medium text-fg">{view.text}</span>
            <span className="break-words font-mono text-xs text-fg-dim">{view.detail}</span>
          </button>
        ) : (
          <div className="flex min-w-0 flex-col">
            <span className="text-sm font-medium text-fg">{view.text}</span>
            {view.detail !== null && <span className="break-words font-mono text-xs text-fg-dim">{view.detail}</span>}
          </div>
        )}
        {view.action !== null && (
          <Button
            type="button"
            emphasis={view.action.kind === "download" ? "accent" : "normal"}
            filled={view.action.kind === "download"}
            className="h-11 shrink-0 px-4"
            onClick={onAction}
          >
            {view.action.label}
          </Button>
        )}
      </div>
      {view.fraction !== null && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
          <div className="h-full bg-brand-accent transition-[width]" style={{ width: `${Math.round(view.fraction * 100)}%` }} />
        </div>
      )}
      <BrandSheet
        open={picked !== null}
        onOpenChange={(open) => !open && setPicked(null)}
        title="Choose rides"
        footer={
          <div className="flex items-center justify-between gap-2 p-3">
            <Button
              type="button"
              onClick={() => setPicked(picked?.size === readyFiles.length ? new Set() : all())}
            >
              {picked?.size === readyFiles.length ? "Select none" : "Select all"}
            </Button>
            <Button type="button" emphasis="accent" filled disabled={!picked?.size} className="h-11 px-4"
              onClick={() => {
                setPicked(null);
                void downloadNew(deviceId, readyFiles.filter((f) => picked?.has(f.name)));
              }}
            >
              Download {picked?.size}
            </Button>
          </div>
        }
      >
        <ul className="flex flex-col">
          {readyFiles.map((f) => (
            <li key={f.name} className="border-b border-rule">
              <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2">
                <Checkbox checked={picked?.has(f.name) ?? false} onCheckedChange={() => togglePicked(f.name)} />
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm text-fg">{rideWhen(f.name)}</span>
                  <span className="truncate font-mono text-xs text-fg-dim">
                    {f.name} · {mb(f.sizeBytes)}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </BrandSheet>
    </section>
  );
}
