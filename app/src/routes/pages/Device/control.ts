import type { DeviceControlCommand, DeviceStatus } from "../../../ipc/device";

/** Which commands can be offered now. */
export interface ControlAvailability {
  canStartRecording: boolean;
  canStopRecording: boolean;
  canWifiOn: boolean;
  canWifiOff: boolean;
}

/** Recording and WiFi exclude each other (SPEC §23.9), and nothing is offered
 *  while the logger's mode isn't known. */
export function controlAvailability(status: DeviceStatus | null): ControlAvailability {
  if (status === null || status.logging === null || status.wifi_on === null) {
    return { canStartRecording: false, canStopRecording: false, canWifiOn: false, canWifiOff: false };
  }
  const { logging, wifi_on } = status;
  return {
    canStartRecording: !logging && !wifi_on,
    canStopRecording: logging,
    canWifiOn: !wifi_on && !logging,
    canWifiOff: wifi_on,
  };
}

/** Whether `after` shows the change `command` asked for; `unreported` when the
 *  logger left that line out. It's the only evidence there is: Bluetooth here
 *  doesn't pass on the logger's acknowledgement (SPEC §7.2). */
export function transitionObserved(
  command: DeviceControlCommand,
  after: DeviceStatus,
): "observed" | "not-observed" | "unreported" {
  switch (command) {
    case "start_recording":
      if (after.logging === null) return "unreported";
      return after.logging ? "observed" : "not-observed";
    case "stop_recording":
      if (after.logging === null) return "unreported";
      return after.logging ? "not-observed" : "observed";
    case "wifi_on":
      if (after.wifi_on === null) return "unreported";
      return after.wifi_on ? "observed" : "not-observed";
    case "wifi_off":
      if (after.wifi_on === null) return "unreported";
      return after.wifi_on ? "not-observed" : "observed";
    default: {
      const exhaustive: never = command;
      throw new Error(`unhandled DeviceControlCommand: ${String(exhaustive)}`);
    }
  }
}
