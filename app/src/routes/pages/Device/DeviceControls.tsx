import { NoteBlock } from "../../../components/brand/NoteBlock";
import { Button } from "../../../components/ui/button";
import type { DeviceControlCommand, DeviceStatus } from "../../../ipc/device";
import { controlAvailability } from "./control";

/** A command that ran, and whether the logger's status shows it. */
export interface ControlOutcomeView {
  command: DeviceControlCommand;
  outcome: "observed" | "not-observed" | "unreported";
}

/** Props for {@link DeviceControls}. */
export interface DeviceControlsProps {
  status: DeviceStatus | null;
  /** The command being sent; every button waits for it. */
  pending: DeviceControlCommand | null;
  lastOutcome: ControlOutcomeView | null;
  onControl: (command: DeviceControlCommand) => void;
}

/** User-facing label for one `DeviceControlCommand`, for both the button
 *  itself and `lastOutcome` text. */
const COMMAND_LABEL: Record<DeviceControlCommand, string> = {
  start_recording: "Start recording",
  stop_recording: "Stop recording",
  wifi_on: "Turn WiFi on",
  wifi_off: "Turn WiFi off",
};

/** Says what is known; only `observed` may read as success. */
export function outcomeText(outcome: ControlOutcomeView): string {
  const label = COMMAND_LABEL[outcome.command];
  switch (outcome.outcome) {
    case "observed":
      return `${label}: the device's reported status now shows this took effect.`;
    case "not-observed":
      return `${label}: sent, but the device's reported status still shows the old state. It may not have taken effect.`;
    case "unreported":
      return `${label}: sent, but the device didn't report the relevant status line, so this app can't tell whether it took effect.`;
  }
}

/** The WiFi buttons, and how the last command turned out. */
export default function DeviceControls({ status, pending, lastOutcome, onControl }: DeviceControlsProps) {
  const availability = controlAvailability(status);
  const busy = pending !== null;

  return (
    <div className="device-controls flex flex-col gap-2">
      <NoteBlock role="status" className="border-rule">
        These buttons send a command and then read the device&apos;s status back. On this desktop Bluetooth stack, a
        refusal from the device can&apos;t be told apart from a command that was never acted on — so the status line
        below, not the button itself, is the evidence a change happened.
      </NoteBlock>
      <div className="device-controls__buttons flex flex-wrap gap-2">
        <Button type="button" className="h-11" onClick={() => onControl("wifi_on")} disabled={busy || !availability.canWifiOn}>
          {pending === "wifi_on" ? "Turning on…" : COMMAND_LABEL.wifi_on}
        </Button>
        <Button type="button" className="h-11" onClick={() => onControl("wifi_off")} disabled={busy || !availability.canWifiOff}>
          {pending === "wifi_off" ? "Turning off…" : COMMAND_LABEL.wifi_off}
        </Button>
      </div>
      {lastOutcome && (
        <p role="status" className="device-controls__outcome font-mono text-sm text-fg-dim" data-outcome={lastOutcome.outcome}>
          {outcomeText(lastOutcome)}
        </p>
      )}
    </div>
  );
}
