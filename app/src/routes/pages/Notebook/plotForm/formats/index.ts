import type { ChartKind } from "../types";
import { fftFormat } from "./fft";
import type { ChartFormat, PropsOf } from "./format";
import { histogramFormat } from "./histogram";
import { lapFormat } from "./lap";
import { mapFormat } from "./map";
import { scatterFormat } from "./scatter";
import { spectrogramFormat } from "./spectrogram";
import { timeFormat } from "./time";

/** Every chart kind, in the order the Properties pane offers them. */
export const CHART_FORMATS = {
  time: timeFormat,
  fft: fftFormat,
  histogram: histogramFormat,
  scatter: scatterFormat,
  map: mapFormat,
  lap: lapFormat,
  spectrogram: spectrogramFormat,
};

export const CHART_KINDS = Object.keys(CHART_FORMATS) as ChartKind[];

/** The format of `kind`, for code that works on any chart. */
export function chartFormat<K extends ChartKind>(kind: K): ChartFormat<PropsOf<K>, never> {
  return CHART_FORMATS[kind] as unknown as ChartFormat<PropsOf<K>, never>;
}
