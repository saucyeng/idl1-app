import { describe, expect, it } from "vitest";

import type { CellDefResult, CellOutput } from "../../../../ipc/workbook";
import { mathAwaitsSelection, mathRowsAwaitingSelection } from "./mathAwaitsSelection";

/** A `math` output; each test overrides only what it exercises. */
function output(over: Partial<CellOutput> = {}): CellOutput {
  return {
    cell_id: "c1",
    kind: "math",
    value: null,
    defs: [],
    errors: [],
    prose_before_html: null,
    prose_after_html: null,
    prose_spans: [],
    ...over,
  } as CellOutput;
}

/** A definition result, failed with `kind` when one is given. */
function def(name: string, kind: string | null = null): CellDefResult {
  return { name, label: null, value: null, error: kind === null ? null : { kind, message: `${name} failed` } } as CellDefResult;
}

describe("mathAwaitsSelection", () => {
  it("mathAwaitsSelection — nothing selected, every failure an unknown channel — true", () => {
    const out = output({ defs: [def("speed", "math_unknown_channel"), def("accel", "math_unknown_channel")] });

    const awaits = mathAwaitsSelection(out, false);

    expect(awaits).toBe(true);
  });

  it("mathAwaitsSelection — nothing selected, a ride-free definition beside an unknown channel — true", () => {
    const out = output({ defs: [def("g"), def("speed", "math_unknown_channel")] });

    const awaits = mathAwaitsSelection(out, false);

    expect(awaits).toBe(true);
  });

  it("mathAwaitsSelection — a window selected — false", () => {
    const out = output({ defs: [def("speed", "math_unknown_channel")] });

    const awaits = mathAwaitsSelection(out, true);

    expect(awaits).toBe(false);
  });

  it("mathAwaitsSelection — nothing selected, no definition failed — false", () => {
    const out = output({ defs: [def("g")] });

    const awaits = mathAwaitsSelection(out, false);

    expect(awaits).toBe(false);
  });

  it("mathAwaitsSelection — nothing selected, another failure kind beside an unknown channel — false", () => {
    const out = output({ defs: [def("speed", "math_unknown_channel"), def("ratio", "math_division_by_zero")] });

    const awaits = mathAwaitsSelection(out, false);

    expect(awaits).toBe(false);
  });

  it("mathAwaitsSelection — nothing selected, a structural cell error — false", () => {
    const out = output({ defs: [def("speed", "math_unknown_channel")], errors: [{ kind: "math_parse", message: "bad" }] });

    const awaits = mathAwaitsSelection(out, false);

    expect(awaits).toBe(false);
  });

  it("mathAwaitsSelection — no output yet, or not a math cell — false", () => {
    const table = output({ kind: "table", defs: [def("speed", "math_unknown_channel")] });

    const awaits = [mathAwaitsSelection(undefined, false), mathAwaitsSelection(table, false)];

    expect(awaits).toEqual([false, false]);
  });
});

describe("mathRowsAwaitingSelection", () => {
  it("mathRowsAwaitingSelection — nothing selected, ride-free definitions around channel ones — those definitions and one line in place of the first channel one", () => {
    const g = def("g");
    const k = def("k");
    const out = output({ defs: [g, def("speed", "math_unknown_channel"), k, def("accel", "math_unknown_channel")] });

    const rows = mathRowsAwaitingSelection(out, false);

    expect(rows).toEqual([
      { kind: "def", def: g, index: 0 },
      { kind: "awaitingSelection" },
      { kind: "def", def: k, index: 2 },
    ]);
  });

  it("mathRowsAwaitingSelection — nothing selected, every definition channel-bound — null", () => {
    const out = output({ defs: [def("speed", "math_unknown_channel"), def("accel", "math_unknown_channel")] });

    const rows = mathRowsAwaitingSelection(out, false);

    expect(rows).toBeNull();
  });

  it("mathRowsAwaitingSelection — a window selected, or a cell that is not waiting — null", () => {
    const mixed = output({ defs: [def("g"), def("speed", "math_unknown_channel")] });
    const otherFailure = output({ defs: [def("g"), def("ratio", "math_division_by_zero")] });

    const rows = [
      mathRowsAwaitingSelection(mixed, true),
      mathRowsAwaitingSelection(otherFailure, false),
      mathRowsAwaitingSelection(output({ defs: [def("g")] }), false),
      mathRowsAwaitingSelection(undefined, false),
    ];

    expect(rows).toEqual([null, null, null, null]);
  });
});
