import { fetchRasterMetaV2, fetchRasterV2, type DecodedRaster, type RasterMeta, type SpectrogramParams } from "../../../../ipc/rasters";
import { unitProps } from "../host/protocol";
import { spectrogramFormat } from "../plotForm/formats/spectrogram";
import type { FftParams } from "../plotForm/types";
import { fromCall, NOMINAL_CELL_WIDTH_PX, type ChartType } from "./chartType";
import { MAX_FFT_BINS, wireFftParams } from "./fft";

/** px */
const RASTER_HEIGHT = 512;

interface SpectrogramRequest {
  channel: string;
  /** samples */
  sampleCount: number;
  params: SpectrogramParams;
}

export const spectrogramChart: ChartType<[channel: string, params: FftParams], SpectrogramRequest, { raster: DecodedRaster; meta: RasterMeta }> = {
  kind: "spectrogram",
  ...fromCall(spectrogramFormat.dataCall!),
  channels: (channel) => [channel],
  request: ([, fft], [channel]) => ({ channel: channel.channel_id, sampleCount: channel.sample_count, params: wireFftParams(fft, channel.sample_count) }),
  refusal: ({ sampleCount, params }) => {
    if (sampleCount < 2) return "This channel has too few samples for a spectrogram.";
    return params.window_size > MAX_FFT_BINS ? "This spectrogram has more bins than the chart can draw — reduce the window size." : null;
  },
  fetch: async ({ channel, params }, window) => {
    const args = [window, channel, "spectrogram", NOMINAL_CELL_WIDTH_PX, RASTER_HEIGHT, params] as const;
    const [raster, meta] = await Promise.all([fetchRasterV2(...args), fetchRasterMetaV2(...args)]);
    return { raster, meta };
  },
  // Pictures can't be joined, so each window is a frame; the first one's scale and ramp stand for all.
  payload: (_, parts) => {
    const first = parts[0]?.data.meta;
    return {
      kind: "raster",
      frames: parts.map(({ data: { raster, meta } }, windowIndex) => ({
        windowIndex,
        pixelWidth: raster.width,
        pixelHeight: raster.height,
        xDomain: meta.x_domain,
        yDomain: meta.y_domain,
        pixels: raster.pixels.slice().buffer as ArrayBuffer,
      })),
      windows: parts.map((p) => p.descriptor),
      props: {
        rampStops: first?.ramp_stops ?? [],
        scale: first === undefined ? null : { vmin: first.scale.vmin, vmax: first.scale.vmax },
        ...unitProps(first?.magnitude_unit ?? null),
      },
    };
  },
};
