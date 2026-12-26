import { describe, expect, it } from "vitest";
import { errorDescriber, toIpcError } from "./ipcError";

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

describe("errorDescriber", () => {
  const describeError = errorDescriber(
    { not_found: "Gone.", config: ({ message }) => `Rejected: ${message}` },
    ({ message }) => `Try again. (${message})`,
  );

  it("errorDescriber — a kind with a sentence — that sentence", () => {
    expect(describeError({ kind: "not_found", message: "x" })).toBe("Gone.");
  });

  it("errorDescriber — a kind with a function — built from the error", () => {
    expect(describeError({ kind: "config", message: "bad version" })).toBe("Rejected: bad version");
  });

  it("errorDescriber — an unknown kind or a thrown Error — the fallback, with the error's message", () => {
    expect(describeError({ kind: "new_kind", message: "why" })).toBe("Try again. (why)");
    expect(describeError(new Error("boom"))).toBe("Try again. (boom)");
  });
});
