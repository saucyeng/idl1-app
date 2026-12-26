import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppSettings } from "../ipc/app";
import { createPrefsStore, DEFAULT_PREFS, parsePrefs, savedPrefs, type Prefs } from "./prefs";
import type { SavedValue } from "./savedValue";

describe("parsePrefs", () => {
  it("parsePrefs — a full document — every field typed, values preserved", () => {
    // Arrange
    const raw = {
      engine: { data_dir: "D:\\race-data", rider_name: "Isaac", unit_system: "metric" },
      ui: { theme: "system", firmware_repo: "me/fork" },
    };

    // Act
    const prefs = parsePrefs(raw);

    // Assert
    expect(prefs.engine.data_dir).toBe("D:\\race-data");
    expect(prefs.engine.rider_name).toBe("Isaac");
    expect(prefs.engine.unit_system).toBe("metric");
    expect(prefs.ui.theme).toBe("system");
    expect(prefs.ui.firmware_repo).toBe("me/fork");
  });

  it("parsePrefs — an empty object — DEFAULT_PREFS exactly", () => {
    // Arrange
    const raw = {};

    // Act
    const prefs = parsePrefs(raw);

    // Assert
    expect(prefs).toEqual(DEFAULT_PREFS);
  });

  it('parsePrefs — unit_system "metric" — kept; "furlongs" — falls back to imperial, never throws', () => {
    // Arrange
    const metricRaw = { engine: { unit_system: "metric" } };
    const bogusRaw = { engine: { unit_system: "furlongs" } };

    // Act
    const metricPrefs = parsePrefs(metricRaw);
    const bogusPrefs = parsePrefs(bogusRaw);

    // Assert
    expect(metricPrefs.engine.unit_system).toBe("metric");
    expect(bogusPrefs.engine.unit_system).toBe("imperial");
  });

  it('parsePrefs — rider_name absent — ""', () => {
    // Arrange
    const raw = { engine: {} };

    // Act
    const prefs = parsePrefs(raw);

    // Assert
    expect(prefs.engine.rider_name).toBe("");
  });

  it("parsePrefs — data_dir absent — null", () => {
    // Arrange
    const raw = { engine: {} };

    // Act
    const prefs = parsePrefs(raw);

    // Assert
    expect(prefs.engine.data_dir).toBeNull();
  });

  it("parsePrefs — auto_download absent — off; stored true or false — kept", () => {
    // Arrange
    const absent = { ui: {} };
    const storedOn = { ui: { auto_download: true } };
    const storedOff = { ui: { auto_download: false } };

    // Act
    const values = [absent, storedOn, storedOff].map((raw) => parsePrefs(raw).ui.auto_download);

    // Assert
    expect(values).toEqual([false, true, false]);
  });

  it("parsePrefs — a key from a newer version — preserved through a save, not dropped", () => {
    // Arrange
    const raw = { engine: { rider_name: "Isaac", future_field: "kept" }, future_top_level: true };

    // Act
    const prefs = parsePrefs(raw);
    const serialized = JSON.stringify(prefs);
    const parsedBack = JSON.parse(serialized);

    // Assert
    expect(parsedBack.engine.future_field).toBe("kept");
    expect(parsedBack.future_top_level).toBe(true);
  });

  it("parsePrefs — null, a string, an array — DEFAULT_PREFS each time, never throws", () => {
    // Arrange
    const inputs: unknown[] = [null, "not an object", [1, 2, 3]];

    // Act
    const results = inputs.map((input) => parsePrefs(input));

    // Assert
    results.forEach((result) => expect(result).toEqual(DEFAULT_PREFS));
  });

  it("parsePrefs then a save — a full document — round-trips to the same parsed value", () => {
    // Arrange
    const raw = {
      engine: { data_dir: "D:\\race-data", rider_name: "Isaac", unit_system: "metric" },
      ui: { last_section: "data", section_list_width_px: 260 },
    };

    // Act
    const first = parsePrefs(raw);
    const roundTripped = parsePrefs(JSON.parse(JSON.stringify(first)));

    // Assert
    expect(roundTripped).toEqual(first);
  });

  it("parsePrefs — theme and output_register — round-trip through a save unchanged", () => {
    // Arrange
    const raw = {
      ui: { last_section: "theme", section_list_width_px: 220, theme: "system", output_register: "studio" },
    };

    // Act
    const prefs = parsePrefs(raw);
    const roundTripped = parsePrefs(JSON.parse(JSON.stringify(prefs)));

    // Assert
    expect(prefs.ui.theme).toBe("system");
    expect(prefs.ui.output_register).toBe("studio");
    expect(roundTripped.ui.theme).toBe("system");
    expect(roundTripped.ui.output_register).toBe("studio");
  });

  it("parsePrefs — an unknown theme or output_register value — falls back to the default, never throws", () => {
    // Arrange
    const raw = { ui: { theme: "sepia", output_register: "vellum" } };

    // Act
    const prefs = parsePrefs(raw);

    // Assert
    expect(prefs.ui.theme).toBe("dark");
    expect(prefs.ui.output_register).toBeNull();
  });

  it("parsePrefs — ui absent — theme defaults to dark, output_register defaults to null (no choice made)", () => {
    // Arrange
    const raw = {};

    // Act
    const prefs = parsePrefs(raw);

    // Assert
    expect(prefs.ui.theme).toBe("dark");
    expect(prefs.ui.output_register).toBeNull();
  });

  it("parsePrefs — paper_theme absent (an older app's document) — defaults to app", () => {
    // Arrange
    const raw = { ui: { theme: "dark" } };

    // Act
    const prefs = parsePrefs(raw);

    // Assert
    expect(prefs.ui.paper_theme).toBe("app");
  });

  it("parsePrefs — a stored paper_theme — kept as written", () => {
    // Arrange
    const raw = { ui: { paper_theme: "light" } };

    // Act
    const prefs = parsePrefs(raw);

    // Assert
    expect(prefs.ui.paper_theme).toBe("light");
  });

  it("parsePrefs — an unknown paper_theme value — falls back to app, never throws", () => {
    // Arrange
    const raw = { ui: { paper_theme: "sepia" } };

    // Act
    const prefs = parsePrefs(raw);

    // Assert
    expect(prefs.ui.paper_theme).toBe("app");
  });
});

describe("parsePrefs — auto_solve", () => {
  it("parsePrefs — auto_solve absent, valid, junk — never, kept, never", () => {
    expect(parsePrefs({}).ui.auto_solve).toBe("never");
    expect(parsePrefs({ ui: { auto_solve: "lap" } }).ui.auto_solve).toBe("lap");
    expect(parsePrefs({ ui: { auto_solve: "always" } }).ui.auto_solve).toBe("never");
  });
});

const ON_DISK: AppSettings = { data_dir: "D:\\rides", rider_name: "Sam", unit_system: "metric", agent_command: "claude" };

function memory(value: Prefs | null): SavedValue<Prefs | null> {
  return {
    read: () => value,
    write: (next) => {
      value = next;
      return true;
    },
  };
}

function fakeIo(saved: Prefs | null = null) {
  return {
    getSettings: vi.fn(() => Promise.resolve(ON_DISK)),
    setSettings: vi.fn((settings: AppSettings) => Promise.resolve(settings)),
    saved: memory(saved),
  };
}

describe("createPrefsStore", () => {
  it("createPrefsStore — settings.json and a stored document — engine from the file, ui from the document", async () => {
    const saved = parsePrefs({ engine: { rider_name: "stale" }, ui: { theme: "system" } });

    const prefs = await createPrefsStore(fakeIo(saved)).get();

    expect(prefs.engine).toEqual(ON_DISK);
    expect(prefs.ui.theme).toBe("system");
  });

  it("createPrefsStore — nothing stored — default ui", async () => {
    const prefs = await createPrefsStore(fakeIo()).get();

    expect(prefs.ui).toEqual(DEFAULT_PREFS.ui);
  });

  it("createPrefsStore — settings.json can't be read — the stored copy of the engine half, else the defaults", async () => {
    const getSettings = () => Promise.reject(new Error("unavailable"));
    const saved = parsePrefs({ engine: { rider_name: "stored" } });

    const withCopy = await createPrefsStore({ ...fakeIo(saved), getSettings }).get();
    const without = await createPrefsStore({ ...fakeIo(), getSettings }).get();

    expect(withCopy.engine.rider_name).toBe("stored");
    expect(without).toEqual(DEFAULT_PREFS);
  });

  it("setUi — two changes in a row — both kept, stored, and settings.json left alone", async () => {
    const io = fakeIo();
    const store = createPrefsStore(io);

    store.setUi({ theme: "system" });
    store.setUi({ auto_download: true });
    const prefs = await store.get();

    expect(prefs.ui).toEqual({ ...DEFAULT_PREFS.ui, theme: "system", auto_download: true });
    expect(io.saved.read()?.ui).toEqual(prefs.ui);
    expect(io.setSettings).not.toHaveBeenCalled();
  });

  it("setEngine — before settings.json has been read — waits, so the other settings survive", async () => {
    const io = fakeIo();

    const ok = await createPrefsStore(io).setEngine({ rider_name: "Alex" });

    expect(ok).toBe(true);
    expect(io.setSettings).toHaveBeenCalledWith({ ...ON_DISK, rider_name: "Alex" });
  });

  it("setEngine — the write fails — false, and the change still shows", async () => {
    const store = createPrefsStore({ ...fakeIo(), setSettings: () => Promise.reject(new Error("disk full")) });

    const ok = await store.setEngine({ rider_name: "Alex" });

    expect(ok).toBe(false);
    expect((await store.get()).engine.rider_name).toBe("Alex");
  });

  it("setUi and setEngine — a key from a newer version — still in the stored document", async () => {
    const io = fakeIo(parsePrefs({ future: 1, engine: { future_engine: 2 }, ui: { future_ui: 3 } }));
    const store = createPrefsStore(io);

    store.setUi({ theme: "system" });
    await store.setEngine({ rider_name: "Alex" });

    expect(io.saved.read()).toMatchObject({ future: 1, engine: { future_engine: 2, rider_name: "Alex" }, ui: { future_ui: 3 } });
  });

  it("subscribe — a change — told once, until unsubscribed", async () => {
    const store = createPrefsStore(fakeIo());
    await store.get();
    const listener = vi.fn();
    const stop = store.subscribe(listener);

    store.setUi({ theme: "system" });
    stop();
    store.setUi({ theme: "dark" });

    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("savedPrefs", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("savedPrefs — absent, unreadable or a document — null, null, parsed", () => {
    const read = (stored: string | null) => {
      vi.stubGlobal("window", { localStorage: { getItem: () => stored } });
      return savedPrefs.read();
    };

    expect(read(null)).toBeNull();
    expect(read("{not json")).toBeNull();
    expect(read('{"ui":{"theme":"system"}}')?.ui.theme).toBe("system");
  });
});
