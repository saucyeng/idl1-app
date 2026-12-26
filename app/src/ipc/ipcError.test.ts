import { describe, expect, it } from "vitest";
import { toIpcError } from "./ipcError";

describe("toIpcError", () => {
  it("a backend error — keeps its kind, message and detail", () => {
    const thrown = { kind: "wifi", message: "no answer", detail: { hint: "join_ap" } };

    expect(toIpcError(thrown)).toEqual(thrown);
  });

  it("an Error or a bare string — becomes kind internal with its text", () => {
    expect(toIpcError(new Error("boom"))).toEqual({ kind: "internal", message: "boom" });
    expect(toIpcError("boom")).toEqual({ kind: "internal", message: "boom" });
  });
});
