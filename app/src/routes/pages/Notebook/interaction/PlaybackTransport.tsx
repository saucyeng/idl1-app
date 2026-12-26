import { Pause, Pin, PinOff, Play } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatPlaybackTime, PLAYBACK_SPEEDS, shouldRenderPlaybackTransport } from "./playback";
import type { PlaybackMode } from "./playbackMode";

/** Props for {@link PlaybackTransport}. */
export interface PlaybackTransportProps {
  /** Whether the shared cursor is currently advancing. */
  playing: boolean;
  /** The shared cursor's current time, in µs since session start, or
   *  `null` when no session/worksheet is loaded yet. */
  cursorTUs: bigint | null;
  onToggle: () => void;
  /**
   * `true` while the Notebook route is hidden: the transport renders disabled rather than starting/continuing a hidden
   * loop.
   */
  disabled: boolean;
  /**
   * Whether the Notebook route is the active, visible route (`shell/routeVisibility.tsx`'s
   * `useRouteVisible("notebook")`). This component portals outside its own React ancestor's `hidden` subtree (see
   * {@link usePlaybackSlot}), so under mount-and-hide that `hidden` attribute never reaches it — `routeVisible` is the
   * substitute check that keeps the transport off every other tab's top bar (see {@link
   * shouldRenderPlaybackTransport}).
   */
  routeVisible: boolean;
  /** One of {@link PLAYBACK_SPEEDS}. */
  speed: number;
  onSpeedChange: (speed: number) => void;
  /**
   * The playback mode (`interaction/playbackMode.ts`) — which of the two arithmetics `ChartCell.tsx`'s shared-cursor
   * effect is currently applying.
   */
  mode: PlaybackMode;
  onModeChange: (mode: PlaybackMode) => void;
  /** The window playback follows, named when several are selected. */
  followingWindowLabel: string | null;
}

/**
 * The play/pause transport for the shared worksheet cursor, rendered **inline, in the Notebook toolbar's centre
 * group**, one of the two groups that never collapse. Renders nothing when `cursorTUs` is `null` (nothing loaded to
 * play, or no cursor ever placed) or the Notebook route isn't the active one (see {@link
 * shouldRenderPlaybackTransport}).
 *
 * @param props See {@link PlaybackTransportProps}.
 */
export default function PlaybackTransport({
  playing,
  cursorTUs,
  onToggle,
  disabled,
  routeVisible,
  speed,
  onSpeedChange,
  mode,
  onModeChange,
  followingWindowLabel,
}: PlaybackTransportProps) {
  if (cursorTUs === null || !shouldRenderPlaybackTransport(routeVisible, cursorTUs)) {
    return null;
  }

  return (
    <div className="flex items-center gap-[var(--nb-gap)] font-mono text-fg-dim">
      <Button type="button" size="icon-sm" emphasis="normal" disabled={disabled} onClick={onToggle} aria-pressed={playing} aria-label={playing ? "Pause" : "Play"}>
        {playing ? <Pause /> : <Play />}
      </Button>
      <span className="tabular-nums text-fg">{formatPlaybackTime(cursorTUs)}</span>
      <Select value={String(speed)} onValueChange={(v) => onSpeedChange(Number(v))} disabled={disabled}>
        <SelectTrigger size="sm" aria-label="Playback speed">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PLAYBACK_SPEEDS.map((s) => (
            <SelectItem key={s.value} value={String(s.value)}>
              {s.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        size="icon-sm"
        emphasis="normal"
        disabled={disabled}
        onClick={() => onModeChange(mode === "cursor-fixed" ? "scroll-at-edge" : "cursor-fixed")}
        aria-pressed={mode === "cursor-fixed"}
        aria-label={mode === "cursor-fixed" ? "Cursor fixed, chart scrolls under it — switch to scroll-at-edge" : "Scroll at edge — switch to cursor fixed"}
        title={mode === "cursor-fixed" ? "Cursor fixed" : "Scroll at edge"}
      >
        {mode === "cursor-fixed" ? <Pin /> : <PinOff />}
      </Button>
      {followingWindowLabel !== null && <span className="truncate text-fg-faint">· {followingWindowLabel}</span>}
    </div>
  );
}
