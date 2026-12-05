import { describe, expect, it } from "vitest";

import { defValueText } from "./defValueText";

describe("defValueText", () => {
  it("defValueText — rank-0 definition — shows its value", () => {
    const def = { value: { length: 1, has_t: false, scalar: 0.123456 }, error: null };

    const text = defValueText(def);

    expect(text).toBe("0.123");
  });

  it("defValueText — rank-0 integer — shows it without decimals", () => {
    const def = { value: { length: 1, has_t: false, scalar: 7 }, error: null };

    const text = defValueText(def);

    expect(text).toBe("7");
  });

  it("defValueText — one sample on an axis — shows the count", () => {
    const def = { value: { length: 1, has_t: true }, error: null };

    const text = defValueText(def);

    expect(text).toBe("1 sample (t)");
  });

  it("defValueText — a channel — shows the sample count", () => {
    const def = { value: { length: 1200, has_t: true }, error: null };

    const text = defValueText(def);

    expect(text).toBe("1200 samples (t)");
  });

  it("defValueText — failed definition — shows the error", () => {
    const def = { value: null, error: { kind: "math_unknown_channel", message: "no channel `x`" } };

    const text = defValueText(def);

    expect(text).toBe("math_unknown_channel: no channel `x`");
  });

  it("defValueText — no value and no error — shows a dash", () => {
    const def = { value: null, error: null };

    const text = defValueText(def);

    expect(text).toBe("—");
  });
});
