import { describe, expect, it } from "vitest";

import type { DeviceStatus } from "../../../ipc/device";
import { linkNote, recordingDuration } from "./liveStatus";

/** A `DeviceStatus` with every field `null`/`false`, overridden per test. */
function statusWith(fields: Partial<DeviceStatus>): DeviceStatus {
  return {
    wifi_on: null,
    logging: null,
    battery_pct: null,
    sd: null,
    gps: null,
    imu: null,
    firmware: null,
    ota_pending_verify: false,
    hr: null,
    hr_battery_pct: null,
    logging_elapsed_s: null,
    battery_raw: null,
    battery_mv: null,
    sd_free_mib: null,
    gps_fix_quality: null,
    gps_sats: null,
    gps_hdop_x100: null,
    gps_config: null,
    gps_rate_hz: null,
    imu0: null,
    imu1: null,
    imu2: null,
    ...fields,
  };
}

describe("recordingDuration", () => {
  it("recordingDuration — device reports logging_elapsed_s — device source, seconds converted to ms", () => {
    // Arrange
    const status = statusWith({ logging_elapsed_s: 305 });

    // Act
    const result = recordingDuration(status, 12_000);

    // Assert — the app restarted mid-recording: the device's count is the longer.
    expect(result).toEqual({ ms: 305_000, source: "device" });
  });

  it("recordingDuration — device field absent, client elapsed present — client source (dimmed by the caller)", () => {
    // Arrange
    const status = statusWith({ logging_elapsed_s: null });

    // Act
    const result = recordingDuration(status, 12_000);

    // Assert
    expect(result).toEqual({ ms: 12_000, source: "client" });
  });

  it("recordingDuration — status is null (no poll yet), client elapsed present — client source", () => {
    // Arrange / Act
    const result = recordingDuration(null, 4_000);

    // Assert
    expect(result).toEqual({ ms: 4_000, source: "client" });
  });

  it("recordingDuration — neither source has a value — none, ms null (not 0)", () => {
    // Arrange / Act
    const result = recordingDuration(null, null);

    // Assert
    expect(result).toEqual({ ms: null, source: "none" });
  });

  it("recordingDuration — device reports logging_elapsed_s: 0 (just started) — device source, not treated as absent", () => {
    // Arrange
    const status = statusWith({ logging_elapsed_s: 0 });

    // Act
    const result = recordingDuration(status, 0);

    // Assert
    expect(result).toEqual({ ms: 0, source: "device" });
  });

  it("recordingDuration — device stuck at 0 while the client clock runs — client source, so the timer advances", () => {
    // Arrange
    const status = statusWith({ logging_elapsed_s: 0 });

    // Act
    const result = recordingDuration(status, 30_000);

    // Assert
    expect(result).toEqual({ ms: 30_000, source: "client" });
  });
});

describe("linkNote", () => {
  it("linkNote — connected — nothing to say; seeking — lost; handed off without a download — no word of one", () => {
    // Act
    const notes = [linkNote("ready", false), linkNote("seeking", false), linkNote("handed_off", false), linkNote("handed_off", true)];

    // Assert
    expect(notes[0]).toBeNull();
    expect(notes[1]?.lost).toBe(true);
    expect(notes[2]?.text).not.toContain("ownload");
    expect(notes[3]?.text).toContain("Record stops the download");
  });
});
