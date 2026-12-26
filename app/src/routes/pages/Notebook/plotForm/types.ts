/**
 * What the Properties pane edits: one `js` cell's chart, as data. `generate`
 * writes it as a `Plot.plot({...})` call and `parse` reads it back; the
 * grammar is C2 §5.3. A cell is exactly one chart kind.
 */

/** One mark on a time chart. */
export interface MarkProps {
  channel: string;
  mark: "lineY" | "dot" | "areaY" | "rectY" | "ruleY";
  /** 1-based lap number; null or absent covers the whole session. */
  lap?: number | null;
  /** Fixed session seconds this mark covers, whatever the chart's pan or zoom. */
  range?: { from: number; to: number } | null;
  /** `"tr"` draws against seconds since the sample's own selected window
   *  began, so several laps lie on top of each other. Absent is session time. */
  xField?: "tr";
  /** Any CSS colour. */
  stroke?: string;
  /** px */
  strokeWidth?: number;
}

export const MARK_NAMES = ["lineY", "dot", "areaY", "rectY", "ruleY"] as const satisfies readonly MarkProps["mark"][];

export interface XAxisProps {
  label?: string;
  /** [min, max] in the axis's own unit. */
  domain?: [number, number];
}

export interface YAxisProps {
  label?: string;
  /** [min, max] in the axis's own unit. */
  domain?: [number, number];
  /** `"pow"` is symmetric about zero, so it treats compression and rebound
   *  alike where `"sqrt"` drops the negative side. */
  type?: "linear" | "log" | "sqrt" | "pow";
  /** Present exactly when `type` is `"pow"`: 0.5 is a signed root, 2 a signed square. */
  exponent?: number;
}

export interface ColorProps {
  legend?: true;
  /** The colour range, stated here so two windows' pictures share one scale. */
  domain?: [number, number];
}

/** The options every chart kind has. */
interface CommonPlotProps {
  /** Absent falls back to the cell's `# label:` line. */
  title?: string;
  x?: XAxisProps;
  y?: YAxisProps;
}

export interface TimePlotProps extends CommonPlotProps {
  chart: "time";
  marks: MarkProps[];
  color?: { legend: true };
  /** Draw a reference line at y = 0, as a `Plot.ruleY([0])` before the marks. */
  zeroLine?: true;
}

export const SPECTRUM_MARK_NAMES = ["lineY", "dot", "areaY"] as const satisfies readonly SpectrumMarkProps["mark"][];
export const FFT_WINDOW_FUNCTIONS = ["rectangular", "hann", "hamming"] as const satisfies readonly FftParams["window"][];
export const FFT_DETRENDS = ["none", "mean", "linear"] as const satisfies readonly FftParams["detrend"][];
/** The scalings a picker offers. */
export const FFT_SCALING_OPTIONS = ["density", "spectrum", "raw_magnitude"] as const satisfies readonly FftParams["scaling"][];
/** The scalings a stored cell may name: `"magnitude"` is the old spelling of `"raw_magnitude"`. */
export const FFT_SCALINGS = [...FFT_SCALING_OPTIONS, "magnitude"] as const satisfies readonly FftParams["scaling"][];
export const FFT_AVERAGINGS = ["none", "mean", "median", "max"] as const satisfies readonly FftParams["averaging"][];

/** Every key is always written: a cell missing one is custom code, not a default. */
export interface FftParams {
  /** samples, or `"all"` for the whole record */
  windowSize: number | "all";
  /** samples, or `"all"` for the whole record */
  hopSize: number | "all";
  window: "rectangular" | "hann" | "hamming";
  detrend: "none" | "mean" | "linear";
  scaling: "density" | "spectrum" | "raw_magnitude" | "magnitude";
  averaging: "none" | "mean" | "median" | "max";
}

export interface SpectrumMarkProps {
  channel: string;
  mark: "lineY" | "dot" | "areaY";
  fft: FftParams;
  stroke?: string;
  /** px */
  strokeWidth?: number;
}

/** Frequency, Hz. */
export interface FftXAxisProps extends XAxisProps {
  type: "linear" | "log";
}

export interface FftPlotProps extends CommonPlotProps {
  chart: "fft";
  mark: SpectrumMarkProps;
  x: FftXAxisProps;
  color?: { legend: true };
}

export const HISTOGRAM_NORMALISATIONS = ["counts", "fraction"] as const satisfies readonly HistogramParams["normalise"][];

/** Every key is always written, as in {@link FftParams}. */
export interface HistogramParams {
  binMode: "count" | "width";
  /** A bin count, or a bin width in the channel's own unit, by `binMode`. */
  binValue: number;
  /** Widen the range to `[-m, m]` so zero sits on a bin boundary. */
  symmetric: boolean;
  /** Raw counts, or each bin's share of the window's finite samples. */
  normalise: "counts" | "fraction";
}

export interface HistogramMarkProps {
  channel: string;
  histogram: HistogramParams;
  fill?: string;
  /** 0..1 */
  fillOpacity?: number;
}

export interface HistogramPlotProps extends CommonPlotProps {
  chart: "histogram";
  mark: HistogramMarkProps;
  color?: { legend: true };
}

/** Every key is always written, as in {@link FftParams}. */
export interface ScatterParams {
  /** Most points the engine keeps, by uniform stride. */
  pointBudget: number;
  /** One range for both axes, so a g-g cloud's friction circle is round. */
  equalAspect: boolean;
}

export interface ScatterMarkProps {
  xChannel: string;
  yChannel: string;
  scatter: ScatterParams;
  fill?: string;
  /** dot radius, px */
  r?: number;
}

export interface ScatterPlotProps extends CommonPlotProps {
  chart: "scatter";
  mark: ScatterMarkProps;
  color?: { legend: true };
}

export interface MapMarkProps {
  /** The channel that colours the trace, or null. */
  colourBy: string | null;
  mark: "line" | "dot";
  /** A CSS colour, `"c"` (by `colourBy`, which must then be set) or `"w"` (by window). */
  stroke?: string;
  /** px */
  strokeWidth?: number;
}

/** Both axes are metres in the session's own east-north frame. */
export interface MapPlotProps extends CommonPlotProps {
  chart: "map";
  marks: MapMarkProps[];
  /** Draw the track's outline and gates under the traces. */
  trackUnderlay?: true;
  color?: ColorProps;
}

export interface LapMarkProps {
  /** A `math` definition with one value per lap. */
  definition: string;
  mark: "barY" | "dot" | "lineY";
  /** Draw each selected window as its own series. */
  seriesBy?: "w";
}

export interface LapPlotProps extends CommonPlotProps {
  chart: "lap";
  mark: LapMarkProps;
  color?: ColorProps;
}

export interface SpectrogramMarkProps {
  channel: string;
  /** `averaging` is written but has no effect: a spectrogram keeps every frame. */
  fft: FftParams;
}

/** Drawn as one image per selected window, side by side. */
export interface SpectrogramPlotProps extends CommonPlotProps {
  chart: "spectrogram";
  mark: SpectrogramMarkProps;
  color?: ColorProps;
}

export type PlotProps =
  | TimePlotProps
  | FftPlotProps
  | HistogramPlotProps
  | ScatterPlotProps
  | MapPlotProps
  | LapPlotProps
  | SpectrogramPlotProps;

export type ChartKind = PlotProps["chart"];
