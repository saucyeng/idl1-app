import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseStudioColumns, setStudioColumnVisible, showOnlyStudioColumns, studioColumns, toggleStudioColumn } from "./studioColumns";

beforeEach(() => studioColumns.set({ graph: false, properties: true, cells: true }));

describe("parseStudioColumns", () => {
  it("parseStudioColumns — a well-formed document — passes through", () => {
    const stored = { graph: true, properties: false, cells: true };

    const columns = parseStudioColumns(stored);

    expect(columns).toEqual(stored);
  });

  it("parseStudioColumns — not an object — every panel gets its default", () => {
    const columns = parseStudioColumns("graph");

    expect(columns).toEqual({ graph: false, properties: true, cells: true });
  });

  it("parseStudioColumns — one value of the wrong type — only that panel falls back", () => {
    const columns = parseStudioColumns({ graph: "yes", properties: false, cells: false });

    expect(columns).toEqual({ graph: false, properties: false, cells: false });
  });
});

describe("studioColumns", () => {
  it("toggleStudioColumn — a closed panel, then again — opens it and closes it, leaving the others", () => {
    toggleStudioColumn("graph");
    const opened = studioColumns.get();
    toggleStudioColumn("graph");

    expect(opened).toEqual({ graph: true, properties: true, cells: true });
    expect(studioColumns.get()).toEqual({ graph: false, properties: true, cells: true });
  });

  it("showOnlyStudioColumns — a layout that changes two panels — both change in one notification", () => {
    const seen: unknown[] = [];
    const stop = studioColumns.subscribe(() => seen.push(studioColumns.get()));

    showOnlyStudioColumns(["graph", "cells"]);
    stop();

    expect(seen).toEqual([{ graph: true, properties: false, cells: true }]);
  });

  it("setStudioColumnVisible, showOnlyStudioColumns — nothing to change — nobody is notified", () => {
    const listener = vi.fn();
    const stop = studioColumns.subscribe(listener);

    setStudioColumnVisible("cells", true);
    showOnlyStudioColumns(["cells", "properties"]);
    stop();

    expect(listener).not.toHaveBeenCalled();
  });
});
