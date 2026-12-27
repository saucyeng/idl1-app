import { Ellipsis, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { SectionHead } from "../../../components/brand/SectionHead";
import { SpecRow } from "../../../components/brand/SpecRow";
import { IconBtn } from "../../../components/brand/ToolGroup";
import { Button } from "../../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../components/ui/dropdown-menu";
import { Input } from "../../../components/ui/input";
import { deleteTrack, getTrack, saveTrack, type TrackDetail } from "../../../ipc/catalog";
import { describeLibraryError } from "../../../state/libraryErrors";
import {
  formatLapTiming,
  formatNeutralZones,
  formatReferencePolylineSummary,
  formatRescanSessionsLabel,
  formatSectorGates,
} from "./trackDetailFormat";
import { initialTrackDraft, isTrackDraftDirty, normalizeTrackDraft, toTrackSaveDraft, type TrackNameVenueDraft } from "./trackDraft";
import { useLibraryVenues, useNearbyVenue, VenueField } from "../../../components/VenueField";
import { TrackLaps } from "./TrackLaps";
import { toTrackRow } from "./trackRow";

/** Props for [[TrackDetailPane]]. */
interface TrackDetailPaneProps {
  trackId: string;
  onClose: () => void;
  /** Inside a sheet, which has its own close button. */
  inSheet: boolean;
  /**
   * Runs `save_track`/`delete_track`'s `stale_session_ids` (C3 §3.2) through the caller's own maintenance-action driver
   * — this pane holds no maintenance-action state of its own.
   */
  onRescanSessions: (sessionIds: string[]) => void;
  /** Opens the track editor on this track. */
  onEditGates: (trackId: string) => void;
}

type FetchState =
  | { status: "loading" }
  | { status: "ready"; detail: TrackDetail; staleSessionIds: string[] }
  | { status: "deleted"; staleSessionIds: string[] }
  | { status: "error"; text: string };

/** Save-attempt state for the name/venue editor. */
type SaveState = { status: "idle" } | { status: "editing"; draft: TrackNameVenueDraft } | { status: "saving"; draft: TrackNameVenueDraft } | { status: "error"; draft: TrackNameVenueDraft; text: string };

/**
 * The Data tab's track detail pane, over one `get_track` result (C3 §3.2). Fetches on explicit open, settle-bound (C3
 * §4). Shows its laps across rides, then every `TrackDetail` field, and offers Name/Venue edit (`save_track`) and Delete (`delete_track`); lap
 * timing, sectors, neutral zones and the reference polyline are read-only text here. Both write paths surface
 * `stale_session_ids` as a "Rescan N sessions" action.
 */
export function TrackDetailPane({ trackId, onClose, inSheet, onRescanSessions, onEditGates }: TrackDetailPaneProps) {
  const [state, setState] = useState<FetchState>({ status: "loading" });
  const [saveState, setSaveState] = useState<SaveState>({ status: "idle" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    setSaveState({ status: "idle" });

    getTrack(trackId)
      .then((detail) => {
        if (cancelled) return;
        setState({ status: "ready", detail, staleSessionIds: [] });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setState({ status: "error", text: describeLibraryError(e) });
      });

    return () => {
      cancelled = true;
    };
  }, [trackId]);

  // The venue: the library's names, and the venue of the nearest other track to this one's first gate, filled in when
  // editing a track with none.
  const venues = useLibraryVenues();
  const timing = state.status === "ready" ? state.detail.lap_timing : null;
  const firstGate = timing === null ? null : timing.kind === "circuit" ? timing.start_finish : timing.start;
  const nearbyVenue = useNearbyVenue(firstGate?.lat1 ?? null, firstGate?.lon1 ?? null, trackId);

  if (state.status !== "ready") {
    return (
      <div className="flex h-full flex-col gap-3 overflow-y-auto p-3" role="region" aria-label="Track detail">
        <div className="flex items-start justify-between gap-2">
          <h2 className="font-mono text-sm font-medium text-fg">Track detail</h2>
          {!inSheet && <IconBtn icon={XIcon} label="Close" onClick={onClose} />}
        </div>
        {state.status === "loading" && <p className="font-mono text-sm text-fg-dim">Loading track…</p>}
        {state.status === "error" && (
          <p role="alert" className="font-mono text-sm text-brand-accent">
            {state.text}
          </p>
        )}
        {state.status === "deleted" && (
          <>
            <p className="font-mono text-sm text-fg-dim">Track deleted.</p>
            {state.staleSessionIds.length > 0 && (
              <Button type="button" size="sm" className="self-start" onClick={() => onRescanSessions(state.staleSessionIds)}>
                {formatRescanSessionsLabel(state.staleSessionIds.length)}
              </Button>
            )}
          </>
        )}
      </div>
    );
  }

  const { detail, staleSessionIds } = state;
  const row = toTrackRow(detail);

  const startEdit = () => {
    const draft = initialTrackDraft(detail);
    setSaveState({ status: "editing", draft: draft.venue_name === "" && nearbyVenue !== null ? { ...draft, venue_name: nearbyVenue.venue } : draft });
  };

  const cancelEdit = () => {
    setSaveState({ status: "idle" });
  };

  const setDraftField = (key: keyof TrackNameVenueDraft, value: string) => {
    setSaveState((current) =>
      current.status === "editing" || current.status === "error" ? { status: "editing", draft: { ...current.draft, [key]: value } } : current,
    );
  };

  const handleSave = () => {
    if (saveState.status !== "editing" && saveState.status !== "error") return;
    const normalized = normalizeTrackDraft(saveState.draft);
    setSaveState({ status: "saving", draft: normalized });

    saveTrack(toTrackSaveDraft(detail, normalized))
      .then((result) => {
        setState({ status: "ready", detail: result.track, staleSessionIds: result.stale_session_ids });
        setSaveState({ status: "idle" });
      })
      .catch((e: unknown) => {
        setSaveState({ status: "error", draft: normalized, text: describeLibraryError(e) });
      });
  };

  const handleDelete = () => {
    // TODO: replace window.confirm() with the shell's in-app modal once one exists
    if (!window.confirm(`Delete track "${detail.name}"? This cannot be undone.`)) return;

    deleteTrack(detail.track_id)
      .then((report) => {
        setState({ status: "deleted", staleSessionIds: report.stale_session_ids });
      })
      .catch((e: unknown) => {
        setState({ status: "error", text: describeLibraryError(e) });
      });
  };

  const editing = saveState.status === "editing" || saveState.status === "saving" || saveState.status === "error";
  const dirty = editing && isTrackDraftDirty(saveState.draft, detail);

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3" role="region" aria-label="Track detail">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-medium text-fg">
          {row.name} <span className="text-sm text-fg-dim">{row.venueText}</span>
        </h2>
        <span className="flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger aria-label="Track menu" className="grid size-8 place-items-center text-fg outline-none max-[599px]:size-11">
              <Ellipsis aria-hidden size={20} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-60">
              <DropdownMenuItem className="min-h-11 text-base" onSelect={startEdit}>
                Edit name and venue
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-11 text-base" onSelect={() => onEditGates(detail.track_id)}>
                Edit gates on map
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-11 text-base text-brand-accent" onSelect={handleDelete}>
                Delete track
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {!inSheet && <IconBtn icon={XIcon} label="Close" onClick={onClose} />}
        </span>
      </div>

      {editing && (
        <form
          className="flex flex-col gap-2"
          aria-label="Edit track"
          onSubmit={(e) => {
            e.preventDefault();
            handleSave();
          }}
        >
          <label className="flex flex-col gap-1 font-mono text-xs text-fg-dim">
            Name
            <Input type="text" value={saveState.draft.name} onChange={(e) => setDraftField("name", e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 font-mono text-xs text-fg-dim">
            Venue
            <VenueField value={saveState.draft.venue_name} onChange={(venue) => setDraftField("venue_name", venue)} options={venues} suggested={nearbyVenue} />
          </label>
          <div className="flex gap-2">
            <Button type="submit" emphasis="good" filled size="sm" disabled={!dirty || saveState.status === "saving"}>
              Save
            </Button>
            <Button type="button" size="sm" onClick={cancelEdit} disabled={saveState.status === "saving"}>
              Cancel
            </Button>
          </div>
          {saveState.status === "error" && (
            <p role="alert" className="font-mono text-sm text-brand-accent">
              Couldn't save: {saveState.text}
            </p>
          )}
        </form>
      )}

      {staleSessionIds.length > 0 && (
        <Button type="button" size="sm" className="self-start" onClick={() => onRescanSessions(staleSessionIds)}>
          {formatRescanSessionsLabel(staleSessionIds.length)}
        </Button>
      )}

      <TrackLaps trackId={detail.track_id} onLeave={onClose} />

      {/* Gate coordinates: on a phone the map editor shows them. */}
      <div className="flex flex-col gap-1.5 max-[599px]:hidden">
        <SectionHead>Track</SectionHead>
        <SpecRow label="Created" value={row.createdText} />
        <SpecRow label="Updated" value={row.updatedText} />
        <SpecRow label="Lap timing" value={formatLapTiming(detail.lap_timing)} />
        <SpecRow label="Sector gates" value={formatSectorGates(detail.sector_gates)} />
        <SpecRow label="Neutral zones" value={formatNeutralZones(detail.neutral_zones)} />
        <SpecRow label="Reference polyline" value={formatReferencePolylineSummary(detail.reference_polyline)} />
      </div>
    </div>
  );
}
