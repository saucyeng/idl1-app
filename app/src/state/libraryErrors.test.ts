import { describe, expect, it } from "vitest";

import { describeLibraryError } from "./libraryErrors";

describe("describeLibraryError", () => {
  it("describeLibraryError — kind not_found — says the item was not found", () => {
    expect(describeLibraryError({ kind: "not_found", message: "session s1 not found" })).toBe("That item was not found.");
  });

  it("describeLibraryError — kind io — suggests rebuilding the catalog", () => {
    expect(describeLibraryError({ kind: "io", message: "read failed" })).toBe("A file could not be read. Try rebuilding the catalog.");
  });

  it("describeLibraryError — a kind without a text — the generic sentence", () => {
    expect(describeLibraryError({ kind: "some_future_kind", message: "whatever" })).toBe("Something went wrong.");
  });

  it("describeLibraryError — a plain Error — the generic sentence, not the internal one", () => {
    expect(describeLibraryError(new Error("boom"))).toBe("Something went wrong.");
  });

  it("describeLibraryError — invalid_argument with a field — names the field", () => {
    const error = { kind: "invalid_argument", message: "name must not be empty", detail: { field: "name" } };

    expect(describeLibraryError(error)).toBe('That request was invalid: check "name".');
  });

  it("describeLibraryError — invalid_argument without a usable field — doesn't name one", () => {
    expect(describeLibraryError({ kind: "invalid_argument", message: "bad" })).toBe("That request was invalid.");
    expect(describeLibraryError({ kind: "invalid_argument", message: "bad", detail: { field: 42 } })).toBe("That request was invalid.");
  });
});
