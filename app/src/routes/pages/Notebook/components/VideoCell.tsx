import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { reestimateVideoOffset, setVideoOffset, unlinkVideo, videoUrl, type SessionVideo } from "../../../../ipc/video";
import { formatLocalTime, pickAndLinkVideos } from "../../../../state/addVideos";
import { linkErrorText } from "../../../../state/videoLinkText";
import { formatPlaybackTime } from "../interaction/playback";
import { mediaTimeToSessionUs, seekFor } from "../interaction/videoClock";
import {
  alignedOffsetS,
  deleteFileByDefault,
  formatVideoSize,
  nudgedOffsetS,
  playbackErrorText,
  steppedVideoTimeS,
  videoAspect,
  videoAtSessionTime,
  type OffsetNudge,
  type VideoStep,
} from "../model/videoSpan";

/** Props for {@link VideoCell}. */
export interface VideoCellProps {
  /** The primary window's session (video spec §5.2), or `null` with nothing selected. */
  sessionId: string | null;
  /** That session's `SessionDetail.videos`, or `null` while it loads. */
  videos: readonly SessionVideo[] | null;
  /** The effective shared cursor (pinned, or playback's clock while
   *  playing), session-relative µs; `null` when there is none. */
  cursorUs: number | null;
  /** The pinned cursor, session-relative µs, for Align (spec §5.4). */
  pinnedCursorUs: number | null;
  /** Whether playback is running. */
  playing: boolean;
  /** Whether the pinned cursor is being dragged by its grab handle (spec
   *  §5.3): the video follows with quick seeks, then seeks exactly once
   *  this goes back to `false`. */
  scrubbing: boolean;
  /** Where this cell's alignment and file controls go: the properties
   *  column's slot while this cell is open there, else `null` and they are
   *  not shown (Isaac, 2026-11-14). The picture stays in the workbook. */
  controlsSlot: HTMLElement | null;
  /** Playback speed, a multiple of real time: the element's `playbackRate`. */
  speed: number;
  /** Whether this cell owns playback's clock right now: the first video
   *  cell in document order (C2 §2.1, spec §5.3) while the page's clock
   *  source is the video. Only then does it report frames. */
  isMaster: boolean;
  /** Master only: each presented frame's time, session-relative µs. */
  onMasterFrame: (sessionUs: bigint) => void;
  /** Master only: the webview cannot play this blob (spec §5.5), so the
   *  rAF clock must take over. */
  onUnplayable: (blobSha256: string) => void;
  /** A link, unlink or offset change was written; re-read the session. */
  onVideosChanged: (sessionId: string) => void;
  /** Called with `true` on mount and `false` on unmount, so the page only
   *  hands the clock to a master that is on screen to report frames (a
   *  hidden cells column unmounts it). */
  onMountedChange: (mounted: boolean) => void;
}

/** The step buttons (lead ruling E4): they move only the paused video. */
const STEPS: { label: string; title: string; step: VideoStep }[] = [
  { label: "−1 s", title: "Back one second (video only)", step: { kind: "seconds", seconds: -1 } },
  { label: "−1 f", title: "Back one frame (video only)", step: { kind: "frames", frames: -1 } },
  { label: "+1 f", title: "Forward one frame (video only)", step: { kind: "frames", frames: 1 } },
  { label: "+1 s", title: "Forward one second (video only)", step: { kind: "seconds", seconds: 1 } },
];

/** The offset nudges (spec §5.4: ±1 frame, ±10 ms). */
const NUDGES: { label: string; title: string; nudge: OffsetNudge }[] = [
  { label: "−1 f", title: "Video one frame earlier on the data", nudge: { kind: "frames", frames: -1 } },
  { label: "−10 ms", title: "Video 10 ms earlier on the data", nudge: { kind: "ms", ms: -10 } },
  { label: "+10 ms", title: "Video 10 ms later on the data", nudge: { kind: "ms", ms: 10 } },
  { label: "+1 f", title: "Video one frame later on the data", nudge: { kind: "frames", frames: 1 } },
];

/** Seconds as `mm:ss.mmm`, through the transport's own formatter. */
function formatSeconds(s: number): string {
  return formatPlaybackTime(BigInt(Math.max(0, Math.round(s * 1e6))));
}

/**
 * The `video` cell (C2 §2.1, video spec §5): the primary window's session's
 * video at the shared cursor. In the document flow, sized by the aspect of
 * the entry at the cursor with a 16:9 fallback, capped at 60vh (lead ruling
 * E1). While paused, a pin seeks it exactly; hover never does (§10 item 6).
 * While playing, the master cell's presented frames drive the cursor
 * (§5.3). Paused, step buttons move the video alone so Align can match it
 * to the pinned cursor (E4). No native controls. The workbook shows the
 * picture only: the step, Align, nudge and file controls are portalled
 * into the properties column while this cell is open there (Isaac,
 * 2026-11-14), since they act on this component's `<video>` element.
 *
 * Not unit-tested (CLAUDE.md §4): its decisions live in `model/videoSpan.ts`
 * and `interaction/videoClock.ts`.
 */
export default function VideoCell({
  sessionId,
  videos,
  cursorUs,
  pinnedCursorUs,
  playing,
  scrubbing,
  controlsSlot,
  speed,
  isMaster,
  onMasterFrame,
  onUnplayable,
  onVideosChanged,
  onMountedChange,
}: VideoCellProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const onMountedChangeRef = useRef(onMountedChange);
  onMountedChangeRef.current = onMountedChange;
  useEffect(() => {
    onMountedChangeRef.current(true);
    return () => onMountedChangeRef.current(false);
  }, []);
  const at = useMemo(() => videoAtSessionTime(videos ?? [], cursorUs === null ? null : cursorUs / 1e6), [videos, cursorUs]);
  const link = at.kind === "video" ? at.link : null;
  const blob = link?.blob_sha256 ?? null;
  const src = blob === null ? null : videoUrl(blob);
  const [failedBlob, setFailedBlob] = useState<string | null>(null);
  const failed = blob !== null && failedBlob === blob;
  const [pausedVideoS, setPausedVideoS] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const [unlinkTarget, setUnlinkTarget] = useState<SessionVideo | null>(null);
  const [deleteFile, setDeleteFile] = useState(false);

  // Refs read by the frame callback, so the callback is registered once per
  // play rather than once per render.
  const offsetRef = useRef(0);
  offsetRef.current = link?.offset_s ?? 0;
  const onMasterFrameRef = useRef(onMasterFrame);
  onMasterFrameRef.current = onMasterFrame;
  const atVideoS = at.kind === "video" ? at.videoTimeS : null;
  const atVideoSRef = useRef(atVideoS);
  atVideoSRef.current = atVideoS;

  // Paused: the pinned cursor seeks the video exactly (spec §5.3). Re-runs
  // on a new pin, a new source, or a new offset (a nudge, Align or
  // Re-estimate, so the frame shows the result). A step changes none of
  // these, so its video-only position holds until the next pin (lead
  // ruling E4).
  //
  // A drag of the cursor's grab handle seeks quickly instead (`seekFor`'s
  // `fast`): `fastSeek` where the webview has it, and otherwise one exact
  // seek at a time, the newest position waiting for the one in flight
  // (WebView2 has no `fastSeek`, and a 4K stream cannot finish a seek per
  // pointer move). `scrubbing` going back to `false` re-runs this as an
  // exact seek to where the drag ended.
  const offsetS = link?.offset_s ?? null;
  const pendingSeekSRef = useRef<number | null>(null);
  useEffect(() => {
    const el = videoRef.current;
    if (el === null) return;
    const command = seekFor(scrubbing ? "drag" : "pin", playing, at);
    if (command === null) {
      pendingSeekSRef.current = null;
      return;
    }
    el.pause();
    if (command.mode === "exact") {
      pendingSeekSRef.current = null;
      el.currentTime = command.videoTimeS;
    } else if (typeof el.fastSeek === "function") {
      el.fastSeek(command.videoTimeS);
    } else if (el.seeking) {
      pendingSeekSRef.current = command.videoTimeS;
    } else {
      el.currentTime = command.videoTimeS;
    }
    setPausedVideoS(command.videoTimeS);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `at` is a function of exactly these inputs
  }, [playing, src, cursorUs, offsetS, scrubbing]);

  // Playing: start the element at the cursor's frame and the transport's
  // speed; pause when playback stops. A new chapter is a new `src`.
  useEffect(() => {
    const el = videoRef.current;
    if (el === null) return;
    if (!playing || src === null || failed) {
      el.pause();
      return;
    }
    if (atVideoSRef.current !== null) el.currentTime = atVideoSRef.current;
    el.playbackRate = speed;
    el.play().catch((error: unknown) => {
      // A pause or a new source racing play() rejects with AbortError,
      // which is harmless. Any other rejection means no frames will come,
      // so it is treated like a playback error: the master hands the clock
      // back to rAF instead of freezing the cursor.
      if (error instanceof DOMException && error.name === "AbortError") return;
      handleErrorRef.current();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- speed is applied by its own effect below
  }, [playing, src, failed]);

  useEffect(() => {
    const el = videoRef.current;
    if (el !== null) el.playbackRate = speed;
  }, [speed]);

  // A following (non-master) cell resyncs when it drifts by more than a
  // few frames from the cursor the master drives.
  useEffect(() => {
    const el = videoRef.current;
    if (!playing || isMaster || el === null || atVideoS === null) return;
    if (Math.abs(el.currentTime - atVideoS) > 0.25) el.currentTime = atVideoS;
  }, [playing, isMaster, atVideoS]);

  // Master: each presented frame's media time becomes the cursor (§5.3).
  useEffect(() => {
    const el = videoRef.current;
    if (!playing || !isMaster || el === null || src === null || failed) return;

    const report = (mediaTimeS: number) => {
      const us = mediaTimeToSessionUs(mediaTimeS, offsetRef.current);
      if (us !== null) onMasterFrameRef.current(us);
    };

    if (typeof el.requestVideoFrameCallback === "function") {
      let handle = 0;
      const onFrame = (_now: number, metadata: VideoFrameCallbackMetadata) => {
        report(metadata.mediaTime);
        handle = el.requestVideoFrameCallback(onFrame);
      };
      handle = el.requestVideoFrameCallback(onFrame);
      return () => el.cancelVideoFrameCallback(handle);
    }
    // A webview without `requestVideoFrameCallback`: read the element's own
    // clock once per animation frame instead.
    let raf = 0;
    const loop = () => {
      if (!el.paused) report(el.currentTime);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, isMaster, src, failed]);

  function handleEnded(): void {
    // The chapter ran out: hand the cursor its end, so the next chapter
    // (or the rAF clock over a gap) takes over rather than stalling.
    if (!playing || !isMaster || link === null) return;
    onMasterFrame(BigInt(Math.round((link.offset_s + link.duration_s) * 1e6)));
  }

  function handleError(): void {
    if (blob === null) return;
    setFailedBlob(blob);
    if (isMaster) onUnplayable(blob);
  }
  const handleErrorRef = useRef(handleError);
  handleErrorRef.current = handleError;

  async function run(label: string, fileName: string, action: () => Promise<unknown>): Promise<void> {
    if (sessionId === null) return;
    setBusy(label);
    setMessages([]);
    try {
      await action();
      onVideosChanged(sessionId);
    } catch (error) {
      setMessages([linkErrorText(fileName, error, formatLocalTime)]);
    } finally {
      setBusy(null);
    }
  }

  async function handleAddVideo(): Promise<void> {
    if (sessionId === null) return;
    const outcome = await pickAndLinkVideos(sessionId, setBusy);
    if (outcome === null) return;
    setMessages(outcome.errors);
    onVideosChanged(sessionId);
  }

  function handleStep(step: VideoStep): void {
    const el = videoRef.current;
    if (el === null || link === null || playing) return;
    const next = steppedVideoTimeS(el.currentTime, step, link);
    el.currentTime = next;
    setPausedVideoS(next);
  }

  function handleAlign(): void {
    const el = videoRef.current;
    if (el === null || link === null || pinnedCursorUs === null || sessionId === null) return;
    const offsetS = alignedOffsetS(pinnedCursorUs / 1e6, el.currentTime);
    void run("Aligning", link.file_name, () => setVideoOffset(sessionId, link.blob_sha256, offsetS));
  }

  function handleNudge(nudge: OffsetNudge): void {
    if (link === null || sessionId === null) return;
    const offsetS = nudgedOffsetS(link.offset_s, nudge, link.fps);
    void run("Nudging", link.file_name, () => setVideoOffset(sessionId, link.blob_sha256, offsetS));
  }

  function openUnlink(target: SessionVideo): void {
    setUnlinkTarget(target);
    setDeleteFile(deleteFileByDefault(target));
  }

  function confirmUnlink(): void {
    const target = unlinkTarget;
    if (target === null || sessionId === null) return;
    setUnlinkTarget(null);
    void run("Unlinking", target.file_name, () => unlinkVideo(sessionId, target.blob_sha256, deleteFile));
  }

  const aspect = videoAspect(link);
  const live = (videos ?? []).filter((v) => v.unlinked !== true);
  const paused = !playing;
  const canEdit = sessionId !== null && busy === null;

  let notice: string | null = null;
  if (sessionId === null) notice = "Select a session to show its video.";
  else if (videos === null) notice = "Loading…";
  else if (at.kind === "none") notice = "No video linked to this session.";
  else if (at.kind === "gap") notice = cursorUs === null ? "Pin the cursor on a chart to show the video here." : "No video at this time.";
  else if (at.kind === "not-on-device") notice = `${at.link.file_name} is not on this device.`;
  else if (failed && link !== null) notice = playbackErrorText(link);

  return (
    <div className="flex w-full flex-col gap-1 font-mono text-xs">
      <div
        className="relative mx-auto flex w-full items-center justify-center overflow-hidden rounded-[var(--radius-card)] border border-rule bg-black"
        style={{ aspectRatio: `${1 / aspect}`, maxHeight: "60vh" }}
      >
        <video
          ref={videoRef}
          src={src ?? undefined}
          hidden={src === null || failed}
          preload="auto"
          playsInline
          className="h-full w-full object-contain"
          onEnded={handleEnded}
          onError={handleError}
          onSeeked={(e) => {
            const pendingS = pendingSeekSRef.current;
            if (pendingS !== null && paused) {
              // The scrub moved on while this seek was in flight.
              pendingSeekSRef.current = null;
              e.currentTarget.currentTime = pendingS;
              return;
            }
            if (paused) setPausedVideoS(e.currentTarget.currentTime);
          }}
        />
        {notice !== null && <p className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-fg-dim">{notice}</p>}
        {sessionId !== null && at.kind === "none" && (
          <Button size="sm" className="absolute bottom-4" disabled={!canEdit} onClick={() => void handleAddVideo()}>
            Add video
          </Button>
        )}
      </div>

      {busy !== null && <p className="text-fg-dim">{busy}</p>}
      {messages.map((m, i) => (
        <p key={i} className="text-accent">
          {m}
        </p>
      ))}

      {controlsSlot !== null &&
        createPortal(
          <div className="flex flex-col gap-3 font-mono text-xs">
            {link !== null && !failed && (
              <section className="flex flex-col gap-1">
                <h3 className="text-fg-dim">Line the video up with the data</h3>
                <p className="text-fg-faint">Pause, step the video to an event, pin the cursor on the same event in a chart, then Align.</p>
                <div className="flex flex-wrap items-center gap-1">
                  {STEPS.map((s) => (
                    <Button key={s.label} size="xs" title={s.title} disabled={!paused} onClick={() => handleStep(s.step)}>
                      {s.label}
                    </Button>
                  ))}
                  <span className="px-1 text-fg-dim">video {pausedVideoS === null ? "–" : formatSeconds(pausedVideoS)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    size="xs"
                    filled
                    disabled={!canEdit || !paused || pinnedCursorUs === null}
                    title={pinnedCursorUs === null ? "Pin the cursor on the event first" : "Line the paused frame up with the pinned cursor"}
                    onClick={handleAlign}
                  >
                    Align
                  </Button>
                  <span className="px-1 text-fg-dim">nudge</span>
                  {NUDGES.map((n) => (
                    <Button key={n.label} size="xs" title={n.title} disabled={!canEdit} onClick={() => handleNudge(n.nudge)}>
                      {n.label}
                    </Button>
                  ))}
                </div>
              </section>
            )}
            <section className="flex flex-col gap-1">
              <h3 className="text-fg-dim">Linked videos</h3>
              {live.length === 0 && <p className="text-fg-faint">None.</p>}
              <ul className="flex flex-col gap-1">
                {live.map((v) => (
                  <li key={v.blob_sha256} className={`flex flex-wrap items-center gap-2 ${v.blob_sha256 === blob ? "text-fg" : "text-fg-dim"}`}>
                    <span className="truncate">{v.file_name}</span>
                    <span>
                      offset {v.offset_s.toFixed(3)} s · {v.sync_method}
                      {v.on_device ? "" : " · not on this device"}
                    </span>
                    <Button size="xs" disabled={!canEdit} title="Estimate the offset again from the file (replaces a manual one)" onClick={() => void run("Re-estimating", v.file_name, () => reestimateVideoOffset(sessionId as string, v.blob_sha256))}>
                      Re-estimate
                    </Button>
                    <Button size="xs" emphasis="accent" disabled={!canEdit} onClick={() => openUnlink(v)}>
                      Unlink
                    </Button>
                  </li>
                ))}
              </ul>
              <div>
                <Button size="xs" disabled={!canEdit} onClick={() => void handleAddVideo()}>
                  Add video
                </Button>
              </div>
            </section>
          </div>,
          controlsSlot
        )}

      <Dialog open={unlinkTarget !== null} onOpenChange={(o) => (o ? undefined : setUnlinkTarget(null))}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Unlink video</DialogTitle>
            <DialogDescription>{unlinkTarget?.file_name} will no longer show with this session.</DialogDescription>
          </DialogHeader>
          <label className="flex items-center gap-2 font-mono text-sm">
            <Checkbox checked={deleteFile} onCheckedChange={(c) => setDeleteFile(c === true)} />
            Also delete the video file ({unlinkTarget === null ? "" : formatVideoSize(unlinkTarget.size_bytes)})
          </label>
          {unlinkTarget !== null && unlinkTarget.other_links > 0 && (
            <p className="font-mono text-xs text-fg-dim">
              {unlinkTarget.other_links === 1 ? "Another session links" : `${unlinkTarget.other_links} other sessions link`} this file; it is kept while they do.
            </p>
          )}
          <DialogFooter>
            <Button size="sm" onClick={() => setUnlinkTarget(null)}>
              Cancel
            </Button>
            <Button size="sm" emphasis="accent" filled onClick={confirmUnlink}>
              Unlink
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
