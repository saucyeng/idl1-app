import { describe, expect, it } from "vitest";

import { DENSE_GEOMETRY, denseChromeMode, denseGeometry, LOOSE_GEOMETRY, sharesXAxisAbove } from "./denseMode";

describe("denseGeometry — dense stacking — removes every gap and every pad", () => {
  it("is all zeroes on, and today's spacing off", () => {
    // Arrange
    const modes = [true, false];

    // Act
    const geometries = modes.map(denseGeometry);

    // Assert
    expect(geometries).toEqual([DENSE_GEOMETRY, LOOSE_GEOMETRY]);
    expect(DENSE_GEOMETRY).toEqual({ gapPx: 0, paddingXPx: 0, paddingYPx: 0 });
  });
});

describe("denseChromeMode — dense stacking — overlays every kind's chrome", () => {
  it("overlays math and table too, which keep their band when dense is off", () => {
    // Arrange
    const kinds = ["js", "math", "table"];

    // Act
    const dense = kinds.map((kind) => denseChromeMode(true, kind));
    const loose = kinds.map((kind) => denseChromeMode(false, kind));

    // Assert
    expect(dense).toEqual(["overlay", "overlay", "overlay"]);
    expect(loose).toEqual(["overlay", "band", "band"]);
  });
});

describe("sharesXAxisAbove — two stacked charts — read as one x axis", () => {
  it("is true only for a js cell directly under another js cell, in dense mode", () => {
    // Arrange
    const kinds = ["js", "js", "math", "js"];

    // Act
    const dense = kinds.map((_, index) => sharesXAxisAbove(kinds, index, true));

    // Assert
    expect(dense).toEqual([false, true, false, false]);
  });

  it("is never true with dense off, however the cells are arranged", () => {
    // Arrange
    const kinds = ["js", "js", "js"];

    // Act
    const loose = kinds.map((_, index) => sharesXAxisAbove(kinds, index, false));

    // Assert
    expect(loose).toEqual([false, false, false]);
  });
});
