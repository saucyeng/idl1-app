import { describe, expect, it } from "vitest";

import { keepEntries, withEntry, withMember, withoutEntry } from "./mapState";

describe("withEntry", () => {
  it("withEntry — a new key — is added without changing the original", () => {
    // Arrange
    const before = new Map([["a", 1]]);

    // Act
    const after = withEntry(before, "b", 2);

    // Assert
    expect([...after]).toEqual([["a", 1], ["b", 2]]);
    expect(before.has("b")).toBe(false);
  });

  it("withEntry — the value it already has — returns the same map", () => {
    // Arrange
    const before = new Map([["a", 1]]);

    // Act / Assert
    expect(withEntry(before, "a", 1)).toBe(before);
  });
});

describe("withoutEntry", () => {
  it("withoutEntry — a known key — is dropped, leaving the others", () => {
    // Act / Assert
    expect([...withoutEntry(new Map([["a", 1], ["b", 2]]), "a")]).toEqual([["b", 2]]);
  });

  it("withoutEntry — an unknown key — returns the same map", () => {
    // Arrange
    const before = new Map([["a", 1]]);

    // Act / Assert
    expect(withoutEntry(before, "b")).toBe(before);
  });
});

describe("keepEntries", () => {
  it("keepEntries — some keys turned down — keeps the rest", () => {
    // Act / Assert
    expect([...keepEntries(new Map([["a", 1], ["b", 2]]), (key) => key === "b")]).toEqual([["b", 2]]);
  });

  it("keepEntries — every key kept — returns the same map", () => {
    // Arrange
    const before = new Map([["a", 1]]);

    // Act / Assert
    expect(keepEntries(before, () => true)).toBe(before);
  });
});

describe("withMember", () => {
  it("withMember — added then removed — follows, and is the same set when nothing changes", () => {
    // Arrange
    const empty: ReadonlySet<string> = new Set();

    // Act
    const one = withMember(empty, "a", true);

    // Assert
    expect([...one]).toEqual(["a"]);
    expect(withMember(one, "a", true)).toBe(one);
    expect([...withMember(one, "a", false)]).toEqual([]);
  });
});
