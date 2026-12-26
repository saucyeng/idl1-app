import { pendingSlotHeightPx } from "../model/pendingSlotHeight";

/** Props for {@link CellPendingSlot}. */
export interface CellPendingSlotProps {
  /** This cell's `ScannedCell.kind` — decides the reserved height
   *  (`model/pendingSlotHeight.ts`), nothing else. */
  kind: string;
}

/**
 * The slot a cell occupies before its first output arrives.
 *
 * Deliberately says **nothing**: the state and its one line are drawn over this by `CellFrame`'s own state overlay, the
 * single place a cell's state is rendered. Static, with no shimmer: the page may hold dozens of these at once while a
 * session opens.
 */
export default function CellPendingSlot({ kind }: CellPendingSlotProps) {
  return (
    <div
      className="w-full rounded-[var(--radius-card)] border border-rule bg-surface-2/40"
      // A video cell's slot is the player's own 16:9 fallback box, so it does not jump when the player mounts.
      style={kind === "video" ? { aspectRatio: "16 / 9", maxHeight: "60vh" } : { height: pendingSlotHeightPx(kind) }}
      aria-hidden="true"
    />
  );
}
