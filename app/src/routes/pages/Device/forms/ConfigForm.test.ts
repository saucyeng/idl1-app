import { describe, expect, it } from "vitest";

import { parsePin } from "./ConfigForm";

describe("parsePin", () => {
  it("parsePin — whole numbers from 0 up — the pin; empty, negative, fractional or text — unassigned", () => {
    // Act
    const pins = ["0", "17", "", "-1", "2.5", "x"].map(parsePin);

    // Assert
    expect(pins).toEqual([0, 17, null, null, null, null]);
  });
});
