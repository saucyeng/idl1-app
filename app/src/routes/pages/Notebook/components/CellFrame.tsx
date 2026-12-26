import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { NoteBlock } from "@/components/brand/NoteBlock";
import { StatusDot } from "@/components/brand/StatusDot";
import type { BlockedBy } from "../model/blockedCells";
import type { ScannedCell } from "../model/cells";
import { isCellStale, isCellWaiting, type CellStatus } from "../model/cellStatus";
import { cellStateLine } from "../model/cellStateLine";
import { denseGeometry } from "../model/denseMode";
import { legendColourCss, plotStatusGlyph, SETTLE_FADE_MS, type CellChromeMode, type PlotLegendEntry } from "../model/plotChrome";
import { useElapsedWhile } from "./useElapsedWhile";

/** A blocked cell isn't at fault, so it is as faint as a waiting one. */
const STATUS_DOT_CLASS: Record<CellStatus, string> = {
  idle: "text-fg-faint",
  queued: "text-fg-faint",
  fetching: "text-fg-faint",
  evaluating: "text-fg-faint",
  rendering: "text-fg-faint",
  blocked: "text-fg-faint",
  stale: "text-fg-faint",
  done: "text-good",
  error: "text-accent",
};

export interface CellFrameProps {
  cell: ScannedCell;
  /** In document order, for the name of a cell without a label. */
  index: number;
  selected: boolean;
  onSelect: () => void;
  /** While it evaluates, the last result stays on screen. */
  status: CellStatus;
  /** 0 to 1, or null when nothing is being decoded or no fraction is known. */
  decodeFraction?: number | null;
  /** The channel being decoded, when there is just one. */
  decodingChannel?: string | null;
  /** The failure elsewhere that keeps this cell from running. */
  blockedBy?: BlockedBy | null;
  onGoToBlocker?: () => void;
  /** Shown whatever the status, so the message doesn't flicker while the cell is tried again. */
  error?: string;
  codeVisible: boolean;
  onToggleCode: () => void;
  /** Undefined when there is none to show, which hides the toggle. */
  code?: string;
  /** A header band, or controls laid over a chart. */
  chrome?: CellChromeMode;
  dense?: boolean;
  /** Hides the top margin, so that the chart shares the x axis of the one above. */
  sharesXAxisAbove?: boolean;
  /** Overlay only. */
  title?: string;
  /** Overlay only; empty for a single series. */
  legend?: readonly PlotLegendEntry[];
  onOpenProperties?: () => void;
  onTidyInGraph?: () => void;
  /** `children` say themselves what they are waiting for, so nothing is laid over them. */
  stateLineInChildren?: boolean;
  children: ReactNode;
}

/** Milliseconds since the cell settled, with one more render when the tick is due to fade. Null
 *  before the first settle. */
function useMsSinceSettle(status: CellStatus): number | null {
  const settledAt = useRef<number | null>(null);
  const [, force] = useState(0);

  useEffect(() => {
    if (status !== "done") {
      settledAt.current = null;
      return;
    }
    settledAt.current = Date.now();
    const timer = setTimeout(() => force((n) => n + 1), SETTLE_FADE_MS);
    return () => clearTimeout(timer);
  }, [status]);

  return settledAt.current === null ? null : Date.now() - settledAt.current;
}

/** The status over a plot's corner. Clicking an error's cross keeps its message open. */
/** A ring filled to `fraction`. It doesn't spin, so a decode that has stopped looks stopped. */
function DecodeRing({ fraction }: { fraction: number }) {
  const RADIUS = 5;
  const circumference = 2 * Math.PI * RADIUS;
  const swept = Math.min(Math.max(fraction, 0), 1) * circumference;

  return (
    <svg viewBox="0 0 12 12" className="size-full" aria-hidden="true">
      <circle cx="6" cy="6" r={RADIUS} fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.25" />
      <circle
        cx="6"
        cy="6"
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray={`${swept} ${circumference}`}
        transform="rotate(-90 6 6)"
      />
    </svg>
  );
}

function StatusGlyph({
  status,
  error,
  msSinceSettle,
  decodeFraction,
  spinnerShownElsewhere,
}: {
  status: CellStatus;
  error?: string;
  msSinceSettle: number | null;
  decodeFraction?: number | null;
  /** The state line already has the spinner. */
  spinnerShownElsewhere: boolean;
}) {
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const glyph = plotStatusGlyph(status, msSinceSettle);
  const ring = glyph === "spinner" && decodeFraction !== null && decodeFraction !== undefined ? decodeFraction : null;

  if (glyph === "none") return null;
  if (glyph === "spinner" && spinnerShownElsewhere) return null;

  const showError = error !== undefined && glyph === "cross" && (pinned || hovered);

  return (
    <div className="pointer-events-none absolute top-1 left-1 z-10 flex items-start gap-1">
      <span
        className={`pointer-events-auto flex size-[12px] items-center justify-center ${glyph === "cross" ? "cursor-pointer text-accent" : glyph === "tick" ? "text-good" : "text-fg-faint"}`}
        role={glyph === "cross" ? "button" : "status"}
        aria-label={
          glyph === "cross"
            ? "Evaluation failed"
            : glyph === "tick"
              ? "Settled"
              : ring !== null
                ? `Loading channels, ${Math.floor(ring * 100)} %`
                : "Evaluating"
        }
        tabIndex={glyph === "cross" ? 0 : undefined}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setHovered(true)}
        onBlur={() => setHovered(false)}
        onClick={(e) => {
          if (glyph !== "cross") return;
          e.stopPropagation();
          setPinned((open) => !open);
        }}
      >
        {ring !== null ? <DecodeRing fraction={ring} /> : glyph === "spinner" ? <Loader2Icon className="size-[12px] animate-spin" /> : glyph === "tick" ? "✓" : "✕"}
      </span>
      {showError && (
        /* `pointer-events-auto` so the text can be selected; the corner around it lets gestures
           through. */
        <span className="pointer-events-auto max-w-[48ch] rounded-[var(--radius-structural)] border border-accent bg-surface px-[var(--nb-pad)] py-px font-mono text-[length:var(--nb-text-label)] break-words text-accent select-text">
          {error}
        </span>
      )}
    </div>
  );
}

/** What the cell is waiting for, over its output. Only the button takes the pointer, so the chart
 *  beneath can still be panned. */
function CellStateOverlay({
  line,
  onGoToBlocker,
  goToLabel,
  washed,
}: {
  line: { text: string; fraction: number | null; busy: boolean };
  onGoToBlocker?: () => void;
  goToLabel: string | null;
  washed: boolean;
}) {
  return (
    <div
      className={`pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-[var(--nb-pad)] ${washed ? "bg-surface/60" : ""}`}
      role="status"
      aria-label={line.text}
    >
      <div className="flex items-center gap-2 text-fg-dim">
        {line.busy &&
          (line.fraction !== null ? (
            <span className="block size-4 shrink-0">
              <DecodeRing fraction={line.fraction} />
            </span>
          ) : (
            <Loader2Icon className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
          ))}
        <span className="max-w-[60ch] truncate font-mono text-[length:var(--nb-text-label)]">{line.text}</span>
      </div>
      {onGoToBlocker !== undefined && goToLabel !== null && (
        <button
          type="button"
          className="pointer-events-auto underline font-mono text-[length:var(--nb-text-label)] text-fg"
          onClick={(e) => {
            // Or the frame's own click would select this cell again.
            e.stopPropagation();
            onGoToBlocker();
          }}
        >
          Go to {goToLabel}
        </button>
      )}
    </div>
  );
}

/** The frame round every cell: selection, status, title and code. A chart cell has them laid over
 *  it instead of a band above. A selected `js` cell gets no fill, because its picture is drawn by
 *  the sandbox beneath the page and a fill would hide it. */
export default function CellFrame({
  cell,
  index,
  selected,
  onSelect,
  status,
  decodeFraction = null,
  decodingChannel = null,
  blockedBy = null,
  onGoToBlocker,
  error,
  codeVisible,
  onToggleCode,
  code,
  chrome = "band",
  dense = false,
  sharesXAxisAbove = false,
  title,
  legend,
  onOpenProperties,
  onTidyInGraph,
  stateLineInChildren = false,
  children,
}: CellFrameProps) {
  const kicker = `${cell.kind.toUpperCase()} · ${String(index + 1).padStart(2, "0")}`;
  const geometry = denseGeometry(dense);
  const msSinceSettle = useMsSinceSettle(status);
  const overlay = chrome === "overlay";
  const elapsedMs = useElapsedWhile(isCellWaiting(status));
  const stateLine = stateLineInChildren ? null : cellStateLine({ status, decodeFraction, decodingChannel, blockedBy, elapsedMs });

  function handleToggleCode(e: MouseEvent): void {
    e.stopPropagation();
    onToggleCode();
  }

  const output = (
    <div className="relative">
      {overlay && (
        <StatusGlyph
          status={status}
          error={error}
          msSinceSettle={msSinceSettle}
          decodeFraction={decodeFraction}
          spinnerShownElsewhere={stateLine !== null && stateLine.busy}
        />
      )}
      {overlay && title !== undefined && (
        /* Over the plot's top margin, so a title doesn't change its height. */
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 truncate px-6 text-center font-mono text-[length:var(--nb-text-label)] tracking-[var(--tracking-label)] text-fg">
          {title}
        </div>
      )}
      {overlay && legend !== undefined && legend.length > 0 && (
        <div className="pointer-events-none absolute top-0 right-1 z-10 flex max-w-[50%] flex-col items-end gap-px" aria-label="Series">
          {legend.map((entry) => (
            <span key={entry.key} className="flex items-center gap-[var(--nb-pad)] font-mono text-[length:var(--nb-text-label)] text-fg-dim">
              <span aria-hidden className="size-[6px] shrink-0" style={{ background: legendColourCss(entry.colour) }} />
              <span className="truncate">{entry.label}</span>
            </span>
          ))}
        </div>
      )}
      {children}
      {stateLine !== null && (
        /* Greyed only when there is an old result to grey. */
        <CellStateOverlay
          line={stateLine}
          washed={isCellStale(status)}
          onGoToBlocker={blockedBy !== null && blockedBy.cellId !== null ? onGoToBlocker : undefined}
          goToLabel={blockedBy?.cellLabel ?? null}
        />
      )}
    </div>
  );

  const body = (
    <div
      className={`flex flex-col border-l-[3px] ${selected ? (cell.kind === "js" ? "border-good" : "border-good bg-surface-2") : "border-transparent"}`}
      style={{
        gap: geometry.gapPx,
        paddingInline: geometry.paddingXPx,
        paddingBlock: geometry.paddingYPx,
        marginTop: sharesXAxisAbove ? -1 : undefined,
      }}
      data-cell-id={cell.id ?? undefined}
      data-selected={selected}
      data-register-cell=""
      data-chrome={chrome}
      onClick={onSelect}
    >
      {!overlay && (
        <div className="flex items-center justify-between gap-3">
          <span className="font-mono text-[11px] font-medium tracking-[var(--tracking-kicker)] text-fg-dim uppercase">{kicker}</span>
          <div className="flex items-center gap-3">
            <StatusDot className={STATUS_DOT_CLASS[status]}>{status}</StatusDot>
            {code !== undefined && (
              <Button type="button" size="xs" emphasis="normal" onClick={handleToggleCode} aria-pressed={codeVisible}>
                {codeVisible ? "Hide code" : "Show code"}
              </Button>
            )}
          </div>
        </div>
      )}
      {codeVisible && code !== undefined && (
        <pre className="overflow-x-auto rounded-[var(--radius-card)] border border-rule bg-control p-3 font-mono text-xs text-fg">{code}</pre>
      )}
      {output}
      {}
      {error !== undefined && !overlay && <NoteBlock className="border-accent text-accent">{error}</NoteBlock>}
    </div>
  );

  if (!overlay) return body;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{body}</ContextMenuTrigger>
      {/* No "Copy as PNG": the picture belongs to the sandbox, which the page can't read. */}
      <ContextMenuContent className="idl-dense">
        {code !== undefined && <ContextMenuItem onSelect={onToggleCode}>{codeVisible ? "Hide code" : "Show code"}</ContextMenuItem>}
        {(onOpenProperties !== undefined || onTidyInGraph !== undefined) && code !== undefined && <ContextMenuSeparator />}
        {onOpenProperties !== undefined && <ContextMenuItem onSelect={onOpenProperties}>Properties</ContextMenuItem>}
        {onTidyInGraph !== undefined && <ContextMenuItem onSelect={onTidyInGraph}>Tidy in graph</ContextMenuItem>}
      </ContextMenuContent>
    </ContextMenu>
  );
}
