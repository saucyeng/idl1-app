import { args, boolean, callArgs, expect, literal, number, object, oneOf, single, string, type DataCall, type Reader } from "../grammar";
import { HISTOGRAM_NORMALISATIONS, type HistogramMarkProps, type HistogramParams, type HistogramPlotProps } from "../types";
import { axisLabel, commonOptions, labelled, legend, plotOptions, renderCall, renderPlot, type ChartFormat } from "./format";

const params = object(
  { binMode: oneOf("count", "width"), binValue: number, symmetric: boolean, normalise: oneOf(...HISTOGRAM_NORMALISATIONS) },
  ["binMode", "binValue", "symmetric", "normalise"]
);

function ordered({ binMode, binValue, symmetric, normalise }: HistogramParams): HistogramParams {
  return { binMode, binValue, symmetric, normalise };
}

/** The host variable a histogram lives under: every parameter that changes it. */
export function histogramKey(channel: string, histogram: HistogramParams): string {
  return ["histogram", channel, ...Object.values(ordered(histogram))].join(" | ");
}

const dataCall: DataCall<[channel: string, params: HistogramParams]> = { name: "histogram", args: args(string, params), key: histogramKey };

const mark: Reader<HistogramMarkProps> = (c) => {
  if (!expect(c, "Plot", ".", "rectY", "(")) return null;
  const call = callArgs(c, dataCall);
  if (call === null || !expect(c, ",")) return null;
  const options = object({ x1: oneOf("v0"), x2: oneOf("v1"), y: oneOf("n"), fill: string, fillOpacity: number }, ["x1", "x2", "y"])(c);
  if (options === null || !expect(c, ")")) return null;
  const { x1: _x1, x2: _x2, y: _y, ...style } = options;
  return { channel: call[0], histogram: call[1], ...style };
};
const options = plotOptions({ color: legend, marks: single(mark) }, ["marks"]);

export const histogramFormat: ChartFormat<HistogramPlotProps, [channel: string, params: HistogramParams]> = {
  label: "Histogram",
  blurb: "How often one channel sits at each value.",
  dataCall,
  read: (c) => {
    const o = options(c);
    if (o === null) return null;
    const { marks, ...rest } = o;
    return { chart: "histogram", mark: marks, ...rest };
  },
  generate: ({ mark: m, ...props }) =>
    renderPlot(commonOptions(props), [
      `Plot.rectY(${renderCall(dataCall.name, m.channel, ordered(m.histogram))}, ${literal({ x1: "v0", x2: "v1", y: "n", fill: m.fill, fillOpacity: m.fillOpacity })})`,
    ]),
  defaults: (channel) => {
    const x = labelled(axisLabel(channel));
    return { chart: "histogram", mark: { channel: channel.id, histogram: { binMode: "count", binValue: 64, symmetric: true, normalise: "fraction" } }, ...(x && { x }) };
  },
  mapNames: (props, rename) => ({ ...props, mark: { ...props.mark, channel: rename(props.mark.channel) } }),
};
