import { describe, expect, it } from "vitest";

import { MARK_NAMES } from "../plotForm/types";
import { CHART_TYPE_CATALOG, chartTypeInfo } from "./chartTypeCatalog";

describe("CHART_TYPE_CATALOG", () => {
  it("CHART_TYPE_CATALOG — every mark and every other chart kind — is offered once", () => {
    // Act
    const ids = CHART_TYPE_CATALOG.map((c) => c.id);

    // Assert
    expect(ids).toEqual([...MARK_NAMES, "fft", "histogram", "scatter", "map", "lap", "spectrogram", "variance"]);
  });

  it("CHART_TYPE_CATALOG — every entry has a non-empty label and blurb", () => {
    // Assert
    for (const entry of CHART_TYPE_CATALOG) {
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.blurb.length).toBeGreaterThan(0);
    }
  });

  it("CHART_TYPE_CATALOG — a mark entry's mark equals its id and charts \"time\"; every other entry's mark is null", () => {
    // Assert — a non-mark entry is either a whole-cell chart kind (its
    // `chart` is not `"time"`) or a preset over the time cell whose picture
    // is not a plain line (`"variance"`, which does chart `"time"`); both carry `mark: null`, which is what `NodeCard.tsx`'s
    // header glyph reads.
    for (const entry of CHART_TYPE_CATALOG) {
      if ((MARK_NAMES as readonly string[]).includes(entry.id)) {
        expect(entry.mark).toBe(entry.id);
        expect(entry.chart).toBe("time");
      } else {
        expect(entry.mark).toBeNull();
      }
    }
  });

  it("CHART_TYPE_CATALOG — \"variance\" — is a time-cell preset: charts \"time\" but carries no mark", () => {
    // Assert
    const variance = CHART_TYPE_CATALOG.find((c) => c.id === "variance");
    expect(variance?.chart).toBe("time");
    expect(variance?.mark).toBeNull();
  });
});

describe("chartTypeInfo", () => {
  it("chartTypeInfo — \"lineY\" — the Line entry", () => {
    // Act
    const info = chartTypeInfo("lineY");

    // Assert
    expect(info.label).toBe("Line");
  });

  it("chartTypeInfo — \"fft\" — the FFT entry, charting \"fft\" with no mark", () => {
    // Act
    const info = chartTypeInfo("fft");

    // Assert
    expect(info.label).toBe("FFT");
    expect(info.chart).toBe("fft");
    expect(info.mark).toBeNull();
  });
});
