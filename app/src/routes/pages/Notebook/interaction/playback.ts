/** Playback's clock: moves the shared cursor at a chosen speed and stops at the end of the window
 *  that plays. */
import type { AbsoluteSpan } from "../model/viewportWindows";

export interface PlaybackState {
  /** Session µs. */
  tUs: bigint;
  playing: boolean;
  /** A multiple of real time. */
  speed: number;
}

/** Moves the cursor on by `elapsedMs`, stopping at the end of `spanUs` (session µs) however long
 *  the frame took. The same object when paused, so nothing renders. */
export function tick(state: PlaybackState, elapsedMs: number, spanUs: [bigint, bigint]): PlaybackState {
  if (!state.playing) {
    return state;
  }

  const [startUs, endUs] = spanUs;
  const deltaUs = BigInt(Math.round(elapsedMs * state.speed * 1000));
  let nextTUs = state.tUs + deltaUs;

  if (nextTUs >= endUs) {
    return { tUs: endUs, playing: false, speed: state.speed };
  }
  if (nextTUs < startUs) {
    nextTUs = startUs;
  }

  return { tUs: nextTUs, playing: true, speed: state.speed };
}

/** `elapsed` is the time since the last frame; `media` is where the video is, which already runs at
 *  the chosen speed. */
export type ClockReading = { kind: "elapsed"; elapsedMs: number } | { kind: "media"; sessionUs: bigint };

/** Moves the cursor by either clock, within `spanUs` (session µs). */
export function advance(state: PlaybackState, reading: ClockReading, spanUs: [bigint, bigint]): PlaybackState {
  if (reading.kind === "elapsed") return tick(state, reading.elapsedMs, spanUs);
  if (!state.playing) return state;

  const [startUs, endUs] = spanUs;
  if (reading.sessionUs >= endUs) return { tUs: endUs, playing: false, speed: state.speed };
  const tUs = reading.sessionUs < startUs ? startUs : reading.sessionUs;
  return { tUs, playing: true, speed: state.speed };
}

/** At the end of the span, the next {@link tick} stops it again. */
export function togglePlay(state: PlaybackState): PlaybackState {
  return { ...state, playing: !state.playing };
}

/** The controls are drawn in the top bar, which stays when the page is hidden, so they must hide
 *  themselves. */
export function shouldRenderPlaybackTransport(routeVisible: boolean, cursorTUs: bigint | null): boolean {
  return routeVisible && cursorTUs !== null;
}

/** `mm:ss.mmm`. */
export function formatPlaybackTime(tUs: bigint): string {
  const totalMs = tUs / 1000n;
  const ms = totalMs % 1000n;
  const totalSeconds = totalMs / 1000n;
  const seconds = totalSeconds % 60n;
  const minutes = totalSeconds / 60n;
  const pad = (n: bigint, width: number) => n.toString().padStart(width, "0");
  return `${pad(minutes, 2)}:${pad(seconds, 2)}.${pad(ms, 3)}`;
}

export interface PlaybackSpeed {
  value: number;
  label: string;
}

export const PLAYBACK_SPEEDS: readonly PlaybackSpeed[] = [
  { value: 0.25, label: "0.25×" },
  { value: 0.5, label: "0.5×" },
  { value: 1, label: "1×" },
  { value: 2, label: "2×" },
  { value: 4, label: "4×" },
];

export function setSpeed(state: PlaybackState, speed: number): PlaybackState {
  return { ...state, speed };
}

/** What playback runs over: the window, not the whole session. Null until its place is known. */
export function playableSpanUs(window: AbsoluteSpan | null): [bigint, bigint] | null {
  if (window === null) return null;
  return [BigInt(Math.round(window.startUs)), BigInt(Math.round(window.endUs))];
}
