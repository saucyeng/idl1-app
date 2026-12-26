import { afterEach, describe, expect, it, vi } from "vitest";

import { dockLayoutDocument, namedDockLayout } from "./dockLayout";
import { DEFAULT_SHELL_PREFS, sanitizeShellPrefs, shellPrefs, updateShellPrefs } from "./shellPrefs";

function storage(seed: Record<string, string> = {}) {
  const items = new Map(Object.entries(seed));
  vi.stubGlobal("window", {
    localStorage: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("shellPrefs", () => {
  it("read — nothing stored, or corrupt JSON — gives the defaults", () => {
    storage();
    const empty = shellPrefs.read();
    storage({ "idl1.shell.columns.v1": "{not json" });
    const corrupt = shellPrefs.read();

    expect(empty).toEqual(DEFAULT_SHELL_PREFS);
    expect(corrupt).toEqual(DEFAULT_SHELL_PREFS);
  });

  it("read — a document that still holds column widths — keeps everything else", () => {
    storage({ "idl1.shell.columns.v1": JSON.stringify({ widths: { library: 300 }, collapsed: ["maths"], lastRoute: "data", presets: { wide: "custom" } }) });

    const prefs = shellPrefs.read();

    expect(prefs).toEqual({ ...DEFAULT_SHELL_PREFS, lastRoute: "data", presets: { ...DEFAULT_SHELL_PREFS.presets, wide: "custom" } });
  });

  it("updateShellPrefs — one part, then another — both read back", () => {
    storage();
    const dock = { wide: dockLayoutDocument(namedDockLayout("split")) };

    updateShellPrefs({ lastRoute: "data" });
    updateShellPrefs({ dock });

    expect(shellPrefs.read()).toEqual({ ...DEFAULT_SHELL_PREFS, lastRoute: "data", dock });
  });
});

describe("sanitizeShellPrefs", () => {
  it("sanitizeShellPrefs — not an object — is refused", () => {
    expect(sanitizeShellPrefs("nope")).toBeUndefined();
    expect(sanitizeShellPrefs(null)).toBeUndefined();
    expect(sanitizeShellPrefs(42)).toBeUndefined();
  });

  it("sanitizeShellPrefs — a stale preset id for one class — that class falls back to its own default", () => {
    const raw = { presets: { ultrawide: "studio", wide: "output" } };

    const sanitized = sanitizeShellPrefs(raw);

    expect(sanitized?.presets).toEqual({ ultrawide: DEFAULT_SHELL_PREFS.presets.ultrawide, wide: "output", narrow: DEFAULT_SHELL_PREFS.presets.narrow });
  });

  it("sanitizeShellPrefs — a class last thrown by hand — keeps the custom state", () => {
    const raw = { presets: { narrow: "custom" } };

    expect(sanitizeShellPrefs(raw)?.presets.narrow).toBe("custom");
  });

  it("sanitizeShellPrefs — an unknown lastRoute value — falls back to null", () => {
    const raw = { lastRoute: "not-a-route" };

    expect(sanitizeShellPrefs(raw)?.lastRoute).toBeNull();
  });

  it("sanitizeShellPrefs — a valid lastRoute value — kept", () => {
    const raw = { lastRoute: "settings" };

    expect(sanitizeShellPrefs(raw)?.lastRoute).toBe("settings");
  });
});
