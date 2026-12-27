import { useMemo, useState } from "react";

import { BrandSheet } from "../../../components/brand/BrandSheet";
import { DenseRow, TableHeader as BrandTableHeader } from "../../../components/brand/DenseRow";
import { listTracks, type TrackSummary } from "../../../ipc/catalog";
import { resolveLayout } from "../../../shell/layout";
import { windowWidth } from "../../../state/windowWidth";
import { compareTracks, type SortField } from "./sort";
import { toTrackRow } from "./trackRow";
import { TrackDetailPane } from "./TrackDetailPane";
import { useCatalogList } from "./useCatalogList";

const NO_TRACKS: TrackSummary[] = [];

/** Props for [[TrackResults]]. */
interface TrackResultsProps {
  sortField: SortField;
  sortAscending: boolean;
  /**
   * Forwarded to [[TrackDetailPane]]'s "Rescan N sessions" action (`stale_session_ids`, C3 §3.2) — the Tracks view has
   * no maintenance-action state of its own, so this delegates to the shared toolbar driver `index.tsx` owns.
   */
  onRescanSessions: (sessionIds: string[]) => void;
  /** Forwarded to [[TrackDetailPane]]'s "Edit gates on map". */
  onEditGates: (trackId: string) => void;
}

/** The library's tracks, with the clicked one's detail under them, or in a sheet on a phone. */
export function TrackResults({ sortField, sortAscending, onRescanSessions, onEditGates }: TrackResultsProps) {
  const state = useCatalogList(listTracks);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const phone = windowWidth.use(resolveLayout) === "narrow";
  const tracks = state.status === "ready" ? state.value : NO_TRACKS;

  const rows = useMemo(
    () => [...tracks].sort((a, b) => compareTracks(a, b, sortField, sortAscending)).map(toTrackRow),
    [tracks, sortField, sortAscending],
  );

  if (state.status === "loading") {
    return <p className="p-3 font-mono text-sm text-fg-dim">Loading tracks…</p>;
  }

  if (state.status === "error") {
    return (
      <p role="alert" className="p-3 font-mono text-sm text-brand-accent">
        {state.text}
      </p>
    );
  }

  const detail = selectedTrackId !== null && (
    <TrackDetailPane trackId={selectedTrackId} onClose={() => setSelectedTrackId(null)} inSheet={phone} onRescanSessions={onRescanSessions} onEditGates={onEditGates} />
  );

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {rows.length === 0 ? (
        <p className="p-3 font-mono text-sm text-fg-dim">No tracks yet.</p>
      ) : (
        <div className="flex flex-col">
          <BrandTableHeader className="sticky top-0 z-10 bg-bg px-3">
            <span className="flex-[2]">Name</span>
            <span className="flex-[2]">Venue</span>
            <span className="flex-1 max-[599px]:hidden">Created</span>
            <span className="flex-1 max-[599px]:hidden">Updated</span>
          </BrandTableHeader>
          {rows.map((row) => (
            <DenseRow
              key={row.trackId}
              tabIndex={0}
              role="row"
              aria-selected={row.trackId === selectedTrackId}
              selected={row.trackId === selectedTrackId}
              className="cursor-pointer px-3 max-[599px]:min-h-11"
              onClick={() => setSelectedTrackId(row.trackId)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                setSelectedTrackId(row.trackId);
              }}
            >
              <span className="flex-[2] font-mono text-sm text-fg">{row.name}</span>
              <span className="flex-[2] font-mono text-sm text-fg-dim">{row.venueText}</span>
              <span className="flex-1 font-mono text-sm text-fg-dim max-[599px]:hidden">{row.createdText}</span>
              <span className="flex-1 font-mono text-sm text-fg-dim max-[599px]:hidden">{row.updatedText}</span>
            </DenseRow>
          ))}
        </div>
      )}
      {!phone && detail}
      {phone && (
        <BrandSheet open={selectedTrackId !== null} onOpenChange={(open) => !open && setSelectedTrackId(null)} title="Track" className="sm:max-w-full">
          {detail}
        </BrandSheet>
      )}
    </div>
  );
}
