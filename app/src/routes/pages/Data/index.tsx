import { ChevronRightIcon, DatabaseIcon, WrenchIcon, ListFilter } from "lucide-react";
import { useEffect, useMemo, useReducer, useState } from "react";
import { createPortal } from "react-dom";

import { sidebarSlots } from "../../../shell/slots";

import { NoteBlock } from "../../../components/brand/NoteBlock";
import { TableHeader as BrandTableHeader } from "../../../components/brand/DenseRow";
import { BrandSheet } from "../../../components/brand/BrandSheet";
import { Button } from "../../../components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../../../components/ui/collapsible";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { deleteSession, listSessions, rescanTracks, type SessionSummary } from "../../../ipc/catalog";
import { startRebuildJob, whenRebuildFinishes } from "../../../ipc/rebuild_job";
import { useAppState } from "../../../state/AppState";
import type { SelectionWindow } from "../../../state/selection";
import { windowWidth } from "../../../state/windowWidth";
import { ActiveChips } from "./ActiveChips";
import { NewRidesSection } from "./NewRidesSection";
import NotesSheet from "../Device/NotesSheet";
import SyncSection from "../Settings/SyncSection";
import { runCommand, useCommand } from "../../../shell/commandRegistry";
import { MENU_COMMAND_IDS } from "../../../shell/menuModel";
import { prefsStore } from "../../../state/prefs";
import { DetailPane } from "./DetailPane";
import { dataLayout } from "./layout";
import { MaintenancePanel } from "./MaintenancePanel";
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
import { dropDeletedSessionWindows, groupSessionRows, modifierFromClick, sessionRowClicked, toSessionRow, type ClickModifiers } from "./sessionRow";
import { compareSessions, sortFieldsForView, type SortField } from "./sort";
import { TrackEditor } from "./TrackEditor";
import { TrackResults } from "./TrackResults";
import { PushMenu } from "./PushMenu";
import { FitExportButton } from "./FitExportButton";
import { mergedFitExportFileName } from "./fitExport";
import { SessionListRow } from "./SessionListRow";
import { useCatalogList } from "./useCatalogList";
import { useSessionDetail } from "./useSessionDetail";
import { useSessionPush } from "./useSessionPush";
import { visibleSelectedIds } from "../Settings/peerLibraryState";

/** Field labels for the sort chooser — idl0's `DataSortFieldX.label`. */
const FIELD_LABELS: Record<SortField, string> = {
  date: "Date",
  bestLap: "Best lap",
  duration: "Duration",
  lapCount: "Lap count",
  lastRidden: "Last ridden",
  name: "Name",
};

const NO_SESSIONS: SessionSummary[] = [];

/** Data: the library's rides, filtered and sorted, with one open beside them;
 *  its tracks; and the import, sync and upkeep of both. */
export default function Data() {
  const state = useCatalogList(listSessions);
  const [filters, filterDispatch] = useReducer(filtersReducer, initialFilters);
  const [maintenanceState, maintenanceDispatch] = useReducer(maintenanceReducer, initialMaintenanceState);
  const [maintenancePanelOpen, setMaintenancePanelOpen] = useState(false);
  /** The track editor covers the screen while open: on a ride, or on a track. */
  const [trackEditor, setTrackEditor] = useState<{ sessionId: string | null; trackId: string | null; hasSpeed: boolean } | null>(null);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [bikeNotesOpen, setBikeNotesOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [appState, appDispatch] = useAppState();
  const selection = appState.selection;
  const sessionPush = useSessionPush();
  /** The sessions ticked in the list (their whole-session windows), for the
   *  toolbar's multi-push. */
  const tickedSessionIds = useMemo(
    () => selection.filter((w) => w.span.kind === "session").map((w) => w.sessionId),
    [selection],
  );
  /** The session open in the detail pane. A click on a row opens it, whatever
   *  the click does to the selection. */
  const [focusedSessionId, setFocusedSessionId] = useState<string | null>(null);
  const openDetail = useSessionDetail(focusedSessionId);
  /** Shown until dismissed, after a selected session has gone. */
  const [deletedSessionNotice, setDeletedSessionNotice] = useState<string | null>(null);
  const layout = dataLayout(windowWidth.use());
  const phone = layout.rail === "sheet";

  const sessions = state.status === "ready" ? state.value : NO_SESSIONS;

  // A selected session can be deleted, here or by a sync.
  useEffect(() => {
    if (state.status !== "ready") return;
    const existingIds = new Set(sessions.map((s) => s.session_id));
    const result = dropDeletedSessionWindows(selection, existingIds);
    if (result.droppedCount === 0) return;
    appDispatch({ type: "SET_WINDOWS", windows: result.windows });
    setDeletedSessionNotice(
      result.droppedCount === 1
        ? "A selected session was deleted and removed from your selection."
        : `${result.droppedCount} selected sessions were deleted and removed from your selection.`,
    );
  }, [state.status, sessions, selection, appDispatch]);

  const closeDetail = () => setFocusedSessionId(null);

  const handleRebuildCatalog = () => {
    startMaintenanceAction(maintenanceState, "rebuild_catalog", runRebuildCatalog(startRebuildJob, whenRebuildFinishes), maintenanceDispatch);
  };

  /** Runs `action` on the open session, then `after` if it went through. */
  const maintainOpen = (name: string, action: (sessionId: string) => () => Promise<string>, after: () => void) => {
    if (focusedSessionId === null) return;
    startMaintenanceAction(maintenanceState, name, action(focusedSessionId), (a) => {
      maintenanceDispatch(a);
      if (a.type === "SUCCEEDED") after();
    });
  };

  const handleDeleteSession = () => {
    // TODO(idl0): replace window.confirm() with the shell's in-app modal once one exists
    if (focusedSessionId === null || !window.confirm("Delete this session and its source file? This cannot be undone.")) return;
    maintainOpen("delete_session", (id) => runDeleteSession(deleteSession, id, true), closeDetail);
  };

  const handleForgetSession = () => {
    // TODO(idl0): replace window.confirm() with the shell's in-app modal once one exists
    if (focusedSessionId === null || !window.confirm("Remove this session from the catalog? Its source file is kept.")) return;
    maintainOpen("forget_session", (id) => runForgetSession(deleteSession, id), closeDetail);
  };

  const handleRescanTracks = () => maintainOpen("rescan_tracks", (id) => runRescanTracks(rescanTracks, id), openDetail.reload);

  /** For the sessions a saved or deleted track leaves out of date. */
  const handleRescanSessions = (sessionIds: string[]) => {
    if (sessionIds.length === 0) return;
    startMaintenanceAction(maintenanceState, "rescan_sessions", runRescanSessions(rescanTracks, sessionIds), maintenanceDispatch);
  };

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
    () => (openDetail.state?.status === "ready" ? toDetailView(openDetail.state.value.detail, openDetail.state.value.laps) : null),
    [openDetail.state],
  );

  const setWindows = (windows: SelectionWindow[]) => appDispatch({ type: "SET_WINDOWS", windows });

  const selectSession = (sessionId: string, e: ClickModifiers) => {
    setWindows(sessionRowClicked(selection, sessionId, modifierFromClick(e)));
    setFocusedSessionId(sessionId);
  };

  const detailState = openDetail.state;
  const detailContent =
    detailState?.status === "loading" ? (
      <p className="p-3 font-mono text-sm text-fg-dim">Loading session…</p>
    ) : detailState?.status === "error" ? (
      <p role="alert" className="p-3 font-mono text-sm text-brand-accent">
        {detailState.text}
      </p>
    ) : detailState?.status === "ready" && detailView !== null ? (
      <DetailPane
        view={detailView}
        detail={detailState.value.detail}
        lapsErrorText={detailState.value.lapsErrorText}
        selection={selection}
        onWindowsChange={setWindows}
        onSetColour={(index: number, colour: string) => appDispatch({ type: "SET_WINDOW_COLOUR", index, colour })}
        onMetadataSaved={openDetail.replace}
        onCreateTrack={() =>
          setTrackEditor({
            sessionId: detailState.value.detail.session_id,
            trackId: null,
            hasSpeed: detailState.value.detail.channels.some((c) => c.channel_id === "GPS_SpeedKmh" && c.sample_count > 0),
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

  // The filters go in the sidebar where there is one.
  const sidebarNode = sidebarSlots.data.use();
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
    // The rest is in the menu.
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
                      <SessionListRow
                        key={row.sessionId}
                        row={row}
                        phone={phone}
                        checked={selection.some((w) => w.sessionId === row.sessionId && w.span.kind === "session")}
                        expanded={row.sessionId === focusedSessionId}
                        onSelect={(e) => selectSession(row.sessionId, e)}
                        onToggle={() => setWindows(sessionRowClicked(selection, row.sessionId, "toggle"))}
                        pushTargets={sessionPush.targets}
                        pushBusy={sessionPush.busy}
                        onPush={(peerId) => sessionPush.push(peerId, [row.sessionId])}
                        laps={row.sessionId === focusedSessionId && detailView !== null ? detailView.laps : null}
                        lapsErrorText={row.sessionId === focusedSessionId && detailState?.status === "ready" ? detailState.value.lapsErrorText : null}
                        selectedLapNumbers={selectedLapNumbersOf(selection, row.sessionId)}
                        onLapSelect={(lapNumber, e) => setWindows(lapRowClicked(selection, row.sessionId, lapNumber, modifierFromClick(e)))}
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
          open={focusedSessionId !== null}
          onOpenChange={(open) => !open && closeDetail()}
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
