import { ChevronRight, Ellipsis, XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useReducer, useState, type ReactNode } from "react";

import { NoteBlock } from "../../../components/brand/NoteBlock";
import { SectionHead } from "../../../components/brand/SectionHead";
import { IconBtn } from "../../../components/brand/ToolGroup";
import { Button } from "../../../components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../../../components/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../components/ui/dropdown-menu";
import { Input } from "../../../components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader as BrandTableHeader, TableRow } from "../../../components/ui/table";
import { listTracks, type SessionDetail, type TrackSummary } from "../../../ipc/catalog";
import { setSessionStart } from "../../../ipc/library";
import AskAnAgentButton from "../../../shell/AskAnAgentButton";
import type { SelectionWindow } from "../../../state/selection";
import { cn } from "@/lib/utils";
import { ColourPicker } from "@/components/ui/colour-picker";
import { describeLibraryError } from "../../../state/libraryErrors";
import { AddVideoButton } from "./AddVideoButton";
import { FitExportButton } from "./FitExportButton";
import { canExportFit, fitExportFileName } from "./fitExport";
import { lapRowClicked, selectedLapNumbersOf } from "./lapSelection";
import { parseStartInput, shouldPromptForStart } from "./libraryPanel";
import { LapTable } from "./LapTable";
import { MetadataForm } from "./MetadataForm";
import { dispatchRideFlow, sessionKey } from "../../../shell/rideFlow";
import type { DetailView } from "./sessionDetail";
import { modifierFromClick } from "./sessionRow";

/** Props for [[DetailPane]]. */
interface DetailPaneProps {
  view: DetailView;
  /**
   * The raw `get_session` result behind `view` — [[MetadataForm]] needs the file-native nine metadata fields and
   * `track_visits`, which `toDetailView`'s display projection does not carry.
   */
  detail: SessionDetail;
  /**
   * Text from `describeLibraryError` when `listLaps` failed with a kind other than `not_found` (that kind is not an
   * error for this pane — it renders via `view.laps` being empty instead). Null when `listLaps` succeeded or wasn't
   * attempted.
   */
  lapsErrorText: string | null;
  /**
   * `AppState.selection`, filtered here to `view.sessionId`'s own windows, to know which lap rows are selected and
   * which windows' colour this pane's pickers edit.
   */
  selection: SelectionWindow[];
  /** Dispatches `SET_WINDOWS` — the whole-list replace `lapRowClicked` and
   *  the session-row click (owned by the results list, not this pane)
   *  both produce. */
  onWindowsChange: (windows: SelectionWindow[]) => void;
  /** Dispatches `SET_WINDOW_COLOUR` for the window at `index` in `AppState.selection`. */
  onSetColour: (index: number, colour: string) => void;
  /** Passed straight through to `MetadataForm`'s `onSaved` — the owning
   *  page redraws `detail` from `save_session_metadata`'s re-read result. */
  onMetadataSaved: (detail: SessionDetail) => void;
  /** Opens the track editor on this ride. Offered only when the session has GPS. */
  onCreateTrack: () => void;
  onClose: () => void;
  /** Set on a phone, where the ride carries its own actions and there is no
   *  toolbar of them above the list. */
  phone?: { onOpenWorkbook: () => void; onAsk: () => void; onRescanTracks: () => void; onForget: () => void; onDelete: () => void; busy: boolean };
}

/** [[DetailPane]]'s own `list_tracks` (C3 §3.2) fetch state, for
 *  [[MetadataForm]]'s venue pre-fill and Venue autocomplete. Independent of
 *  `sessionDetail`'s own fetch — a `list_tracks` failure narrows the
 *  metadata form (no track-derived venue fallback, no suggestions) rather
 *  than blocking the rest of the pane. */
type TracksState =
  | { status: "loading" }
  | { status: "ready"; tracks: TrackSummary[] }
  | { status: "error"; text: string };

type TracksAction = { type: "loaded"; tracks: TrackSummary[] } | { type: "failed"; text: string };

function tracksReducer(_state: TracksState, action: TracksAction): TracksState {
  switch (action.type) {
    case "loaded":
      return { status: "ready", tracks: action.tracks };
    case "failed":
      return { status: "error", text: action.text };
  }
}

/**
 * "This session's start time is unknown — set it" (C1 §3.1/§6, C3 §3.3 `set_session_start`). Shown only when the
 * catalogued start is `0`, meaning no importer — GPS back-fill included — could determine one. The value the user types
 * is stored in `session.json` with `timestamp_source: "user"`; `data.parquet` is never rewritten, because it is a
 * function of (blob, importer version) and never of a human.
 */
function UnknownStartPrompt({ detail, onSaved }: { detail: SessionDetail; onSaved: (d: SessionDetail) => void }) {
  const [value, setValue] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const parsed = parseStartInput(value);

  const handleSave = () => {
    if (parsed === null) return;
    setSaving(true);
    setErrorText(null);
    setSessionStart(detail.session_id, parsed)
      .then((updated) => {
        setSaving(false);
        onSaved(updated);
      })
      .catch((e: unknown) => {
        setSaving(false);
        setErrorText(describeLibraryError(e));
      });
  };

  return (
    <NoteBlock className="flex flex-col gap-2">
      <span className="font-mono text-sm text-fg">
        This session's start time is unknown — the log carried no clock and no GPS fix to recover one from. Set it:
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="datetime-local"
          className="w-56"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Session start time"
        />
        <Button type="button" size="sm" onClick={handleSave} disabled={parsed === null || saving}>
          Set start time
        </Button>
      </div>
      {errorText !== null && (
        <span role="alert" className="font-mono text-sm text-brand-accent">
          {errorText}
        </span>
      )}
    </NoteBlock>
  );
}

/**
 * The Data tab's session detail pane, over one `toDetailView` result (C3 §3.2's `get_session` + `list_laps`), plus its
 * own `list_tracks` fetch for [[MetadataForm]]. The header carries a colour picker for this session's own `{ kind:
 * "session" }` window when one is selected, and [[LapTable]]'s rows are clickable and each carry their own picker when
 * selected as a `{ kind: "lap" }` window.
 */
export function DetailPane({ view, detail, lapsErrorText, selection, onWindowsChange, onSetColour, onMetadataSaved, onCreateTrack, onClose, phone }: DetailPaneProps) {
  const [tracksState, tracksDispatch] = useReducer(tracksReducer, { status: "loading" });

  // This session's own windows only — a colour picker or a lap-row click
  // never touches another session's window, and `findIndex` below needs the
  // index *into the whole `selection` array* (`SET_WINDOW_COLOUR`'s shape),
  // not an index into this filtered subset.
  const sessionWindowIndex = selection.findIndex((w) => w.sessionId === view.sessionId && w.span.kind === "session");
  const selectedLapNumbers = selectedLapNumbersOf(selection, view.sessionId);
  const lapWindowIndex = (lapNumber: number) =>
    selection.findIndex((w) => w.sessionId === view.sessionId && w.span.kind === "lap" && w.span.lapNumber === lapNumber);

  const openNotes = () => dispatchRideFlow({ type: "OPEN", key: sessionKey(detail.session_id), expanded: true });

  const handleLapClick = (lapNumber: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    onWindowsChange(lapRowClicked(selection, view.sessionId, lapNumber, modifierFromClick(e)));
  };

  const loadTracks = useCallback((isCancelled: () => boolean) => {
    listTracks()
      .then((tracks) => {
        if (isCancelled()) return;
        tracksDispatch({ type: "loaded", tracks });
      })
      .catch((e: unknown) => {
        if (isCancelled()) return;
        tracksDispatch({ type: "failed", text: describeLibraryError(e) });
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadTracks(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadTracks]);

  const trackNames = useMemo(() => new Map(tracksState.status === "ready" ? tracksState.tracks.map((t) => [t.track_id, t.name]) : []), [tracksState]);

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-3" role="region" aria-label="Session detail">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-mono text-sm font-medium text-fg">
          {phone === undefined ? `${view.venue} · ${view.eventName === "" ? "—" : view.eventName}` : detail.bike || "No bike set"}
        </h2>
        <div className="flex items-center gap-2">
          {/* The agent is told which session the user was looking at when they asked. */}
          {phone === undefined && <AskAnAgentButton variant="icon" context={{ session_id: detail.session_id }} />}
          {phone === undefined && sessionWindowIndex !== -1 && (
            <ColourPicker
              label="Session colour"
              colour={selection[sessionWindowIndex].colour}
              onChange={(token) => onSetColour(sessionWindowIndex, token)}
            />
          )}
          {phone === undefined ? (
            <IconBtn icon={XIcon} label="Close" onClick={onClose} />
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="Ride menu" className="grid size-11 place-items-center text-fg outline-none">
                <Ellipsis aria-hidden size={20} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-60">
                <DropdownMenuItem className="min-h-11 text-base" onSelect={openNotes}>
                  Ride notes and setup
                </DropdownMenuItem>
                {canExportFit(detail) && (
                  <DropdownMenuItem className="min-h-11 text-base" onSelect={onCreateTrack}>
                    Create track from this ride
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem className="min-h-11 text-base" disabled={phone.busy} onSelect={phone.onRescanTracks}>
                  Find laps again
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-11 text-base" disabled={phone.busy} onSelect={phone.onForget}>
                  Remove from library, keep the file
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-11 text-base text-brand-accent" disabled={phone.busy} onSelect={phone.onDelete}>
                  Delete ride and its file
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {shouldPromptForStart(detail) && <UnknownStartPrompt detail={detail} onSaved={onMetadataSaved} />}

      {phone !== undefined && (
        <Button type="button" emphasis="good" filled className="h-14 shrink-0 text-base" onClick={phone.onOpenWorkbook}>
          Open workbook
        </Button>
      )}
      {phone !== undefined ? (
        <Button type="button" className="h-12 shrink-0 text-base" onClick={phone.onAsk}>
          Ask about it
        </Button>
      ) : (
        <>
          <Button type="button" className="h-11 shrink-0" onClick={openNotes}>
            Ride notes and setup
          </Button>
          {canExportFit(detail) && (
            <FitExportButton sessionIds={[detail.session_id]} defaultName={fitExportFileName(detail.timestamp_utc_ms, detail.venue_name)} />
          )}
          <AddVideoButton detail={detail} onLinked={onMetadataSaved} />
          {canExportFit(detail) && (
            <Button type="button" size="sm" className="self-start" onClick={onCreateTrack}>
              Create track from this ride
            </Button>
          )}
        </>
      )}

      {/* On a phone the laps come first, being what the ride is opened for, and the rest is folded away. */}
      <Section title={phone === undefined ? "Metadata" : "Ride details"} folds={phone !== undefined} className="max-[599px]:order-2">
        {tracksState.status === "error" && (
          <NoteBlock className="border-brand-accent text-brand-accent">
            Couldn't load tracks for the venue autocomplete ({tracksState.text}); metadata is still editable.
          </NoteBlock>
        )}
        <MetadataForm detail={detail} tracks={tracksState.status === "ready" ? tracksState.tracks : []} onSaved={onMetadataSaved} />
      </Section>

      <Section title="Channels" folds={phone !== undefined} className="max-[599px]:order-3">
        {view.channels.length === 0 ? (
          <p className="font-mono text-sm text-fg-dim">No channels recorded for this session.</p>
        ) : (
          <Table>
            <BrandTableHeader>
              <TableRow>
                <TableHead>Channel</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead>Unit</TableHead>
                <TableHead>Samples</TableHead>
                <TableHead>Nominal rate</TableHead>
              </TableRow>
            </BrandTableHeader>
            <TableBody>
              {view.channels.map((c) => (
                <TableRow key={c.channelId}>
                  <TableCell>{c.channelId}</TableCell>
                  <TableCell>{c.sourceKind}</TableCell>
                  <TableCell>{c.channelKind}</TableCell>
                  <TableCell>{c.unit}</TableCell>
                  <TableCell>{c.sampleCount}</TableCell>
                  {/* Metadata only — never used to synthesize time (C1 §3.5). */}
                  <TableCell>{c.nominalRateHz} Hz (metadata only, not used for timing)</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title="Laps" folds={false} className="max-[599px]:order-1">
        {lapsErrorText !== null ? (
          <p role="alert" className="font-mono text-sm text-brand-accent">
            {lapsErrorText}
          </p>
        ) : (
          <LapTable
            laps={view.laps}
            trackNames={trackNames}
            phone={phone !== undefined}
            selectedLapNumbers={selectedLapNumbers}
            onLapClick={handleLapClick}
            colourFor={(lapNumber) => {
              const index = lapWindowIndex(lapNumber);
              return index === -1 ? null : selection[index].colour;
            }}
            onColourChange={(lapNumber, token) => {
              const index = lapWindowIndex(lapNumber);
              if (index !== -1) onSetColour(index, token);
            }}
          />
        )}
      </Section>
    </div>
  );
}

/** One headed part of the pane, closed until its head is tapped if it folds. */
function Section({ title, folds, className, children }: { title: string; folds: boolean; className: string; children: ReactNode }) {
  if (!folds) {
    return (
      <div className={cn("flex flex-col gap-2", className)}>
        <SectionHead>{title}</SectionHead>
        {children}
      </div>
    );
  }
  return (
    <Collapsible className={className}>
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 border-t border-rule text-left text-base text-fg">
        <ChevronRight aria-hidden size={16} className="transition-transform group-data-[state=open]:rotate-90" />
        {title}
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2 pb-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}
