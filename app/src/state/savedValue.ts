import { createStore, type Store } from "./createStore";

/** One value this device remembers between launches, in the webview's own
 *  storage. For what belongs to a person at a screen (a column's width, the
 *  last workbook); anything the library or another device needs goes in
 *  `settings.json` instead. */
export interface SavedValue<T> {
  /** The stored value, or the fallback when there is none, it doesn't parse,
   *  or the webview refuses storage. Never throws. */
  read: () => T;
  /** Stores `value`. Returns false when the webview refused. Never throws. */
  write: (value: T) => boolean;
}

/** Declares a {@link SavedValue} under `key` (`idl1.<area>.<thing>.v<n>`).
 *  `parse` turns whatever JSON was stored into a usable value, or `undefined`
 *  to fall back; it sees hand-edited and older documents. Text that isn't JSON
 *  reaches it as that text; the stored text itself is its second argument. */
export function savedValue<T>(key: string, fallback: T, parse: (raw: unknown, stored: string) => T | undefined): SavedValue<T> {
  return {
    read: () => {
      try {
        const text = window.localStorage.getItem(key);
        return text === null ? fallback : (parse(fromJson(text), text) ?? fallback);
      } catch {
        return fallback;
      }
    },
    write: (value) => {
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** A {@link Store} that starts at what `saved` holds and saves every change.
 *  A webview that refuses storage still shares the value until it closes. */
export function savedStore<T>(saved: SavedValue<T>): Store<T> {
  const store = createStore(saved.read());
  return {
    ...store,
    set: (next) => {
      saved.write(next);
      store.set(next);
    },
  };
}

function fromJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** `raw` as a plain JSON object, or `undefined` for anything else. */
export function asRecord(raw: unknown): Record<string, unknown> | undefined {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;
}

/** For a text setting that older builds stored without quotes, where `12` or
 *  `true` would parse as something else. */
export function asText(raw: unknown, stored: string): string {
  return typeof raw === "string" ? raw : stored;
}

/** `raw` if it is a boolean; for a {@link savedValue} switch. */
export function asBoolean(raw: unknown): boolean | undefined {
  return typeof raw === "boolean" ? raw : undefined;
}
