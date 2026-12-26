import { args, callArgs, expect, object, oneOf, single, string, type DataCall, type Reader } from "../grammar";
import type { FftParams, SpectrogramMarkProps, SpectrogramPlotProps } from "../types";
import { DEFAULT_FFT_PARAMS, fftParams, orderedFftParams, spectrumKey } from "./fft";
import { commonOptions, legendAndDomain, plotOptions, renderCall, renderPlot, type ChartFormat } from "./format";

/** The host variable a spectrogram lives under; the prefix keeps it apart from
 *  a spectrum of the same channel and parameters. */
export function rasterKey(channel: string, params: FftParams): string {
  return `raster | ${spectrumKey(channel, params)}`;
}

const dataCall: DataCall<[channel: string, params: FftParams]> = { name: "spectrogram", args: args(string, fftParams), key: rasterKey };

// The image's own size is `iw`/`ih` because `w` is the window index everywhere, and here the facet.
const IMAGE_OPTIONS = `{x:"x", y:"y", width:"iw", height:"ih", src:"src"}`;
const imageOptions = object({ x: oneOf("x"), y: oneOf("y"), width: oneOf("iw"), height: oneOf("ih"), src: oneOf("src") }, ["x", "y", "width", "height", "src"]);

const mark: Reader<SpectrogramMarkProps> = (c) => {
  if (!expect(c, "Plot", ".", "image", "(")) return null;
  const call = callArgs(c, dataCall);
  if (call === null || !expect(c, ",") || imageOptions(c) === null || !expect(c, ")")) return null;
  return { channel: call[0], fft: call[1] };
};
// Without the facet, several windows' images would draw on top of each other.
const options = plotOptions({ color: legendAndDomain, fx: oneOf("w"), marks: single(mark) }, ["fx", "marks"]);

export const spectrogramFormat: ChartFormat<SpectrogramPlotProps, [channel: string, params: FftParams]> = {
  label: "Spectrogram",
  blurb: "One channel's frequency content over time.",
  dataCall,
  read: (c) => {
    const o = options(c);
    if (o === null) return null;
    const { fx: _fixed, marks, ...rest } = o;
    return { chart: "spectrogram", mark: marks, ...rest };
  },
  generate: ({ mark: m, ...props }) =>
    renderPlot({ ...commonOptions(props), fx: "w" }, [`Plot.image(${renderCall(dataCall.name, m.channel, orderedFftParams(m.fft))}, ${IMAGE_OPTIONS})`]),
  defaults: (channel) => ({ chart: "spectrogram", mark: { channel: channel.id, fft: DEFAULT_FFT_PARAMS }, x: { label: "Time (s)" }, y: { label: "Frequency (Hz)" } }),
  mapNames: (props, rename) => ({ ...props, mark: { ...props.mark, channel: rename(props.mark.channel) } }),
};
