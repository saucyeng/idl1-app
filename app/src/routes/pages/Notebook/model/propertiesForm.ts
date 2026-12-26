import { chartFormat } from "../plotForm/formats";
import type { ChannelOption } from "../plotForm/formats/format";
import { generate } from "../plotForm/generate";
import { parse } from "../plotForm/parse";
import {
  FFT_SCALING_OPTIONS,
  type FftParams,
  type FftPlotProps,
  type HistogramParams,
  type HistogramPlotProps,
  type MarkProps,
  type PlotProps,
  type ScatterParams,
  type ScatterPlotProps,
  type TimePlotProps,
  type XAxisProps,
  type YAxisProps,
} from "../plotForm/types";

/** What the Properties pane knows about a cell's code. */
export interface PropertiesFormState {
  /** Null when the code is outside what the form can edit. */
  props: PlotProps | null;
  /** The last code the form could read, for "Reset to form". */
  lastKnownProps: PlotProps | null;
}

export const INITIAL_FORM_STATE: PropertiesFormState = { props: null, lastKnownProps: null };

/** The state after the cell's code became `code`. */
export function advanceFormState(previous: PropertiesFormState, code: string): PropertiesFormState {
  const props = parse(code);
  return { props, lastKnownProps: props ?? previous.lastKnownProps };
}

const NO_CHANNEL: ChannelOption = { id: "", label: "" };

/** A new chart of `channelId`, or of the first channel on offer. */
export function newChart<K extends PlotProps["chart"]>(kind: K, channels: readonly ChannelOption[], channelId = channels[0]?.id ?? "") {
  const channel = channels.find((c) => c.id === channelId) ?? { ...NO_CHANNEL, id: channelId, label: channelId };
  return chartFormat(kind).defaults(channel, channels);
}

/** `props` as another chart kind, keeping its (first) channel. */
export function setChartType(props: PlotProps, next: PlotProps["chart"], channels: readonly ChannelOption[]): PlotProps {
  return props.chart === next ? props : newChart(next, channels, chartTypeChannel(props, channels));
}

/** The channel a chart carries over when its kind changes. */
export function chartTypeChannel(props: PlotProps, channels: readonly { id: string }[]): string {
  const first = channels[0]?.id ?? "";
  switch (props.chart) {
    case "time":
      return props.marks[0]?.channel ?? first;
    case "scatter":
      return props.mark.xChannel;
    case "map":
      return props.marks[0]?.colourBy ?? first;
    // A lap chart draws a per-lap definition, which no other kind can.
    case "lap":
      return first;
    default:
      return props.mark.channel;
  }
}

/** The code "Reset to form" writes: the last the form could read, or a new time chart. */
export function resetToFormCode(lastKnownProps: PlotProps | null, channels: readonly ChannelOption[]): string {
  return generate(lastKnownProps ?? newChart("time", channels));
}

/** Puts every mark on session time (undefined) or lap time (`"tr"`): a plot has one x scale. */
export function setTimeXField(props: TimePlotProps, xField: "tr" | undefined): TimePlotProps {
  const marks = props.marks.map(({ xField: _drop, ...mark }) => (xField === undefined ? mark : { ...mark, xField }));
  return { ...props, marks };
}

/** `"tr"` when every mark is on lap time. */
export function timeXFieldOf(props: TimePlotProps): "tr" | undefined {
  return props.marks.length > 0 && props.marks.every((m) => m.xField === "tr") ? "tr" : undefined;
}

/** One entry of the y scale picker. Two of them are `pow` scales, so the
 *  picker can't be keyed on the scale's type. */
export interface YScaleChoice {
  value: string;
  label: string;
  patch: Pick<YAxisProps, "type" | "exponent">;
  /** Only makes sense on an axis that can go below zero. */
  signedOnly?: true;
}

export const Y_SCALE_DEFAULT = "default";

export const Y_SCALE_CHOICES: readonly YScaleChoice[] = [
  { value: Y_SCALE_DEFAULT, label: "(default)", patch: { type: undefined, exponent: undefined } },
  { value: "linear", label: "Linear", patch: { type: "linear", exponent: undefined } },
  { value: "log", label: "Log", patch: { type: "log", exponent: undefined } },
  { value: "sqrt", label: "Sqrt", patch: { type: "sqrt", exponent: undefined } },
  { value: "signed-sqrt", label: "Signed √", patch: { type: "pow", exponent: 0.5 }, signedOnly: true },
  { value: "signed-square", label: "Signed x²", patch: { type: "pow", exponent: 2 }, signedOnly: true },
];

/** The scales offered for an axis. */
export function yScaleChoicesFor(axis: "signed" | "non-negative"): readonly YScaleChoice[] {
  return axis === "signed" ? Y_SCALE_CHOICES : Y_SCALE_CHOICES.filter((c) => c.signedOnly !== true);
}

/** The picker value that stands for `y`. */
export function yScaleChoiceOf(y: YAxisProps | undefined): string {
  if (y?.type === undefined) return Y_SCALE_DEFAULT;
  if (y.type !== "pow") return y.type;
  const named = Y_SCALE_CHOICES.find((c) => c.patch.type === "pow" && c.patch.exponent === y.exponent);
  return named?.value ?? `pow:${String(y.exponent)}`;
}

/** The scales offered, plus the current one when it isn't among them, so
 *  opening the pane never hides a hand-written scale. */
export function yScaleSelectOptions(y: YAxisProps | undefined, axis: "signed" | "non-negative"): readonly YScaleChoice[] {
  const offered = yScaleChoicesFor(axis);
  const current = yScaleChoiceOf(y);
  if (offered.some((c) => c.value === current)) return offered;
  return [...offered, { value: current, label: `Pow ${String(y?.exponent)}`, patch: { type: "pow", exponent: y?.exponent } }];
}

/** Draws or removes the line at zero. */
export function setZeroLine(props: TimePlotProps, enabled: boolean): TimePlotProps {
  const { zeroLine: _drop, ...rest } = props;
  return enabled ? { ...rest, zeroLine: true } : rest;
}

/** How much of each FFT window the next one covers, %, or null when it can't be said. */
export function overlapPercent(windowSize: number | "all", hopSize: number | "all"): number | null {
  if (windowSize === "all" || hopSize === "all") return null;
  if (!(windowSize > 0) || !(hopSize > 0)) return null;
  return ((windowSize - hopSize) / windowSize) * 100;
}

/** Changes a scatter's cloud parameters. */
export function updateScatterParams(props: ScatterPlotProps, patch: Partial<ScatterParams>): ScatterPlotProps {
  return { ...props, mark: { ...props.mark, scatter: { ...props.mark.scatter, ...patch } } };
}

/** Changes a histogram's binning. A mode change needs its own new
 *  `binValue`: a count and a width are different quantities. */
export function updateHistogramParams(props: HistogramPlotProps, patch: Partial<HistogramParams>): HistogramPlotProps {
  return { ...props, mark: { ...props.mark, histogram: { ...props.mark.histogram, ...patch } } };
}

/** Changes a spectrum's parameters. Without averaging there is one segment, the whole record. */
export function updateFftParams(props: FftPlotProps, patch: Partial<FftParams>): FftPlotProps {
  const fft: FftParams = { ...props.mark.fft, ...patch };
  if (fft.averaging === "none") fft.windowSize = fft.hopSize = "all";
  return { ...props, mark: { ...props.mark, fft } };
}

/** The scalings offered, plus the old spelling `"magnitude"` when the cell uses it. */
export function fftScalingSelectOptions(current: FftParams["scaling"]): readonly FftParams["scaling"][] {
  return current === "magnitude" ? [...FFT_SCALING_OPTIONS, "magnitude"] : FFT_SCALING_OPTIONS;
}

/** Adds a line of `channel` over the whole window. */
export function addMark(props: TimePlotProps, channel: string): TimePlotProps {
  return { ...props, marks: [...props.marks, { channel, mark: "lineY" }] };
}

/** Removes one mark; an index out of range changes nothing. */
export function removeMark(props: TimePlotProps, index: number): TimePlotProps {
  if (index < 0 || index >= props.marks.length) return props;
  return { ...props, marks: props.marks.filter((_, i) => i !== index) };
}

/** Changes one mark; an index out of range changes nothing. */
export function updateMark(props: TimePlotProps, index: number, patch: Partial<MarkProps>): TimePlotProps {
  if (index < 0 || index >= props.marks.length) return props;
  return { ...props, marks: props.marks.map((m, i) => (i === index ? { ...m, ...patch } : m)) };
}

/** Moves one mark; an index out of range changes nothing. */
export function moveMark(props: TimePlotProps, fromIndex: number, toIndex: number): TimePlotProps {
  const n = props.marks.length;
  if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= n || toIndex < 0 || toIndex >= n) return props;
  const marks = [...props.marks];
  const [moved] = marks.splice(fromIndex, 1);
  marks.splice(toIndex, 0, moved);
  return { ...props, marks };
}

/** Patches an optional key of the props, dropping it once nothing in it is set. */
function patchAxis(props: PlotProps, axis: "x" | "y", patch: XAxisProps | YAxisProps): PlotProps {
  const next = { ...props[axis], ...patch };
  const { [axis]: _drop, ...rest } = props;
  return (Object.values(next).every((v) => v === undefined) ? rest : { ...props, [axis]: next }) as PlotProps;
}

/** Changes the x axis. A spectrum's always stays, since it carries the scale type. */
export function updateXAxis(props: PlotProps, patch: Pick<XAxisProps, "label" | "domain">): PlotProps {
  return patchAxis(props, "x", patch);
}

/** Switches a spectrum's frequency axis between linear and log. */
export function updateFftXAxisType(props: FftPlotProps, type: "linear" | "log"): FftPlotProps {
  return { ...props, x: { ...props.x, type } };
}

/** Changes the y axis. */
export function updateYAxis(props: PlotProps, patch: YAxisProps): PlotProps {
  return patchAxis(props, "y", patch);
}

/** Sets the chart's title; blank removes it. */
export function setPlotTitle<T extends PlotProps>(props: T, title: string): T {
  const { title: _drop, ...rest } = props;
  return (title.trim().length === 0 ? rest : { ...props, title }) as T;
}

/** Shows or hides the colour legend. */
export function setColorLegend(props: PlotProps, enabled: boolean): PlotProps {
  const { color: _drop, ...rest } = props;
  return enabled ? { ...rest, color: { legend: true } } : rest;
}
