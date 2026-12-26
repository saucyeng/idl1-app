import { afterEach, describe, expect, it, vi } from "vitest";
import { asBoolean, asRecord, asText, savedStore, savedValue } from "./savedValue";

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

  it("asText — text stored without quotes that reads as a number or a boolean — the text as stored; quoted text — unquoted", () => {
    storage({ digits: "1e5", word: "true", plain: "IA", quoted: '"12"' });

    const read = ["digits", "word", "plain", "quoted"].map((key) => savedValue(key, "", asText).read());

    expect(read).toEqual(["1e5", "true", "IA", "12"]);
  });

  it("read and write — the webview refuses storage — fall back without throwing", () => {
    vi.stubGlobal("window", { get localStorage(): Storage { throw new Error("denied"); } });
    const saved = savedValue<number>("k", 7, () => undefined);

    expect(saved.read()).toBe(7);
    expect(saved.write(8)).toBe(false);
  });
});

describe("savedStore", () => {
  it("set — a new value — is saved and told to subscribers", () => {
    const items = storage({ k: "false" });
    const store = savedStore(savedValue("k", true, asBoolean));
    const listener = vi.fn();
    store.subscribe(listener);

    store.set(true);

    expect(items.get("k")).toBe("true");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("set — the webview refuses storage — still holds the new value", () => {
    vi.stubGlobal("window", { get localStorage(): Storage { throw new Error("denied"); } });
    const store = savedStore(savedValue("k", false, asBoolean));

    store.set(true);

    expect(store.get()).toBe(true);
  });
});
