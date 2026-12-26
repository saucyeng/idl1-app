import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { SessionVideo } from "../../../../ipc/video";
import { createCursorBus, type CursorBus } from "../interaction/cursorBus";
import type { PlaybackMode } from "../interaction/playbackMode";
import { advance, playableSpanUs, setSpeed, togglePlay, type PlaybackState } from "../interaction/playback";
import { clockSourceFor, masterVideoCellId, sessionUsToS } from "../interaction/videoClock";
import type { ScannedCell } from "../model/cells";
import { withMember } from "../model/mapState";
import { videoAtSessionTime } from "../model/videoSpan";
import type { AbsoluteSpan } from "../model/viewportWindows";

export interface Playback {
  playing: boolean;
  /** 1 is real time. */
  speed: number;
  mode: PlaybackMode;
  /** A cursor is being dragged. */
  scrubbing: boolean;
  /** Where playback is while it runs, else the pinned cursor. Session µs. */
  cursorTUs: bigint | null;
  /** Where a click or a pause left the cursor. Session µs. */
  pinnedTUs: bigint | null;
  /** Carries the hover cursor between charts without rendering the page. */
  cursorBus: CursorBus;
  toggle: () => void;
  setSpeed: (speed: number) => void;
  setMode: (mode: PlaybackMode) => void;
  setScrubbing: (scrubbing: boolean) => void;
  /** Pins the cursor, session µs; null clears it. */
  pin: (tUs: number | null) => void;
  /** Pauses, and pins the cursor there. */
  seek: (tUs: number) => void;
  video: {
    /** The video cell that can drive the clock; null without one. */
    masterCellId: string | null;
    /** Playback is following that video's own frames. */
    drivesClock: boolean;
    onMasterFrame: (sessionUs: bigint) => void;
    onUnplayable: (blobSha256: string) => void;
    onMountedChange: (cellId: string, mounted: boolean) => void;
  };
}

/** The shared cursor and the clock that plays it over the primary window.
 *
 *  @param active false while the notebook is hidden, which pauses playback
 *  @param span the primary window's place in its session, µs
 *  @param videos the primary session's */
export function usePlayback(active: boolean, span: AbsoluteSpan | null, cells: readonly ScannedCell[], videos: readonly SessionVideo[]): Playback {
  const [pinnedTUs, setPinned] = useState<bigint | null>(null);
  const [playback, setPlayback] = useState<PlaybackState>({ tUs: 0n, playing: false, speed: 1 });
  const [mode, setMode] = useState<PlaybackMode>("cursor-fixed");
  const [scrubbing, setScrubbing] = useState(false);
  const [cursorBus] = useState(createCursorBus);
  const { playing } = playback;

  const masterCellId = useMemo(() => masterVideoCellId(cells), [cells]);
  const [mountedCells, setMountedCells] = useState<ReadonlySet<string>>(new Set());
  const [unplayable, setUnplayable] = useState<ReadonlySet<string>>(new Set());
  const clock = clockSourceFor(
    playing,
    masterCellId !== null && mountedCells.has(masterCellId) ? masterCellId : null,
    videoAtSessionTime(videos, sessionUsToS(playback.tUs)),
    unplayable
  );

  const onMasterFrame = useCallback(
    (sessionUs: bigint) => {
      const playable = playableSpanUs(span);
      if (playable !== null) setPlayback((prev) => advance(prev, { kind: "media", sessionUs }, playable));
    },
    [span]
  );

  useEffect(() => {
    const playable = playableSpanUs(span);
    if (!playing || !active || clock.kind !== "raf" || playable === null) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const elapsedMs = now - last;
      last = now;
      setPlayback((prev) => advance(prev, { kind: "elapsed", elapsedMs }, playable));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, active, clock.kind, span]);

  useEffect(() => {
    if (!active && playing) setPlayback(togglePlay);
  }, [active, playing]);

  // Before paint, so the cursor doesn't flash back to the old pin on a pause.
  const wasPlaying = useRef(false);
  useLayoutEffect(() => {
    if (wasPlaying.current && !playing) {
      setPinned(playback.tUs);
      if (span !== null) cursorBus.pin(Number(playback.tUs) - span.startUs);
    }
    wasPlaying.current = playing;
  }, [playing, playback.tUs, span, cursorBus]);

  /** Starts at the pinned cursor, else where the window begins. */
  const toggle = () =>
    setPlayback((prev) => {
      const from = pinnedTUs ?? playableSpanUs(span)?.[0];
      return togglePlay(prev.playing || from === undefined ? prev : { ...prev, tUs: from });
    });

  const pin = (tUs: number | null) => setPinned(tUs === null ? null : BigInt(Math.round(tUs)));

  return {
    playing,
    speed: playback.speed,
    mode,
    scrubbing,
    cursorTUs: playing ? playback.tUs : pinnedTUs,
    pinnedTUs,
    cursorBus,
    toggle,
    setSpeed: (speed) => setPlayback((prev) => setSpeed(prev, speed)),
    setMode,
    setScrubbing,
    pin,
    seek: (tUs) => {
      const target = BigInt(Math.round(tUs));
      setPlayback((prev) => (prev.playing ? { ...togglePlay(prev), tUs: target } : prev));
      setPinned(target);
    },
    video: {
      masterCellId,
      drivesClock: clock.kind === "video",
      onMasterFrame,
      onUnplayable: useCallback((blobSha256: string) => setUnplayable((blobs) => withMember(blobs, blobSha256, true)), []),
      onMountedChange: useCallback((cellId: string, mounted: boolean) => setMountedCells((cells) => withMember(cells, cellId, mounted)), []),
    },
  };
}
