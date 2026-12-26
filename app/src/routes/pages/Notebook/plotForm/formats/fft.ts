import { args, callArgs, domain, expect, literal, number, object, oneOf, plotMark, single, string, type DataCall, type Reader } from "../grammar";
import { FFT_AVERAGINGS, FFT_DETRENDS, FFT_SCALINGS, FFT_WINDOW_FUNCTIONS, SPECTRUM_MARK_NAMES, type FftParams, type FftPlotProps, type SpectrumMarkProps } from "../types";
import { commonOptions, labelled, legend, plotOptions, renderCall, renderPlot, type ChannelOption, type ChartFormat } from "./format";

/** Samples, or `"all"`. */
const sampleCount: Reader<number | "all"> = (c) => {
  const value = string(c) ?? number(c);
  return value === "all" || Number.isInteger(value) ? (value as number | "all") : null;
};

export const fftParams = object(
  {
    windowSize: sampleCount,
    hopSize: sampleCount,
    window: oneOf(...FFT_WINDOW_FUNCTIONS),
    detrend: oneOf(...FFT_DETRENDS),
    scaling: oneOf(...FFT_SCALINGS),
    averaging: oneOf(...FFT_AVERAGINGS),
  },
  ["windowSize", "hopSize", "window", "detrend", "scaling", "averaging"]
);

/** The parameters in the order they are written. */
export function orderedFftParams({ windowSize, hopSize, window, detrend, scaling, averaging }: FftParams): FftParams {
  return { windowSize, hopSize, window, detrend, scaling, averaging };
}

export const DEFAULT_FFT_PARAMS: FftParams = { windowSize: 2048, hopSize: 1024, window: "hann", detrend: "mean", scaling: "raw_magnitude", averaging: "mean" };

/** The host variable a spectrum lives under: every parameter that changes it. */
export function spectrumKey(channel: string, params: FftParams): string {
  return [channel, ...Object.values(orderedFftParams(params))].join(" | ");
}

/** The y axis label a spectrum's scaling implies, or undefined when the unit isn't known. */
export function spectrumAxisLabel(channel: ChannelOption | undefined, scaling: FftParams["scaling"]): string | undefined {
  if (!channel?.unit) return undefined;
  switch (scaling) {
    case "density":
      return `PSD (${channel.unit}²/Hz)`;
    case "spectrum":
      return `Power (${channel.unit}²)`;
    case "raw_magnitude":
    case "magnitude":
      return `Magnitude (${channel.unit})`;
  }
}

const dataCall: DataCall<[channel: string, params: FftParams]> = { name: "spectrum", args: args(string, fftParams), key: spectrumKey };

const mark: Reader<SpectrumMarkProps> = (c) => {
  const name = plotMark(...SPECTRUM_MARK_NAMES)(c);
  if (name === null || !expect(c, "(")) return null;
  const call = callArgs(c, dataCall);
  if (call === null || !expect(c, ",")) return null;
  const options = object({ x: oneOf("f"), y: oneOf("m"), stroke: string, strokeWidth: number }, ["x", "y"])(c);
  if (options === null || !expect(c, ")")) return null;
  const { x: _x, y: _y, ...style } = options;
  return { channel: call[0], mark: name, fft: call[1], ...style };
};
const xAxis = object({ label: string, domain, type: oneOf("linear", "log") }, ["type"]);
const options = plotOptions({ x: xAxis, color: legend, marks: single(mark) }, ["x", "marks"]);

export const fftFormat: ChartFormat<FftPlotProps, [channel: string, params: FftParams]> = {
  label: "FFT",
  blurb: "Magnitude spectrum of one channel.",
  dataCall,
  read: (c) => {
    const o = options(c);
    if (o === null) return null;
    const { marks, ...rest } = o;
    return { chart: "fft", mark: marks, ...rest };
  },
  generate: ({ mark: m, ...props }) =>
    renderPlot(commonOptions(props), [
      `Plot.${m.mark}(${renderCall(dataCall.name, m.channel, orderedFftParams(m.fft))}, ${literal({ x: "f", y: "m", stroke: m.stroke, strokeWidth: m.strokeWidth })})`,
    ]),
  defaults: (channel) => {
    const y = labelled(spectrumAxisLabel(channel, DEFAULT_FFT_PARAMS.scaling));
    return { chart: "fft", mark: { channel: channel.id, mark: "lineY", fft: DEFAULT_FFT_PARAMS }, x: { label: "Frequency (Hz)", type: "log" }, ...(y && { y }) };
  },
  mapNames: (props, rename) => ({ ...props, mark: { ...props.mark, channel: rename(props.mark.channel) } }),
};
