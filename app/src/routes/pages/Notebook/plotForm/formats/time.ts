import { either, expect, list, literal, number, object, oneOf, plotMark, string, type Cursor, type Reader } from "../grammar";
import { MARK_NAMES, type MarkProps, type TimePlotProps } from "../types";
import { axisLabel, commonOptions, labelled, legend, plotOptions, renderCall, renderPlot, type ChannelOption, type ChartFormat } from "./format";

export interface ChannelCall {
  channel: string;
  /** 1-based, or null for the whole session. */
  lap: number | null;
  /** Fixed session seconds, or null. */
  range: { from: number; to: number } | null;
}

/** Reads `channel("name")`, with `{ lap: n }` or `{ from: a, to: b }`. */
export function readChannelCall(c: Cursor): ChannelCall | null {
  if (!expect(c, "channel", "(")) return null;
  const channel = string(c);
  if (channel === null) return null;
  let lap: number | null = null;
  let range: ChannelCall["range"] = null;
  if (expect(c, ",")) {
    const scope = object({ lap: number, from: number, to: number })(c);
    if (scope === null) return null;
    if (scope.lap !== undefined) {
      if (!Number.isInteger(scope.lap) || Object.keys(scope).length !== 1) return null;
      lap = scope.lap;
    } else {
      if (scope.from === undefined || scope.to === undefined || !(scope.from < scope.to)) return null;
      range = { from: scope.from, to: scope.to };
    }
  }
  return expect(c, ")") ? { channel, lap, range } : null;
}

const mark: Reader<MarkProps> = (c) => {
  const name = plotMark(...MARK_NAMES)(c);
  if (name === null || !expect(c, "(")) return null;
  const call = readChannelCall(c);
  if (call === null || !expect(c, ",")) return null;
  const options = object({ x: oneOf("t", "tr"), y: oneOf("v"), stroke: string, strokeWidth: number }, ["x", "y"])(c);
  if (options === null || !expect(c, ")")) return null;
  const { x, y: _y, ...style } = options;
  return { channel: call.channel, mark: name, lap: call.lap, ...(call.range !== null && { range: call.range }), ...(x === "tr" && { xField: x }), ...style };
};

const ZERO_RULE = "Plot.ruleY([0])";
const zeroRule: Reader<typeof ZERO_RULE> = (c) => (expect(c, "Plot", ".", "ruleY", "(", "[") && number(c) === 0 && expect(c, "]", ")") ? ZERO_RULE : null);

/** The zero line may only come first; no marks at all is a legal chart. */
const marks: Reader<{ marks: MarkProps[]; zeroLine?: true }> = (c) => {
  if (expect(c, "[", "]")) return { marks: [] };
  const items = list(either(zeroRule, mark))(c);
  if (items === null || items.lastIndexOf(ZERO_RULE) > 0) return null;
  const drawn = items.filter((item) => item !== ZERO_RULE);
  return drawn.length === items.length ? { marks: drawn } : { marks: drawn, zeroLine: true };
};
const options = plotOptions({ color: legend, marks }, ["marks"]);

function renderMark(m: MarkProps): string {
  const scope = m.range ? { from: m.range.from, to: m.range.to } : typeof m.lap === "number" ? { lap: m.lap } : undefined;
  const call = scope === undefined ? renderCall("channel", m.channel) : renderCall("channel", m.channel, scope);
  return `Plot.${m.mark}(${call}, ${literal({ x: m.xField ?? "t", y: "v", stroke: m.stroke, strokeWidth: m.strokeWidth })})`;
}

export const timeFormat: ChartFormat<TimePlotProps> = {
  label: "Time",
  blurb: "Value over time.",
  dataCall: null,
  read: (c) => {
    const o = options(c);
    return o && { ...o, chart: "time", ...o.marks };
  },
  generate: (props) => renderPlot(commonOptions(props), [...(props.zeroLine ? [ZERO_RULE] : []), ...props.marks.map(renderMark)]),
  defaults: (channel) => ({ chart: "time", marks: [{ channel: channel.id, mark: "lineY" }] }),
  mapNames: (props, rename) => ({ ...props, marks: props.marks.map((m) => ({ ...m, channel: rename(m.channel) })) }),
};

/** A time chart of a lap-delta definition: every selected lap on one axis. */
export function varianceChart(channel: ChannelOption): TimePlotProps {
  const props: TimePlotProps = { chart: "time", marks: [{ channel: channel.id, mark: "lineY", xField: "tr" }], x: { label: "Lap time (s)" } };
  const y = labelled(axisLabel(channel));
  return y === undefined ? props : { ...props, y };
}
