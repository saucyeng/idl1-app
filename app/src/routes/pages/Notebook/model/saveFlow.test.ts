import { describe, expect, it } from "vitest";

import { isSelfWrite, saveDocument, type SaveDeps } from "./saveFlow";
import type { SaveResult, WorkbookEvent } from "../../../../ipc/workbook";

function baseDeps(overrides: Partial<SaveDeps> = {}): SaveDeps {
  return {
    save: async () => ({ hash: "h-unused", saved_utc_ms: 0, migrations: [] }),
    now: () => 0,
    ...overrides,
  };
}

describe("saveDocument", () => {
  it("saveDocument — a save with the hash last read — passes it as based_on_hash and stores the returned hash", async () => {
    const calls: [string, string, string | null][] = [];
    const result: SaveResult = { hash: "h2", saved_utc_ms: 5000, migrations: [] };
    const deps = baseDeps({
        save: async (id, markdown, basedOnHash) => {
          calls.push([id, markdown, basedOnHash]);
          return result;
        },
        now: () => 1234,
      });

    const state = await saveDocument(deps, "wb-1", "# doc", "h1");

    expect(calls).toEqual([["wb-1", "# doc", "h1"]]);
    expect(state).toEqual({ status: "saved", hash: "h2", savedAtMs: 1234, migrations: [] });
  });

  it("saveDocument — a rejection with kind conflict — a conflict, not a generic error", async () => {
    const deps = baseDeps({
        save: async () => {
          throw { kind: "conflict", message: "hash mismatch", detail: { expected: "h1", found: "h9" } };
        },
      });

    const state = await saveDocument(deps, "wb-1", "# doc", "h1");

    expect(state).toEqual({ status: "conflict" });
  });

  it("saveDocument — a rejection with kind io — the error", async () => {
    const deps = baseDeps({
        save: async () => {
          throw { kind: "io", message: "disk full" };
        },
      });

    const state = await saveDocument(deps, "wb-1", "# doc", "h1");

    expect(state).toEqual({ status: "error", error: { kind: "io", message: "disk full" } });
  });

  it("saveDocument — a save that migrated a retired function name — passes SaveResult.migrations through unchanged", async () => {
    const migrations = [{ cell_id: "aaaaaaaa", line: 0, old: "variance_time", new: "lap_delta_time" }];
    const deps = baseDeps({
        save: async () => ({ hash: "h3", saved_utc_ms: 9000, migrations }),
      });

    const state = await saveDocument(deps, "wb-1", "# doc", "h1");

    expect(state).toEqual({ status: "saved", hash: "h3", savedAtMs: 0, migrations });
  });

  it("saveDocument — creating a new workbook — passes based_on_hash null", async () => {
    const calls: (string | null)[] = [];
    const deps = baseDeps({
        save: async (_id, _markdown, basedOnHash) => {
          calls.push(basedOnHash);
          return { hash: "h1", saved_utc_ms: 0, migrations: [] };
        },
      });

    await saveDocument(deps, "wb-new", "# fresh", null);

    expect(calls).toEqual([null]);
  });
});

describe("isSelfWrite", () => {
  it("isSelfWrite — a watch event arriving right after our own save — is suppressed", () => {
    const event: WorkbookEvent = { kind: "changed", cell_ids: ["c1"], hash: "h2" };

    const result = isSelfWrite(event, { hash: "h2", atMs: 1000 }, 1200, 5000);

    expect(result).toBe(true);
  });

  it("isSelfWrite — a watch event after an external edit — is not suppressed and triggers a reload", () => {
    const event: WorkbookEvent = { kind: "changed", cell_ids: ["c1"], hash: "h-external" };

    const result = isSelfWrite(event, { hash: "h2", atMs: 1000 }, 1200, 5000);

    expect(result).toBe(false);
  });

  it("isSelfWrite — a watch event more than the TTL after our save — is not suppressed", () => {
    const event: WorkbookEvent = { kind: "changed", cell_ids: ["c1"], hash: "h2" };

    const result = isSelfWrite(event, { hash: "h2", atMs: 1000 }, 6001, 5000);

    expect(result).toBe(false);
  });
});
