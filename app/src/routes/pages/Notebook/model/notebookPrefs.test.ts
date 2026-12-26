import { describe, expect, it } from "vitest";

import { notebookPrefs, parseNotebookPrefs, updateNotebookPrefs } from "./notebookPrefs";

describe("parseNotebookPrefs", () => {
  it("parseNotebookPrefs — a full document — passes through", () => {
    const stored = { last_workbook_id: "wb-1", input_map_preset_id: "basic-mouse", x_mode: "time" };

    const prefs = parseNotebookPrefs(stored);

    expect(prefs).toEqual(stored);
  });

  it("parseNotebookPrefs — an older document with only the workbook — the rest gets defaults, not undefined", () => {
    const prefs = parseNotebookPrefs({ last_workbook_id: "wb-1" });

    expect(prefs).toEqual({ last_workbook_id: "wb-1", input_map_preset_id: null, x_mode: "time" });
  });

  it("parseNotebookPrefs — a stored distance axis while it can't be chosen — time", () => {
    const prefs = parseNotebookPrefs({ last_workbook_id: "wb-1", x_mode: "distance" });

    expect(prefs?.x_mode).toBe("time");
  });

  it("parseNotebookPrefs — text, another shape, or a field of the wrong type — falls back whole", () => {
    const stored = ["{not json", { something_else: 1 }, { last_workbook_id: 3 }, { last_workbook_id: null, x_mode: 4 }];

    const parsed = stored.map(parseNotebookPrefs);

    expect(parsed).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe("updateNotebookPrefs", () => {
  it("updateNotebookPrefs — one preference — keeps the others", () => {
    notebookPrefs.set({ last_workbook_id: "wb-1", input_map_preset_id: "basic-mouse", x_mode: "time" });

    updateNotebookPrefs({ last_workbook_id: "wb-2" });

    expect(notebookPrefs.get()).toEqual({ last_workbook_id: "wb-2", input_map_preset_id: "basic-mouse", x_mode: "time" });
  });
});
