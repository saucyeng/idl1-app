/** `revealed` with the cell added, or removed if it was there. */
export function toggleCode(revealed: ReadonlySet<string>, cellId: string): ReadonlySet<string> {
  const next = new Set(revealed);
  if (next.has(cellId)) {
    next.delete(cellId);
  } else {
    next.add(cellId);
  }
  return next;
}
