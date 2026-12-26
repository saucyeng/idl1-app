import { fetchHistogram, MAX_HISTOGRAM_BINS, type HistogramParams as WireParams, type HistogramResponse } from "../../../../ipc/histogram";
import type { UnitLabel } from "../../../../ipc/workbook";
import { joinWindows, tablePayload, unitProps } from "../host/protocol";
import { rawUnitToLabel } from "../model/unitLabel";
import { histogramFormat } from "../plotForm/formats/histogram";
import type { HistogramParams } from "../plotForm/types";
import { fromCall, type ChartType } from "./chartType";

interface HistogramRequest {
  channel: string;
  params: WireParams;
  unit: UnitLabel;
}

export const histogramChart: ChartType<[channel: string, params: HistogramParams], HistogramRequest, HistogramResponse> = {
  kind: "histogram",
  ...fromCall(histogramFormat.dataCall!),
  channels: (channel) => [channel],
  request: ([, { binMode, binValue, symmetric, normalise }], [channel]) => ({
    channel: channel.channel_id,
    params: { bin_mode: binMode, bin_value: binValue, symmetric, normalise },
    unit: rawUnitToLabel(channel.unit),
  }),
  refusal: ({ params: { bin_mode, bin_value } }) => {
    if (bin_mode === "width") return bin_value > 0 ? null : "Bin width must be greater than zero.";
    return Number.isInteger(bin_value) && bin_value >= 1 && bin_value <= MAX_HISTOGRAM_BINS ? null : `Bin count must be a whole number between 1 and ${MAX_HISTOGRAM_BINS}.`;
  },
  fetch: ({ channel, params }, window) => fetchHistogram(window, channel, params),
  payload: ({ unit }, parts) => {
    const joined = joinWindows(
      parts.map(({ descriptor, data }) => ({
        descriptor,
        // One more edge than bins: a bin runs from its own edge to the next.
        columns: { v0: Float64Array.from(data.bin_edges), v1: Float64Array.from(data.bin_edges.slice(1)), n: Float64Array.from(data.values) },
      })),
      { breaks: false }
    );
    return tablePayload(joined, unitProps(unit));
  },
};
