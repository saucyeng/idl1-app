import { describe, expect, it } from "vitest";

import { createCatalogRevisionStore } from "./catalogRevision";

describe("createCatalogRevisionStore", () => {
  it("store — new — revision is 0", () => {
    // Arrange
    const store = createCatalogRevisionStore();

    // Act
    const revision = store.get();

    // Assert
    expect(revision).toBe(0);
  });

  it("store — bumped twice — revision is 2 and each listener heard both", () => {
    // Arrange
    const store = createCatalogRevisionStore();
    const heard: number[] = [];
    store.subscribe(() => heard.push(store.get()));

    // Act
    store.bump();
    store.bump();

    // Assert
    expect(store.get()).toBe(2);
    expect(heard).toEqual([1, 2]);
  });

  it("store — unsubscribed — listener hears nothing more", () => {
    // Arrange
    const store = createCatalogRevisionStore();
    let calls = 0;
    const stop = store.subscribe(() => calls++);
    stop();

    // Act
    store.bump();

    // Assert
    expect(calls).toBe(0);
  });
});
