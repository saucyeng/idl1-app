import { either, callArgs, expect, list, literal, number, object, oneOf, plotMark, string, type DataCall, type Reader } from "../grammar";
import type { MapMarkProps, MapPlotProps } from "../types";
import { commonOptions, legendAndDomain, plotOptions, renderCall, renderPlot, type ChartFormat } from "./format";

/** The host variable a GPS trace lives under. */
export function gpsKey(colourBy: string | null): string {
  return `gps | ${colourBy ?? "null"}`;
}

const dataCall: DataCall<[colourBy: string | null]> = {
  name: "gps",
  args: (c) => {
    if (expect(c, "null")) return [null];
    const colourBy = string(c);
    return colourBy === null ? null : [colourBy];
  },
  key: gpsKey,
};

const TRACK_OUTLINE = `Plot.line(trackGeometry.polyline, {x:"x", y:"y", stroke:"var(--chart-underlay)"})`;
const TRACK_GATES = `Plot.link(trackGeometry.gates, {x1:"x1", y1:"y1", x2:"x2", y2:"y2", stroke:"var(--chart-gate)"})`;

const outlineOptions = object({ x: oneOf("x"), y: oneOf("y"), stroke: oneOf("var(--chart-underlay)") }, ["x", "y", "stroke"]);
const gateOptions = object(
  { x1: oneOf("x1"), y1: oneOf("y1"), x2: oneOf("x2"), y2: oneOf("y2"), stroke: oneOf("var(--chart-gate)") },
  ["x1", "y1", "x2", "y2", "stroke"]
);
/** Both track marks, the outline first, and the comma after them: half an
 *  outline is something the pane can't describe. */
const trackUnderlay: Reader<true> = (c) =>
  expect(c, "Plot", ".", "line", "(", "trackGeometry", ".", "polyline", ",") &&
  outlineOptions(c) !== null &&
  expect(c, ")", ",", "Plot", ".", "link", "(", "trackGeometry", ".", "gates", ",") &&
  gateOptions(c) !== null &&
  expect(c, ")")
    ? true
    : null;

const mark: Reader<MapMarkProps> = (c) => {
  const name = plotMark("line", "dot")(c);
  if (name === null || !expect(c, "(")) return null;
  const call = callArgs(c, dataCall);
  if (call === null || !expect(c, ",")) return null;
  const options = object({ x: oneOf("x"), y: oneOf("y"), stroke: string, strokeWidth: number }, ["x", "y"])(c);
  if (options === null || !expect(c, ")")) return null;
  const { x: _x, y: _y, ...style } = options;
  // Colouring by a channel the call doesn't name is custom code.
  return style.stroke === "c" && call[0] === null ? null : { colourBy: call[0], mark: name, ...style };
};

const marks: Reader<Pick<MapPlotProps, "marks" | "trackUnderlay">> = (c) => {
  const items = list(either(trackUnderlay, mark))(c);
  if (items === null || items.lastIndexOf(true) > 0) return null;
  const traces = items.filter((item) => item !== true);
  if (traces.length === 0) return null;
  return traces.length === items.length ? { marks: traces } : { marks: traces, trackUnderlay: true };
};
// Equal aspect belongs to the projection: without it a round berm draws as an ellipse.
const options = plotOptions({ color: legendAndDomain, aspectRatio: oneOf(1), marks }, ["aspectRatio", "marks"]);

export const mapFormat: ChartFormat<MapPlotProps, [colourBy: string | null]> = {
  label: "Map",
  blurb: "The GPS trace, projected, over the track outline.",
  dataCall,
  read: (c) => {
    const o = options(c);
    if (o === null) return null;
    const { aspectRatio: _fixed, marks: read, ...rest } = o;
    return { chart: "map", ...rest, ...read };
  },
  generate: (props) =>
    renderPlot({ ...commonOptions(props), aspectRatio: 1 }, [
      ...(props.trackUnderlay ? [TRACK_OUTLINE, TRACK_GATES] : []),
      ...props.marks.map((m) => `Plot.${m.mark}(${renderCall(dataCall.name, m.colourBy)}, ${literal({ x: "x", y: "y", stroke: m.stroke, strokeWidth: m.strokeWidth })})`),
    ]),
  defaults: () => ({ chart: "map", marks: [{ colourBy: null, mark: "line", stroke: "w" }], trackUnderlay: true, x: { label: "East (m)" }, y: { label: "North (m)" } }),
  mapNames: (props, rename) => ({ ...props, marks: props.marks.map((m) => ({ ...m, colourBy: m.colourBy === null ? null : rename(m.colourBy) })) }),
};
