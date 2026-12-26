import { useSyncExternalStore } from "react";

/** One value shared by components that are far apart in the tree. */
export interface Store<T> {
  /** The current value; the same reference until it changes. */
  get: () => T;
  /** Replaces the value and tells every subscriber, unless `same` holds. */
  set: (next: T) => void;
  /** Calls `listener` after each change; returns its unsubscribe. */
  subscribe: (listener: () => void) => () => void;
  /** React hook: the current value, re-rendering the caller on a change. */
  use: () => T;
}

/** Builds a {@link Store}. A `set` for which `same(current, next)` holds
 *  notifies nobody; the default is identity. */
export function createStore<T>(initial: T, same: (a: T, b: T) => boolean = Object.is): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  const get = () => value;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    get,
    set: (next) => {
      if (same(value, next)) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe,
    use: () => useSyncExternalStore(subscribe, get, get),
  };
}
