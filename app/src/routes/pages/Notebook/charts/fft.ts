import { fetchFftV2, type DecodedFft, type FftAveraging, type SpectrogramParams } from "../../../../ipc/rasters";
import { joinWindows, tablePayload } from "../host/protocol";
import { fftFormat } from "../plotForm/formats/fft";
import type { FftParams } from "../plotForm/types";
import { fromCall, type ChartType } from "./chartType";

/** The most frequency bins drawn: each is an SVG point, and tens of thousands
 *  stall the sandbox. */
export const MAX_FFT_BINS = 16384;

/** `fft` as the engine takes it, with `"all"` resolved to the channel's own length. */
export function wireFftParams(fft: FftParams, sampleCount: number): SpectrogramParams {
  return {
    window_size: fft.windowSize === "all" ? sampleCount : fft.windowSize,
    hop_size: fft.hopSize === "all" ? sampleCount : fft.hopSize,
    window: fft.window,
    detrend: fft.detrend,
    scaling: fft.scaling,
  };
}

/** Bin centre frequencies, Hz: `k * rate / (2 * bins)`, since the engine sends
 *  the one-sided spectrum. */
export function frequencyAxisHz({ magnitudes, sampleRateHz }: DecodedFft): Float64Array {
  return Float64Array.from(magnitudes, (_, k) => (k * sampleRateHz) / (2 * magnitudes.length));
}

interface FftRequest {
  channel: string;
  /** samples */
  sampleCount: number;
  params: SpectrogramParams;
  averaging: FftAveraging;
}

const TOO_MANY_BINS = "This spectrum has more bins than the chart can draw — reduce the window size.";

export const fftChart: ChartType<[channel: string, params: FftParams], FftRequest, DecodedFft> = {
  kind: "fft",
  ...fromCall(fftFormat.dataCall!),
  channels: (channel) => [channel],
  request: ([, fft], [channel]) => {
    const sampleCount = channel.sample_count;
    // Without averaging there is one segment, the whole record.
    const segments = fft.averaging === "none" ? ({ windowSize: "all", hopSize: "all" } as const) : null;
    return { channel: channel.channel_id, sampleCount, params: wireFftParams({ ...fft, ...segments }, sampleCount), averaging: fft.averaging };
  },
  refusal: ({ sampleCount, params }) => {
    if (sampleCount < 2) return "This channel has too few samples for an FFT.";
    return params.window_size > MAX_FFT_BINS ? TOO_MANY_BINS : null;
  },
  fetch: async ({ channel, params, averaging }, window) => {
    const fft = await fetchFftV2(window, channel, params, averaging);
    if (fft.magnitudes.length > MAX_FFT_BINS) throw new Error(TOO_MANY_BINS);
    return fft;
  },
  payload: (_, parts) => {
    const joined = joinWindows(
      parts.map(({ descriptor, data }) => ({ descriptor, columns: { f: frequencyAxisHz(data), m: Float64Array.from(data.magnitudes) } })),
      { breaks: true }
    );
    return tablePayload(joined);
  },
};
