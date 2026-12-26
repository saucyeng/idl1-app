import type { DeviceDiscovered } from "../../../../ipc/device";

/** Standard Bluetooth GATT Heart Rate Service UUID (SPEC §7.5), in the
 *  lowercase hyphenated full-128-bit form `DeviceDiscovered.service_uuids`
 *  carries (`ble_transport.rs` converts every advertised UUID — 16-bit or
 *  128-bit — through `Uuid::to_string`, which always emits this form). */
export const HEART_RATE_SERVICE_UUID = "0000180d-0000-1000-8000-00805f9b34fb";

/** The likely heart-rate straps among `devices`, or all of them with `showAll`.
 *  One that advertised no services at all is kept: BLE often cuts the list
 *  short, so it may still be a strap. */
export function filterHrmCandidates(devices: DeviceDiscovered[], showAll: boolean): DeviceDiscovered[] {
  if (showAll) return devices;
  return devices.filter(
    (d) => d.service_uuids.length === 0 || d.service_uuids.some((uuid) => uuid.toLowerCase() === HEART_RATE_SERVICE_UUID),
  );
}

/** How many of `devices` the filter hides. */
export function hiddenByFilterCount(devices: DeviceDiscovered[], showAll: boolean): number {
  if (showAll) return 0;
  return devices.length - filterHrmCandidates(devices, false).length;
}
