import { afterEach, describe, expect, it, vi } from "vitest";
import { asBoolean, asRecord, savedValue } from "./savedValue";

function storage(seed: Record<string, string> = {}) {
  const items = new Map(Object.entries(seed));
  vi.stubGlobal("window", {
    localStorage: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) },
  });
  return items;
}

afterEach(() => vi.unstubAllGlobals());

describe("savedValue", () => {
  it("write then read — a value — round-trips", () => {
    storage();
    const dense = savedValue("k", false, asBoolean);

    const stored = dense.write(true);

    expect(stored).toBe(true);
    expect(dense.read()).toBe(true);
  });

  it("read — nothing stored, a wrong shape — gives the fallback", () => {
    storage({ wrong: "[1]" });

    expect(savedValue("absent", { a: 1 }, asRecord).read()).toEqual({ a: 1 });
    expect(savedValue("wrong", { a: 1 }, asRecord).read()).toEqual({ a: 1 });
  });

  it("read — a plain string older builds stored without quotes — reaches parse as that string", () => {
    storage({ id: "AA:BB" });

    const id = savedValue<string | null>("id", null, (raw) => (typeof raw === "string" ? raw : undefined)).read();

    expect(id).toBe("AA:BB");
  });

  it("read and write — the webview refuses storage — fall back without throwing", () => {
    vi.stubGlobal("window", { get localStorage(): Storage { throw new Error("denied"); } });
    const saved = savedValue<number>("k", 7, () => undefined);

    expect(saved.read()).toBe(7);
    expect(saved.write(8)).toBe(false);
  });
});
