import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";

import { NoteBlock } from "../../../components/brand/NoteBlock";
import { SectionHead } from "../../../components/brand/SectionHead";
import { Button } from "../../../components/ui/button";
import { powerOffDevice } from "../../../ipc/device";
import { cn } from "../../../lib/utils";
import { activeLogger, isLinkLost, knownLoggers, links, pairLogger, startLinks, unpairLogger } from "../../../shell/links";
import { dispatchRideFlow, rideFlow } from "../../../shell/rideFlow";
import { sidebarSlots } from "../../../shell/slots";
import { describeLoggerError } from "../../../state/loggerErrors";
import { setBikeProfile } from "./config/edit";
import { hardwareFromName } from "./config/validate";
import DeviceControls, { outcomeText } from "./DeviceControls";
import DeviceFiles from "./DeviceFiles";
import DeviceList from "./DeviceList";
import FindLogger from "./FindLogger";
import HeroCard from "./HeroCard";
import IdentitySheet from "./IdentitySheet";
import { editSettings, loggerSettings, readSettings, settingsSent } from "./loggerSettings";
import LoggerMenu, { loggerName } from "./LoggerMenu";
import type { LoggerChoice, LoggerSubView } from "./LoggerMenu";
import { ModuleList } from "./ModuleGrid";
import ModuleSheet from "./ModuleSheet";
import { moduleTiles } from "./moduleTiles";
import type { ModuleTile } from "./moduleTiles";
import NotesSheet from "./NotesSheet";
import SendBar from "./SendBar";
import { LoadMeter } from "./StepSlider";
import { useBluetooth } from "./useBluetooth";
import { useFirmwareVerdict } from "./useFirmwareVerdict";
import { useLoggerControl } from "./useLoggerControl";
import { useScan } from "./useScan";

/** A long section's top row: a way back and its name. */
function SubViewHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <Button type="button" size="sm" className="h-11 gap-1" onClick={onBack}>
        <ArrowLeft className="size-4" aria-hidden />
        Device
      </Button>
      <h2 className="font-mono text-sm text-fg">{title}</h2>
    </div>
  );
}

/** The Logger screen: find and connect a logger, record, download its rides
 *  and change its settings. Rust owns the links (`shell/links`), the logger's
 *  config lives in `loggerSettings` and its downloads in `rideFlow`; this draws
 *  them. Edits to the config wait here until they are sent, because sending
 *  restarts the logger. */
export default function Device() {
  const linksState = links.use();
  const active = activeLogger(linksState);
  const activeId = active?.device_id ?? null;
  const status = active?.status ?? null;
  const firmware = active === null ? null : (status?.firmware ?? active.info.firmware_version);
  const settings = loggerSettings.use();
  const { base, draft, read } = settings.deviceId === activeId ? settings : { base: null, draft: null, read: "idle" };

  const bluetooth = useBluetooth();
  const { turnOn } = bluetooth;
  const [scan, startScan] = useScan();
  const control = useLoggerControl(active);
  const firmwareVerdict = useFirmwareVerdict(firmware);
  /** The logger the user tapped to connect: only its failures are worth
   *  showing, since a paired logger is often just switched off. */
  const [asked, setAsked] = useState<string | null>(null);
  const [view, setView] = useState<"main" | LoggerSubView>("main");
  const [openTile, setOpenTile] = useState<ModuleTile | null>(null);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);

  useEffect(() => {
    startLinks();
    if (links.get().picked !== null) void turnOn();
  }, [turnOn]);

  // A logger that connects, or comes back on other firmware, is read afresh.
  useEffect(() => {
    if (activeId !== null) void readSettings(activeId);
  }, [activeId, active?.info.firmware_version]);

  // The ride form asked to make a bike this logger's default.
  const loggerBike = rideFlow.use((flow) => flow.pendingLoggerBike);
  useEffect(() => {
    if (loggerBike === null || draft === null) return;
    editSettings(setBikeProfile(draft, { name: loggerBike }));
    dispatchRideFlow({ type: "LOGGER_BIKE", name: null });
  }, [loggerBike, draft]);

  const wanted = linksState.picked === null ? undefined : linksState.views.get(linksState.picked);
  const connecting = active === null && wanted !== undefined && wanted.error === null;
  const connectError = active === null && wanted?.error && wanted.device_id === asked ? describeLoggerError(wanted.error) : null;
  const choice: LoggerChoice = {
    known: knownLoggers(linksState),
    active,
    scan,
    onScan: () => void turnOn().then((on) => on && startScan()),
    onConnect: (deviceId) => {
      setAsked(deviceId);
      pairLogger(deviceId);
    },
  };

  function powerOff(deviceId: string): void {
    powerOffDevice(deviceId)
      .then(() => toast.info("Logger powered off", { description: "Press its button to turn it back on." }))
      .catch((error: unknown) => toast.error("Couldn't power off the logger", { description: describeLoggerError(error) }));
  }

  const hardware = hardwareFromName(active?.info.name ?? "");
  const linkLost = active !== null && isLinkLost(active);
  const tiles = moduleTiles({ status, config: draft, linkLost, firmwareVerdict });
  const sidebarNode = sidebarSlots.device.use();
  const shown = view === "files" && active === null ? "main" : view;
  const unconfirmed = control.outcome !== null && control.outcome.outcome !== "observed" && control.outcome.command.endsWith("_recording") ? control.outcome : null;
  const controlError = control.error !== null && (
    <p role="alert" className="font-mono text-sm text-brand-accent">{control.error}</p>
  );

  /** The config bar; on the settings screen it is there with nothing to send too. */
  const sendBar = (alwaysShow: boolean) =>
    active !== null && draft !== null && (
      <SendBar
        deviceId={active.device_id}
        base={base}
        draft={draft}
        hardware={hardware}
        status={status}
        onSent={(sent) => {
          toast.info("Sent to the logger", { description: "It is restarting to apply the new settings, then reconnecting." });
          void settingsSent(sent).then((back) => {
            if (!back) toast.error("The logger didn't come back", { description: "Power-cycle it, then connect again." });
          });
        }}
        onDiscard={() => editSettings(base)}
        onRead={() => void readSettings(active.device_id)}
        reading={read === "reading"}
        alwaysShow={alwaysShow}
      />
    );

  return (
    // All three views stay mounted, hidden with CSS, so a file list survives a
    // trip back to the dashboard.
    <div className="device-tab mx-auto flex h-full max-w-[480px] flex-col overflow-y-auto p-3">
      {sidebarNode !== null && createPortal(<DeviceList {...choice} error={connectError ?? scan.error} />, sidebarNode)}

      <div className={cn("device-tab__main flex flex-col gap-3", shown !== "main" && "hidden")}>
        {bluetooth.off && (
          <div role="status" className="flex items-center justify-between gap-3 rounded-[var(--radius-card)] border border-hivis bg-surface px-3 py-2">
            <span className="text-sm text-hivis">Bluetooth is off on this phone.</span>
            <Button type="button" emphasis="accent" filled className="h-11 shrink-0 px-4" onClick={() => void turnOn()}>
              Turn on
            </Button>
          </div>
        )}
        {(connectError ?? scan.error) !== null && (
          <NoteBlock className="border-brand-accent text-brand-accent" role="alert">
            {connectError ?? scan.error}
          </NoteBlock>
        )}
        {active === null ? (
          <section className="device-hero flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-mono text-lg text-fg">Logger</h2>
              <LoggerMenu {...choice} busy={connecting} onControl={control.send} onOpen={setView} />
            </div>
            <FindLogger scan={scan} connecting={connecting} onScan={choice.onScan} onConnect={choice.onConnect} />
          </section>
        ) : (
          <HeroCard
            {...choice}
            active={active}
            busy={control.pending !== null}
            config={draft}
            tiles={tiles}
            onPowerOff={() => powerOff(active.device_id)}
            onControl={control.send}
            onOpen={setView}
            onModule={setOpenTile}
            onIdentity={() => setIdentityOpen(true)}
            onNotes={() => setNotesOpen(true)}
          />
        )}
        {sendBar(false)}
        {unconfirmed && (
          <p role="status" className="font-mono text-sm text-hivis" data-outcome={unconfirmed.outcome}>
            {outcomeText(unconfirmed)}
          </p>
        )}
        {controlError}
      </div>

      {active !== null && (
        <div className={cn("device-tab__files-view flex flex-col gap-4", shown !== "files" && "hidden")}>
          <SubViewHeader title="Files" onBack={() => setView("main")} />
          <DeviceFiles key={active.device_id} deviceId={active.device_id} />
          <section className="device-tab__controls flex flex-col gap-2">
            <SectionHead>WiFi</SectionHead>
            <DeviceControls status={status} pending={control.pending} lastOutcome={control.outcome} onControl={control.send} />
            {controlError}
          </section>
        </div>
      )}

      <div className={cn("device-tab__config-view flex flex-col gap-4", shown !== "config" && "hidden")}>
        <SubViewHeader title="Logger settings" onBack={() => setView("main")} />
        {sendBar(true)}
        {active !== null && draft === null && (
          <div className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-rule bg-surface p-3">
            <span className="text-sm font-medium text-fg">
              {read === "failed" ? "Couldn't read the logger's settings" : read === "reading" ? "Reading the logger's settings…" : "Settings not read yet"}
            </span>
            <Button type="button" className="h-12 w-full text-base" disabled={read === "reading"} onClick={() => void readSettings(active.device_id)}>
              {read === "reading" ? "Reading…" : "Read from logger"}
            </Button>
          </div>
        )}
        {draft !== null && <LoadMeter config={draft} />}
        <ModuleList tiles={tiles} onOpen={setOpenTile} />
      </div>

      {active !== null && (
        <ModuleSheet
          tile={openTile}
          onClose={() => setOpenTile(null)}
          status={status}
          draft={draft}
          onDraftChange={editSettings}
          onRetryRead={() => void readSettings(active.device_id)}
          hardware={hardware}
          logger={{ name: loggerName(active), deviceId: active.device_id, firmware }}
          onControl={control.send}
          busy={control.pending !== null}
          onOpenFiles={() => {
            setOpenTile(null);
            setView("files");
          }}
          onDisconnect={() => {
            setOpenTile(null);
            unpairLogger(active.device_id);
          }}
        />
      )}
      <IdentitySheet open={identityOpen} onClose={() => setIdentityOpen(false)} draft={draft} onDraftChange={editSettings} />
      <NotesSheet open={notesOpen} onClose={() => setNotesOpen(false)} bikeName={draft?.bike_profile.name ?? null} />
    </div>
  );
}
