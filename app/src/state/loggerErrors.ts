import { errorDescriber } from "../ipc/ipcError";
import type { IpcError } from "../ipc/ipcError";

/** `text`, then the backend's own sentence in brackets when it gave one, so a
 *  report says where it broke. */
const withReason = (text: string) => ({ message }: IpcError): string => (message.trim() === "" ? text : `${text} (${message.trim()})`);

const wifiText = withReason("Couldn't reach the device over WiFi. Check the device's WiFi mode and try again.");

/** What a failed logger command (scan, connect, config, files, firmware) says. */
export const describeLoggerError = errorDescriber(
  {
    ble: "Couldn't reach the device over Bluetooth. Check the adapter is on and the device is awake.",
    wifi: (error) => {
      const { hint, ssid } = error.detail ?? {};
      if (hint === "join_ap" && typeof ssid === "string") {
        return `Couldn't reach ${ssid} over WiFi. Join the ${ssid} network in your WiFi settings, then try again.`;
      }
      if (hint === "firmware_update") return "This logger's firmware speaks a different WiFi protocol. Update its firmware, then try again.";
      return wifiText(error);
    },
    config: ({ message }) =>
      message.trim() === ""
        ? "The device rejected the config it was sent. Nothing was changed on the device."
        : `The device rejected the config it was sent: ${message.trim()}`,
    config_parse: "This config isn't valid JSON — fix it before pushing.",
    config_unsupported_version: "This config's version isn't one this device supports.",
    not_found: "The device or file couldn't be found. It may have moved or been removed.",
    invalid_argument: "That value can't be saved as sent — check it's valid before trying again.",
    io: "A local file operation failed. Check disk space and try again.",
    permission_denied: "idl1 needs the Nearby devices (Bluetooth) permission to talk to the logger. Allow it in the system settings for idl1.",
  },
  withReason("Something went wrong talking to the device. Try again."),
);
