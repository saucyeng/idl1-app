import { useState } from "react";
import { Power, Settings } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../../components/ui/dialog";

import { NoteBlock } from "../../../components/brand/NoteBlock";
import { PulsingDot } from "../../../components/brand/PulsingDot";
import { Button } from "../../../components/ui/button";
import type { DeviceControlCommand } from "../../../ipc/device";
import type { KnownLogger } from "../../../shell/links";
import { rideFlow } from "../../../shell/rideFlow";
import { formatDurationMs } from "../../../state/format";
import type { DeviceConfig } from "./config/model";
import LoggerMenu, { loggerName } from "./LoggerMenu";
import type { LoggerChoice, LoggerSubView } from "./LoggerMenu";
import { linkNote, recordingDuration } from "./liveStatus";
import ModuleGrid from "./ModuleGrid";
import type { ModuleTile } from "./moduleTiles";
import NewSessionsBanner from "./NewSessionsBanner";

/** Props for {@link HeroCard}. */
export interface HeroCardProps extends LoggerChoice {
  active: KnownLogger;
  /** A command is being carried out. */
  busy: boolean;
  /** The logger's config with any unsent edits, or null before it is read. */
  config: DeviceConfig | null;
  tiles: ModuleTile[];
  /** Called once the user has confirmed. */
  onPowerOff: () => void;
  onControl: (command: DeviceControlCommand) => void;
  onOpen: (view: LoggerSubView) => void;
  onModule: (tile: ModuleTile) => void;
  onIdentity: () => void;
  onNotes: () => void;
}

/** The rider and bike in the logger's own config, and the Notes chip. */
function IdentityChips({ config, onOpen, onNotes }: { config: DeviceConfig | null; onOpen: () => void; onNotes: () => void }) {
  const rider = config === null ? "…" : config.bike_profile.default_rider.trim() || "Not set";
  const bike = config === null ? "…" : config.bike_profile.name.trim() || "Not set";
  return (
    <div className="grid grid-cols-3 gap-2">
      {(
        [
          ["Rider", rider, onOpen],
          ["Bike", bike, onOpen],
          ["Notes", "Add", onNotes],
        ] as const
      ).map(([label, value, onClick]) => (
        <button
          key={label}
          type="button"
          onClick={onClick}
          className="flex min-h-16 min-w-0 flex-col items-start justify-center rounded-[var(--radius-card)] border border-rule bg-surface px-3 text-left"
        >
          <span className="text-label-2 tracking-[var(--tracking-label)] text-fg-dim uppercase">{label}</span>
          <span className="w-full truncate text-lg font-semibold text-fg">{value}</span>
        </button>
      ))}
    </div>
  );
}

/** The dashboard for the connected logger, built to fit one phone screen: its
 *  name and menu, the record button, rider and bike, new sessions, and a tile
 *  per module. */
export default function HeroCard(props: HeroCardProps) {
  const { active, busy, onControl } = props;
  const { status } = active;
  const recording = status?.logging === true;
  const duration = recordingDuration(status, active.recordingSinceMs === null ? null : Date.now() - active.recordingSinceMs);
  const firmware = status?.firmware ?? active.info.firmware_version;
  const downloading = rideFlow.use((flow) => flow.batch?.state === "running");
  const note = linkNote(active.phase, downloading);

  return (
    <section className="device-hero flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="truncate font-mono text-xl font-semibold text-fg">{loggerName(active)}</h2>
          {firmware !== "" && <span className="shrink-0 font-mono text-xs text-fg-dim">FW {firmware}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button type="button" size="sm" className="size-11 shrink-0 p-0" aria-label="Logger settings" onClick={() => props.onOpen("config")}>
            <Settings className="size-5" aria-hidden />
          </Button>
          <PowerOffButton recording={recording} disabled={busy} onConfirm={props.onPowerOff} />
          <LoggerMenu {...props} />
        </div>
      </div>

      <Button
        type="button"
        emphasis={recording ? "hivis" : "good"}
        filled
        onClick={() => onControl(recording ? "stop_recording" : "start_recording")}
        disabled={busy}
        className="h-20 w-full gap-3 text-xl"
      >
        {recording && <PulsingDot className="text-bg" />}
        {recording ? "Stop" : "Start recording"}
        {recording && duration.ms !== null && (
          <span className={`font-mono tabular-nums${duration.source === "client" ? " opacity-70" : ""}`}>{formatDurationMs(duration.ms)}</span>
        )}
      </Button>

      {note !== null && (
        <NoteBlock className={note.lost ? "border-hivis text-hivis" : "border-rule text-fg-dim"} role="status">
          {note.text}
        </NoteBlock>
      )}

      <IdentityChips config={props.config} onOpen={props.onIdentity} onNotes={props.onNotes} />

      {!recording && <NewSessionsBanner deviceId={active.device_id} />}

      <ModuleGrid tiles={props.tiles} onOpen={props.onModule} />
    </section>
  );
}

/** A small power button and its confirmation. A recording in progress is saved
 *  before the logger turns off. */
function PowerOffButton({ recording, disabled, onConfirm }: { recording: boolean; disabled: boolean; onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" className="size-11 shrink-0 p-0" aria-label="Power off the logger" disabled={disabled} onClick={() => setOpen(true)}>
        <Power className="size-5" aria-hidden />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Power off the logger?</DialogTitle>
            <DialogDescription>
              {recording ? "The recording is stopped and saved first. " : ""}Press the logger's button to turn it back on.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              emphasis="accent"
              filled
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              Power off
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
