import { createStore } from "../state/createStore";

/** The library folder this process resolved; `null` until `DataRootGate` has
 *  it, or when that failed. */
export const libraryRoot = createStore<string | null>(null);
