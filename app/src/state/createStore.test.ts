import { describe, expect, it, vi } from "vitest";
import { createStore } from "./createStore";

describe("createStore", () => {
  it("set — a new value — is returned by get and told to subscribers once", () => {
    const store = createStore(1);
    const listener = vi.fn();
    store.subscribe(listener);

    store.set(2);

    expect(store.get()).toBe(2);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("set — a value `same` calls equal — keeps the old reference and tells nobody", () => {
    const first = { n: 1 };
    const store = createStore(first, (a, b) => a.n === b.n);
    const listener = vi.fn();
    store.subscribe(listener);

    store.set({ n: 1 });

    expect(store.get()).toBe(first);
    expect(listener).not.toHaveBeenCalled();
  });

  it("subscribe — a listener removes itself while being told — the others still hear", () => {
    const store = createStore(0);
    const other = vi.fn();
    const stop = store.subscribe(() => stop());
    store.subscribe(other);

    store.set(1);
    store.set(2);

    expect(other).toHaveBeenCalledTimes(2);
  });
});
