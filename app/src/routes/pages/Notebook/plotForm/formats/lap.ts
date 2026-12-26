import { expect, identifier, literal, object, oneOf, plotMark, single, type Reader } from "../grammar";
import type { LapMarkProps, LapPlotProps } from "../types";
import { axisLabel, commonOptions, labelled, legend, plotOptions, renderPlot, type ChartFormat } from "./format";

const mark: Reader<LapMarkProps> = (c) => {
  const name = plotMark("barY", "dot", "lineY")(c);
  if (name === null || !expect(c, "(")) return null;
  const definition = identifier(c);
  if (definition === null || !expect(c, ",")) return null;
  const options = object({ x: oneOf("lap"), y: oneOf("v"), z: oneOf("w"), stroke: oneOf("w") }, ["x", "y"])(c);
  if (options === null || !expect(c, ")")) return null;
  // `z` and `stroke` say the same thing, so both together is custom code.
  if (options.z !== undefined && options.stroke !== undefined) return null;
  return { definition, mark: name, ...((options.z ?? options.stroke) && { seriesBy: "w" }) };
};
const options = plotOptions({ color: legend, marks: single(mark) }, ["marks"]);

/** A lap chart's mark names its definition bare, `Plot.lineY(peak, ...)`,
 *  where every other chart has a data call. */
export const lapFormat: ChartFormat<LapPlotProps> = {
  label: "Lap progression",
  blurb: "One value per lap, against lap number.",
  dataCall: null,
  read: (c) => {
    const o = options(c);
    if (o === null) return null;
    const { marks, ...rest } = o;
    return { chart: "lap", mark: marks, ...rest };
  },
  generate: ({ mark: m, ...props }) => renderPlot(commonOptions(props), [`Plot.${m.mark}(${m.definition}, ${literal({ x: "lap", y: "v", z: m.seriesBy })})`]),
  defaults: (channel) => {
    const y = labelled(axisLabel(channel));
    return { chart: "lap", mark: { definition: channel.id, mark: "lineY", seriesBy: "w" }, x: { label: "Lap" }, ...(y && { y }) };
  },
  mapNames: (props, rename) => ({ ...props, mark: { ...props.mark, definition: rename(props.mark.definition) } }),
};
