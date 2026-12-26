/**
 * Coalesces a burst of {@link RerenderCoalescer.notify} calls into one `onFire()` call, `delayMs` ms after the last of
 * them. Each `channel(...)`/`spectrum(...)` publish on a page resolves its own IPC round trip and lands in its own
 * task, so a `queueMicrotask` would not merge them: a page load would re-render once per channel, each time warning
 * about names still unbound.
 *
 * A thin wrapper over `model/settle.ts`'s `makeSettle`, split out because `SandboxHost` owns a live `<iframe>` and is
 * not unit-tested.
 */
import { makeSettle, type SettleTimer } from "../model/settle";

export interface RerenderCoalescer {
  /** Records that a re-render is needed and (re)starts the `delayMs` quiet-period timer. */
  notify(): void;
  /** Cancels a pending fire without running `onFire` — call on teardown. */
  cancel(): void;
}

/**
 * Builds a coalescer: `onFire()` runs once, `delayMs` ms after the last
 * `notify()` call in a burst — never once per `notify()`.
 *
 * @param timer Injected `setTimeout`/`clearTimeout`-shaped scheduler
 *   (`model/settle.ts`'s `SettleTimer`), for a test's fully controllable
 *   fake; defaults to the real global timer.
 */
export function makeRerenderCoalescer(delayMs: number, onFire: () => void, timer?: SettleTimer): RerenderCoalescer {
  const settle = timer === undefined ? makeSettle<undefined>(delayMs, onFire) : makeSettle<undefined>(delayMs, onFire, timer);
  return {
    notify: () => settle.notify(undefined),
    cancel: () => settle.cancel(),
  };
}
