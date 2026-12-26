import { describe, expect, it } from "vitest";

import { noteWorkbookOpened, RECENT_WORKBOOK_LIMIT, recentWorkbooks, sanitizeRecentWorkbooks, withRecentWorkbook, type RecentWorkbook } from "./recentWorkbooks";

/** One entry, with the fields a test does not care about filled in. */
function entry(overrides: Partial<RecentWorkbook> = {}): RecentWorkbook {
  return { id: "wb-1", name: "Silverstone", fileName: "silverstone.idl1wb", openedAtMs: 1_000, ...overrides };
}

describe("withRecentWorkbook", () => {
  it("withRecentWorkbook — a workbook never opened before — first in the list", () => {
    const before = [entry({ id: "wb-2", openedAtMs: 500 })];

    const after = withRecentWorkbook(before, entry({ id: "wb-1", openedAtMs: 900 }));

    expect(after.map((item) => item.id)).toEqual(["wb-1", "wb-2"]);
  });

  it("withRecentWorkbook — a workbook already in the list — moved to the front, not duplicated", () => {
    const before = [entry({ id: "wb-2" }), entry({ id: "wb-1" })];

    const after = withRecentWorkbook(before, entry({ id: "wb-1", openedAtMs: 2_000 }));

    expect(after.map((item) => item.id)).toEqual(["wb-1", "wb-2"]);
  });

  it("withRecentWorkbook — a workbook renamed since it was last opened — the new name wins", () => {
    const before = [entry({ id: "wb-1", name: "Old name" })];

    const after = withRecentWorkbook(before, entry({ id: "wb-1", name: "New name" }));

    expect(after[0]!.name).toBe("New name");
  });

  it("withRecentWorkbook — more opens than the limit — the oldest falls off", () => {
    const before = Array.from({ length: RECENT_WORKBOOK_LIMIT }, (_, index) =>
      entry({ id: `wb-${index}`, openedAtMs: RECENT_WORKBOOK_LIMIT - index })
    );

    const after = withRecentWorkbook(before, entry({ id: "newest", openedAtMs: 9_999 }));

    expect(after).toHaveLength(RECENT_WORKBOOK_LIMIT);
    expect(after[0]!.id).toBe("newest");
    expect(after.some((item) => item.id === `wb-${RECENT_WORKBOOK_LIMIT - 1}`)).toBe(false);
  });
});

describe("sanitizeRecentWorkbooks", () => {
  it("sanitizeRecentWorkbooks — a well-formed list — newest first", () => {
    const raw = [entry({ id: "old", openedAtMs: 1 }), entry({ id: "new", openedAtMs: 2 })];

    const entries = sanitizeRecentWorkbooks(raw);

    expect(entries.map((item) => item.id)).toEqual(["new", "old"]);
  });

  it("sanitizeRecentWorkbooks — one malformed entry — costs only itself", () => {
    const raw = [entry({ id: "good" }), { id: "bad", name: 7 }, null];

    const entries = sanitizeRecentWorkbooks(raw);

    expect(entries.map((item) => item.id)).toEqual(["good"]);
  });

  it("sanitizeRecentWorkbooks — the same id twice — kept once", () => {
    const raw = [entry({ id: "wb-1", openedAtMs: 2 }), entry({ id: "wb-1", openedAtMs: 1 })];

    const entries = sanitizeRecentWorkbooks(raw);

    expect(entries).toHaveLength(1);
  });

  it("sanitizeRecentWorkbooks — a stored list longer than the limit — cut to it", () => {
    const raw = Array.from({ length: RECENT_WORKBOOK_LIMIT + 5 }, (_, index) => entry({ id: `wb-${index}`, openedAtMs: index }));

    const entries = sanitizeRecentWorkbooks(raw);

    expect(entries).toHaveLength(RECENT_WORKBOOK_LIMIT);
  });

  it("sanitizeRecentWorkbooks — anything that is not an array — an empty list, no throw", () => {
    for (const raw of [null, undefined, 0, "nope", {}, true]) {
      expect(sanitizeRecentWorkbooks(raw)).toEqual([]);
    }
  });
});

describe("noteWorkbookOpened", () => {
  it("noteWorkbookOpened — a workbook opened — is first in the shared list", () => {
    noteWorkbookOpened(entry({ id: "wb-9", name: "Cadwell" }));

    expect(recentWorkbooks.get().map((item) => item.id)).toEqual(["wb-9"]);
  });
});
