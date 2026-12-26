import { describe, expect, it } from "vitest";

import type { UnitLabel } from "../../../../ipc/workbook";
import { generate } from "../plotForm/generate";
import type { MarkProps } from "../plotForm/types";
import { cellLegend } from "./cellLegend";
import type { NotebookWindow } from "./notebookWindow";

const definitions = { names: new Set(["best"]), units: new Map<string, UnitLabel>([["best", { state: "known", text: "s" }]]) };
const windows = ["Lap 1", "Lap 2"].map((label, i) => ({ key: label, descriptor: { label, colour: `--chart-${i + 1}` } }) as NotebookWindow);
const line = (channel: string, stroke?: string): MarkProps => ({ channel, mark: "lineY", ...(stroke && { stroke }) });

describe("cellLegend", () => {
  it("a lap chart — an entry per window, in the definition's unit", () => {
    const code = generate({ chart: "lap", mark: { definition: "best", mark: "lineY" } });

    const legend = cellLegend(code, windows, definitions);

    expect(legend.map((e) => e.label)).toEqual(["Lap 1 (s)", "Lap 2 (s)"]);
  });

  it("a time chart — an entry per channel and colour, however many marks draw it", () => {
    const code = generate({ chart: "time", marks: [line("fork"), line("fork"), line("fork", "--chart-3"), line("shock", "--chart-2")] });

    const legend = cellLegend(code, windows, definitions);

    expect(legend.map((e) => e.label)).toEqual(["fork", "fork", "shock"]);
  });

  it("custom code — has no legend", () => {
    expect(cellLegend("1 + 1", windows, definitions)).toEqual([]);
  });
});
