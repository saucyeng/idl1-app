import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type { IpcError } from "./ipcError";

/** One device found during `bleScan` (C3 §3.8). */
export interface DeviceDiscovered {
  /** platform BLE address/identifier */
  device_id: string;
  name: string;
  /** i32 */
  rssi_dbm: number;
  /** Service UUIDs from the device's advertisement (lowercase hyphenated
   *  full-128-bit form, e.g. `"0000180d-0000-1000-8000-00805f9b34fb"`),
   *  mirroring `commands/device.rs`'s `DeviceDiscovered`. Empty if the
   *  advertisement carried none — not evidence the device has no services,
   *  since a scan record can omit the service list even for a device that
   *  has one (see `Device/forms/hrmFilter.ts`). */
  service_uuids: string[];
}

/** What connecting to a logger reported (C3 §3.8). */
export interface ConnectionInfo {
  device_id: string;
  /** Advertised name, e.g. `IDL0-A3F2` (SPEC §14b.5): the logger's SSID. */
  name: string;
  firmware_version: string;
  connected: boolean;
}

/** One file entry from `list_device_files` (C3 §3.8). */
export interface DeviceFile {
  name: string;
  /** u64 */
  size_bytes: number;
  /** null if the device hasn't assigned one yet */
  session_id: string | null;
}

/** A downloaded file (C3 §3.8). */
export interface DownloadResult {
  /** where the blob landed under <data>/blobs/sha256/ */
  path: string;
  sha256: string;
  /** u64 */
  size_bytes: number;
}

/** Scans for BLE devices for `timeoutMs` (C3 §3.8). Streams a
 *  `DeviceDiscovered` message per device found; resolves with no value when
 *  the scan window ends. Explicit user action on the Device tab. */
export async function bleScan(
  timeoutMs: number,
  onDiscovered: (d: DeviceDiscovered) => void
): Promise<void> {
  const progress = new Channel<DeviceDiscovered>();
  progress.onmessage = onDiscovered;
  return invoke<void>("ble_scan", { timeoutMs, progress });
}

/** Lists files present on a connected device (C3 §3.8). */
export async function listDeviceFiles(deviceId: string): Promise<DeviceFile[]> {
  return invoke<DeviceFile[]>("list_device_files", { deviceId });
}

/** `listRecentDeviceFiles`'s return (C3 §3.8). */
export interface RecentDeviceFiles {
  /** u32: every file on the logger, listed or not. */
  total: number;
  /** At most the ten newest files, newest first. */
  files: DeviceFile[];
}

/** Lists the logger's ten newest session files over BLE without switching
 *  it to WiFi (C3 §3.8, SPEC §7.2 `CMD_FILES_READ_BEGIN`). Rejects with the
 *  `ble` kind on firmware that lacks the command; callers then fall back to
 *  `listDeviceFiles`. */
export async function listRecentDeviceFiles(deviceId: string): Promise<RecentDeviceFiles> {
  return invoke<RecentDeviceFiles>("list_recent_device_files", { deviceId });
}

/** What `downloadFiles` reports as it goes. */
export type TransferEvent =
  | { kind: "started"; name: string }
  | { kind: "progress"; name: string; done: number; total: number | null }
  | { kind: "done"; name: string; result: DownloadResult }
  | { kind: "failed"; name: string; error: IpcError };

/** Downloads a batch over WiFi with the logger's Bluetooth off (C3 §3.8).
 *  Resolves once it has left WiFi mode, `true` if the batch was stopped before
 *  its end: cancelled, or for a recording. */
export async function downloadFiles(
  deviceId: string,
  files: { name: string; size_bytes: number }[],
  onEvent: (e: TransferEvent) => void
): Promise<boolean> {
  const events = new Channel<TransferEvent>();
  events.onmessage = onEvent;
  return invoke<boolean>("download_files", { deviceId, files, events });
}

/** Stops a running `downloadFiles`. The partial file is kept and continued next time. */
export async function cancelWifiTransfer(deviceId: string): Promise<void> {
  return invoke<void>("cancel_wifi_transfer", { deviceId });
}

/** Sends the logger a new config (C3 §3.8), which it restarts to apply. A
 *  `pullConfig` made after this waits until it is back. */
export async function pushConfig(deviceId: string, configJson: string): Promise<void> {
  return invoke<void>("push_config", { deviceId, configJson });
}

/** Ends whatever is running on the link and disconnects, until the next
 *  `linkPair` (C3 §3.8). */
export async function disconnectDevice(deviceId: string): Promise<void> {
  return invoke<void>("disconnect_device", { deviceId });
}

/** SD card state . `null` means unreported, never
 *  a default. */
export type SdState = "ok" | "full" | "error" | "absent";
/** GPS fix state . `null` means unreported. */
export type GpsState = "fix" | "no_fix" | "absent";
/** IMU health state . `null` means unreported.
 *  `"off"` appears only on the per-sensor `imu0`/`imu1`/`imu2` fields
 *  (disabled in the loaded config), never on the aggregate `imu` field. */
export type ImuState = "ok" | "partial" | "error" | "absent" | "off";

/** What the logger reports about itself (SPEC §7.3). Every field except `ota_pending_verify` is
 *  nullable — `null` means "the device did not report this line", never a
 *  zero/false default. */
export interface DeviceStatus {
  wifi_on: boolean | null;
  /** true while a recording session is active */
  logging: boolean | null;
  /** u8, percent */
  battery_pct: number | null;
  sd: SdState | null;
  gps: GpsState | null;
  imu: ImuState | null;
  firmware: string | null;
  /** never null — the device either reports this state or does not */
  ota_pending_verify: boolean;
  /** raw §7.3 line value */
  hr: string | null;
  /** u8, percent */
  hr_battery_pct: number | null;
  /** Seconds elapsed since the current logging session started
   *  (`esp_timer`, device-monotonic). Present only while `logging`
   *  is `true`; `null` otherwise, including while logging on firmware that
   *  doesn't report it yet. Prefer this over a client-side clock whenever
   *  present. */
  logging_elapsed_s: number | null;
  /** Unscaled main battery ADC count. `battery_pct` is deprecated on the
   *  wire (SPEC §7.3); the app scales this raw count itself and prefers it
   *  whenever both are present. */
  battery_raw: number | null;
  /** Battery cell voltage, mV (`BatteryMv` line, idl1-firmware F9).
   *  Preferred over `battery_raw` and `battery_pct` when present. */
  battery_mv: number | null;
  /** Free space on the mounted SD card, MiB. Present when `sd` is `"ok"` or
   *  `"full"`; `null` for `"error"`/`"absent"` or when unreported. */
  sd_free_mib: number | null;
  /** Raw NMEA GGA fix-quality field: 0 none, 1 GPS, 2 DGPS, 3 PPS or
   *  better. Present whenever `gps` is not `"absent"`; `null` if
   *  unreported. */
  gps_fix_quality: number | null;
  /** Satellites used in the GPS solution (GGA field 7). `0` is a valid
   *  reported value ("searching"), distinct from `null` ("unknown" — the
   *  `GPSSats` line is absent) — never collapse the two. */
  gps_sats: number | null;
  /** HDOP × 100 (e.g. 0.9 → 90). Optional even when a fix is present, so
   *  `null` is always "unknown", never a health judgement. */
  gps_hdop_x100: number | null;
  /** IDL1 GPS module setup result as sent (SPEC §7.3 `GPSConfig`): `"OK"`,
   *  `"NO_RESPONSE"`, `"BAUD_FAILED"`, `"NAK"`, `"NO_ACK"` or `"NOT_RUN"`.
   *  Anything but `"OK"` means the module runs on earlier settings. `null`
   *  when unreported (IDL0, older firmware). */
  gps_config: string | null;
  /** Navigation rate the GPS module acknowledged, Hz (`GPSRate`); `null`
   *  when unreported. */
  gps_rate_hz: number | null;
  /** Per-IMU state for IMU index 0. `null` if unreported. */
  imu0: ImuState | null;
  /** Per-IMU state for IMU index 1. `null` if unreported. */
  imu1: ImuState | null;
  /** Per-IMU state for IMU index 2. `null` if unreported. */
  imu2: ImuState | null;
}

/** What `deviceControl` can ask for. */
export type DeviceControlCommand = "start_recording" | "stop_recording" | "wifi_on" | "wifi_off";

/** Sends `command` and returns the last status read, which may not show the
 *  change yet (C3 §3.8). Recording works whatever the link is doing: a running
 *  download ends for it, and with no link it is sent once the logger is back. */
export async function deviceControl(deviceId: string, command: DeviceControlCommand): Promise<DeviceStatus> {
  return invoke<DeviceStatus>("device_control", { deviceId, command });
}

/** Whether the phone's Bluetooth is present and on (C3 §3.8).
 *  `can_request`: the app can show the system's turn-on prompt. */
export interface BluetoothState {
  present: boolean;
  on: boolean;
  can_request: boolean;
}

/** The adapter's state now, without prompting. */
export async function bluetoothState(): Promise<BluetoothState> {
  return invoke<BluetoothState>("bluetooth_state");
}

/** Shows the system's "turn Bluetooth on?" prompt (Android) and returns the
 *  state after it. */
export async function requestBluetoothOn(): Promise<BluetoothState> {
  return invoke<BluetoothState>("request_bluetooth_on");
}

/** Powers the logger off, as its long button press does (C3 §3.8). Its button
 *  turns it back on. */
export async function powerOffDevice(deviceId: string): Promise<void> {
  return invoke<void>("power_off_device", { deviceId });
}

/** Reads `deviceId`'s live `idl0_config.json` back over BLE (C3 §3.8,
 * ), symmetric with `pushConfig`'s `configJson` argument. */
export async function pullConfig(deviceId: string): Promise<string> {
  return invoke<string>("pull_config", { deviceId });
}

/** One SPEC §5.2 registry row `previewChannelRegistry` predicts from a
 *  config document, with no device I/O (C3 §3.8). */
export interface RegistryRow {
  /** u16, SPEC §5.2 */
  channel_id: number;
  data_type: "i16" | "i32" | "u8" | "u16" | "u32";
  /** 0 = event-driven (SPEC §5.7) */
  sample_rate_hz: number;
  scale: number;
  offset: number;
  name: string;
  units: string;
}

/** Predicts the SPEC §5.2 fixed-ID subset of `configJson`'s channel
 *  registry with no device I/O (C3 §3.8) — a pure function of
 *  the config document. */
export async function previewChannelRegistry(configJson: string): Promise<RegistryRow[]> {
  return invoke<RegistryRow[]>("preview_channel_registry", { configJson });
}

// ---------------------------------------------------------------------------
// Firmware / OTA (C3 §3.8). Field names below are
// byte-exact to `crates/idl1-bridge/src/commands/firmware.rs`'s serde output.
// ---------------------------------------------------------------------------

/** Which release channel a catalog check is against (C3 §3.8). `stable` is
 *  the latest non-prerelease, `beta` the latest including prereleases. */
export type FirmwareChannel = "stable" | "beta";

/** One installable firmware release from the catalog (C3 §3.8). */
export interface FirmwareRelease {
  /** Semver, no leading `v` — the same value the device reports as its
   *  running firmware. */
  version: string;
  /** The git tag verbatim, e.g. `"v1.6.0-beta.1"`. */
  tag: string;
  /** Display name, falling back to the tag when GitHub reports none. */
  name: string;
  /** Release body, markdown as authored. May be empty. */
  notes: string;
  prerelease: boolean;
  /** RFC 3339, or `""` when GitHub reported none. */
  published_at: string;
  image_url: string;
  /** u64 */
  image_size_bytes: number;
  /** `null` when the release publishes no `.bin.sha256` sidecar — which is
   *  what leaves auto-confirm disarmed for that push. */
  sha256_url: string | null;
}

/** Where a firmware image comes from (C3 §3.8). A `file` is a `.bin` the
 *  user picked off disk and never arms auto-confirm. */
export type FirmwareSource = { kind: "file"; path: string } | { kind: "catalog"; version: string };

/** Where the OTA sequence has got to (C3 §3.8). Rust owns this machine and
 *  the app draws it; `downloading` occurs only for a catalog source. */
export type OtaState =
  | { phase: "idle" }
  | { phase: "downloading"; done_bytes: number; total_bytes: number | null; pct: number | null }
  | { phase: "pushing"; done_bytes: number; total_bytes: number; pct: number }
  | { phase: "rebooting" }
  | { phase: "pending_verify"; auto_confirm_armed: boolean }
  | { phase: "confirmed" }
  | { phase: "rolled_back" }
  | { phase: "failed"; error: IpcError };

/** What one completed {@link pushFirmware} did (C3 §3.8). */
export interface OtaOutcome {
  /** The terminal state: `confirmed`, `pending_verify` or `rolled_back`. */
  state: OtaState;
  /** The catalog release's version, or `null` for a `.bin` off disk. */
  pushed_version: string | null;
  /** SPEC §7.3's `Firmware:` after reconnecting, or `null` if unreported. */
  device_version: string | null;
  /** Whether the flow sent `CMD_OTA_CONFIRM` on the user's behalf. */
  auto_confirmed: boolean;
  /** Always `false` for a `.bin` off disk. */
  sha256_verified: boolean;
}

/** Lists `firmwareRepo`'s firmware releases on `channel`, newest first
 *  (C3 §3.8). The only call this app makes to the public internet — run it
 *  on "Check now" or on opening the Firmware section, never on a timer. */
export async function firmwareCatalog(firmwareRepo: string, channel: FirmwareChannel): Promise<FirmwareRelease[]> {
  return invoke<FirmwareRelease[]>("firmware_catalog", { firmwareRepo, channel });
}

/** Updates the logger (C3 §3.8): load, push, restart, confirm. `firmwareRepo`
 *  and `channel` are read only for a `catalog` source. Progress arrives through
 *  {@link onOtaStateChanged}. */
export async function pushFirmware(
  deviceId: string,
  source: FirmwareSource,
  firmwareRepo: string,
  channel: FirmwareChannel
): Promise<OtaOutcome> {
  return invoke<OtaOutcome>("push_firmware", { deviceId, source, firmwareRepo, channel });
}

/** Commits the running image after an OTA (C3 §3.8, SPEC §7.2
 *  `CMD_OTA_CONFIRM`). There is no matching roll-back call: rolling back is
 *  *not* confirming and power-cycling the device. */
export async function confirmFirmware(deviceId: string): Promise<OtaState> {
  return invoke<OtaState>("confirm_firmware", { deviceId });
}

/** The current OTA state (C3 §3.8) — the same value the most recent
 *  `ota_state_changed` carried. Never rejects. */
export async function otaState(): Promise<OtaState> {
  return invoke<OtaState>("ota_state");
}

/** Subscribes to `ota_state_changed` (C3 §3.8). Resolves with an unlisten
 *  function; call it on unmount. */
export async function onOtaStateChanged(handler: (state: OtaState) => void): Promise<UnlistenFn> {
  return listen<OtaState>("ota_state_changed", (event) => handler(event.payload));
}
