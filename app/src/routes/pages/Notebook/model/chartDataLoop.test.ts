import { describe, expect, it, vi } from "vitest";

import type { SessionDetail } from "../../../../ipc/catalog";
import type { Window } from "../../../../ipc/workbook";
import type { DataBinding } from "../charts";
import type { HostVarPayload } from "../host/protocol";
import { ChartDataLoop, type LoopWindow } from "./chartDataLoop";

/** One request the loop has made, answered by the test. */
interface Fetch {
  request: unknown;
  sessionId: string;
  resolve: (data: string) => void;
  reject: (error: unknown) => void;
}

function loopWindow(key: string, { loaded = true } = {}): LoopWindow {
  const window: Window = { session_id: key, span: { kind: "session" }, colour: "--chart-1" };
  return {
    key,
    window,
    descriptor: { sessionId: key, span: window.span, colour: window.colour, label: key },
    detail: loaded ? ({ session_id: key } as SessionDetail) : null,
  };
}

/** A loop over cells whose code is `kind request`, e.g. `fft a`. The request
 *  `bad` is refused, and `none` can't be bound. Any other code isn't a chart. */
function setUp() {
  const fetches: Fetch[] = [];
  const sent: { name: string; data: unknown }[] = [];
  const errors = vi.fn<(byCell: ReadonlyMap<string, string>) => void>();
  const bind = (code: string, detail: SessionDetail): DataBinding | null => {
    const [kind, request] = code.split(" ");
    if (request === undefined || request === "none" || request === `not-in-${detail.session_id}`) return null;
    return {
      kind: kind as DataBinding["kind"],
      hostVarName: `${kind}:${request}`,
      channels: [],
      request,
      unrequestable: request === "bad" ? "too many bins" : null,
      fetch: ({ session_id }) => new Promise((resolve, reject) => fetches.push({ request, sessionId: session_id, resolve, reject })),
      payload: (parts) => ({ kind: "json", value: parts.map((p) => [p.descriptor.label, p.data]) }),
    };
  };
  const send = (name: string, payload: HostVarPayload) => sent.push({ name, data: payload.kind === "json" ? payload.value : null });
  const loop = new ChartDataLoop(send, errors);
  const update = (code: string, windows: LoopWindow[] = [loopWindow("a")], workbookId = "w") =>
    loop.update({ cells: [{ id: "c1", code }], windows, workbookId, bind });
  return { loop, update, fetches, sent, errors, bind };
}

const settled = () => new Promise((resolve) => setTimeout(resolve));

describe("ChartDataLoop — fetching", () => {
  it("one cell, two windows — fetches each and sends them as one variable in selection order", async () => {
    const { update, fetches, sent } = setUp();

    update("fft x", [loopWindow("a"), loopWindow("b")]);
    fetches[1].resolve("B");
    await settled();
    fetches[0].resolve("A");
    await settled();

    expect(fetches.map((f) => f.sessionId)).toEqual(["a", "b"]);
    expect(sent).toEqual([
      { name: "fft:x", data: [["b", "B"]] },
      { name: "fft:x", data: [["a", "A"], ["b", "B"]] },
    ]);
  });

  it("the same notebook again — fetches and sends nothing", async () => {
    const { update, fetches, sent } = setUp();
    update("fft x");
    fetches[0].resolve("A");
    await settled();

    update("fft x");

    expect(fetches).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it("a changed request or workbook — fetches again", () => {
    const { update, fetches } = setUp();
    update("fft x");

    update("fft y");
    update("fft y", undefined, "other");

    expect(fetches.map((f) => f.request)).toEqual(["x", "y", "y"]);
  });

  it("a second window whose session loads later — is fetched then, the first one not again", () => {
    const { update, fetches } = setUp();
    update("fft x", [loopWindow("a"), loopWindow("b", { loaded: false })]);

    update("fft x", [loopWindow("a"), loopWindow("b")]);

    expect(fetches.map((f) => f.sessionId)).toEqual(["a", "b"]);
  });

  it("the first window's session not loaded — fetches nothing", () => {
    const { update, fetches } = setUp();

    update("fft x", [loopWindow("a", { loaded: false }), loopWindow("b")]);

    expect(fetches).toEqual([]);
  });
});

describe("ChartDataLoop — out of date answers", () => {
  it("an answer to a replaced request — is ignored, whether data or an error", async () => {
    const { update, fetches, sent, errors } = setUp();
    update("fft x");
    update("fft y");
    update("fft z");

    fetches[2].resolve("Z");
    fetches[0].resolve("X");
    fetches[1].reject(new Error("late"));
    await settled();

    expect(sent).toEqual([{ name: "fft:z", data: [["a", "Z"]] }]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("an answer for a removed cell or window — is ignored", async () => {
    const { loop, update, fetches, sent, bind } = setUp();
    update("fft x", [loopWindow("a"), loopWindow("b")]);
    update("fft x", [loopWindow("a")]);
    loop.update({ cells: [], windows: [loopWindow("a")], workbookId: "w", bind });

    for (const f of fetches) f.resolve("late");
    await settled();

    expect(sent).toEqual([]);
  });
});

describe("ChartDataLoop — what is no longer drawn", () => {
  it("a removed window — leaves the variable", async () => {
    const { update, fetches, sent } = setUp();
    update("fft x", [loopWindow("a"), loopWindow("b")]);
    fetches[0].resolve("A");
    fetches[1].resolve("B");
    await settled();

    update("fft x", [loopWindow("b")]);

    expect(sent[sent.length - 1]).toEqual({ name: "fft:x", data: [["b", "B"]] });
    expect(fetches).toHaveLength(2);
  });

  it("a window whose session lacks the channel — is left out, the others stay", async () => {
    const { update, fetches, sent } = setUp();

    update("fft not-in-b", [loopWindow("a"), loopWindow("b")]);
    fetches[0].resolve("A");
    await settled();

    expect(fetches.map((f) => f.sessionId)).toEqual(["a"]);
    expect(sent).toEqual([{ name: "fft:not-in-b", data: [["a", "A"]] }]);
  });

  it("a cell that changes kind — loses its data and its errors", async () => {
    const { loop, update, fetches, sent, errors } = setUp();
    update("fft x", [loopWindow("a"), loopWindow("b")]);
    fetches[0].resolve("A");
    fetches[1].reject(new Error("no"));
    await settled();

    update("map x", [loopWindow("a"), loopWindow("b")]);
    sent.length = 0;
    loop.resend();

    expect(errors.mock.lastCall?.[0].size).toBe(0);
    expect(sent).toEqual([]);
    expect(fetches.slice(2).map((f) => f.sessionId)).toEqual(["a", "b"]);
  });

  it("a cell that is no longer a chart — loses its data and its errors", async () => {
    const { loop, update, fetches, sent, errors } = setUp();
    update("fft x");
    fetches[0].reject(new Error("no"));
    await settled();

    update("1+1");
    loop.resend();

    expect(errors.mock.lastCall?.[0].size).toBe(0);
    expect(sent).toEqual([]);
  });

  it("a request that is refused — empties the variable and fetches nothing", async () => {
    const { update, fetches, sent } = setUp();
    update("fft x");
    fetches[0].resolve("A");
    await settled();

    update("fft bad");

    expect(fetches).toHaveLength(1);
    expect(sent[sent.length - 1].data).toEqual([]);
  });
});

describe("ChartDataLoop — errors", () => {
  it("one window failing — names the cell's error, and the others are still sent", async () => {
    const { update, fetches, sent, errors } = setUp();
    update("fft x", [loopWindow("a"), loopWindow("b")]);

    fetches[0].reject({ kind: "internal", message: "bin cap" });
    fetches[1].resolve("B");
    await settled();

    expect([...errors.mock.lastCall![0]]).toEqual([["c1", "bin cap"]]);
    expect(sent).toEqual([{ name: "fft:x", data: [["b", "B"]] }]);
  });

  it("a request that replaces a failed one — clears the error at once", async () => {
    const { update, fetches, errors } = setUp();
    update("fft x");
    fetches[0].reject(new Error("no"));
    await settled();

    update("fft y");

    expect(errors).toHaveBeenCalledTimes(2);
    expect(errors.mock.lastCall?.[0].size).toBe(0);
  });
});

describe("ChartDataLoop — a rebuilt sandbox", () => {
  it("resend — sends each chart with data once and fetches nothing", async () => {
    const { loop, fetches, sent, bind } = setUp();
    const cells = [{ id: "c1", code: "fft x" }, { id: "c2", code: "map y" }, { id: "c3", code: "lap z" }];
    loop.update({ cells, windows: [loopWindow("a")], workbookId: "w", bind });
    fetches[0].resolve("X");
    fetches[1].resolve("Y");
    await settled();
    sent.length = 0;

    loop.resend();

    expect(sent).toEqual([{ name: "fft:x", data: [["a", "X"]] }, { name: "map:y", data: [["a", "Y"]] }]);
    expect(fetches).toHaveLength(3);
  });
});
