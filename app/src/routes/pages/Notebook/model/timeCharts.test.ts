import { beforeEach, describe, expect, it, vi } from "vitest";

import { AxisKind, type DecodedHostChannel } from "../../../../ipc/hostChannel";
import { fetchTile, type DecodedTile } from "../../../../ipc/tiles";
import { fetchHostChannelV2 } from "../../../../ipc/workbook";
import type { HostVarPayload } from "../host/protocol";
import type { JsCellBindingChannel, TimeCellBinding } from "./jsCellBinding";
import { TileCache } from "./tileCache";
import { TimeCharts, type BindWindow, type TimeChartView } from "./timeCharts";

vi.mock("../../../../ipc/tiles", async (original) => ({ ...(await original<object>()), fetchTile: vi.fn() }));
vi.mock("../../../../ipc/workbook", async (original) => ({ ...(await original<object>()), fetchHostChannelV2: vi.fn() }));

const SECOND = 1e6;

/** One sample a second at 1 Hz, valued by its own time. */
function tile(): DecodedTile {
  const values = Float32Array.from({ length: 10 }, (_, i) => i);
  return {
    version: 2,
    tier: 0,
    tileIndex: 0,
    sampleMin: values,
    sampleMax: values,
    columnMin: values,
    columnMax: values,
    columnMean: values,
    columnTUs: BigInt64Array.from({ length: 10 }, (_, i) => BigInt(i * SECOND)),
  };
}

function channel(channelId: string, patch: Partial<JsCellBindingChannel> = {}): JsCellBindingChannel {
  return { channelId, source: "session", sampleRateHz: 1, sampleCount: 10, hostKey: channelId, fixedSpan: null, unit: { state: "known", text: "mm" }, ...patch };
}

const definition = (name: string, patch: Partial<JsCellBindingChannel> = {}) => channel(name, { source: "definition", sampleRateHz: 0, sampleCount: 0, ...patch });

function cell(id: string, ...channels: JsCellBindingChannel[]): { id: string; binding: TimeCellBinding } {
  return { id, binding: { kind: "time", channels, mountedChannelId: channels.find((c) => c.source === "session")?.channelId ?? null } };
}

function bindWindow(sessionId: string, startS = 0, endS = 10): BindWindow {
  const window = { session_id: sessionId, span: { kind: "session" }, colour: "--chart-1" } as const;
  return { window, span: { startUs: startS * SECOND, endUs: endS * SECOND }, descriptor: { sessionId, span: window.span, colour: window.colour, label: sessionId } };
}

function view(patch: Partial<TimeChartView> = {}): TimeChartView {
  return { workbookId: "w", windows: [bindWindow("a")], range: { startUs: 0, endUs: 10 * SECOND }, widthPx: 100, isMobile: false, ...patch };
}

function setUp() {
  const sent: { name: string; payload: HostVarPayload }[] = [];
  const onChange = vi.fn();
  const charts = new TimeCharts(new TileCache(), (name, payload) => sent.push({ name, payload }), onChange);
  return { charts, sent, onChange, names: () => sent.map((s) => s.name) };
}

const series = (patch: Partial<DecodedHostChannel> = {}): DecodedHostChannel => ({
  hasT: true,
  axisKind: AxisKind.Time,
  t: new Float64Array([0, 1]),
  v: new Float64Array([5, 6]),
  ...patch,
});

/** Answers of one mock, given by the test in any order. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  vi.mocked(fetchTile).mockReset().mockImplementation(async () => tile());
  vi.mocked(fetchHostChannelV2).mockReset().mockImplementation(async () => series());
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("TimeCharts.update", () => {
  it("a session channel and a definition — sends both in order, and only the session channel has a window", async () => {
    const { charts, names } = setUp();

    await charts.update([cell("c1", channel("fork"), definition("speed"))], view());

    expect(names()).toEqual(["fork", "speed"]);
    expect([...charts.data("c1").keys()]).toEqual(["fork", "speed"]);
    expect(charts.window("c1")?.viewport).toEqual({ startUs: 0, endUs: 10 * SECOND, pixelWidth: 100 });
  });

  it("the same charts again, over another time range — fetches nothing", async () => {
    const { charts } = setUp();
    await charts.update([cell("c1", definition("speed"))], view());

    await charts.update([cell("c1", definition("speed"))], view({ range: { startUs: 0, endUs: SECOND } }));

    expect(fetchHostChannelV2).toHaveBeenCalledTimes(1);
  });

  it("a new width — fetches again at that width", async () => {
    const { charts } = setUp();
    await charts.update([cell("c1", channel("fork"))], view());

    await charts.update([cell("c1", channel("fork"))], view({ widthPx: 200 }));

    expect(vi.mocked(fetchTile).mock.calls.map((args) => args[4])).toEqual([100, 200]);
  });

  it("on a phone — asks for fewer points at the same width", async () => {
    const { charts } = setUp();

    await charts.update([cell("c1", definition("speed"))], view());
    await charts.update([cell("c1", definition("speed"))], view({ isMobile: true }));

    const [desktop, phone] = vi.mocked(fetchHostChannelV2).mock.calls.map((args) => args[3]);
    expect(phone).toBeLessThan(desktop);
  });

  it("a very wide chart — asks for no more points than the engine allows", async () => {
    const { charts } = setUp();

    await charts.update([cell("c1", definition("speed"))], view({ widthPx: 1e6 }));

    expect(vi.mocked(fetchHostChannelV2).mock.calls[0][3]).toBe(65536);
  });

  it("two windows — sends one variable holding both, the shorter ending at its own end", async () => {
    const { charts } = setUp();
    const windows = [bindWindow("a"), bindWindow("b", 0, 3)];

    await charts.update([cell("c1", channel("fork"))], view({ windows }));

    const data = charts.data("c1").get("fork")!;
    expect(data.windows.map((w) => w.label)).toEqual(["a", "b"]);
    expect(data.spans).toEqual(windows.map((w) => w.span));
    expect(Math.max(...data.t.filter((_, i) => data.w[i] === 0))).toBe(9);
    expect(Math.max(...data.t.filter((_, i) => data.w[i] === 1))).toBeLessThanOrEqual(3);
  });

  it("one window failing — the other is still sent", async () => {
    vi.mocked(fetchTile).mockImplementation(async (sessionId) => {
      if (sessionId === "a") throw new Error("gone");
      return tile();
    });
    const { charts } = setUp();

    await charts.update([cell("c1", channel("fork"))], view({ windows: [bindWindow("a"), bindWindow("b")] }));

    expect(charts.data("c1").get("fork")?.windows.map((w) => w.label)).toEqual(["b"]);
  });

  it("one channel failing in every window — is left out and the rest still land", async () => {
    vi.mocked(fetchTile).mockRejectedValue(new Error("gone"));
    const { charts, names } = setUp();

    await charts.update([cell("c1", channel("fork"), definition("speed"))], view());

    expect(names()).toEqual(["speed"]);
  });

  it("a definition with no axis — is not sent", async () => {
    vi.mocked(fetchHostChannelV2).mockResolvedValue(series({ hasT: false }));
    const { charts, names } = setUp();

    await charts.update([cell("c1", definition("speed"))], view());

    expect(names()).toEqual([]);
  });

  it("a channel pinned to a range — is fetched for that range, not the view", async () => {
    const { charts, names } = setUp();
    const pinned = definition("speed", { hostKey: "speed@lap2", fixedSpan: { startUs: 2 * SECOND, endUs: 4 * SECOND } });

    await charts.update([cell("c1", pinned)], view());

    expect(vi.mocked(fetchHostChannelV2).mock.calls[0][4]).toEqual({ t0_us: 2 * SECOND, t1_us: 4 * SECOND });
    expect(names()).toEqual(["speed@lap2"]);
  });

  it("a removed cell and a dropped channel — lose their data", async () => {
    const { charts } = setUp();
    await charts.update([cell("c1", channel("fork"), definition("speed")), cell("c2", channel("fork"))], view());

    await charts.update([cell("c1", channel("fork"))], view());

    expect(charts.cellIds()).toEqual(["c1"]);
    expect([...charts.data("c1").keys()]).toEqual(["fork"]);
  });
});

describe("TimeCharts.show", () => {
  it("a new range — refetches a definition for it; the same range again fetches nothing", async () => {
    const { charts } = setUp();
    const cells = [cell("c1", channel("fork"), definition("speed"))];
    const zoomed = view({ range: { startUs: SECOND, endUs: 2 * SECOND } });
    await charts.update(cells, view());

    await charts.show(cells, zoomed);
    await charts.show(cells, zoomed);

    expect(vi.mocked(fetchHostChannelV2).mock.calls.map((args) => args[4])).toEqual([
      { t0_us: 0, t1_us: 10 * SECOND },
      { t0_us: SECOND, t1_us: 2 * SECOND },
    ]);
  });

  it("a gesture that starts after a slow bind — wins whichever answers first", async () => {
    const { charts, sent } = setUp();
    const cells = [cell("c1", channel("fork", { hostKey: "fork" }), definition("speed"))];
    const slow = deferred<DecodedHostChannel>();
    vi.mocked(fetchHostChannelV2).mockReturnValueOnce(slow.promise).mockResolvedValueOnce(series({ v: new Float64Array([7, 8]) }));
    const bind = charts.update(cells, view());
    await vi.waitFor(() => expect(fetchHostChannelV2).toHaveBeenCalledTimes(1));

    await charts.show(cells, view({ range: { startUs: 0, endUs: SECOND } }));
    slow.resolve(series({ v: new Float64Array([1, 2]) }));
    await bind;

    expect(sent.filter((s) => s.name === "speed")).toHaveLength(1);
    expect([...charts.data("c1").get("speed")!.v]).toEqual([7, 8]);
  });

  it("a cell removed while its fetch runs — sends nothing", async () => {
    const { charts, names } = setUp();
    const slow = deferred<DecodedHostChannel>();
    vi.mocked(fetchHostChannelV2).mockReturnValueOnce(slow.promise);
    const bind = charts.update([cell("c1", definition("speed"))], view());

    await charts.update([], view());
    slow.resolve(series());
    await bind;

    expect(names()).toEqual([]);
  });
});

describe("TimeCharts.resend", () => {
  it("a session channel and a lap definition — sends each once, laps as laps, and fetches nothing", async () => {
    vi.mocked(fetchHostChannelV2).mockResolvedValue(series({ axisKind: AxisKind.Lap, t: new Float64Array([1, 2]) }));
    const { charts, sent, names } = setUp();
    await charts.update([cell("c1", channel("fork"), definition("best"))], view());
    sent.length = 0;
    vi.clearAllMocks();

    charts.resend();

    expect(names()).toEqual(["fork", "best"]);
    const best = sent[1].payload;
    expect(best.kind === "table" && Object.keys(best.columns)).toEqual(["lap", "v", "w"]);
    expect(fetchTile).not.toHaveBeenCalled();
    expect(fetchHostChannelV2).not.toHaveBeenCalled();
  });
});
