import { describe, expect, it } from "vitest";

import { hostValue } from "./hostValue";

const bytes = (...values: number[]) => new Float64Array(values).buffer;

describe("hostValue", () => {
  it("hostValue — a JSON value — is that value", () => {
    expect(hostValue({ kind: "json", value: { a: 1 } })).toEqual({ a: 1 });
  });

  it("hostValue — a table — is one record a row, with its fields in column order", () => {
    // Act
    const records = hostValue({ kind: "table", length: 2, columns: { lap: bytes(1, 2), v: bytes(92.4, NaN), w: bytes(0, 0) }, windows: [], props: {} });

    // Assert
    expect(records).toEqual([
      { lap: 1, v: 92.4, w: 0 },
      { lap: 2, v: NaN, w: 0 },
    ]);
    expect(Object.keys((records as object[])[0])).toEqual(["lap", "v", "w"]);
  });

  it("hostValue — a table — carries its windows and props without adding rows or keys", () => {
    // Arrange
    const windows = [{ sessionId: "s", span: { kind: "session" as const }, colour: "--chart-1", label: "A" }];

    // Act
    const records = hostValue({ kind: "table", length: 1, columns: { v: bytes(1) }, windows, props: { unit: "mm" } }) as unknown[] & Record<string, unknown>;

    // Assert
    expect(records.windows).toBe(windows);
    expect(records.unit).toBe("mm");
    expect(Object.keys(records)).toEqual(["0"]);
  });

  it("hostValue — a raster — is one image a window, placed by its centre", () => {
    // Act
    const records = hostValue({
      kind: "raster",
      frames: [{ windowIndex: 1, pixelWidth: 0, pixelHeight: 512, xDomain: [10, 30], yDomain: [0, 200], pixels: new ArrayBuffer(0) }],
      windows: [],
      props: { scale: null },
    });

    // Assert
    expect(records).toEqual([{ x: 20, y: 100, iw: 0, ih: 512, src: "", w: 1 }]);
  });
});
