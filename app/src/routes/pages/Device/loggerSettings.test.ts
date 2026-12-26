import { beforeEach, describe, expect, it, vi } from "vitest";

import { pullConfig } from "../../../ipc/device";
import { defaultConfig } from "./config/defaults";
import { serializeConfig } from "./config/model";
import { editSettings, loggerSettings, readSettings, settingsSent } from "./loggerSettings";

vi.mock("../../../ipc/device", () => ({ pullConfig: vi.fn() }));
const pull = vi.mocked(pullConfig);

const config = defaultConfig("logger");
const other = { ...config, device_id: "other" };

beforeEach(() => {
  loggerSettings.set({ deviceId: null, base: null, draft: null, read: "idle" });
});

describe("readSettings", () => {
  it("readSettings — another logger shown before the first answers — the late answer is ignored", async () => {
    // Arrange
    let answer: (json: string) => void = () => {};
    pull.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    pull.mockResolvedValueOnce(serializeConfig(other));

    // Act
    const first = readSettings("A");
    await readSettings("B");
    answer(serializeConfig(config));
    await first;

    // Assert
    expect(loggerSettings.get()).toMatchObject({ deviceId: "B", read: "idle", draft: { device_id: "other" } });
  });

  it("readSettings — no config file — starting settings to send; any other failure — failed, edits kept", async () => {
    // Arrange
    pull.mockRejectedValueOnce({ kind: "config", message: "no file" });
    pull.mockRejectedValueOnce({ kind: "ble", message: "no answer" });

    // Act
    const answered = await readSettings("A");
    const fresh = loggerSettings.get();
    const unanswered = await readSettings("A");

    // Assert
    expect(answered).toBe(true);
    expect(fresh.base).toBeNull();
    expect(fresh.draft).not.toBeNull();
    expect(unanswered).toBe(false);
    expect(loggerSettings.get()).toEqual({ ...fresh, read: "failed" });
  });

  it("settingsSent — while the logger restarts — shows what was sent, then what it reads back", async () => {
    // Arrange
    pull.mockResolvedValueOnce(serializeConfig(config));
    await readSettings("A");
    editSettings(other);
    pull.mockResolvedValueOnce(serializeConfig(other));

    // Act
    const back = settingsSent(other);
    const restarting = loggerSettings.get();
    await back;

    // Assert
    expect(restarting).toMatchObject({ base: other, draft: other, read: "reading" });
    expect(loggerSettings.get().read).toBe("idle");
  });
});
