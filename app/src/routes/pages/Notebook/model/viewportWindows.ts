import type { LapDetail, SessionDetail } from "../../../../ipc/catalog";
import type { Span, Window as WireWindow } from "../../../../ipc/workbook";
import { windowKey, type SelectionWindow } from "../../../../state/selection";

/** Session µs, half-open, always finite. A window whose length isn't known yet has no span: an
 *  infinite end would silently put every sample at the left edge. */
export interface AbsoluteSpan {
  startUs: number;
  endUs: number;
}

/** The part of `window` as far into it as `viewport` is into the primary window, so that windows
 *  lie on top of each other by elapsed time. Cut off at the window's own end; null when nothing is
 *  left. */
export function mapViewportToWindow(viewport: AbsoluteSpan, primaryStartUs: number, window: AbsoluteSpan): AbsoluteSpan | null {
  const aUs = viewport.startUs - primaryStartUs;
  const bUs = viewport.endUs - primaryStartUs;
  // A whole-ride range over a lap shows the lap, not the ride before it.
  const startUs = Math.max(window.startUs + aUs, window.startUs);
  const endUs = Math.min(window.startUs + bUs, window.endUs);
  if (!(startUs < endUs)) return null;
  return { startUs, endUs };
}

/** Where a window's span lies in its session, or null when that isn't known: the session's length
 *  hasn't loaded, or it has no such lap.
 *  @param recordedSpanUs the session's length, µs */
export function resolveWindowSpan(span: Span, detail: SessionDetail, recordedSpanUs: number | null): AbsoluteSpan | null {
  switch (span.kind) {
    case "session":
      if (recordedSpanUs === null) return null;
      return { startUs: 0, endUs: recordedSpanUs };
    case "range":
      return { startUs: span.t0_us, endUs: span.t1_us };
    case "lap": {
      const lap: LapDetail | undefined = detail.laps.find((l) => l.lap_number === span.lap_number);
      if (lap === undefined) return null;
      return { startUs: lap.start_time_secs * 1_000_000, endUs: lap.end_time_secs * 1_000_000 };
    }
  }
}

/** The shared cursor, µs since the primary window's start, as an instant in `window`; null when it
 *  falls outside. */
export function cursorTimeInWindow(offsetUs: number, window: AbsoluteSpan): number | null {
  const tUs = window.startUs + offsetUs;
  if (tUs < window.startUs || tUs >= window.endUs) return null;
  return tUs;
}

/** The window as the engine takes it. */
export function toWireWindow(w: SelectionWindow): WireWindow {
  const span: Span =
    w.span.kind === "session"
      ? { kind: "session" }
      : w.span.kind === "lap"
        ? { kind: "lap", lap_number: w.span.lapNumber }
        : // Whole µs: outwards, so a fractional range still covers what it named.
          { kind: "range", t0_us: Math.floor(w.span.t0Us), t1_us: Math.ceil(w.span.t1Us) };
  return { session_id: w.sessionId, span, colour: w.colour };
}

/** {@link resolveWindowSpan} for a selected window, null until its session has loaded. */
export function windowSpanFor(
  w: SelectionWindow,
  detailsByWindow: ReadonlyMap<string, SessionDetail | null>,
  spanUsByWindow: ReadonlyMap<string, number | null>
): AbsoluteSpan | null {
  const key = windowKey(w);
  const detail = detailsByWindow.get(key) ?? null;
  return detail !== null ? resolveWindowSpan(toWireWindow(w).span, detail, spanUsByWindow.get(key) ?? null) : null;
}
