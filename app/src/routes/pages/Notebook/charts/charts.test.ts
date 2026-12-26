import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChannelSummary, SessionDetail } from "../../../../ipc/catalog";
import { fetchGpsTrace, type DecodedGpsTrace } from "../../../../ipc/gps";
import { fetchHistogram, type HistogramResponse } from "../../../../ipc/histogram";
import { AxisKind, type DecodedHostChannel } from "../../../../ipc/hostChannel";
import { fetchFftV2, fetchRasterMetaV2, fetchRasterV2, type DecodedFft, type RasterMeta } from "../../../../ipc/rasters";
import { fetchScatter, MAX_SCATTER_POINTS, type DecodedScatter } from "../../../../ipc/scatter";
import { fetchHostChannelV2, type UnitLabel, type Window } from "../../../../ipc/workbook";
import type { WindowDescriptor } from "../host/protocol";
import { generate } from "../plotForm/generate";
import type { FftParams, PlotProps, ScatterParams } from "../plotForm/types";
import { bindDataChart, type DataBinding } from ".";
import { MAX_FFT_BINS } from "./fft";

vi.mock("../../../../ipc/gps", async (original) => ({ ...(await original<object>()), fetchGpsTrace: vi.fn() }));
vi.mock("../../../../ipc/histogram", async (original) => ({ ...(await original<object>()), fetchHistogram: vi.fn() }));
vi.mock("../../../../ipc/rasters", async (original) => ({ ...(await original<object>()), fetchFftV2: vi.fn(), fetchRasterV2: vi.fn(), fetchRasterMetaV2: vi.fn() }));
vi.mock("../../../../ipc/scatter", async (original) => ({ ...(await original<object>()), fetchScatter: vi.fn() }));
vi.mock("../../../../ipc/workbook", async (original) => ({ ...(await original<object>()), fetchHostChannelV2: vi.fn() }));

const FFT: FftParams = { windowSize: 1024, hopSize: 512, window: "hann", detrend: "mean", scaling: "raw_magnitude", averaging: "none" };
const SCATTER: ScatterParams = { pointBudget: 4096, equalAspect: true };
const WINDOW: Window = { session_id: "s", span: { kind: "session" }, colour: "--chart-1" };
const NAN = expect.toSatisfy(Number.isNaN) as number;

const spectrum: PlotProps = { chart: "fft", mark: { channel: "fork", mark: "lineY", fft: FFT }, x: { type: "log" } };
const histogram: PlotProps = { chart: "histogram", mark: { channel: "fork", histogram: { binMode: "count", binValue: 2, symmetric: false, normalise: "counts" } } };
const lap: PlotProps = { chart: "lap", mark: { definition: "best", mark: "lineY" } };
const map: PlotProps = { chart: "map", marks: [{ mark: "line", colourBy: null }] };
const spectrogram: PlotProps = { chart: "spectrogram", mark: { channel: "fork", fft: FFT } };
const scatter = (params: Partial<ScatterParams> = {}): PlotProps => ({ chart: "scatter", mark: { xChannel: "fork", yChannel: "shock", scatter: { ...SCATTER, ...params } } });

const descriptor = (label: string): WindowDescriptor => ({ sessionId: label, span: WINDOW.span, colour: WINDOW.colour, label });

/** Binds `props` in a session with `fork` (mm) and `shock` (in), 40,000 samples each. */
function bind(props: PlotProps, definitions: Record<string, UnitLabel> = {}): DataBinding {
  const channel = (channel_id: string, unit: string) => ({ channel_id, unit, nominal_rate_hz: 400, sample_count: 40_000 }) as ChannelSummary;
  const session = { channels: [channel("fork", "mm"), channel("shock", "in")] } as SessionDetail;
  const units = new Map(Object.entries(definitions));
  const bound = bindDataChart(generate(props), session, { names: new Set(units.keys()), units });
  if (bound === null || "missing" in bound) throw new Error("expected a binding");
  return bound;
}

/** The payload for windows labelled `0`, `1`…, its columns as plain numbers. */
function table(binding: DataBinding, answers: unknown[]) {
  const payload = binding.payload(answers.map((data, i) => ({ descriptor: descriptor(String(i)), data })));
  if (payload.kind !== "table") throw new Error("expected a table");
  const columns = Object.fromEntries(Object.entries(payload.columns).map(([name, bytes]) => [name, [...new Float64Array(bytes)]]));
  return { ...payload, columns };
}

beforeEach(() => vi.resetAllMocks());

describe("fft", () => {
  const spectrumOf = (magnitudes: number[]): DecodedFft => ({ sampleRateHz: 800, magnitudes: Float32Array.from(magnitudes) });

  it("payload — two windows — bin centres in Hz, with a break between windows", () => {
    const { columns } = table(bind(spectrum), [spectrumOf([1, 2, 3, 4]), spectrumOf([5, 6])]);

    expect(columns).toEqual({ f: [0, 100, 200, 300, NAN, 0, 200], m: [1, 2, 3, 4, NAN, 5, 6], w: [0, 0, 0, 0, NAN, 1, 1] });
  });

  it("request — averaging — the cell's own segments; without it, the whole record", () => {
    const { chart, mark, x } = spectrum as Extract<PlotProps, { chart: "fft" }>;

    const mean = bind({ chart, mark: { ...mark, fft: { ...FFT, averaging: "mean" } }, x }).request;
    const none = bind(spectrum).request;

    expect(mean).toMatchObject({ params: { window_size: 1024, hop_size: 512, window: "hann" }, averaging: "mean" });
    expect(none).toMatchObject({ params: { window_size: 40_000, hop_size: 40_000 }, averaging: "none" });
  });

  it("fetch — more bins than the chart can draw — fails saying what to change", async () => {
    vi.mocked(fetchFftV2).mockResolvedValue(spectrumOf(new Array<number>(MAX_FFT_BINS + 1).fill(0)));

    await expect(bind(spectrum).fetch(WINDOW, "w")).rejects.toThrow("reduce the window size");
  });

  it("fetch — as many bins as the chart can draw — is the spectrum", async () => {
    const full = spectrumOf(new Array<number>(MAX_FFT_BINS).fill(0));
    vi.mocked(fetchFftV2).mockResolvedValue(full);

    await expect(bind(spectrum).fetch(WINDOW, "w")).resolves.toBe(full);
  });
});

describe("histogram", () => {
  it("fetch and payload — each bin runs from its own edge to the next, in the channel's unit", async () => {
    vi.mocked(fetchHistogram).mockResolvedValue({ bin_edges: [0, 5, 10], values: [3, 7] } as HistogramResponse);
    const binding = bind(histogram);

    const { columns, props } = table(binding, [await binding.fetch(WINDOW, "w")]);

    expect(fetchHistogram).toHaveBeenCalledWith(WINDOW, "fork", { bin_mode: "count", bin_value: 2, symmetric: false, normalise: "counts" });
    expect(columns).toEqual({ v0: [0, 5], v1: [5, 10], n: [3, 7], w: [0, 0] });
    expect(props).toEqual({ unit: "mm", unitState: "known" });
  });

  it("payload — a window with no samples — has no bins", () => {
    expect(table(bind(histogram), [{ bin_edges: [], values: [] }]).length).toBe(0);
  });
});

describe("scatter", () => {
  const cloud = (xMin: number, xMax: number, yMin: number, yMax: number): DecodedScatter => ({ xs: Float64Array.of(xMin), ys: Float64Array.of(yMin), xMin, xMax, yMin, yMax });

  it("fetch — both channels of the window, at the cell's budget", async () => {
    await bind(scatter()).fetch(WINDOW, "w");

    expect(fetchScatter).toHaveBeenCalledWith(WINDOW, "fork", "shock", 4096);
  });

  it("payload — equal aspect over two windows — one range that holds both clouds", () => {
    const { columns, props } = table(bind(scatter()), [cloud(1, 4, 2, 3), cloud(2, 3, 5, 9)]);

    expect(columns).toEqual({ x: [1, 2], y: [2, 5], w: [0, 1] });
    expect(props).toEqual({ domain: [1, 9], unit: "mm", unitState: "known", unitY: "in", unitYState: "known" });
  });

  it("payload — unequal aspect, or nothing to draw — no shared range", () => {
    expect(table(bind(scatter({ equalAspect: false })), [cloud(1, 4, 2, 3)]).props.domain).toBeNull();
    expect(table(bind(scatter()), []).props.domain).toBeNull();
  });

  it.each([0, 1.5, MAX_SCATTER_POINTS + 1])("a point budget of %s — is refused", (pointBudget) => {
    expect(bind(scatter({ pointBudget })).unrequestable).toContain(String(MAX_SCATTER_POINTS));
  });
});

describe("map", () => {
  const trace = (cs: number[] | null): DecodedGpsTrace => ({ xs: Float64Array.of(1), ys: Float64Array.of(2), ts: Float64Array.of(3), cs: cs && Float64Array.from(cs) });

  it("fetch — asks the workbook for the trace with its colour channel", async () => {
    const binding = bind({ chart: "map", marks: [{ mark: "line", colourBy: "fork" }] });

    await binding.fetch(WINDOW, "w");

    expect(fetchGpsTrace).toHaveBeenCalledWith("w", WINDOW, "fork", expect.any(Number));
  });

  it("payload — one window coloured and one not — has a colour, blank where there is none", () => {
    const { columns, props } = table(bind(map), [trace([7]), trace(null)]);

    expect(columns).toEqual({ x: [1, NAN, 1], y: [2, NAN, 2], t: [3, NAN, 3], c: [7, NAN, NAN], w: [0, NAN, 1] });
    expect(props).toEqual({ hasC: true });
  });

  it("payload — no window coloured — says so", () => {
    expect(table(bind(map), [trace(null)]).props).toEqual({ hasC: false });
  });
});

describe("lap", () => {
  const known: UnitLabel = { state: "known", text: "s" };
  const series = (patch: Partial<DecodedHostChannel> = {}): DecodedHostChannel => ({ hasT: true, axisKind: AxisKind.Lap, t: Float64Array.of(1, 2), v: Float64Array.of(92, 91), ...patch });

  it("fetch and payload — a value per lap — its lap numbers and values", async () => {
    vi.mocked(fetchHostChannelV2).mockResolvedValue(series());
    const binding = bind(lap, { best: known });

    const { columns, props } = table(binding, [await binding.fetch(WINDOW, "w")]);

    expect(columns).toEqual({ lap: [1, 2], v: [92, 91], w: [0, 0] });
    expect(props).toEqual({ unit: "s", unitState: "known" });
  });

  it("a name the workbook doesn't define — is refused", () => {
    expect(bind(lap).unrequestable).toBe("best is not a definition in this workbook.");
  });

  it.each([
    ["[t]", { axisKind: AxisKind.Time }],
    ["[f]", { axisKind: AxisKind.Frequency }],
    ["[]", { hasT: false, axisKind: AxisKind.None }],
  ])("a value shaped %s — fails naming both shapes", async (shape, patch) => {
    vi.mocked(fetchHostChannelV2).mockResolvedValue(series(patch));

    await expect(bind(lap, { best: known }).fetch(WINDOW, "w")).rejects.toThrow(`best is ${shape}, and a lap chart draws a [lap] value`);
  });
});

describe("spectrogram", () => {
  const meta = (vmax: number) => ({ x_domain: [0, 10], y_domain: [0, 200], scale: { vmin: 0, vmax }, ramp_stops: [[1, 2, 3, 255]], magnitude_unit: { state: "known", text: "mm" } }) as unknown as RasterMeta;
  const raster = { width: 2, height: 1, pixels: new Uint8ClampedArray(new ArrayBuffer(12), 4, 8).fill(9) };

  it("fetch — asks for the picture and its scale at the same size", async () => {
    await bind(spectrogram).fetch(WINDOW, "w");

    expect(vi.mocked(fetchRasterV2).mock.calls).toEqual(vi.mocked(fetchRasterMetaV2).mock.calls);
  });

  it("fetch — the scale failing — fails, rather than a picture with no axes", async () => {
    vi.mocked(fetchRasterMetaV2).mockRejectedValue(new Error("no meta"));

    await expect(bind(spectrogram).fetch(WINDOW, "w")).rejects.toThrow("no meta");
  });

  it("payload — two windows — a frame each, with the first one's scale", () => {
    const answers = [{ raster, meta: meta(5) }, { raster, meta: meta(8) }];

    const payload = bind(spectrogram).payload(answers.map((data, i) => ({ descriptor: descriptor(String(i)), data })));

    if (payload.kind !== "raster") throw new Error("expected a raster");
    expect(payload.frames.map((f) => f.windowIndex)).toEqual([0, 1]);
    expect(payload.frames[0]).toMatchObject({ pixelWidth: 2, pixelHeight: 1, xDomain: [0, 10], yDomain: [0, 200] });
    expect(payload.props).toEqual({ rampStops: [[1, 2, 3, 255]], scale: { vmin: 0, vmax: 5 }, unit: "mm", unitState: "known" });
  });

  it("payload — pixels behind a header — are copied without it, so the kept picture stays readable", () => {
    const payload = bind(spectrogram).payload([{ descriptor: descriptor("0"), data: { raster, meta: meta(5) } }]);

    if (payload.kind !== "raster") throw new Error("expected a raster");
    expect([...new Uint8Array(payload.frames[0].pixels)]).toEqual(new Array(8).fill(9));
    expect(payload.frames[0].pixels).not.toBe(raster.pixels.buffer);
  });
});
