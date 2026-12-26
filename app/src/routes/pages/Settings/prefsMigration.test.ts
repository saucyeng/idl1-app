import { describe, expect, it, vi } from "vitest";

import type { AppSettings } from "../../../ipc/app";
import { DEFAULT_PREFS, type Prefs } from "../../../state/prefs";
import type { SavedValue } from "../../../state/savedValue";
import { migrationNotice, migrationPlan, runPrefsMigration } from "./prefsMigration";

const DEFAULTS = DEFAULT_PREFS.engine;
const LOCAL: AppSettings = { ...DEFAULTS, rider_name: "Sam", unit_system: "metric" };

function memory<T>(value: T): SavedValue<T> {
  return {
    read: () => value,
    write: (next) => {
      value = next;
      return true;
    },
  };
}

function fakeIo(over: Partial<Parameters<typeof runPrefsMigration>[0]> = {}) {
  return {
    done: memory(false),
    saved: memory<Prefs | null>({ ...DEFAULT_PREFS, engine: LOCAL }),
    getSettings: () => Promise.resolve(DEFAULTS),
    setEngine: vi.fn(() => Promise.resolve(true)),
    ...over,
  };
}

describe("migrationPlan", () => {
  it("migrationPlan — settings.json still at its defaults — imports both settings", () => {
    expect(migrationPlan(LOCAL, DEFAULTS)).toEqual({ imported: { rider_name: "Sam", unit_system: "metric" }, skipped: [] });
  });

  it("migrationPlan — a rider name already set in settings.json — kept and listed with both values, the unit still imported", () => {
    const plan = migrationPlan(LOCAL, { ...DEFAULTS, rider_name: "Alex" });

    expect(plan.imported).toEqual({ unit_system: "metric" });
    expect(plan.skipped).toEqual([{ field: "rider_name", onDisk: "Alex", local: "Sam" }]);
  });

  it("migrationPlan — a unit system already set in settings.json — kept, the rider name still imported", () => {
    const plan = migrationPlan({ ...LOCAL, unit_system: "imperial" }, { ...DEFAULTS, unit_system: "metric" });

    expect(plan.imported).toEqual({ rider_name: "Sam" });
    expect(plan.skipped).toEqual([{ field: "unit_system", onDisk: "metric", local: "imperial" }]);
  });

  it("migrationPlan — both copies the same — nothing imported, nothing listed", () => {
    expect(migrationPlan(LOCAL, LOCAL)).toEqual({ imported: {}, skipped: [] });
    expect(migrationPlan(DEFAULTS, DEFAULTS)).toEqual({ imported: {}, skipped: [] });
  });

  it("migrationPlan — a different library folder or agent command — never imported", () => {
    const plan = migrationPlan({ ...LOCAL, data_dir: "D:\\old", agent_command: "other" }, LOCAL);

    expect(plan).toEqual({ imported: {}, skipped: [] });
  });
});

describe("runPrefsMigration", () => {
  it("runPrefsMigration — already done — writes nothing", async () => {
    const io = fakeIo({ done: memory(true) });

    expect(await runPrefsMigration(io)).toEqual({ kind: "already-done" });
    expect(io.setEngine).not.toHaveBeenCalled();
  });

  it("runPrefsMigration — no stored document — nothing to migrate", async () => {
    const io = fakeIo({ saved: memory<Prefs | null>(null) });

    expect(await runPrefsMigration(io)).toEqual({ kind: "nothing-to-migrate", skipped: [] });
    expect(io.setEngine).not.toHaveBeenCalled();
  });

  it("runPrefsMigration — everything set on disk — nothing written, the difference listed", async () => {
    const io = fakeIo({ getSettings: () => Promise.resolve({ ...LOCAL, rider_name: "Alex" }) });

    expect(await runPrefsMigration(io)).toEqual({
      kind: "nothing-to-migrate",
      skipped: [{ field: "rider_name", onDisk: "Alex", local: "Sam" }],
    });
    expect(io.setEngine).not.toHaveBeenCalled();
  });

  it("runPrefsMigration — defaults on disk — imports and marks it done", async () => {
    const io = fakeIo();

    const outcome = await runPrefsMigration(io);

    expect(outcome).toEqual({ kind: "migrated", imported: { rider_name: "Sam", unit_system: "metric" }, skipped: [] });
    expect(io.setEngine).toHaveBeenCalledWith({ rider_name: "Sam", unit_system: "metric" });
    expect(io.done.read()).toBe(true);
  });

  it("runPrefsMigration — a write that fails, then a retry — failed and not marked, then migrated", async () => {
    const setEngine = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const io = fakeIo({ setEngine });

    const first = await runPrefsMigration(io);
    const markedAfterFirst = io.done.read();
    const second = await runPrefsMigration(io);

    expect(first.kind).toBe("failed");
    expect(markedAfterFirst).toBe(false);
    expect(second.kind).toBe("migrated");
  });

  it("runPrefsMigration — settings.json can't be read — failed", async () => {
    const outcome = await runPrefsMigration(fakeIo({ getSettings: () => Promise.reject(new Error("io")) }));

    expect(outcome.kind).toBe("failed");
  });
});

describe("migrationNotice", () => {
  it("migrationNotice — imported, kept or failed — says which", () => {
    const outcome = {
      kind: "migrated" as const,
      imported: { unit_system: "metric" as const },
      skipped: [{ field: "rider_name" as const, onDisk: "Alex", local: "Sam" }],
    };

    expect(migrationNotice(outcome, "unit_system")).toBe("Your unit system was carried over from this browser's saved settings.");
    expect(migrationNotice(outcome, "rider_name")).toBe("Kept rider name 'Alex' from settings.json; your browser had 'Sam'.");
    expect(migrationNotice({ kind: "failed" }, "rider_name")).toMatch(/could not be copied/);
    expect(migrationNotice(null, "rider_name")).toBeNull();
  });
});
