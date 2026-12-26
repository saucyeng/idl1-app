import { describe, expect, it } from "vitest";

import type { ConnectionInfo, DeviceStatus } from "../ipc/device";
import type { LinkView } from "../ipc/link";
import { activeLogger, applyView, deviceLink, knownLoggers } from "./links";
import type { Links } from "./links";

const INFO = { device_id: "A" } as ConnectionInfo;

function view(device_id: string, phase: LinkView["phase"], more: Partial<LinkView> = {}): LinkView {
  return { device_id, info: INFO, phase, status: null, status_at_ms: null, pending_record: false, error: null, ...more };
}

function linksOf(views: LinkView[], picked: string | null = null): Links {
  return { views: views.reduce((map, v) => applyView(map, v, 0), new Map() as Links["views"]), picked };
}

describe("applyView", () => {
  it("applyView — no longer wanted — removed", () => {
    // Arrange
    const { views } = linksOf([view("A", "ready"), view("B", "ready")]);

    // Act
    const next = applyView(views, view("A", "idle"), 0);

    // Assert
    expect([...next.keys()]).toEqual(["B"]);
  });

  it("applyView — recording across several statuses — keeps the time it was first seen, until it stops", () => {
    // Arrange
    const recording = view("A", "ready", { status: { logging: true } as DeviceStatus });
    const stopped = view("A", "ready", { status: { logging: false } as DeviceStatus });

    // Act
    const first = applyView(new Map(), recording, 1000);
    const later = applyView(first, recording, 5000);
    const after = applyView(later, stopped, 9000);

    // Assert
    expect([first, later, after].map((views) => views.get("A")?.recordingSinceMs)).toEqual([1000, 1000, null]);
  });
});

describe("activeLogger", () => {
  it("activeLogger — the picked one is known — it; else the first that has connected", () => {
    // Arrange
    const views = [view("new", "connecting", { info: null }), view("A", "ready"), view("B", "seeking")];

    // Act
    const shown = ["B", "gone", null].map((picked) => activeLogger(linksOf(views, picked))?.device_id);

    // Assert
    expect(shown).toEqual(["B", "A", "A"]);
    expect(knownLoggers(linksOf(views)).map((logger) => logger.device_id)).toEqual(["A", "B"]);
  });
});

describe("deviceLink", () => {
  it("deviceLink — each phase — lost only while the link is down and wanted", () => {
    // Arrange
    const phases = ["seeking", "connecting", "returning", "ready", "wifi", "handed_off"] as const;

    // Act
    const words = phases.map((phase) => deviceLink(linksOf([view("A", phase)])));

    // Assert
    expect(words).toEqual(["lost", "lost", "connected", "connected", "connected", "connected"]);
    expect(deviceLink(linksOf([]))).toBe("disconnected");
  });
});
