import { describe, expect, it } from "vitest";

import { describeLoggerError } from "./loggerErrors";

describe("describeLoggerError", () => {
  it("describeLoggerError — kind ble — text names Bluetooth, not a stack trace", () => {
    // Arrange
    const error = { kind: "ble", message: "adapter timeout" };

    // Act
    const text = describeLoggerError(error);

    // Assert
    expect(text.toLowerCase()).toContain("bluetooth");
    expect(text).not.toContain("at ");
    expect(text).not.toContain("adapter timeout");
  });

  it("describeLoggerError — kind config — text says the device rejected the config, distinct from config_parse's local-validation text", () => {
    // Arrange
    const configError = { kind: "config", message: "nak" };
    const configParseError = { kind: "config_parse", message: "bad json" };

    // Act
    const configText = describeLoggerError(configError);
    const configParseText = describeLoggerError(configParseError);

    // Assert
    expect(configText.toLowerCase()).toContain("rejected");
    expect(configText).not.toBe(configParseText);
  });

  it("describeLoggerError — kind config with a device-given reason — the reason is appended verbatim", () => {
    // Arrange
    const error = { kind: "config", message: "unsupported config_version" };

    // Act
    const text = describeLoggerError(error);

    // Assert
    expect(text).toContain("unsupported config_version");
    expect(text.startsWith("The device rejected the config it was sent")).toBe(true);
  });

  it("describeLoggerError — kind config with an empty message — falls back to the generic sentence, no bare trailing colon", () => {
    // Arrange
    const error = { kind: "config", message: "" };

    // Act
    const text = describeLoggerError(error);

    // Assert
    expect(text).toBe("The device rejected the config it was sent. Nothing was changed on the device.");
    expect(text).not.toContain(":");
  });

  it("describeLoggerError — an unknown kind — generic text, never throws (C3 §5: kinds are additive)", () => {
    // Arrange
    const error = { kind: "some_future_kind", message: "whatever the future adds" };

    // Act
    const call = () => describeLoggerError(error);

    // Assert
    expect(call).not.toThrow();
    expect(describeLoggerError(error).length).toBeGreaterThan(0);
  });

  it("describeLoggerError — kind internal or one without copy — generic text, then the backend's sentence in brackets", () => {
    // Arrange
    const internal = { kind: "internal", message: "catalog row missing for blob" };
    const conflict = { kind: "conflict", message: "session changed on disk" };
    const bare = { kind: "internal", message: "  " };

    // Act
    const texts = [describeLoggerError(internal), describeLoggerError(conflict), describeLoggerError(bare)];

    // Assert
    expect(texts).toEqual([
      "Something went wrong talking to the device. Try again. (catalog row missing for blob)",
      "Something went wrong talking to the device. Try again. (session changed on disk)",
      "Something went wrong talking to the device. Try again.",
    ]);
  });

  it("describeLoggerError — wifi failure after the link came up — keeps the step that failed", () => {
    // Arrange
    const error = { kind: "wifi", message: "GET /files failed: operation timed out" };

    // Act
    const text = describeLoggerError(error);

    // Assert
    expect(text).toBe("Couldn't reach the device over WiFi. Check the device's WiFi mode and try again. (GET /files failed: operation timed out)");
  });

  it("describeLoggerError — wifi with join_ap hint — names the network to join", () => {
    // Arrange
    const error = { kind: "wifi", message: "GET /ping failed", detail: { hint: "join_ap", ssid: "IDL0-A3F2" } };

    // Act
    const text = describeLoggerError(error);

    // Assert
    expect(text).toContain("IDL0-A3F2");
    expect(text.toLowerCase()).toContain("join");
  });

  it("describeLoggerError — kind permission_denied — asks for the permission, not a retry", () => {
    // Arrange
    const error = { kind: "permission_denied", message: "denied", detail: { permission: "ble" } };

    // Act
    const text = describeLoggerError(error);

    // Assert
    expect(text.toLowerCase()).toContain("permission");
    expect(text).not.toContain("denied");
  });
});
