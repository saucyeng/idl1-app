import { describe, expect, it } from "vitest";

import { secondsLeft } from "./qrPair";

describe("secondsLeft", () => {
  it("secondsLeft — before and after expiry — whole seconds up, never negative", () => {
    // Arrange
    const expires = 10_000;

    // Act
    const values = [secondsLeft(expires, 8_500), secondsLeft(expires, 12_000)];

    // Assert
    expect(values).toEqual([2, 0]);
  });
});
