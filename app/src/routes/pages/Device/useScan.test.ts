import { describe, expect, it } from "vitest";

import type { DeviceDiscovered } from "../../../ipc/device";
import { withFound } from "./useScan";

function device(device_id: string, rssi_dbm: number): DeviceDiscovered {
  return { device_id, name: device_id, rssi_dbm, service_uuids: [] };
}

describe("withFound", () => {
  it("withFound — the same device twice — one entry with the newer signal, strongest first", () => {
    // Arrange
    const seen = [device("A", -80), device("B", -60), device("A", -40)];

    // Act
    const found = seen.reduce(withFound, []);

    // Assert
    expect(found.map((d) => [d.device_id, d.rssi_dbm])).toEqual([["A", -40], ["B", -60]]);
  });
});
