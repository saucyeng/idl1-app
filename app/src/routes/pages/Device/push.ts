import type { DeviceStatus } from "../../../ipc/device";
import { isPushable, validateConfig, type Hardware, type ValidationIssue } from "./config/validate";
import { serializeConfig, type DeviceConfig } from "./config/model";

/**
 * `preparePush`'s success case: `json` is exactly `serializeConfig(config)`,
 * ready to pass to `pushConfig` (C3 §3.8, `app/src/ipc/device.ts`) verbatim.
 */
export interface PushReady {
  ok: true;
  /** `serializeConfig(config)` — the app never hand-builds this string. */
  json: string;
}

/**
 * `preparePush`'s failure case: `config` carries at least one
 * error-severity `ValidationIssue` and was never serialised.
 */
export interface PushBlocked {
  ok: false;
  issues: ValidationIssue[];
}

/**
 * `config` with the top-level `imu.accel_range_g`/`imu.gyro_range_dps` set
 * from the frame IMU's (`imu0`) own ranges. SPEC §8: the top-level pair only
 * seeds the three slots before each slot's own value overrides it, so it
 * carries no setting of its own, and no screen edits it. A
 * stale value there, such as ±32 g in a `config.json` written for the old
 * LSM6DSO32, would otherwise fail validation with nothing on the phone able
 * to fix it.
 */
export function withSeedsFromSlots(config: DeviceConfig): DeviceConfig {
  const { accel_range_g, gyro_range_dps } = config.imu.imu0;
  return { ...config, imu: { ...config.imu, accel_range_g, gyro_range_dps } };
}

/** Validates `config`, then turns it into the JSON `pushConfig` sends. Only an
 *  error blocks it, never a warning. */
export function preparePush(config: DeviceConfig, hardware: Hardware = "idl1"): PushReady | PushBlocked {
  const seeded = withSeedsFromSlots(config);
  const issues = validateConfig(seeded, hardware);
  if (!isPushable(issues)) {
    return { ok: false, issues };
  }
  return { ok: true, json: serializeConfig(seeded) };
}

/** Whether the logger can take a config now. */
export interface ModeCheck {
  ok: boolean;
  /** Why not, for the rider; null when `ok`. */
  reason: string | null;
}

/** A logger takes a config only when it is known to be neither recording nor in
 *  WiFi mode (SPEC §23.6). A line it didn't report counts as unknown. */
export function checkPushMode(status: DeviceStatus | null): ModeCheck {
  if (status === null) {
    return { ok: false, reason: "Waiting for the device's status before a push can be checked as safe." };
  }
  if (status.logging === true) {
    return { ok: false, reason: "The device is recording. Stop the recording before pushing a config." };
  }
  if (status.wifi_on === true) {
    return { ok: false, reason: "The device is in WiFi mode, which suspends BLE control. Turn WiFi off before pushing a config." };
  }
  if (status.logging === null || status.wifi_on === null) {
    return { ok: false, reason: "The device's mode isn't fully known yet — wait for the next status read before pushing." };
  }
  return { ok: true, reason: null };
}
