import { describe, expect, it } from "vitest";

import type { HostToSandboxMessage } from "./protocol";
import { replay } from "./rebuildReplay";

describe("replay", () => {
  it("replay — nothing sent before — only initialises the sandbox", () => {
    // Arrange
    const posted: HostToSandboxMessage[] = [];

    // Act
    replay((message) => posted.push(message), { cells: null, spans: [], jsonVars: new Map() }, () => {});

    // Assert
    expect(posted).toEqual([{ type: "init" }]);
  });

  it("replay — values, tables, cells and prose sent before — sends init, values, tables, cells, prose in that order", () => {
    // Arrange
    const posted: HostToSandboxMessage[] = [];
    const cells = [{ id: "cell-1", code: "1 + 1" }];
    const table: HostToSandboxMessage = { type: "setHostVar", name: "front-fork", value: { kind: "table", length: 0, columns: {}, windows: [], props: {} } };
    const state = { cells, spans: [{ id: "s1", expr: "laps.length" }], jsonVars: new Map([["laps", [1, 2]]]) };

    // Act
    replay((message) => posted.push(message), state, () => posted.push(table));

    // Assert
    expect(posted).toEqual([
      { type: "init" },
      { type: "setHostVar", name: "laps", value: { kind: "json", value: [1, 2] } },
      table,
      { type: "setCells", cells },
      { type: "evalInline", spanId: "s1", expr: "laps.length" },
    ]);
  });
});
