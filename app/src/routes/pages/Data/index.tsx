import { ChevronRightIcon, DatabaseIcon, WrenchIcon, ListFilter } from "lucide-react";
import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { createPortal } from "react-dom";

import { useSidebarSlotNode } from "../../../shell/sidebarSlot";

import { NoteBlock } from "../../../components/brand/NoteBlock";
import { DenseRow, TableHeader as BrandTableHeader } from "../../../components/brand/DenseRow";
import { BrandSheet } from "../../../components/brand/BrandSheet";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../../../components/ui/collapsible";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { deleteSession, getSession, listLaps, listSessions, rescanTracks, type LapSummary, type SessionDetail, type SessionSummary } from "../../../ipc/catalog";
import { startRebuildJob, whenRebuildFinishes } from "../../../ipc/rebuild_job";
import { useCatalogRevision } from "../../../state/catalogRevision";
import { useAppState } from "../../../state/AppState";
import { lapKindMark } from "../../../state/lapKind";
import type { SelectionWindow } from "../../../state/selection";
import { ActiveChips } from "./ActiveChips";
import { NewRidesSection } from "./NewRidesSection";
import NotesSheet from "../Device/NotesSheet";
import SyncSection from "../Settings/SyncSection";
import { runCommand, useCommand } from "../../../shell/commandRegistry";
import { MENU_COMMAND_IDS } from "../../../shell/menuModel";
import { prefsStore } from "../Settings/appPrefsStore";
import { DetailPane } from "./DetailPane";
import { dataLayout } from "./layout";
import { formatLapTimeMs } from "./format";
import { MaintenancePanel } from "./MaintenancePanel";
import { describeIpcError } from "./errors";
import { facetCounts, matchesFilters } from "./facets";
import { FilterRail } from "./FilterRail";
import { activeCount, filtersReducer, initialFilters } from "./filters";
import { ImportPanel } from "./ImportPanel";
import {
  initialMaintenanceState,
  maintenanceReducer,
  runDeleteSession,
  runForgetSession,
  runRebuildCatalog,
  runRescanSessions,
  runRescanTracks,
  startMaintenanceAction,
} from "./maintenance";
import { toDetailView } from "./sessionDetail";
import { lapRowClicked, selectedLapNumbersOf } from "./lapSelection";
import { dropDeletedSessionWindows, groupKeyOf, modifierFromClick, sessionRowClicked, toSessionRow, type SessionRow } from "./sessionRow";
import { compareSessions, sortFieldsForView, type SortField } from "./sort";
import { TrackEditor } from "./TrackEditor";
import { TrackResults } from "./TrackResults";
import { PushMenu } from "./PushMenu";
import { FitExportButton } from "./FitExportButton";
import { mergedFitExportFileName } from "./fitExport";
import { useSessionPush } from "./useSessionPush";
import { visibleSelectedIds } from "../Settings/peerLibraryState";
import type { PeerStatus } from "../../../ipc/sync";

/** The session detail pane's own fetch state — separate from the sessions
 *  list's `State` above, and from `AppState.selection` (which only tracks
 *  *which* session id is selected, not the fetch in flight for it). */
type DetailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; detail: SessionDetail; laps: LapSummary[]; lapsErrorText: string | null }
  | { status: "error"; text: string };

type DetailAction =
  | { type: "detail-loading" }
  | { type: "detail-ready"; detail: SessionDetail; laps: LapSummary[]; lapsErrorText: string | null }
  | { type: "detail-failed"; text: string }
  | { type: "detail-closed" };

function detailReducer(_state: DetailState, action: DetailAction): DetailState {
  switch (action.type) {
    case "detail-loading":
      return { status: "loading" };
    case "detail-ready":
      return { status: "ready", detail: action.detail, laps: action.laps, lapsErrorText: action.lapsErrorText };
    case "detail-failed":
      return { status: "error", text: action.text };
    case "detail-closed":
      return { status: "idle" };
  }
}

type State =
  | { status: "loading" }
  | { status: "ready"; sessions: SessionSummary[] }
  | { status: "error"; text: string };

type Action =
  | { type: "loaded"; sessions: SessionSummary[] }
  | { type: "failed"; text: string };

function reducer(_state: State, action: Action): State {
  switch (action.type) {
    case "loaded":
      return { status: "ready", sessions: action.sessions };
    case "failed":
      return { status: "error", text: action.text };
  }
}

/** Field labels for the sort chooser — idl0's `DataSortFieldX.label`. */
const FIELD_LABELS: Record<SortField, string> = {
  date: "Date",
  bestLap: "Best lap",
  duration: "Duration",
  lapCount: "Lap count",
  lastRidden: "Last ridden",
  name: "Name",
};

/** One date·venue group of session rows, in first-seen order over the
 *  already-sorted `rows` — a pure display grouping over `SessionRow.groupKey`
 *  (`sessionRow.ts`, untouched by this restyle). */
interface SessionGroup {
  groupKey: string;
  rows: SessionRow[];
}

/** Groups `rows` by `groupKeyOf`, preserving the order each group's first
 *  member appears in `rows` — so a list already sorted by date reads as
 *  contiguous date·venue groups, and a list sorted by another field still
 *  groups every same-key row together rather than duplicating the group
 *  header. */
function groupSessionRows(rows: SessionRow[]): SessionGroup[] {
  const groups = new Map<string, SessionRow[]>();
  for (const row of rows) {
    const key = groupKeyOf(row);
    const existing = groups.get(key);
    if (existing === undefined) {
      groups.set(key, [row]);
    } else {
      existing.push(row);
    }
  }
  return [...groups.entries()].map(([groupKey, groupRows]) => ({ groupKey, rows: groupRows }));
}

/** The current `window.innerWidth`, updated on `resize` — the same pattern
 *  `shell/AppShell.tsx`'s `useWindowWidth` and `Toaster.tsx`'s `usePosition`
 *  use for their own pure width-to-layout functions. Width-dependent layout
 *  itself lives in the pure `dataLayout`; this hook is only the resize
 *  listener that feeds it. */
function useWindowWidth(): number {
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 1200 : window.innerWidth));

  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return width;
}

/** One session row, plus (only when it is the *focused* row — the one the
 *  right-hand `DetailPane` is open on) its laps as recessed sub-rows on the
 *  same column grid (UI-DIRECTION "Data"). Selection (S1 Task 12,
 *  R111/R115) is now multi-window: the gutter checkbox reflects `checked` —
 *  whether *this session's own* `{ kind: "session" }` window is in
 *  `AppState.selection` — independently of `expanded`, which is only about
 *  which row's detail is open (one at a time, idl0-parity). A click still
 *  both toggles the window (via `onSelect`'s modifier) and opens the
 *  detail pane, matching idl0's single-click-does-both behaviour; the
 *  modifier keys (shift/ctrl/cmd) only change *how* the window combines
 *  with the rest of the selection (`sessionRow.ts`'s `modifierFromClick`).
 *  The checkbox is a plain multi-select (Isaac, 2026-12-01): it toggles this
 *  session in or out of the selection and opens nothing, so ticking several
 *  works without modifier keys, on a phone too.
 *  Lap sub-rows select their lap exactly as `DetailPane`'s `LapTable` does
 *  (`lapSelection.ts`'s `lapRowClicked`; 2026-11-23: a click here used to do
 *  nothing, which read as a broken lap pick), sourced from the same
 *  `detailView` the `DetailPane` on the right already fetched, rather than
 *  a second per-row `listLaps` call. */
function SessionRowView({
  row,
  checked,
  expanded,
  onSelect,
  onToggle,
  laps,
  lapsErrorText,
  selectedLapNumbers,
  onLapSelect,
  pushTargets,
  pushBusy,
  onPush,
  phone,
}: {
  row: SessionRow;
  /** Phone widths: the row is two lines of text, and tapping it opens the
   *  ride, whose laps are there rather than under the row. */
  phone: boolean;
  /** Whether this session's own `{ kind: "session" }` window is currently
   *  selected — drives the checkbox and the gutter bar. */
  checked: boolean;
  /** Whether this row's detail pane is the one open on the right — drives
   *  the inline lap sub-rows. */
  expanded: boolean;
  onSelect: (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => void;
  /** The checkbox was ticked or unticked: toggle this session's window only. */
  onToggle: () => void;
  /** Non-null only when `expanded` and the detail fetch for this session has
   *  resolved with laps. */
  laps: ReturnType<typeof toDetailView>["laps"] | null;
  lapsErrorText: string | null;
  /** Lap numbers of this session selected as `{ kind: "lap" }` windows. */
  selectedLapNumbers: ReadonlySet<number>;
  /** A lap sub-row was clicked, with the click's modifier keys. */
  onLapSelect: (lapNumber: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => void;
  /** Online paired devices a push can go to; empty hides the push icon. */
  pushTargets: readonly PeerStatus[];
  /** True while a push is running. */
  pushBusy: boolean;
  /** Pushes this row's session to the chosen device. */
  onPush: (peerId: string) => void;
}) {
  return (
    <div className="flex flex-col">
      <DenseRow
        selected={checked}
        role="row"
        tabIndex={0}
        aria-selected={checked}
        className="cursor-pointer px-3"
        onClick={(e) => onSelect({ shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey })}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          onSelect({ shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey });
        }}
      >
        <Checkbox
          checked={checked}
          onCheckedChange={() => onToggle()}
          onClick={(e) => e.stopPropagation()}
          aria-label={checked ? "Selected" : "Select session"}
          className="shrink-0 data-[state=unchecked]:opacity-50"
        />
        {phone ? (
          <span className="flex min-h-14 min-w-0 flex-1 flex-col justify-center">
            <span className="flex justify-between gap-2 text-base text-fg">
              <span>{row.timeText}</span>
              <span>{row.lapCountText === "1" ? "1 lap" : `${row.lapCountText} laps`}</span>
            </span>
            <span className="flex justify-between gap-2 text-sm text-fg-dim">
              <span className="truncate">{row.bikeText === "" ? "No bike set" : row.bikeText}</span>
              <span>{row.durationText}</span>
            </span>
          </span>
        ) : (
          <>
            <span className="w-16 shrink-0 font-mono text-sm text-fg">{row.timeText}</span>
            <span className="flex-[2] font-mono text-sm text-fg">{row.riderText === "" ? "—" : row.riderText}</span>
            <span className="flex-[2] font-mono text-sm text-fg-dim">{row.bikeText === "" ? "—" : row.bikeText}</span>
            <span className="w-20 shrink-0 font-mono text-sm text-fg-dim">{row.durationText}</span>
            <span className="w-14 shrink-0 font-mono text-sm text-fg-dim">{row.lapCountText}</span>
            <Badge className="shrink-0">.{row.sourceFormat}</Badge>
            <PushMenu targets={pushTargets} busy={pushBusy} variant="icon" onPush={onPush} />
          </>
        )}
      </DenseRow>
      {!phone && expanded && laps !== null && (
        <div className="flex flex-col bg-surface-2 pl-9">
          {lapsErrorText !== null ? (
            <p role="alert" className="px-3 py-1.5 font-mono text-xs text-brand-accent">
              {lapsErrorText}
            </p>
          ) : laps.length === 0 ? (
            <p className="px-3 py-1.5 font-mono text-xs text-fg-dim">No laps recorded for this session.</p>
          ) : (
            laps.map((lap) => (
              <div
                key={lap.lapNumber}
                role="row"
                tabIndex={0}
                aria-selected={selectedLapNumbers.has(lap.lapNumber)}
                className={`flex cursor-pointer items-center gap-2 border-l-[3px] px-3 py-1 font-mono text-xs hover:text-fg ${selectedLapNumbers.has(lap.lapNumber) ? "border-l-good text-fg" : "border-l-transparent text-fg-dim"}`}
                onClick={(e) => onLapSelect(lap.lapNumber, { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey })}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  onLapSelect(lap.lapNumber, { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey });
                }}
              >
                <span className="w-10 shrink-0">Lap {lap.lapNumber}</span>
                <span className="w-16 shrink-0">{lap.lapTimeMs === null ? "—" : formatLapTimeMs(lap.lapTimeMs)}</span>
                {lapKindMark(lap.kind) !== null && <Badge className="shrink-0">{lapKindMark(lap.kind)}</Badge>}
                {lap.isReference && <Badge className="shrink-0">best</Badge>}
                {lap.ignored && <Badge className="shrink-0">ignored</Badge>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/** Data tab: the sessions result list, filter rail and active-filter chips,
 *  plus the Tracks table (Task 6) behind a view toggle. Sessions loads once
 *  on mount from the catalog's `list_sessions` (C3 §3.2); Tracks
 *  (`TrackResults`) owns its own `list_tracks` fetch. Facets, filtering and
 *  the filter rail apply to the Sessions view only — no Track facet at
 *  wave 2 (R53 Data Q2/R54): a `SessionSummary` carries no track linkage,
 *  so a Tracks-view facet over sessions data would be a trap, not a filter.
 *  Filtering, sorting and facet counts are all local recomputation over the
 *  already-fetched list — no IPC on the interaction path (CLAUDE.md §2).
 *
 *  Layout follows `dataLayout` (UI-DIRECTION "Data"): a docked 280 px
 *  `FilterRail` and 320 px `DetailPane` on wide, flexible docked panels on
 *  medium, and `Sheet`s (filter bar + full-height detail) on narrow. */
export default function Data() {
  const [state, dispatch] = useReducer(reducer, { status: "loading" });
  const [filters, filterDispatch] = useReducer(filtersReducer, initialFilters);
  const [detailState, detailDispatch] = useReducer(detailReducer, { status: "idle" });
  const [maintenanceState, maintenanceDispatch] = useReducer(maintenanceReducer, initialMaintenanceState);
  const [maintenancePanelOpen, setMaintenancePanelOpen] = useState(false);
  /** The track editor (track editor spec §1), open over the whole tab: on
   *  a ride ("Create track from this ride") or on a track ("Edit gates on
   *  map"); `null` when closed. */
  const [trackEditor, setTrackEditor] = useState<{ sessionId: string | null; trackId: string | null; hasSpeed: boolean } | null>(null);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [bikeNotesOpen, setBikeNotesOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [detailSheetOpen, setDetailSheetOpen] = useState(false);
  const [appState, appDispatch] = useAppState();
  const selection = appState.selection;
  const sessionPush = useSessionPush();
  /** The sessions ticked in the list (their whole-session windows), for the
   *  toolbar's multi-push. */
  const tickedSessionIds = useMemo(
    () => selection.filter((w) => w.span.kind === "session").map((w) => w.sessionId),
    [selection],
  );
  /** The session whose detail pane is open on the right — separate from
   *  `AppState.selection` (S1 Task 12, R111/R115): selection is now a
   *  multi-window list, but only one row's detail is shown at a time
   *  (idl0-parity). A row click always focuses that row regardless of
   *  modifier, even when the modifier means "add" or "toggle" for the
   *  selection itself. */
  const [focusedSessionId, setFocusedSessionId] = useState<string | null>(null);
  /** R117 item 5: set once when `loadSessions` finds that a selected
   *  session's windows had to be dropped (deleted/forgotten/rebuilt away) —
   *  shown as a one-time banner, cleared by the close button or the next
   *  drop. Not re-derived from `state`/`selection` on every render, so
   *  dismissing it stays dismissed until the next real drop. */
  const [deletedSessionNotice, setDeletedSessionNotice] = useState<string | null>(null);
  const width = useWindowWidth();
  const layout = dataLayout(width);
  const phone = layout.rail === "sheet";

  /** Fetches `list_sessions` and applies the result, ignoring a stale
   *  response if the caller has already unmounted/moved on. */
  const loadSessions = useCallback((isCancelled: () => boolean) => {
    listSessions()
      .then((sessions) => {
        if (isCancelled()) return;
        dispatch({ type: "loaded", sessions });
      })
      .catch((e: unknown) => {
        if (isCancelled()) return;
        dispatch({ type: "failed", text: describeIpcError(e).text });
      });
  }, []);

  // On mount and whenever the library's index changes, whoever changed it:
  // an import, a sync, the launch index job (lap counts), a rebuild, a
  // delete (`catalog_changed`, C3 §3.2).
  const catalogRev = useCatalogRevision();
  useEffect(() => {
    let cancelled = false;
    loadSessions(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadSessions, catalogRev]);

  // R117 item 5: whenever the fetched session list changes (mount, and every
  // `catalog_changed`: import, delete/forget, rescan, rebuild),
  // drop any selected window whose session is no longer in the catalog and
  // say so once. Pure data dependencies only (`state`, `selection`) —
  // no IPC, no function-prop dependency (operating brief §4's tightening).
  useEffect(() => {
    if (state.status !== "ready") return;
    const existingIds = new Set(state.sessions.map((s) => s.session_id));
    const result = dropDeletedSessionWindows(selection, existingIds);
    if (result.droppedCount === 0) return;
    appDispatch({ type: "SET_WINDOWS", windows: result.windows });
    setDeletedSessionNotice(
      result.droppedCount === 1
        ? "A selected session was deleted and removed from your selection."
        : `${result.droppedCount} selected sessions were deleted and removed from your selection.`,
    );
  }, [state, selection, appDispatch]);

  /** Toolbar's "Rebuild catalog" — the one real maintenance action
   *  (IPC-driving click delegates to [[startMaintenanceAction]], the pure
   *  driver — operating brief §4's rule). The sessions list reloads on the
   *  rebuild's own `catalog_changed`. */
  const handleRebuildCatalog = () => {
    startMaintenanceAction(maintenanceState, "rebuild_catalog", runRebuildCatalog(startRebuildJob, whenRebuildFinishes), maintenanceDispatch);
  };

  /** Toolbar's "Delete session" (IPC need 3, stubbed) — idl0's blob-deleting
   *  variant. Confirmed first: it is destructive the moment `delete_session`
   *  lands, so the confirmation is built now rather than added later
   *  alongside the real wiring (this task's brief). */
  const handleDeleteSession = () => {
    if (focusedSessionId === null) return;
    // TODO(idl0): replace window.confirm() with the shell's in-app modal once one exists
    if (!window.confirm("Delete this session and its source file? This cannot be undone.")) return;
    startMaintenanceAction(maintenanceState, "delete_session", runDeleteSession(deleteSession, focusedSessionId, true), (a) => {
      maintenanceDispatch(a);
      if (a.type === "SUCCEEDED") closeDetail();
    });
  };

  /** Toolbar's "Forget session" — idl0's non-blob-deleting variant, mapped
   *  onto the same `deleteSession` (C3 §3.2) with `deleteBlob: false`
   *  rather than a fourth call site. */
  const handleForgetSession = () => {
    if (focusedSessionId === null) return;
    // TODO(idl0): replace window.confirm() with the shell's in-app modal once one exists
    if (!window.confirm("Remove this session from the catalog? Its source file is kept.")) return;
    startMaintenanceAction(maintenanceState, "forget_session", runForgetSession(deleteSession, focusedSessionId), (a) => {
      maintenanceDispatch(a);
      if (a.type === "SUCCEEDED") closeDetail();
    });
  };

  /** `MetadataForm`'s `onSaved`: `save_session_metadata` (C3 §3.2) already
   *  re-reads and returns the file's own canonical `SessionDetail`, so this
   *  redraws the detail pane from that rather than from what the form
   *  hoped it wrote. The sessions list reloads on its own: the command
   *  re-indexes the session's catalog row (`catalog_changed`). */
  const handleMetadataSaved = (detail: SessionDetail) => {
    if (detailState.status === "ready") {
      detailDispatch({ type: "detail-ready", detail, laps: detailState.laps, lapsErrorText: detailState.lapsErrorText });
    }
  };

  /** Toolbar's "Rescan tracks" (C3 §3.2, ruling R83/L2b Task 8) — re-runs
   *  visit/lap detection for the selected session against the current track
   *  library and rewrites its `session.json`. Not destructive in the
   *  "loses data" sense (idl0's own semantics: a rescan corrects lap/track
   *  attribution, it does not delete a recording), so unlike delete/forget
   *  it is not behind a confirm dialog. Redraws the detail pane from
   *  canonical truth afterward via [[loadDetail]], since laps/sectors/
   *  neutral-zone visits and any cleared lap flags may all have changed. */
  const handleRescanTracks = () => {
    if (focusedSessionId === null) return;
    startMaintenanceAction(maintenanceState, "rescan_tracks", runRescanTracks(rescanTracks, focusedSessionId), (a) => {
      maintenanceDispatch(a);
      if (a.type === "SUCCEEDED") loadDetail(focusedSessionId, () => false);
    });
  };

  /** `TrackDetailPane`'s "Rescan N sessions" action, offered after a
   *  `save_track`/`delete_track` names `stale_session_ids` (C3 §3.2,
   *  ruling R86). Goes through the same [[startMaintenanceAction]] driver
   *  as every other toolbar action; a no-op when `sessionIds` is empty
   *  (nothing to rescan). Does not redraw the session detail pane — the
   *  Tracks view has no session selected — so only the toolbar's own
   *  result line reflects the outcome. */
  const handleRescanSessions = (sessionIds: string[]) => {
    if (sessionIds.length === 0) return;
    startMaintenanceAction(maintenanceState, "rescan_sessions", runRescanSessions(rescanTracks, sessionIds), maintenanceDispatch);
  };

  /** Fetches `get_session` + `list_laps` in parallel for `sessionId` (R53
   *  Data Q3; C3 §4: both are settle-bound, never a hover/pan/zoom handler).
   *  A `list_laps` rejection with kind `not_found` is not an error for this
   *  pane (R53 Q4: laps aren't indexed for most sessions at wave 2) — it
   *  renders as an empty lap table, not a banner. Shared by the
   *  selection-settle effect below and `handleRescanTracks`, which must
   *  redraw the same pane from canonical truth after a rescan rewrites
   *  `session.json`. */
  const loadDetail = useCallback((sessionId: string, isCancelled: () => boolean) => {
    detailDispatch({ type: "detail-loading" });

    const lapsAttempt: Promise<{ laps: LapSummary[]; errorText: string | null }> = listLaps(sessionId)
      .then((laps) => ({ laps, errorText: null }))
      .catch((e: unknown) => {
        const described = describeIpcError(e);
        return { laps: [], errorText: described.kind === "not_found" ? null : described.text };
      });

    Promise.all([getSession(sessionId), lapsAttempt])
      .then(([detail, lapsResult]) => {
        if (isCancelled()) return;
        detailDispatch({ type: "detail-ready", detail, laps: lapsResult.laps, lapsErrorText: lapsResult.errorText });
      })
      .catch((e: unknown) => {
        if (isCancelled()) return;
        detailDispatch({ type: "detail-failed", text: describeIpcError(e).text });
      });
  }, []);

  useEffect(() => {
    if (focusedSessionId === null) {
      detailDispatch({ type: "detail-closed" });
      return;
    }

    let cancelled = false;
    loadDetail(focusedSessionId, () => cancelled);

    return () => {
      cancelled = true;
    };
  }, [focusedSessionId, loadDetail]);

  const sessions = state.status === "ready" ? state.sessions : [];

  const matching = useMemo(() => sessions.filter((s) => matchesFilters(s, filters)), [sessions, filters]);

  const counts = useMemo(() => facetCounts(sessions, filters), [sessions, filters]);

  const rows = useMemo(
    () =>
      [...matching].sort((a, b) => compareSessions(a, b, filters.sortField, filters.sortAscending)).map(toSessionRow),
    [matching, filters.sortField, filters.sortAscending],
  );

  const groups = useMemo(() => groupSessionRows(rows), [rows]);
  const focusedRow = rows.find((row) => row.sessionId === focusedSessionId);

  /** Ticked sessions that pass the current filters and search; hidden ticks
   *  stay ticked but are not pushed. */
  const selectedSessionIds = useMemo(
    () => visibleSelectedIds(tickedSessionIds, rows.map((r) => r.sessionId)),
    [tickedSessionIds, rows],
  );

  const detailView = useMemo(
    () => (detailState.status === "ready" ? toDetailView(detailState.detail, detailState.laps) : null),
    [detailState],
  );

  /** Row selection (S1 Task 12, R111/R115): a click computes the next
   *  `AppState.selection` via `sessionRow.ts`'s `sessionRowClicked`
   *  (modifier-dependent replace/add/toggle over the session's own
   *  `{ kind: "session" }` window) and *always* focuses the clicked row's
   *  detail pane, regardless of modifier — the multi-select gesture is
   *  about which windows drive the charts, not which row's detail is open.
   *  Never dispatches a lap window here — that path is `DetailPane`'s
   *  `LapTable` (this task's other clickable-row surface). */
  const selectSession = (sessionId: string, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    appDispatch({ type: "SET_WINDOWS", windows: sessionRowClicked(selection, sessionId, modifierFromClick(e)) });
    setFocusedSessionId(sessionId);
    if (layout.detail === "sheet") setDetailSheetOpen(true);
  };

  /** The row checkbox (Isaac, 2026-12-01: a normal multi-select): adds or
   *  removes this session's window, leaving the rest of the selection and
   *  the open detail pane alone. */
  const toggleSession = (sessionId: string) => {
    appDispatch({ type: "SET_WINDOWS", windows: sessionRowClicked(selection, sessionId, "toggle") });
  };

  /** Closes the detail pane only — never touches `AppState.selection`
   *  (S1 Task 12: closing the pane a row opened is not the same gesture as
   *  deselecting that row's window; a chart built from a closed-pane
   *  session keeps showing it, exactly as decision 61 says it should until
   *  the window itself is toggled off). */
  const closeDetail = () => {
    setFocusedSessionId(null);
  };

  // Keeps the detail sheet open on a resize into the narrow layout while a
  // session is already selected (e.g. selected at wide, then the window
  // shrinks) — width-dependent, but reading `dataLayout`'s own pure result,
  // never deciding layout itself.
  useEffect(() => {
    if (layout.detail === "sheet" && focusedSessionId !== null) setDetailSheetOpen(true);
  }, [layout.detail, focusedSessionId]);

  const detailContent =
    detailState.status === "loading" ? (
      <p className="p-3 font-mono text-sm text-fg-dim">Loading session…</p>
    ) : detailState.status === "error" ? (
      <p role="alert" className="p-3 font-mono text-sm text-brand-accent">
        {detailState.text}
      </p>
    ) : detailState.status === "ready" && detailView !== null ? (
      <DetailPane
        view={detailView}
        detail={detailState.detail}
        lapsErrorText={detailState.lapsErrorText}
        selection={selection}
        onWindowsChange={(windows: SelectionWindow[]) => appDispatch({ type: "SET_WINDOWS", windows })}
        onSetColour={(index: number, colour: string) => appDispatch({ type: "SET_WINDOW_COLOUR", index, colour })}
        onMetadataSaved={handleMetadataSaved}
        onCreateTrack={() =>
          setTrackEditor({
            sessionId: detailState.detail.session_id,
            trackId: null,
            hasSpeed: detailState.detail.channels.some((c) => c.channel_id === "GPS_SpeedKmh" && c.sample_count > 0),
          })
        }
        onClose={closeDetail}
        phone={
          phone
            ? {
                // the sheet sits over every tab, so it closes with the switch
                onOpenWorkbook: () => {
                  closeDetail();
                  runCommand(MENU_COMMAND_IDS.goNotebook);
                },
                onRescanTracks: handleRescanTracks,
                onForget: handleForgetSession,
                onDelete: handleDeleteSession,
                busy: maintenanceState.status === "running",
              }
            : undefined
        }
      />
    ) : null;

  const railContent = <FilterRail filters={filters} counts={counts} dispatch={filterDispatch} />;

  /* The Data activity's sidebar (ruling R220 item 1). What goes there is
     the library's *tools* -- the filter rail -- and not the session list
     itself: the list is a seven-column table (time, rider, bike, duration,
     laps, source) and a 200-480 px strip cannot hold it without being
     redesigned into a different, much poorer control, which is a change to
     the Data tab rather than to the shell. Reported as the one place this
     lane did not move what R220 item 1 names; the list and its detail pane
     stay in the editor area, side by side, exactly as before.

     Where the shell has no sidebar (narrow widths, R220 item 3) the rail
     keeps its existing sheet/panel behaviour from `dataLayout.ts`. */
  const sidebarNode = useSidebarSlotNode("data");
  const railInSidebar = sidebarNode !== null && filters.view === "sessions";

  useCommand(MENU_COMMAND_IDS.libraryRebuild, maintenanceState.status !== "running", handleRebuildCatalog);
  useCommand(MENU_COMMAND_IDS.libraryMaintenance, true, () => {
    runCommand(MENU_COMMAND_IDS.goData);
    setMaintenancePanelOpen((open) => !open);
  });

  const maintenanceStatus = (
    <>
      {maintenanceState.status === "running" && <p className="font-mono text-sm text-fg-dim">Running {maintenanceState.action}…</p>}
      {maintenanceState.status === "done" && <p className="font-mono text-sm text-fg-dim">{maintenanceState.result}</p>}
      {maintenanceState.status === "failed" && (
        <p role="alert" className="font-mono text-sm text-brand-accent">
          {maintenanceState.error}
        </p>
      )}
    </>
  );

  const maintenanceToolbar = phone ? (
    maintenanceState.status !== "idle" && <div className="border-b border-rule px-3 py-2">{maintenanceStatus}</div>
  ) : (
    <div role="toolbar" aria-label="Maintenance" className="flex flex-wrap items-center gap-2 border-b border-rule px-3 py-2">
      <Button type="button" size="sm" onClick={handleRebuildCatalog} disabled={maintenanceState.status === "running"}>
        <DatabaseIcon /> Rebuild catalog
      </Button>
      <Button type="button" size="sm" onClick={handleDeleteSession} disabled={focusedSessionId === null || maintenanceState.status === "running"}>
        Delete session
      </Button>
      <Button type="button" size="sm" onClick={handleForgetSession} disabled={focusedSessionId === null || maintenanceState.status === "running"}>
        Forget session
      </Button>
      <Button type="button" size="sm" onClick={handleRescanTracks} disabled={focusedSessionId === null || maintenanceState.status === "running"}>
        Rescan tracks
      </Button>
      <Button
        type="button"
        size="sm"
        aria-pressed={maintenancePanelOpen}
        onClick={() => setMaintenancePanelOpen((open) => !open)}
      >
        <WrenchIcon /> {maintenancePanelOpen ? "Hide maintenance panel" : "Maintenance panel"}
      </Button>
      {maintenanceStatus}
    </div>
  );

  const sortControl = (
    <div role="toolbar" aria-label="Sort" className="flex items-center gap-2">
      <Select value={filters.sortField} onValueChange={(v) => filterDispatch({ type: "SET_SORT_FIELD", field: v as SortField })}>
        <SelectTrigger size="sm" aria-label="Sort by">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sortFieldsForView(filters.view).map((field) => (
            <SelectItem key={field} value={field}>
              {FIELD_LABELS[field]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button type="button" size="icon-sm" onClick={() => filterDispatch({ type: "TOGGLE_SORT_DIRECTION" })} aria-label="Toggle sort direction">
        {filters.sortAscending ? "↑" : "↓"}
      </Button>
    </div>
  );

  const viewAndSortToolbar = phone ? (
    /* The list's own controls: which list, what is in it, and the sync that
       moves it (one tap, Isaac 2026-10-16). Everything else is in the menu. */
    <div className="flex items-center justify-between gap-2 border-b border-rule px-3 py-1.5">
      <Tabs
        value={filters.view}
        onValueChange={(v) => (v === "bikes" ? runCommand(MENU_COMMAND_IDS.goSimulate) : filterDispatch({ type: "SET_VIEW", view: v as "sessions" | "tracks" }))}
      >
        <TabsList className="h-11">
          <TabsTrigger value="sessions" className="text-base">Rides</TabsTrigger>
          <TabsTrigger value="tracks" className="text-base">Tracks</TabsTrigger>
          <TabsTrigger value="bikes" className="text-base">Bikes</TabsTrigger>
        </TabsList>
      </Tabs>
      <span className="flex gap-2">
        <Button type="button" className="h-11 min-w-11 px-2" aria-label="Filter and sort" onClick={() => setFilterSheetOpen(true)}>
          <ListFilter /> {activeCount(filters) > 0 && activeCount(filters)}
        </Button>
        <Button type="button" className="h-11 px-3" onClick={() => setSyncOpen(true)}>
          Sync
        </Button>
      </span>
    </div>
  ) : (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-3 py-2">
      <Tabs value={filters.view} onValueChange={(v) => filterDispatch({ type: "SET_VIEW", view: v as "sessions" | "tracks" })}>
        <TabsList>
          <TabsTrigger value="sessions">Sessions</TabsTrigger>
          <TabsTrigger value="tracks">Tracks</TabsTrigger>
        </TabsList>
      </Tabs>
      {sortControl}
    </div>
  );

  if (state.status === "loading") {
    return <p className="p-4 font-mono text-sm text-fg-dim">Loading sessions…</p>;
  }

  if (state.status === "error") {
    return (
      <p role="alert" className="p-4 font-mono text-sm text-brand-accent">
        {state.text}
      </p>
    );
  }

  if (trackEditor !== null) {
    return (
      <TrackEditor
        sessionId={trackEditor.sessionId}
        trackId={trackEditor.trackId}
        hasSpeed={trackEditor.hasSpeed}
        onClose={() => setTrackEditor(null)}
        onSaved={() => undefined}
        onRescanSessions={handleRescanSessions}
      />
    );
  }

  return (
    <div className="flex h-full">
      {railInSidebar && sidebarNode !== null && createPortal(railContent, sidebarNode)}
      {!railInSidebar && filters.view === "sessions" && layout.rail === "docked" && (
        <div className="shrink-0 border-r border-rule" style={{ width: layout.railWidthPx ?? undefined }}>
          {railContent}
        </div>
      )}
      {!railInSidebar && filters.view === "sessions" && layout.rail === "panel" && (
        <div className="w-64 shrink-0 border-r border-rule">{railContent}</div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <NewRidesSection />

        {phone ? (
          <div className="px-3">
            <ImportPanel phone />
          </div>
        ) : (
          <div role="toolbar" aria-label="Import" className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-3 py-2">
            <ImportPanel />
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" onClick={() => setBikeNotesOpen(true)}>
                Bike notes
              </Button>
              {/* The core routine's sync step, one tap from the library
                  (Isaac, 2026-10-16): pair a phone by QR, or sync a paired one. */}
              <Button type="button" emphasis="accent" filled className="h-9 px-4" onClick={() => setSyncOpen(true)}>
                Sync
              </Button>
            </div>
          </div>
        )}
        {filters.view === "sessions" && selectedSessionIds.length >= (phone ? 1 : 2) && (
          <div role="toolbar" aria-label="Selected sessions" className="flex flex-wrap items-center gap-2 border-b border-rule px-3 py-2">
            <span className="font-mono text-xs text-fg-dim">{selectedSessionIds.length} selected</span>
            <FitExportButton
              sessionIds={selectedSessionIds}
              defaultName={mergedFitExportFileName(sessions.filter((s) => selectedSessionIds.includes(s.session_id)))}
              label="Export as one .fit"
            />
            {sessionPush.targets.length > 0 && (
              <PushMenu
                targets={sessionPush.targets}
                busy={sessionPush.busy}
                variant="toolbar"
                label={`Push ${selectedSessionIds.length} sessions to`}
                onPush={(peerId) => sessionPush.push(peerId, selectedSessionIds)}
              />
            )}
          </div>
        )}
        <NotesSheet open={bikeNotesOpen} onClose={() => setBikeNotesOpen(false)} bikeName={null} />
        <BrandSheet open={syncOpen} onOpenChange={setSyncOpen} title="Sync">
          {syncOpen && <SyncSection store={prefsStore} routeId="data" />}
        </BrandSheet>

        {deletedSessionNotice !== null && (
          <div role="status" className="flex items-center justify-between gap-2 border-b border-rule bg-surface-2 px-3 py-1.5">
            <NoteBlock className="border-brand-accent text-brand-accent">{deletedSessionNotice}</NoteBlock>
            <Button type="button" size="icon-sm" aria-label="Dismiss" onClick={() => setDeletedSessionNotice(null)}>
              ×
            </Button>
          </div>
        )}

        {maintenanceToolbar}
        {maintenancePanelOpen && <MaintenancePanel />}
        {viewAndSortToolbar}
        {filters.view === "sessions" && <ActiveChips filters={filters} dispatch={filterDispatch} />}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {filters.view === "tracks" ? (
            <TrackResults
              sortField={filters.sortField}
              sortAscending={filters.sortAscending}
              onRescanSessions={handleRescanSessions}
              onEditGates={(trackId) => setTrackEditor({ sessionId: null, trackId, hasSpeed: false })}
            />
          ) : rows.length === 0 ? (
            <p className="p-4 font-mono text-sm text-fg-dim">
              {sessions.length === 0 ? "No sessions yet — import a file." : "No matches. Try clearing filters."}
            </p>
          ) : (
            <div className="flex flex-col">
              {!phone && (
                <BrandTableHeader className="sticky top-0 z-10 bg-bg px-3">
                  <span className="w-4 shrink-0" aria-hidden />
                  <span className="w-16 shrink-0">Time</span>
                  <span className="flex-[2]">Rider</span>
                  <span className="flex-[2]">Bike</span>
                  <span className="w-20 shrink-0">Duration</span>
                  <span className="w-14 shrink-0">Laps</span>
                  <span className="w-16 shrink-0">Source</span>
                </BrandTableHeader>
              )}
              {groups.map((group) => (
                <Collapsible key={group.groupKey} defaultOpen>
                  <CollapsibleTrigger className="group flex w-full items-center gap-1.5 border-b border-rule bg-surface px-3 py-1.5 font-mono text-xs font-medium tracking-[var(--tracking-label)] text-fg-dim uppercase outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-focus">
                    <ChevronRightIcon className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90" aria-hidden />
                    <span>{phone ? group.groupKey.replace(" (none)", "") : group.groupKey}</span>
                    <span className="text-fg-faint">({group.rows.length})</span>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    {group.rows.map((row) => (
                      <SessionRowView
                        key={row.sessionId}
                        row={row}
                        phone={phone}
                        checked={selection.some((w) => w.sessionId === row.sessionId && w.span.kind === "session")}
                        expanded={row.sessionId === focusedSessionId}
                        onSelect={(e) => selectSession(row.sessionId, e)}
                        onToggle={() => toggleSession(row.sessionId)}
                        pushTargets={sessionPush.targets}
                        pushBusy={sessionPush.busy}
                        onPush={(peerId) => sessionPush.push(peerId, [row.sessionId])}
                        laps={row.sessionId === focusedSessionId && detailView !== null ? detailView.laps : null}
                        lapsErrorText={row.sessionId === focusedSessionId ? detailState.status === "ready" ? detailState.lapsErrorText : null : null}
                        selectedLapNumbers={selectedLapNumbersOf(selection, row.sessionId)}
                        onLapSelect={(lapNumber, e) => appDispatch({ type: "SET_WINDOWS", windows: lapRowClicked(selection, row.sessionId, lapNumber, modifierFromClick(e)) })}
                      />
                    ))}
                  </CollapsibleContent>
                </Collapsible>
              ))}
            </div>
          )}
        </div>
      </div>

      {filters.view === "sessions" && focusedSessionId !== null && layout.detail === "docked" && (
        <div className="shrink-0 border-l border-rule" style={{ width: layout.detailWidthPx ?? undefined }}>
          {detailContent}
        </div>
      )}
      {filters.view === "sessions" && focusedSessionId !== null && layout.detail === "panel" && (
        <div className="w-72 shrink-0 border-l border-rule">{detailContent}</div>
      )}

      {!railInSidebar && layout.rail === "sheet" && (
        <BrandSheet open={filterSheetOpen} onOpenChange={setFilterSheetOpen} title="Filter and sort">
          {sortControl}
          {filters.view === "sessions" && railContent}
        </BrandSheet>
      )}
      {layout.detail === "sheet" && (
        <BrandSheet
          open={detailSheetOpen && focusedSessionId !== null}
          onOpenChange={(open) => {
            setDetailSheetOpen(open);
            if (!open) closeDetail();
          }}
          title={phone && focusedRow !== undefined ? `${focusedRow.dateText}, ${focusedRow.timeText}` : "Session detail"}
          className="sm:max-w-full"
        >
          {detailContent ?? (
            <NoteBlock className="border-rule text-fg-dim">No session selected.</NoteBlock>
          )}
        </BrandSheet>
      )}
    </div>
  );
}
