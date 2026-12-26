import { useEffect, useRef, useState } from "react";

import { ELAPSED_VISIBLE_AFTER_MS } from "../model/cellStateLine";

/**
 * How long the current spell of `active` has lasted, in milliseconds, or `null` when it is not active — shown beside a
 * cell's state line once a wait passes {@link ELAPSED_VISIBLE_AFTER_MS}.
 *
 * **Nothing ticks until there is something to say.** One `setTimeout` is armed when `active` becomes true, for the two
 * seconds before the number is first shown; only then does a one-second interval start. A cell that settles inside two
 * seconds therefore causes no re-render. No `requestAnimationFrame` loop.
 *
 * @param active Whether the thing being timed is happening right now. Every transition to `true` restarts the clock.
 */
export function useElapsedWhile(active: boolean): number | null {
  const startedAt = useRef<number | null>(null);
  const [, force] = useState(0);

  if (active && startedAt.current === null) startedAt.current = Date.now();
  if (!active && startedAt.current !== null) startedAt.current = null;

  useEffect(() => {
    if (!active) return;

    let interval: ReturnType<typeof setInterval> | undefined;
    const started = startedAt.current ?? Date.now();
    const untilVisible = Math.max(ELAPSED_VISIBLE_AFTER_MS - (Date.now() - started), 0);

    const timeout = setTimeout(() => {
      force((n) => n + 1);
      interval = setInterval(() => force((n) => n + 1), 1000);
    }, untilVisible);

    return () => {
      clearTimeout(timeout);
      if (interval !== undefined) clearInterval(interval);
    };
  }, [active]);

  return startedAt.current === null ? null : Date.now() - startedAt.current;
}
