import type { Definitions } from "../charts/chartType";
import { parse } from "../plotForm/parse";
import type { NotebookWindow } from "./notebookWindow";
import { markColour, plotLegendEntries, type PlotLegendEntry, type PlotSeries } from "./plotChrome";

/** The legend over a chart: a lap chart's windows, or a time chart's marks,
 *  once per channel and colour. Empty for any other cell. */
export function cellLegend(code: string, windows: readonly NotebookWindow[], { units }: Definitions): PlotLegendEntry[] {
  const props = parse(code);
  const unitOf = (name: string) => {
    const unit = units.get(name);
    return unit?.state === "known" ? unit.text : null;
  };
  if (props?.chart === "lap") {
    const unit = unitOf(props.mark.definition);
    return plotLegendEntries(windows.map(({ key, descriptor }) => ({ name: key, label: descriptor.label, unit, colour: descriptor.colour })));
  }
  if (props?.chart !== "time") return [];
  const series = new Map<string, PlotSeries>();
  for (const { channel, stroke } of props.marks) {
    const colour = markColour(stroke);
    const name = `${channel}|${colour}`;
    if (!series.has(name)) series.set(name, { name, label: channel, unit: unitOf(channel), colour });
  }
  return plotLegendEntries([...series.values()]);
}
