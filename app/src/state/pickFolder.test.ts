import { describe, expect, it, vi } from "vitest";

import { pickFolder } from "./pickFolder";

describe("pickFolder", () => {
  it("pickFolder — a non-empty starting folder — seeds defaultPath and asks for a single directory", async () => {
    const openDialog = vi.fn().mockResolvedValue("E:\\new-library");

    const chosen = await pickFolder("  D:\\race-data  ", openDialog);

    expect(chosen).toBe("E:\\new-library");
    expect(openDialog).toHaveBeenCalledWith({ defaultPath: "D:\\race-data", directory: true, multiple: false });
  });

  it("pickFolder — a blank starting folder — omits defaultPath", async () => {
    const openDialog = vi.fn().mockResolvedValue(null);

    await pickFolder("   ", openDialog);

    expect(openDialog).toHaveBeenCalledWith({ defaultPath: undefined, directory: true, multiple: false });
  });

  it("pickFolder — the user cancels — resolves null rather than rejecting", async () => {
    const openDialog = vi.fn().mockResolvedValue(null);

    const chosen = await pickFolder("", openDialog);

    expect(chosen).toBeNull();
  });
});
