import { describe, expect, it } from "vitest";

import { defRateText, defValueText } from "./defValueText";

describe("defValueText", () => {
  it("defValueText — rank-0 definition — shows its value", () => {
    const def = { value: { length: 1, has_t: false, axis_kind: 0 as const, scalar: 0.123456 }, error: null };

    const text = defValueText(def);

    expect(text).toBe("0.123");
  });

  it("defValueText — rank-0 integer — shows it without decimals", () => {
    const def = { value: { length: 1, has_t: false, axis_kind: 0 as const, scalar: 7 }, error: null };

    const text = defValueText(def);

    expect(text).toBe("7");
  });

  it("defValueText — one sample on an axis — shows the count", () => {
    const def = { value: { length: 1, has_t: true, axis_kind: 1 as const }, error: null };

    const text = defValueText(def);

    expect(text).toBe("1 sample (t)");
  });

  it("defValueText — a channel — shows the sample count", () => {
    const def = { value: { length: 1200, has_t: true, axis_kind: 1 as const }, error: null };

    const text = defValueText(def);

    expect(text).toBe("1200 samples (t)");
  });

  it("defValueText — a spectrum — shows bins on (f)", () => {
    const def = { value: { length: 513, has_t: true, axis_kind: 2 as const }, error: null };

    const text = defValueText(def);

    expect(text).toBe("513 bins (f)");
  });

  it("defValueText — a per-lap definition — shows samples on (lap)", () => {
    const def = { value: { length: 6, has_t: true, axis_kind: 3 as const }, error: null };

    const text = defValueText(def);

    expect(text).toBe("6 samples (lap)");
  });

  it("defRateText — a spectrum — shows no rate", () => {
    const def = { value: { length: 513, has_t: true, axis_kind: 2 as const }, sample_rate_hz: 463.4 };

    const text = defRateText(def);

    expect(text).toBeNull();
  });

  it("defRateText — a channel — shows its rate", () => {
    const def = { value: { length: 1200, has_t: true, axis_kind: 1 as const }, sample_rate_hz: 100 };

    const text = defRateText(def);

    expect(text).toBe("100 Hz");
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
