import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";

import type { CursorReadout } from "../../../../ipc/cursor";
import type { DecodedTile } from "../../../../ipc/tiles";
import type { SeamsResult } from "../../../../ipc/seams";
import { cursorRequestFor, type ReadoutPanelState } from "../model/cursor";
import { CURSOR_SETTLE_MS, makeCursorReadoutDriver, type CursorReadoutDriverDeps } from "../model/cursorReadoutDriver";
import { cursorCardRows, type CursorCardRow } from "../model/cursorCard";
import type { CombinedChannelPayload } from "../model/timeCharts";
import { gapBandsPx, gapSpansFromTiles } from "../model/gapSpans";
import { seamBandsPx, seamSpansFromResult, type SeamSpan } from "../model/seamSpans";
import { hoverAt, type HoverGeometry } from "../model/hover";
import { isStaleSettleResult, makeSettle } from "../model/settle";
import { planTiles } from "../model/tiers";
import { ensureTiles, type TileCache, type TileCacheKey } from "../model/tileCache";
import { rawUnitToLabel } from "../model/unitLabel";
import { clampTo, commitViewport, isPlaybackLag, panBy, transformFor, zoomAt, type Viewport } from "../model/viewport";
import { cursorTimeInWindow, type AbsoluteSpan } from "../model/viewportWindows";
import ChartContextMenu from "../interaction/ChartContextMenu";
import type { ChartAction } from "../interaction/chartActions";
import type { CursorBus } from "../interaction/cursorBus";
import { cursorFollowPolicy } from "../interaction/cursorFollowPolicy";
import { pixelXForTUs } from "../interaction/cursorFollow";
import { advanceForMode, type PlaybackMode } from "../interaction/playbackMode";
import { classifyWheelEvent, dragActionFor, wheelActionFor } from "../interaction/gestureVerbs";
import type { GestureAction, InputMapPreset } from "../interaction/inputMap";
import { actionForKey } from "../interaction/keymap";
import { findPeakTUs } from "../interaction/peak";
import { zoomToRect } from "../interaction/rectZoom";
import CursorCard from "./CursorCard";
import CursorReadoutPanel from "./CursorReadout";

/** How much one zoom key press scales the visible span, about the chart's centre. */
const KEYBOARD_ZOOM_FACTOR = 1.2;

/** How far one pan key press moves, as a fraction of the plotted width. */
const KEYBOARD_PAN_FRACTION = 0.1;

/** CSS px. A drag-rectangle narrower than this is a slip, and is discarded. */
const MIN_SELECTION_PX = 4;

/** CSS px. A press that moves no further than this before its release is a click, not a drag. */
const CLICK_MAX_MOVEMENT_PX = 3;

interface HoverReading {
  /** CSS px within the cell. */
  pixelX: number;
  /** Session µs of the hovered column. */
  tUs: bigint;
  min: number;
  max: number;
  mean: number;
}

/** A gesture only moves the picture already drawn; new data is fetched this many ms after it stops. */
const SETTLE_DELAY_MS = 150;

/** How often, ms, playback redraws a chart it is panning. Playback moves the window every frame, so
 *  waiting for it to stop would run the picture off the drawn window. */
export const PLAYBACK_SETTLE_MS = 200;

/** CSS px: wide enough to hit without hiding much of the trace. */
const CURSOR_HANDLE_WIDTH_PX = 15;
/** CSS px. */
const CURSOR_HANDLE_HEIGHT_PX = 12;

/** What moved a chart's window: a person, or playback. */
export type SettleOrigin = "gesture" | "playback";

/** Zoom is e^(-deltaY * this): one mouse notch, a deltaY of 100, is about 10 %. */
const WHEEL_ZOOM_SENSITIVITY = 0.001;

export interface ChartCellProps {
  cellId: string;
  /** The tiles drawn, in ascending time order. */
  tiles: DecodedTile[];
  /** CSS px; also how many columns each tile is fetched with. Measured by {@link
   *  onMeasuredWidthPx}: the frame itself always fills its column. */
  width: number;
  /** The frame's measured width, whenever its layout changes. */
  onMeasuredWidthPx?: (cellId: string, widthPx: number) => void;
  /** CSS px, until the sandbox has drawn the cell. */
  height: number;
  /** CSS px, as the sandbox last drew it; null before it has. */
  heightPx: number | null;
  /** The time window `tiles` was fetched for, session µs. */
  viewport: Viewport;
  /** The whole session's length, µs. */
  sessionSpanUs: number;
  /** Where the primary window lies in its session. The shared cursor is an offset from its start. */
  primaryWindowSpan: AbsoluteSpan | null;
  sessionId: string;
  channelId: string;
  /** Hz. */
  sampleRateHz: number;
  /** Plans an event channel's tiles, which have no rate. */
  sampleCount: number;
  /** Shared by every chart, so none fetches what another has. */
  cache: TileCache;
  fetchTile: (tier: number, tileIndex: number, columnCount: number) => Promise<DecodedTile>;
  /** Where the logger's sample bursts were joined. */
  fetchSeams: (sessionId: string, channel: string) => Promise<SeamsResult>;
  /** A gesture or playback has new tiles for its window. `tiles` always covers `viewport` without a
   *  hole. */
  onViewportSettled: (viewport: Viewport, tier: number, tiles: DecodedTile[], origin: SettleOrigin) => void;
  /** The recorded samples nearest `tUs`. Called only once the pointer or cursor has stopped. */
  fetchCursorReadout: (sessionId: string, channels: string[], tUs: number) => Promise<CursorReadout>;
  /** As recorded; undefined or "" when there is none. */
  channelUnit?: string;
  /** How many windows are selected: with more than one, the value card names each. */
  windowCount?: number;
  /** The data drawn for every window, which the value card reads as the pointer moves. */
  combinedChannelData?: CombinedChannelPayload;
  /** The selected windows' `wireWindowKey`s. The value card leaves out any other window still in
   *  `combinedChannelData`. */
  selectedWindowKeys?: ReadonlySet<string>;
  /** Moves the sandbox's picture of this cell, once per gesture frame. */
  sendTransform: (cellId: string, translateXPx: number, scaleX: number) => void;
  /** Says where the cell is on screen, so that the sandbox draws its picture there. */
  sendLayout: (cellId: string, rect: { top: number; left: number; width: number }) => void;
  /** The cursor every chart shares, session µs, or null. */
  cursorTUs: bigint | null;
  /** Whether playback is moving {@link cursorTUs}, which then pans the chart. Otherwise a new
   *  cursor only moves the line. */
  playing: boolean;
  /** Whether playback scrolls the chart under a fixed cursor, or turns the page when the cursor
   *  reaches the edge. */
  playbackMode: PlaybackMode;
  /** A click or menu action placed the cursor, session µs. */
  onSetCursor: (tUs: number) => void;
  onClearCursor: () => void;
  /** True when a drag of the cursor's handle starts, false when it ends. The video follows a drag
   *  with quick seeks, then seeks exactly. */
  onScrubbingChange: (scrubbing: boolean) => void;
  /** Carries the hovered instant between charts as the pointer moves, without a React render. */
  cursorBus: CursorBus;
  /** Which gesture does what. */
  inputMapPreset: InputMapPreset;
  onToggleCode: () => void;
}

/** One time chart's frame: gestures, the cursor and hover, over a picture the sandbox draws. All
 *  cells share one sandbox iframe, which lies beneath the page and ignores the pointer; the frame
 *  is transparent, tells the sandbox where to draw, and passes on each gesture frame's transform.
 *  A gesture never fetches or waits: it moves the picture that is there, and once it stops the
 *  settle fetches tiles and reports them up. Hover reads the tiles in memory. */
export default function ChartCell({
  cellId,
  tiles,
  width,
  height,
  heightPx,
  viewport,
  sessionSpanUs,
  primaryWindowSpan,
  sessionId,
  channelId,
  sampleRateHz,
  sampleCount,
  cache,
  fetchTile,
  fetchSeams,
  onViewportSettled,
  fetchCursorReadout,
  channelUnit,
  windowCount,
  combinedChannelData,
  selectedWindowKeys,
  sendTransform,
  sendLayout,
  onMeasuredWidthPx,
  cursorTUs,
  playing,
  playbackMode,
  onSetCursor,
  onClearCursor,
  onScrubbingChange,
  cursorBus,
  inputMapPreset,
  onToggleCode,
}: ChartCellProps) {
  const [hover, setHover] = useState<HoverReading | null>(null);
  /** The value card's rows. Empty when every window ends before the hovered instant, though `hover`
   *  may still be set. */
  const [card, setCard] = useState<{ pixelX: number; rows: CursorCardRow[] } | null>(null);
  const [liveViewport, setLiveViewport] = useState<Viewport>(viewport);
  /** Scans every column, so it must follow `tiles`, which change once a settle, and not the
   *  viewport, which changes every frame. */
  const gapSpans = useMemo(() => gapSpansFromTiles(tiles), [tiles]);
  /** Placed against the live viewport, so that they stay under the picture during a gesture. */
  const gapBands = useMemo(() => gapBandsPx(gapSpans, liveViewport), [gapSpans, liveViewport]);
  /** Null while they load. They belong to the channel, not the viewport, so a gesture never
   *  refetches them. */
  const [seamSpans, setSeamSpans] = useState<SeamSpan[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    setSeamSpans(null);
    fetchSeams(sessionId, channelId)
      .then((result) => {
        if (!cancelled) setSeamSpans(seamSpansFromResult(result));
      })
      .catch(() => {
        // Without seams the chart only lacks their hatching.
        if (!cancelled) setSeamSpans([]);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchSeams, sessionId, channelId]);
  const seamBands = useMemo(() => seamBandsPx(seamSpans ?? [], liveViewport), [seamSpans, liveViewport]);
  const [readoutState, setReadoutState] = useState<ReadoutPanelState>(null);
  // The rectangle being dragged for a zoom, in this cell's px. Kept after the drag for "Zoom to
  // selection".
  const [selectionRectPx, setSelectionRectPx] = useState<{ x0: number; x1: number } | null>(null);
  // The drag in progress, whatever it does.
  const dragStateRef = useRef<{ pointerId: number; action: GestureAction; startClientX: number; lastClientX: number; x0: number } | null>(null);
  // The cursor last applied, session µs: playback pans by the difference.
  const lastCursorTUsAppliedRef = useRef<number | null>(null);
  const liveViewportRef = useRef(liveViewport);
  liveViewportRef.current = liveViewport;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  // What moved the window since the last settle. A gesture during playback outranks it.
  const settleOriginRef = useRef<SettleOrigin | null>(null);
  // The pointer dragging the cursor's handle, or null.
  const scrubPointerIdRef = useRef<number | null>(null);
  // The line that follows the pointer in every chart. The bus moves it directly, because a render
  // per pointer move is too slow.
  const hoverLineRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    return cursorBus.subscribe((state) => {
      const el = hoverLineRef.current;
      if (el === null) return;
      if (state.pinned || state.tUs === null) {
        el.hidden = true;
        return;
      }
      // The bus carries an offset from the primary window's start. No position means that the
      // offset is past the window's end.
      const tUs = primaryWindowSpan === null ? null : cursorTimeInWindow(state.tUs, primaryWindowSpan);
      const px = tUs === null ? null : pixelXForTUs(liveViewportRef.current, tUs);
      if (px === null) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.style.transform = `translateX(${px}px)`;
    });
  }, [cursorBus, sessionSpanUs, primaryWindowSpan]);
  // CSS px within the cell; null once the pointer has left.
  const lastPointerXRef = useRef<number | null>(null);

  const frameRef = useRef<HTMLDivElement>(null);
  const layoutDepsRef = useRef({ cellId, sendLayout, onMeasuredWidthPx });
  layoutDepsRef.current = { cellId, sendLayout, onMeasuredWidthPx };

  const transformDepsRef = useRef({ cellId, sendTransform, viewport });
  transformDepsRef.current = { cellId, sendTransform, viewport };

  // The parent commits a viewport once its data has been sent, so the picture's transform starts
  // again from there. A commit can land while a drag or playback is still moving: the live window
  // is then kept and only the transform is worked out again, or the picture would jump back to
  // where the settle fired.
  useEffect(() => {
    setLiveViewport((current) => {
      const keepLive = dragStateRef.current !== null || (playingRef.current && isPlaybackLag(viewport, current));
      const commit = commitViewport(viewport, current, keepLive);
      transformDepsRef.current.sendTransform(transformDepsRef.current.cellId, commit.transform.translateXPx, commit.transform.scaleX);
      return commit.live;
    });
  }, [viewport]);

  useEffect(() => {
    const frame = frameRef.current;
    if (frame === null) return;

    let pending = false;
    const sendNow = () => {
      pending = false;
      const rect = frame.getBoundingClientRect();
      layoutDepsRef.current.sendLayout(layoutDepsRef.current.cellId, { top: rect.top, left: rect.left, width: rect.width });
      layoutDepsRef.current.onMeasuredWidthPx?.(layoutDepsRef.current.cellId, rect.width);
    };
    const scheduleSend = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(sendNow);
    };

    scheduleSend();
    const resizeObserver = new ResizeObserver(scheduleSend);
    resizeObserver.observe(frame);
    // A cell above growing moves this frame without resizing it, but does resize the list.
    const list = frame.closest(".cell-list");
    if (list !== null) resizeObserver.observe(list);
    window.addEventListener("resize", scheduleSend);
    window.addEventListener("scroll", scheduleSend, true);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", scheduleSend);
      window.removeEventListener("scroll", scheduleSend, true);
    };
  }, []);

  // The driver reads its dependencies when it fires, so they are updated in place.
  const cursorDriverDepsRef = useRef<CursorReadoutDriverDeps>({
    fetchCursorReadout,
    sessionId,
    channelId,
    onState: (state) => setReadoutState(state),
  });
  cursorDriverDepsRef.current.fetchCursorReadout = fetchCursorReadout;
  cursorDriverDepsRef.current.sessionId = sessionId;
  cursorDriverDepsRef.current.channelId = channelId;

  const cursorDriverRef = useRef(makeCursorReadoutDriver(cursorDriverDepsRef.current, CURSOR_SETTLE_MS));

  useEffect(() => {
    const driver = cursorDriverRef.current;
    return () => driver.cancel();
  }, []);

  const onSettleRef = useRef<(next: Viewport) => void>(() => {});
  onSettleRef.current = (next: Viewport) => {
    // Compared again after the fetch, so an older settle never replaces a newer one.
    const seqAtDispatch = settleRef.current.latestSeq();
    const origin: SettleOrigin = settleOriginRef.current ?? "gesture";
    settleOriginRef.current = null;
    const { tier, range } = planTiles(next.startUs, next.endUs, next.pixelWidth, sampleRateHz, sampleCount);
    const key: Omit<TileCacheKey, "tileIndex"> = { sessionId, channelId, tier, columnCount: width };

    ensureTiles(cache, key, range, (tileIndex) => fetchTile(tier, tileIndex, width))
      .then(() => {
        if (isStaleSettleResult(seqAtDispatch, settleRef.current.latestSeq())) {
          return;
        }
        const covered: DecodedTile[] = [];
        for (let tileIndex = range.first; tileIndex <= range.last; tileIndex++) {
          const tile = cache.get({ ...key, tileIndex });
          if (tile === undefined) {
            // TODO(idl0): a tile evicted before it is read here drops the update, and it takes
            // another gesture to recover.
            return;
          }
          covered.push(tile);
        }
        onViewportSettled(next, tier, covered, origin);
      })
      .catch(() => {
        // TODO(idl0): a failed fetch leaves the last picture without saying so.
      });

    // Not tied to the fetch above: the reading is worth having when the picture fails.
    cursorDriverRef.current.dispatchNow(next, lastPointerXRef.current);
  };

  const settleRef = useRef(makeSettle<Viewport>(SETTLE_DELAY_MS, (next) => onSettleRef.current(next)));

  useEffect(() => {
    const settle = settleRef.current;
    return () => settle.cancel();
  }, []);

  // The one way to move the window. A gesture's fetch waits for it to stop; playback never stops,
  // so its fetches are spaced out instead.
  const applyViewport = useCallback(
    (compute: (current: Viewport) => Viewport, origin: SettleOrigin = "gesture") => {
      setLiveViewport((current) => {
        const next = clampTo(compute(current), sessionSpanUs);
        if (origin === "playback") {
          settleOriginRef.current = settleOriginRef.current ?? "playback";
          settleRef.current.notifyThrottled(next, PLAYBACK_SETTLE_MS);
        } else {
          settleOriginRef.current = "gesture";
          settleRef.current.notify(next);
        }
        const { cellId: id, sendTransform: send, viewport: settled } = transformDepsRef.current;
        const frameTransform = transformFor(settled, next);
        send(id, frameTransform.translateXPx, frameTransform.scaleX);
        return next;
      });
    },
    [sessionSpanUs]
  );

  useEffect(() => {
    if (cursorTUs === null) {
      if (lastCursorTUsAppliedRef.current !== null) {
        cursorDriverRef.current.leave();
      }
      lastCursorTUsAppliedRef.current = null;
      return;
    }

    const tUsNum = Number(cursorTUs);
    const prevApplied = lastCursorTUsAppliedRef.current;
    lastCursorTUsAppliedRef.current = tUsNum;

    let atViewport = liveViewportRef.current;

    // The first cursor a chart sees has nothing to measure a step from.
    if (playing && prevApplied !== null) {
      const deltaUs = tUsNum - prevApplied;
      const advanced = clampTo(advanceForMode(atViewport, tUsNum, deltaUs, playbackMode), sessionSpanUs);
      // Scroll-at-edge holds still between pages, and a chart showing the whole session can't pan.
      if (advanced.startUs !== atViewport.startUs || advanced.endUs !== atViewport.endUs) {
        atViewport = advanced;
        applyViewport(() => advanced, "playback");
      }
    }

    const pixelX = pixelXForTUs(atViewport, tUsNum);
    if (pixelX === null) {
      cursorDriverRef.current.leave();
    } else {
      // Playback calls this every frame, which keeps pushing the reading back until the cursor
      // stops.
      cursorDriverRef.current.notify(atViewport, pixelX);
    }
  }, [cursorTUs, playing, playbackMode, sessionSpanUs, applyViewport]);

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.button === 2) {
        return; // The context menu takes a right click.
      }
      const bounds = event.currentTarget.getBoundingClientRect();
      const pixelX = event.clientX - bounds.left;
      const action = dragActionFor(inputMapPreset, event.shiftKey);
      dragStateRef.current = { pointerId: event.pointerId, action, startClientX: event.clientX, lastClientX: event.clientX, x0: pixelX };
      if (action === "zoom-region") {
        setSelectionRectPx({ x0: pixelX, x1: pixelX });
      }
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [inputMapPreset]
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const bounds = event.currentTarget.getBoundingClientRect();
      const pixelX = event.clientX - bounds.left;

      const dragState = dragStateRef.current;
      if (dragState !== null && dragState.pointerId === event.pointerId) {
        if (dragState.action === "zoom-region") {
          setSelectionRectPx((prev) => (prev === null ? prev : { x0: prev.x0, x1: pixelX }));
          return;
        }
        if (dragState.action === "pan-x") {
          const pixelDx = event.clientX - dragState.lastClientX;
          dragState.lastClientX = event.clientX;
          applyViewport((current) => panBy(current, pixelDx));
          setHover(null);
          return;
        }
      }

      lastPointerXRef.current = pixelX;
      // The picture on screen is the live viewport's, not the last committed one's.
      cursorDriverRef.current.notify(liveViewport, pixelX);

      const verb = cursorFollowPolicy("hover", cursorTUs !== null, cursorTUs !== null ? Number(cursorTUs) : null, pixelX, liveViewport);
      const offsetUs = verb.kind === "publish" && verb.tUs !== null && primaryWindowSpan !== null ? verb.tUs - primaryWindowSpan.startUs : null;
      if (verb.kind === "publish" && primaryWindowSpan !== null) cursorBus.publish(verb.tUs === null ? null : verb.tUs - primaryWindowSpan.startUs);

      const geometry: HoverGeometry = { originPx: 0, pixelWidth: width };
      const reading = hoverAt(tiles, pixelX, geometry);
      setHover(reading === null ? null : { pixelX, ...reading });

      const rows =
        offsetUs === null || combinedChannelData === undefined
          ? []
          : cursorCardRows(offsetUs, combinedChannelData, channelId, rawUnitToLabel(channelUnit ?? ""), windowCount ?? 1, selectedWindowKeys);
      setCard(rows.length === 0 ? null : { pixelX, rows });
    },
    [
      tiles,
      width,
      liveViewport,
      applyViewport,
      cursorTUs,
      cursorBus,
      channelId,
          channelUnit,
      windowCount,
      combinedChannelData,
      selectedWindowKeys,
      primaryWindowSpan,
    ]
  );

  const handlePointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const dragState = dragStateRef.current;
      if (dragState === null || dragState.pointerId !== event.pointerId) {
        return;
      }
      event.currentTarget.releasePointerCapture(event.pointerId);
      dragStateRef.current = null;

      // A click is a click whatever the drag would have done. One on the pinned instant unpins it.
      if (Math.abs(event.clientX - dragState.startClientX) <= CLICK_MAX_MOVEMENT_PX) {
        if (dragState.action === "zoom-region") setSelectionRectPx(null);
        const bounds = event.currentTarget.getBoundingClientRect();
        const pixelX = event.clientX - bounds.left;
        const verb = cursorFollowPolicy("click", cursorTUs !== null, cursorTUs !== null ? Number(cursorTUs) : null, pixelX, liveViewport);
        if (verb.kind === "pin") {
          onSetCursor(verb.tUs);
          if (primaryWindowSpan !== null) cursorBus.pin(verb.tUs - primaryWindowSpan.startUs);
        } else if (verb.kind === "unpin") {
          onClearCursor();
          cursorBus.unpin();
        }
        return;
      }

      if (dragState.action === "zoom-region") {
        setSelectionRectPx((rect) => {
          if (rect !== null && Math.abs(rect.x1 - rect.x0) >= MIN_SELECTION_PX) {
            const x0 = Math.min(rect.x0, rect.x1);
            const x1 = Math.max(rect.x0, rect.x1);
            applyViewport((current) => zoomToRect(current, x0, x1));
          }
          return null;
        });
      }
    },
    [liveViewport, cursorTUs, onSetCursor, onClearCursor, cursorBus, applyViewport, primaryWindowSpan]
  );

  const handlePointerLeave = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const dragState = dragStateRef.current;
      if (dragState !== null && dragState.pointerId === event.pointerId) {
        dragStateRef.current = null;
        if (dragState.action === "zoom-region") setSelectionRectPx(null);
      }
      setHover(null);
      setCard(null);
      lastPointerXRef.current = null;
      cursorDriverRef.current.leave();
      // Off the chart, so every chart's hover line hides, unless the cursor is pinned.
      const verb = cursorFollowPolicy("hover", cursorTUs !== null, cursorTUs !== null ? Number(cursorTUs) : null, null, liveViewport);
      if (verb.kind === "publish") cursorBus.publish(verb.tUs === null || primaryWindowSpan === null ? null : verb.tUs - primaryWindowSpan.startUs);
    },
    [cursorTUs, liveViewport, cursorBus, primaryWindowSpan]
  );

  const handleWheel = useCallback(
    (event: WheelEvent<HTMLDivElement>) => {
      const bounds = event.currentTarget.getBoundingClientRect();
      const pixelX = event.clientX - bounds.left;
      const eventKind = classifyWheelEvent(event.deltaX, event.deltaY, event.ctrlKey);
      const action = wheelActionFor(inputMapPreset, eventKind);
      if (action === "zoom-x") {
        // A trackpad pinch arrives as a wheel event with its strength in `deltaY`.
        const factor = Math.exp(-event.deltaY * WHEEL_ZOOM_SENSITIVITY);
        applyViewport((current) => zoomAt(current, pixelX, factor));
      } else if (action === "pan-x") {
        // Scrolling right moves to later time; dragging right moves to earlier time.
        applyViewport((current) => panBy(current, -event.deltaX));
      }
    },
    [applyViewport, inputMapPreset]
  );

  // On the focused chart, never `window`, so keys typed in an editor don't reach it.
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const action = actionForKey({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey });
    if (action === null) {
      return;
    }
    event.preventDefault();
    dispatchAction(action);
  }

  function dispatchAction(action: ChartAction): void {
    switch (action) {
      case "zoomIn":
        applyViewport((current) => zoomAt(current, current.pixelWidth / 2, KEYBOARD_ZOOM_FACTOR));
        return;
      case "zoomOut":
        applyViewport((current) => zoomAt(current, current.pixelWidth / 2, 1 / KEYBOARD_ZOOM_FACTOR));
        return;
      case "panLeft":
        applyViewport((current) => panBy(current, current.pixelWidth * KEYBOARD_PAN_FRACTION));
        return;
      case "panRight":
        applyViewport((current) => panBy(current, -current.pixelWidth * KEYBOARD_PAN_FRACTION));
        return;
      case "resetZoom":
        applyViewport((current) => ({ startUs: 0, endUs: sessionSpanUs, pixelWidth: current.pixelWidth }));
        return;
      case "zoomToSelection":
        if (selectionRectPx !== null && Math.abs(selectionRectPx.x1 - selectionRectPx.x0) >= MIN_SELECTION_PX) {
          const x0 = Math.min(selectionRectPx.x0, selectionRectPx.x1);
          const x1 = Math.max(selectionRectPx.x0, selectionRectPx.x1);
          applyViewport((current) => zoomToRect(current, x0, x1));
          setSelectionRectPx(null);
        }
        return;
      case "setCursor": {
        const pixelX = lastPointerXRef.current ?? width / 2;
        const request = cursorRequestFor(liveViewport, pixelX, []);
        if (request !== null) onSetCursor(request.tUs);
        return;
      }
      case "clearCursor":
        onClearCursor();
        return;
      case "cursorToPeak": {
        const peakTUs = findPeakTUs(tiles);
        if (peakTUs !== null) onSetCursor(Number(peakTUs));
        return;
      }
      case "toggleCode":
        onToggleCode();
        return;
      case "copyValue":
        if (readoutState !== null && readoutState.kind === "rows" && typeof navigator !== "undefined" && navigator.clipboard) {
          const text = readoutState.rows.map((row) => `${row.channel}: ${row.value === null ? "no data" : row.value}`).join("\n");
          void navigator.clipboard.writeText(text);
        }
        return;
    }
  }

  // Dragging the handle pins the cursor under the pointer on every move, as a click would. The
  // frame never sees these events, so the drag isn't also a zoom.
  function scrubTo(clientX: number): void {
    const frame = frameRef.current;
    if (frame === null) return;
    const pixelX = Math.min(Math.max(clientX - frame.getBoundingClientRect().left, 0), liveViewport.pixelWidth);
    const request = cursorRequestFor(liveViewport, pixelX, []);
    if (request === null) return;
    onSetCursor(request.tUs);
    if (primaryWindowSpan !== null) cursorBus.pin(request.tUs - primaryWindowSpan.startUs);
  }

  function handleScrubDown(event: PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    scrubPointerIdRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    onScrubbingChange(true);
  }

  function handleScrubMove(event: PointerEvent<HTMLDivElement>): void {
    event.stopPropagation();
    if (scrubPointerIdRef.current !== event.pointerId) return;
    scrubTo(event.clientX);
  }

  function handleScrubEnd(event: PointerEvent<HTMLDivElement>): void {
    event.stopPropagation();
    if (scrubPointerIdRef.current !== event.pointerId) return;
    scrubPointerIdRef.current = null;
    if (event.type === "pointerup") scrubTo(event.clientX);
    onScrubbingChange(false);
  }

  const frameHeight = heightPx ?? height;
  const cursorLinePx = cursorTUs !== null ? pixelXForTUs(liveViewport, Number(cursorTUs)) : null;
  const canReset = liveViewport.startUs !== 0 || liveViewport.endUs !== sessionSpanUs;

  return (
    <ChartContextMenu
      ctx={{ hasCursor: cursorTUs !== null, hasSelection: selectionRectPx !== null, canReset }}
      onAction={dispatchAction}
    >
      <div
        ref={frameRef}
        className="chart-cell"
        tabIndex={0}
        style={{ position: "relative", width: "100%", height: frameHeight, overflow: "hidden", outline: "none" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onWheel={handleWheel}
        onKeyDown={handleKeyDown}
      >
        {hover !== null && (
          <div
            className="chart-cell-tooltip"
            style={{ position: "absolute", left: hover.pixelX, top: 0, pointerEvents: "none" }}
          >
            {`t=${Number(hover.tUs) / 1_000_000}s min=${hover.min} max=${hover.max} mean=${hover.mean}`}
          </div>
        )}
        {card !== null && <CursorCard pixelX={card.pixelX} rows={card.rows} />}
        {gapBands.map((band, i) => (
          /* Spans with no recorded samples. The cursor readout says so too, hence `aria-hidden`. */
          <div
            key={`gap-${i}`}
            className="chart-cell-gap"
            aria-hidden="true"
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: band.leftPx,
              width: band.widthPx,
              background: "var(--gap-hatch)",
              pointerEvents: "none",
            }}
          />
        ))}
        {seamBands.map((band, i) => (
          /* Joins between the logger's sample bursts: corrected data, not missing data, so a
             different hatch. */
          <div
            key={`seam-${i}`}
            className="chart-cell-seam"
            aria-hidden="true"
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: band.leftPx,
              width: band.widthPx,
              background: "var(--seam-hatch)",
              pointerEvents: "none",
            }}
          />
        ))}
        {selectionRectPx !== null && (
          <div
            className="chart-cell-selection"
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: Math.min(selectionRectPx.x0, selectionRectPx.x1),
              width: Math.abs(selectionRectPx.x1 - selectionRectPx.x0),
              background: "var(--control-active)",
              opacity: 0.4,
              pointerEvents: "none",
            }}
          />
        )}
        {cursorLinePx !== null && (
          <div
            className="chart-cell-cursor-line"
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: cursorLinePx,
              width: 1,
              background: "var(--fg-dim)",
              pointerEvents: "none",
            }}
          />
        )}
        {cursorLinePx !== null && !playing && (
          /* Hidden while playing, when playback owns the cursor. */
          <div
            className="chart-cell-cursor-handle"
            role="slider"
            aria-label="Cursor"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={Math.round(sessionSpanUs / 1e6)}
            aria-valuenow={Math.round(Number(cursorTUs) / 1e6)}
            title="Drag to move the cursor"
            style={{
              position: "absolute",
              top: 0,
              left: cursorLinePx - CURSOR_HANDLE_WIDTH_PX / 2,
              width: CURSOR_HANDLE_WIDTH_PX,
              height: CURSOR_HANDLE_HEIGHT_PX,
              borderRadius: "0 0 4px 4px",
              background: "var(--fg-dim)",
              cursor: "ew-resize",
              touchAction: "none",
            }}
            onPointerDown={handleScrubDown}
            onPointerMove={handleScrubMove}
            onPointerUp={handleScrubEnd}
            onPointerCancel={handleScrubEnd}
            onPointerLeave={(event) => event.stopPropagation()}
          />
        )}
        {
        }
        <div
          ref={hoverLineRef}
          className="chart-cell-cursor-line chart-cell-cursor-line--hover"
          hidden
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: 1,
            background: "var(--fg-dim)",
            opacity: 0.5,
            pointerEvents: "none",
          }}
        />
        <CursorReadoutPanel state={readoutState} />
      </div>
    </ChartContextMenu>
  );
}
