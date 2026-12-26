import { args, boolean, callArgs, expect, literal, number, object, oneOf, single, string, type DataCall, type Reader } from "../grammar";
import type { ScatterMarkProps, ScatterParams, ScatterPlotProps } from "../types";
import { axisLabel, commonOptions, labelled, legend, plotOptions, renderCall, renderPlot, type ChartFormat } from "./format";

const params = object({ pointBudget: number, equalAspect: boolean }, ["pointBudget", "equalAspect"]);

/** The host variable a cloud lives under: every parameter that changes it. */
export function scatterKey(xChannel: string, yChannel: string, { pointBudget, equalAspect }: ScatterParams): string {
  return ["scatter", xChannel, yChannel, pointBudget, equalAspect].join(" | ");
}

type Args = [xChannel: string, yChannel: string, params: ScatterParams];
const dataCall: DataCall<Args> = { name: "scatter", args: args(string, string, params), key: scatterKey };

const mark: Reader<ScatterMarkProps> = (c) => {
  if (!expect(c, "Plot", ".", "dot", "(")) return null;
  const call = callArgs(c, dataCall);
  if (call === null || !expect(c, ",")) return null;
  const options = object({ x: oneOf("x"), y: oneOf("y"), fill: string, r: number }, ["x", "y"])(c);
  if (options === null || !expect(c, ")")) return null;
  const { x: _x, y: _y, ...style } = options;
  return { xChannel: call[0], yChannel: call[1], scatter: call[2], ...style };
};
const options = plotOptions({ color: legend, marks: single(mark) }, ["marks"]);

export const scatterFormat: ChartFormat<ScatterPlotProps, Args> = {
  label: "Scatter",
  blurb: "One channel against another — the G-G cloud.",
  dataCall,
  read: (c) => {
    const o = options(c);
    if (o === null) return null;
    const { marks, ...rest } = o;
    return { chart: "scatter", mark: marks, ...rest };
  },
  generate: ({ mark: m, ...props }) => {
    const { pointBudget, equalAspect } = m.scatter;
    const call = renderCall(dataCall.name, m.xChannel, m.yChannel, { pointBudget, equalAspect });
    return renderPlot(commonOptions(props), [`Plot.dot(${call}, ${literal({ x: "x", y: "y", fill: m.fill, r: m.r })})`]);
  },
  // The y axis takes another channel when there is one: against itself, every point sits on the diagonal.
  defaults: (channel, channels) => {
    const partner = [channels[1], channels[0]].find((c) => c !== undefined && c.id !== channel.id) ?? channel;
    const x = labelled(axisLabel(channel));
    const y = labelled(axisLabel(partner));
    return { chart: "scatter", mark: { xChannel: channel.id, yChannel: partner.id, scatter: { pointBudget: 4096, equalAspect: true } }, ...(x && { x }), ...(y && { y }) };
  },
  mapNames: (props, rename) => ({ ...props, mark: { ...props.mark, xChannel: rename(props.mark.xChannel), yChannel: rename(props.mark.yChannel) } }),
};
