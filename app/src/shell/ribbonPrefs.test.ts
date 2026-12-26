import { afterEach, describe, expect, it, vi } from "vitest";

const KEY = "idl1.ribbon.showOccasional.v1";

/** The store as a launch with `stored` under its key would build it. */
async function launched(stored: string | null) {
  vi.resetModules();
  vi.stubGlobal("window", { localStorage: { getItem: (key: string) => (key === KEY ? stored : null), setItem: () => undefined } });
  return (await import("./ribbonPrefs")).showOccasional;
}

afterEach(() => vi.unstubAllGlobals());

describe("showOccasional", () => {
  it("launch — each value today's build stores, none, and one no build wrote — on only for true", async () => {
    const values = [];
    for (const stored of ["true", "false", null, "yes please"]) values.push((await launched(stored)).get());

    expect(values).toEqual([true, false, false, false]);
  });
});
