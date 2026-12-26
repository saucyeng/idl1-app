/** Edits of a Map or Set held in React state: each returns the same object
 *  when nothing changed, so nothing re-renders. */

/** `map` with `key` set to `value`. */
export function withEntry<V>(map: ReadonlyMap<string, V>, key: string, value: V): ReadonlyMap<string, V> {
  return map.has(key) && map.get(key) === value ? map : new Map(map).set(key, value);
}

/** `map` without the keys `keep` turns down. */
export function keepEntries<V>(map: ReadonlyMap<string, V>, keep: (key: string) => boolean): ReadonlyMap<string, V> {
  const kept = [...map].filter(([key]) => keep(key));
  return kept.length === map.size ? map : new Map(kept);
}

/** `map` without `key`. */
export function withoutEntry<V>(map: ReadonlyMap<string, V>, key: string): ReadonlyMap<string, V> {
  return keepEntries(map, (k) => k !== key);
}

/** `set` with or without `value`. */
export function withMember(set: ReadonlySet<string>, value: string, member: boolean): ReadonlySet<string> {
  if (set.has(value) === member) return set;
  return new Set(member ? [...set, value] : [...set].filter((v) => v !== value));
}
