import { describe, expect, test } from "vitest";

import { AxisKind } from "../../../../ipc/hostChannel";
import {
  channelPayload,
  combineChannelWindows,
  isHostMessage,
  joinWindows,
  transferList,
  unitProps,
  type RasterFramePayload,
  type WindowDescriptor,
} from "./protocol";

function descriptor(overrides: Partial<WindowDescriptor> = {}): WindowDescriptor {
  return { sessionId: "session-a", span: { kind: "session" }, colour: "--chart-1", label: "Session A", ...overrides };
}

describe("isHostMessage", () => {
  test("isHostMessage — every message the sandbox may send — is accepted", () => {
    expect(isHostMessage({ type: "ready" })).toBe(true);
    expect(isHostMessage({ type: "pong", nonce: 7 })).toBe(true);
    expect(isHostMessage({ type: "cellRendered", cellId: "c1", heightPx: 240 })).toBe(true);
    expect(isHostMessage({ type: "cellError", cellId: "c1", message: "boom" })).toBe(true);
    expect(isHostMessage({ type: "inlineResult", spanId: "s1", text: "42" })).toBe(true);
    expect(isHostMessage({ type: "spanError", spanId: "cell-a:0", message: "boom" })).toBe(true);
  });

  test("isHostMessage — an object with an unknown type — is rejected", () => {
    expect(isHostMessage({ type: "teardown" })).toBe(false);
  });

  test("isHostMessage — a message whose payload fields are the wrong type — is rejected", () => {
    expect(isHostMessage({ type: "cellRendered", cellId: "c1", heightPx: "240" })).toBe(false);
  });

  test("isHostMessage — a spanError missing spanId — is rejected", () => {
    expect(isHostMessage({ type: "spanError", message: "boom" })).toBe(false);
  });

  test("isHostMessage — a spanError missing message — is rejected", () => {
    expect(isHostMessage({ type: "spanError", spanId: "cell-a:0" })).toBe(false);
  });
});

describe("combineChannelWindows", () => {
  test("combineChannelWindows — no windows — returns an all-empty result", () => {
    const combined = combineChannelWindows([]);

    expect(combined).toEqual({ length: 0, t: new Float64Array(0), v: new Float64Array(0), tr: new Float64Array(0), w: new Float64Array(0), windows: [] });
  });

  test("combineChannelWindows — a single window — is byte-identical to the pre-multi-window shape: no break, w all zero", () => {
    const t = new Float64Array([0, 1, 2]);
    const v = new Float64Array([10, 11, 12]);

    const combined = combineChannelWindows([{ descriptor: descriptor(), t, v }]);

    expect(combined.length).toBe(3);
    expect(Array.from(combined.t)).toEqual([0, 1, 2]);
    expect(Array.from(combined.v)).toEqual([10, 11, 12]);
    expect(Array.from(combined.w)).toEqual([0, 0, 0]);
    expect(combined.windows).toEqual([descriptor()]);
  });

  test("combineChannelWindows — two windows — inserts exactly one NaN break row between them, tagged with each window's own index", () => {
    const a = { descriptor: descriptor({ sessionId: "session-a" }), t: new Float64Array([0, 1]), v: new Float64Array([10, 11]) };
    const b = { descriptor: descriptor({ sessionId: "session-b" }), t: new Float64Array([0, 1, 2]), v: new Float64Array([20, 21, 22]) };

    const combined = combineChannelWindows([a, b]);

    expect(combined.length).toBe(6); // 2 + 1 break + 3
    expect(Array.from(combined.v)).toEqual([10, 11, NaN, 20, 21, 22]);
    expect(Number.isNaN(combined.t[2])).toBe(true);
    expect(Number.isNaN(combined.v[2])).toBe(true);
    expect(Number.isNaN(combined.w[2])).toBe(true);
    expect(Array.from(combined.w.slice(0, 2))).toEqual([0, 0]);
    expect(Array.from(combined.w.slice(3))).toEqual([1, 1, 1]);
    expect(combined.windows).toEqual([a.descriptor, b.descriptor]);
  });

  test("combineChannelWindows — three windows — inserts exactly two break rows, one between each adjacent pair, no break within a window", () => {
    const make = (n: number) => ({ descriptor: descriptor(), t: new Float64Array(n), v: new Float64Array(n).fill(1) });
    const combined = combineChannelWindows([make(2), make(2), make(2)]);

    const nanIndices = Array.from(combined.v).reduce<number[]>((acc, value, i) => (Number.isNaN(value) ? [...acc, i] : acc), []);

    expect(nanIndices).toEqual([2, 5]);
    expect(combined.length).toBe(8); // 2 + 2 + 2 + 2 breaks
  });
});

const at = (values: ArrayBuffer): number[] => Array.from(new Float64Array(values));

describe("channelPayload", () => {
  const combined = combineChannelWindows([{ descriptor: descriptor(), t: new Float64Array([1, 3]), v: new Float64Array([10.1, NaN]) }]);
  const mm = { state: "known", text: "mm" } as const;

  test("channelPayload — a time axis — sends t, v, tr and w, with the unit and windows", () => {
    const payload = channelPayload(combined, mm, AxisKind.Time);

    if (payload.kind !== "table") throw new Error("expected a table");
    expect(Object.keys(payload.columns)).toEqual(["t", "v", "tr", "w"]);
    expect(at(payload.columns.t)).toEqual([1, 3]);
    expect(at(payload.columns.v)).toEqual([10.1, NaN]);
    expect(at(payload.columns.tr)).toEqual([0, 2]);
    expect(payload).toMatchObject({ length: 2, windows: [descriptor()], props: { unit: "mm", unitState: "known" } });
  });

  test.each([
    [AxisKind.Lap, ["lap", "v", "w"]],
    [AxisKind.Frequency, ["f", "v", "w"]],
  ])("channelPayload — axis kind %s — names the axis for what it holds and has no tr", (axisKind, names) => {
    const payload = channelPayload(combined, mm, axisKind);

    expect(payload.kind === "table" && Object.keys(payload.columns)).toEqual(names);
  });

  test("channelPayload — transferred — leaves the series it was made from readable", () => {
    const payload = channelPayload(combined, mm, AxisKind.Time);

    structuredClone(payload, { transfer: transferList(payload) });

    expect(Array.from(combined.t)).toEqual([1, 3]);
  });
});

describe("joinWindows", () => {
  const part = (label: string, x: number[], y: number[]) => ({
    descriptor: descriptor({ label }),
    columns: { x: new Float64Array(x), y: new Float64Array(y) },
  });

  test("joinWindows — no windows — has no rows", () => {
    expect(joinWindows([], { breaks: true })).toEqual({ length: 0, columns: { w: new Float64Array(0) }, windows: [] });
  });

  test("joinWindows — two windows with breaks — puts one all-NaN row between them", () => {
    const { length, columns, windows } = joinWindows([part("a", [1, 2], [3, 4]), part("b", [5], [6])], { breaks: true });

    expect(length).toBe(4);
    expect(Array.from(columns.x)).toEqual([1, 2, NaN, 5]);
    expect(Array.from(columns.y)).toEqual([3, 4, NaN, 6]);
    expect(Array.from(columns.w)).toEqual([0, 0, NaN, 1]);
    expect(windows.map((w) => w.label)).toEqual(["a", "b"]);
  });

  test("joinWindows — two windows without breaks — puts them end to end", () => {
    const { columns } = joinWindows([part("a", [1, 2], [3, 4]), part("b", [5], [6])], { breaks: false });

    expect(Array.from(columns.x)).toEqual([1, 2, 5]);
    expect(Array.from(columns.w)).toEqual([0, 0, 1]);
  });

  test("joinWindows — columns of different lengths — keeps only the rows every column has", () => {
    const { length, columns } = joinWindows([part("a", [1, 2, 3], [4, 5])], { breaks: true });

    expect(length).toBe(2);
    expect(Array.from(columns.x)).toEqual([1, 2]);
  });
});

describe("transferList", () => {
  test("transferList — each kind of payload — is every buffer it carries, once", () => {
    const x = new ArrayBuffer(8);
    const w = new ArrayBuffer(8);
    const frame = { windowIndex: 0, pixelWidth: 1, pixelHeight: 1, xDomain: [0, 1], yDomain: [0, 1], pixels: new ArrayBuffer(4) } satisfies RasterFramePayload;

    expect(transferList({ kind: "json", value: 1 })).toEqual([]);
    expect(transferList({ kind: "table", length: 1, columns: { x, w }, windows: [], props: {} })).toEqual([x, w]);
    expect(transferList({ kind: "raster", frames: [frame], windows: [], props: {} })).toEqual([frame.pixels]);
  });
});

describe("unitProps", () => {
  test("unitProps — each state — gives the text only when the unit is known", () => {
    expect(unitProps({ state: "known", text: "mm" })).toEqual({ unit: "mm", unitState: "known" });
    expect(unitProps({ state: "dimensionless" })).toEqual({ unit: "", unitState: "dimensionless" });
    expect(unitProps(null)).toEqual({ unit: "", unitState: "unknown" });
  });
});
