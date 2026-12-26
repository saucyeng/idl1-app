/** The hovered instant, shared by every chart. It bypasses React: the pointer can move 120 times a
 *  second, and each move would render every chart. Subscribers move their own line. A pinned cursor
 *  is React state too, because the readout and playback depend on it. */

/**
 * The worksheet's shared cursor, at a point in time. `tUs` is an **elapsed
 * µs offset since the primary window's own start** (ruling R131 Q2, plan
 * Task 6 — *not* session-relative µs as this field was documented before
 * that task; `model/viewportWindows.ts`'s `cursorTimeInWindow` is the
 * function that turns this offset back into an absolute instant *within* a
 * given window, the primary window included). Carrying an offset rather
 * than an absolute instant is what lets the same cursor value be re-applied
 * against any other selected window's own start, the same re-basing
 * `mapViewportToWindow` already does for a whole viewport span — a cursor
 * pinned in one window's chart reads every other window's chart at the same
 * *elapsed* instant, not the same wall-clock one. `number`, not `bigint`:
 * this bus runs at pointer rate, and `bigint` allocates per arithmetic
 * operation. `bigint` stays at the pinned/playback boundary where it
 * already lives today (`PlaybackState.tUs`); the one documented
 * `number`↔`bigint` conversion happens at the call site that seeds a pin
 * from a pointer event, mirroring `ChartCell.tsx`'s existing
 * `Number(cursorTUs)`.
 *
 * `tUs === null` means no cursor is shown (nothing hovered, nothing
 * pinned) — never a sentinel number standing in for "absent".
 */
export interface CursorState {
  /** Session-relative microseconds, or `null` when nothing is hovered/pinned. */
  tUs: number | null;
  /** `true` once a click (or the future keyboard equivalent) has pinned the cursor at `tUs`. */
  pinned: boolean;
}

/** Called with the bus's new state on every `publish`/`pin`/`unpin`. */
export type CursorSubscriber = (state: CursorState) => void;

/** Unsubscribes the listener passed to {@link CursorBus.subscribe}. */
export type Unsubscribe = () => void;

/** The worksheet-shared cursor holder — see this module's top doc comment. */
export interface CursorBus {
  /** The bus's current state, for a subscriber that mounts after the last publish/pin/unpin (e.g. a chart added mid-session). */
  getState(): CursorState;
  /**
   * Moves the (unpinned) cursor to `tUs`, or hides it (`null`) — a hover
   * move or a pointer leaving every chart. Does **not** change `pinned`.
   * The decision of *whether* to call this while pinned belongs to
   * `interaction/cursorFollowPolicy.ts` (Task 2), not to the bus — the bus
   * is a plain holder, not a gesture-verb policy.
   */
  publish(tUs: number | null): void;
  /** Pins the cursor at `tUs` (a click) — sets `pinned: true`. */
  pin(tUs: number): void;
  /** Unpins the cursor (a click on an already-pinned cursor, or Esc) — clears `tUs` and sets `pinned: false`, matching today's `onClearCursor`. */
  unpin(): void;
  /** Registers `fn` to be called on every state change; returns a function that removes it. Safe to call from inside a subscriber (removal takes effect on the next notify). */
  subscribe(fn: CursorSubscriber): Unsubscribe;
}

/** Creates one worksheet's cursor bus, starting with no cursor shown. */
export function createCursorBus(): CursorBus {
  let state: CursorState = { tUs: null, pinned: false };
  let subscribers: CursorSubscriber[] = [];

  function notify(): void {
    for (const fn of subscribers) fn(state);
  }

  return {
    getState: () => state,
    publish(tUs) {
      state = { tUs, pinned: state.pinned };
      notify();
    },
    pin(tUs) {
      state = { tUs, pinned: true };
      notify();
    },
    unpin() {
      state = { tUs: null, pinned: false };
      notify();
    },
    subscribe(fn) {
      subscribers = [...subscribers, fn];
      return () => {
        subscribers = subscribers.filter((s) => s !== fn);
      };
    },
  };
}
