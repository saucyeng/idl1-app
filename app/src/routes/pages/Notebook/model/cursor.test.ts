import { describe, expect, it } from "vitest";

import type { CursorReadout } from "../../../../ipc/cursor";
import { cursorRequestFor, describeCursorReadoutError, formatReadout } from "./cursor";
import type { Viewport } from "./viewport";

describe("cursorRequestFor", () => {
  it("cursorRequestFor — a pointer inside the plot — converts pixel x to a t_us on the session axis", () => {
    // Arrange
    const viewport: Viewport = { startUs: 1_000_000, endUs: 3_000_000, pixelWidth: 800 };
    const channels = ["front-fork", "rear-shock"];

    // Act
    const request = cursorRequestFor(viewport, 400, channels);

    // Assert
    expect(request).toEqual({ tUs: 2_000_000, channels: ["front-fork", "rear-shock"] });
  });

  it("cursorRequestFor — a pointer outside the plot — returns null and issues no request", () => {
    // Arrange
    const viewport: Viewport = { startUs: 1_000_000, endUs: 3_000_000, pixelWidth: 800 };
    const channels = ["front-fork"];

    // Act
    const before = cursorRequestFor(viewport, -1, channels);
    const after = cursorRequestFor(viewport, 801, channels);

    // Assert
    expect(before).toBeNull();
    expect(after).toBeNull();
  });
});

describe("formatReadout", () => {
  it("formatReadout — a channel past its recorded end — stays null, never 0", () => {
    // Arrange
    const readout: CursorReadout = { t_us: 2_000_000, values: { "front-fork": null, "rear-shock": 42.5 } };

    // Act
    const rows = formatReadout(readout);

    // Assert
    expect(rows).toEqual([
      { channel: "front-fork", value: null },
      { channel: "rear-shock", value: 42.5 },
    ]);
  });
});

describe("describeCursorReadoutError", () => {
  it("describeCursorReadoutError — a typed IpcError-shaped rejection — surfaces its kind", () => {
    // Arrange
    const error = { kind: "invalid_argument", message: "unknown channel: rear-shock" };

    // Act
    const text = describeCursorReadoutError(error);

    // Assert
    expect(text).toBe("readout unavailable: invalid_argument");
  });

  it("describeCursorReadoutError — an untyped rejection — falls back to the generic message", () => {
    // Arrange
    const error = new Error("network down");

    // Act
    const text = describeCursorReadoutError(error);

    // Assert
    expect(text).toBe("readout unavailable");
  });
});
