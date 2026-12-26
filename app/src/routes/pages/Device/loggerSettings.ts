import { pullConfig } from "../../../ipc/device";
import { toIpcError } from "../../../ipc/ipcError";
import { createStore } from "../../../state/createStore";
import { parseConfig } from "./config/model";
import type { DeviceConfig } from "./config/model";
import { newLoggerConfig } from "./loggerDraft";

/** The shown logger's own config and the edits not sent to it yet. */
export interface LoggerSettings {
  deviceId: string | null;
  /** As last read from the logger, or sent to it. Null before that, and when
   *  the logger has no config file. */
  base: DeviceConfig | null;
  /** `base` plus the unsent edits. */
  draft: DeviceConfig | null;
  read: "idle" | "reading" | "failed";
}

const none: LoggerSettings = { deviceId: null, base: null, draft: null, read: "idle" };

export const loggerSettings = createStore(none);

/** Reads `deviceId`'s config, replacing any edits; until it arrives, what was
 *  known of the same logger stays. Waits for a logger that is restarting.
 *  Resolves with whether the logger answered. */
export async function readSettings(deviceId: string): Promise<boolean> {
  const known = loggerSettings.get().deviceId === deviceId ? loggerSettings.get() : none;
  loggerSettings.set({ ...known, deviceId, read: "reading" });
  const settle = (change: Partial<LoggerSettings>) => {
    const now = loggerSettings.get();
    if (now.deviceId === deviceId) loggerSettings.set({ ...now, ...change });
  };
  try {
    const { config } = parseConfig(JSON.parse(await pullConfig(deviceId)));
    settle({ base: config, draft: config, read: "idle" });
    return true;
  } catch (error) {
    // `config`: the logger has no config file, so offer starting settings.
    const empty = toIpcError(error).kind === "config";
    settle(empty ? { base: null, draft: newLoggerConfig(), read: "idle" } : { read: "failed" });
    return empty;
  }
}

/** Changes the unsent edits. */
export function editSettings(draft: DeviceConfig | null): void {
  loggerSettings.set({ ...loggerSettings.get(), draft });
}

/** The logger took `sent` and is restarting: reads it back once it returns. */
export function settingsSent(sent: DeviceConfig): Promise<boolean> {
  const settings = loggerSettings.get();
  loggerSettings.set({ ...settings, base: sent });
  return settings.deviceId === null ? Promise.resolve(false) : readSettings(settings.deviceId);
}
