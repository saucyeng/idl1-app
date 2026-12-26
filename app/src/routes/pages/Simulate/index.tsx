import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/number-field";
import { SelectField } from "@/components/ui/select-field";
import type { BikeNaming } from "@/ipc/bikelog";
import { toIpcError } from "@/ipc/ipcError";
import type { P2, PhotoFrame, SetupPx } from "@/ipc/simulate";
import { resolveLayout } from "@/shell/layout";
import { getActiveRoute } from "@/shell/routeVisibility";
import { sidebarSlots } from "@/shell/slots";
import { isPhotoPath, PHOTO_EXTENSIONS } from "@/state/filePaths";
import { windowWidth } from "@/state/windowWidth";

import NotesSheet from "../Device/NotesSheet";
import { BikeTree } from "./BikeTree";
import { KinematicsPanel } from "./KinematicsPanel";
import { deleteVertex, insertVertex, movePoint, runFrame } from "./model";
import { ParamFamilies } from "./ParamFamilies";
import { PlaybackPanel } from "./PlaybackPanel";
import { SetupPanel } from "./SetupPanel";
import { Stage, type Overlays } from "./Stage";
import { SuspensionPanel } from "./SuspensionPanel";
import { BLANK_PPM, useBikeDocument } from "./useBikeDocument";
import { useKinematics } from "./useKinematics";
import { useSimRun } from "./useSimRun";

type Mode = "setup" | "kinematics" | "suspension" | "playback";

/** Simulate: the bike's photo with its linkage and drivetrain placed on it,
 *  what they do through the travel, and a played-back run of the chain. */
export default function SimulatePage() {
  const doc = useBikeDocument();
  const { bikes, bikeId, view, setup, axles, photo, blank, wheelbaseMm, setWheelbaseMm, status } = doc;
  const [mode, setMode] = useState<Mode>("setup");
  const [gear, setGear] = useState(5);
  const { kin, error: kinError, request: requestKin } = useKinematics(bikeId, view, setup, gear);
  // the bikes ticked to run with the open one
  const [compare, setCompare] = useState<ReadonlySet<string>>(new Set());
  const playback = useSimRun(doc, gear, compare, mode === "playback");

  // the open bike's effective parameters (geometry for the stage), and a
  // count bumped when a panel other than the families changes them
  const [params, setParams] = useState<Record<string, unknown>>({});
  const [paramsVersion, setParamsVersion] = useState(0);
  const [placing, setPlacing] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ kind: "roller" | "surface"; index: number } | null>(null);
  const [travelIndex, setTravelIndex] = useState(0);
  const [overlays, setOverlays] = useState<Overlays>({ axlePath: true, icPath: false, squat: false });

  const sidebar = sidebarSlots.simulate.use();
  const phone = windowWidth.use(resolveLayout) === "narrow";
  const [stageOpen, setStageOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const openBikeName = doc.bike?.name ?? null;

  const edit = (next: SetupPx) => {
    doc.setSetup(next);
    requestKin();
  };

  async function takePhoto(path: string): Promise<void> {
    if (!(await doc.takePhoto(path))) return;
    setPlacing("rear_axle");
    setMode("setup");
  }

  async function addPhoto(): Promise<void> {
    try {
      const path = await open({ multiple: false, filters: [{ name: "Photo", extensions: [...PHOTO_EXTENSIONS] }] });
      if (path !== null) await takePhoto(path);
    } catch (e) {
      doc.setStatus(toIpcError(e).message);
    }
  }

  async function confirmAxles(): Promise<void> {
    if (await doc.confirmAxles()) setPlacing(null);
  }

  // A photo dropped on the window while this screen shows: an open geometry
  // import takes it, otherwise it's the bike's photo.
  const geometryDropRef = useRef<((path: string) => void) | null>(null);
  const onDropRef = useRef(takePhoto);
  useEffect(() => {
    onDropRef.current = takePhoto;
  });
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type !== "drop" || getActiveRoute() !== "simulate") return;
        const dropped = event.payload.paths.find(isPhotoPath);
        if (dropped === undefined) return;
        if (geometryDropRef.current !== null) geometryDropRef.current(dropped);
        else void onDropRef.current(dropped);
      })
      .then((fn) => (cancelled ? fn() : (unlisten = fn)))
      .catch(() => {
        // not inside Tauri: no drops, Add photo still works
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  /** Changes one surface's line, without working the kinematics out again yet. */
  const editSurface = (from: SetupPx, index: number, change: (line: P2[]) => P2[]) =>
    doc.setSetup({ ...from, surfaces: from.surfaces.map((s, k) => (k === index ? { ...s, polyline_px: change(s.polyline_px) } : s)) });

  async function copyFrom(fromId: string, naming: BikeNaming, kind: "variant" | "copy"): Promise<void> {
    const made = await doc.copyFrom(fromId, naming, kind);
    setCompare((c) => new Set([...c, fromId, made]));
  }

  // --- what the stage shows ---
  const size = photo !== null ? { w: photo.w, h: photo.h } : { w: 450 + (setup?.wheelbase_m ?? wheelbaseMm / 1000) * BLANK_PPM + 350, h: 1200 };
  const frameOf: PhotoFrame | null =
    setup !== null && setup.points.rear_axle && setup.points.front_axle ? { rear_axle_px: setup.points.rear_axle, front_axle_px: setup.points.front_axle, wheelbase_m: setup.wheelbase_m } : null;
  const axleStep = setup === null && (photo !== null || blank);
  const stageSetup: SetupPx | null = setup ?? (axleStep && view ? { photo_file: null, wheelbase_m: wheelbaseMm / 1000, rear_travel_m: view.rear_travel_m, points: axles, rollers: [], surfaces: [], params: view.params } : null);
  // setup shows the bike as photographed; kinematics the chosen gear at the chosen travel
  const snapshot = mode === "setup" ? (kin?.drawn ?? null) : (kin?.snapshots[Math.min(travelIndex, (kin?.snapshots.length ?? 1) - 1)] ?? null);
  const rf = mode === "playback" && playback.shownRun !== null ? runFrame(playback.shownRun, playback.frame) : null;
  // fit the view to the rear of the bike (everything but the front axle), with room around it
  const placed = setup?.points ?? axles;
  const fitPts = Object.entries(placed)
    .filter(([k]) => setup === null || k !== "front_axle")
    .map(([, p]) => p);
  const fit =
    fitPts.length >= 2
      ? (() => {
          const xs = fitPts.map((p) => p[0]);
          const ys = fitPts.map((p) => p[1]);
          const pad = 0.25 * Math.max(...xs) - 0.25 * Math.min(...xs) + 40;
          return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad };
        })()
      : null;
  const fitKey = `${bikeId ?? ""}|${photo?.url ?? (blank ? "blank" : "")}|${setup === null ? "axles" : "setup"}`;
  const gears = (setup?.params.cassette_teeth ?? view?.params.cassette_teeth ?? []).map((t, i) => ({ value: String(i), label: `${i + 1} · ${t}T` }));

  const bikeTree = (
      <BikeTree
        bikes={bikes}
        activeId={bikeId}
        compare={compare}
        phone={phone ? { onOpenStage: () => setStageOpen(true), onNotes: () => setNotesOpen(true) } : undefined}
        onOpen={(id) => void doc.openBike(id)}
        onToggleCompare={(id) => setCompare((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
        onCreate={doc.makeBike}
        onCopy={copyFrom}
        families={
          <>
            {setup !== null ? <SetupPanel setup={setup} placing={placing} onPlacing={(key) => {
                setPlacing(key);
                // on a phone the point is placed on the stage, which is another screen
                if (key !== null) setStageOpen(true);
              }} onChange={edit} selected={selected} onSelect={setSelected} photoLinks={kin?.photo_links ?? null} /> : <p className="text-xs text-[var(--fg-dim)]">{photo !== null || blank ? "Click both axles on the stage first." : "Add a photo, or start on a blank canvas."}</p>}
            {bikeId !== null && (
              <ParamFamilies
                bikeId={bikeId}
                version={paramsVersion}
                onEffective={setParams}
                onWheelbase={(m) => setup !== null && edit({ ...setup, wheelbase_m: m })}
                onDropTarget={(fn) => (geometryDropRef.current = fn)}
              />
            )}
          </>
        }
      />
  );

  // A phone has no sidebar, so the bikes are this page's first screen and the
  // stage opens from one of them.
  if (phone && !stageOpen) {
    return (
      <div className="h-full overflow-y-auto">
        {status !== null && <p className="border-b border-[var(--rule)] px-3 py-2 text-sm text-[var(--fg-dim)]">{status}</p>}
        {bikeTree}
        <NotesSheet open={notesOpen} onClose={() => setNotesOpen(false)} bikeName={openBikeName} />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-end gap-3 border-b border-[var(--rule)] px-3 py-2">
        {phone && (
          <Button className="h-11" onClick={() => setStageOpen(false)}>
            <ChevronLeft /> Bikes
          </Button>
        )}
        <span className="self-center text-sm font-medium">{openBikeName ?? "No bike open"}{doc.dirty ? " •" : ""}</span>
        <div className="flex gap-1 max-[599px]:order-last max-[599px]:w-full max-[599px]:[&>button]:h-11 max-[599px]:[&>button]:flex-1 max-[599px]:[&>button]:px-1" role="tablist" aria-label="Simulate view">
          {(["setup", "kinematics", "suspension", "playback"] as const).map((m) => (
            <Button key={m} size="sm" role="tab" aria-selected={mode === m} filled={mode === m} emphasis={mode === m ? "good" : "normal"} disabled={m !== "setup" && setup === null} onClick={() => setMode(m)}>
              {m === "setup" ? "Setup" : m === "kinematics" ? "Kinematics" : m === "suspension" ? "Suspension" : "Playback"}
            </Button>
          ))}
        </div>
        {mode !== "setup" && gears.length > 0 && <SelectField label="Gear" value={String(Math.min(gear, gears.length - 1))} options={gears} onChange={(v) => setGear(Number(v ?? 0))} className="w-28" />}
        <div className="ml-auto flex items-end gap-2">
          <Button size="sm" onClick={() => void addPhoto()} disabled={bikeId === null}>
            {photo ? "Replace photo…" : "Add photo…"}
          </Button>
          <Button size="sm" filled emphasis="good" disabled={setup === null || !doc.dirty} onClick={() => void doc.save()}>
            Save
          </Button>
        </div>
      </div>
      {(status !== null || kinError !== null) && (
        <div className="border-b border-[var(--rule)] px-3 py-1 text-xs">
          {status !== null && <span className="mr-4 text-[var(--fg-dim)]">{status}</span>}
          {kinError !== null && setup !== null && <span className="text-[var(--accent)]">{kinError}</span>}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative min-h-[320px] flex-1">
          {stageSetup !== null || photo !== null ? (
            <Stage
              size={size}
              photoUrl={photo?.url ?? null}
              mode={mode === "suspension" ? "kinematics" : mode}
              geometry={params}
              setup={stageSetup}
              frame={frameOf ?? kin?.frame ?? null}
              snapshot={snapshot}
              runFrame={rf}
              overlays={overlays}
              snapshots={kin?.snapshots ?? []}
              cogHeightM={kin?.cog_height_m ?? setup?.params.cog_height_m ?? 1.1}
              placing={placing}
              selected={selected}
              onPlace={(key, at) => {
                if (setup === null) {
                  const next = { ...axles, [key]: at };
                  doc.setAxles(next);
                  setPlacing(key === "rear_axle" && !next.front_axle ? "front_axle" : null);
                } else {
                  edit(movePoint(setup, key, at));
                  setPlacing(null);
                }
              }}
              onMovePoint={(key, at) => {
                if (setup === null) doc.setAxles({ ...axles, [key]: at });
                else doc.setSetup(movePoint(setup, key, at));
              }}
              onMoveRoller={(i, at) => setup && doc.setSetup({ ...setup, rollers: setup.rollers.map((r, k) => (k === i ? { ...r, centre_px: at } : r)) })}
              onMoveSurfaceVertex={(i, v, at) =>
                setup && editSurface(setup, i, (line) => line.map((p, j) => (j === v ? at : p)))
              }
              onInsertSurfaceVertex={(i, seg, at) =>
                setup && editSurface(setup, i, (line) => insertVertex(line, seg, at))
              }
              onDeleteSurfaceVertex={(i, v) =>
                setup && editSurface(setup, i, (line) => deleteVertex(line, v))
              }
              onDragEnd={() => requestKin()}
              fit={fit}
              fitKey={fitKey}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-[var(--fg-dim)]">
              <p>Add a side-on photo of the bike (drive side) to place its linkage and drivetrain on it,</p>
              <Button filled emphasis="good" disabled={bikeId === null} onClick={() => void addPhoto()}>
                Add photo…
              </Button>
              <p>or start on a blank canvas with a typical Horst-link layout.</p>
              <NumberField label="Wheelbase" unit="mm" value={wheelbaseMm} step={1} min={900} max={1500} onChange={(v) => setWheelbaseMm(v ?? wheelbaseMm)} />
              <Button disabled={bikeId === null} onClick={() => void doc.startBlank()}>
                Start on a blank canvas
              </Button>
            </div>
          )}
          {axleStep && setup === null && (
            <div className="absolute left-3 top-3 flex max-w-sm flex-col gap-2 rounded-[var(--radius)] border border-[var(--rule)] bg-[var(--surface)] p-3 text-sm">
              <p>{!axles.rear_axle ? "Click the rear axle's centre." : !axles.front_axle ? "Now click the front axle's centre." : "Give the wheelbase, then place the rest."}</p>
              <NumberField label="Wheelbase" unit="mm" value={wheelbaseMm} step={1} min={900} max={1500} onChange={(v) => setWheelbaseMm(v ?? wheelbaseMm)} />
              <div className="flex gap-2">
                <Button size="sm" onClick={() => { doc.setAxles({}); setPlacing("rear_axle"); }}>
                  Start over
                </Button>
                <Button size="sm" filled emphasis="good" disabled={!axles.rear_axle || !axles.front_axle} onClick={() => void confirmAxles()}>
                  Place the rest
                </Button>
              </div>
              {placing === null && !axles.rear_axle && (
                <Button size="sm" onClick={() => setPlacing("rear_axle")}>
                  Click the axles
                </Button>
              )}
            </div>
          )}
          {(mode === "kinematics" || mode === "suspension") && kin !== null && kin.snapshots.length > 1 && (
            <div className="absolute bottom-3 left-3 right-3 flex items-center gap-3 rounded-[var(--radius)] bg-[var(--surface)]/90 px-3 py-2 text-xs">
              <span className="w-28 tabular-nums">Travel {kin.snapshots[Math.min(travelIndex, kin.snapshots.length - 1)].travel_mm.toFixed(0)} mm</span>
              <input type="range" min={0} max={kin.snapshots.length - 1} value={Math.min(travelIndex, kin.snapshots.length - 1)} onChange={(e) => setTravelIndex(Number(e.target.value))} className="flex-1 accent-[var(--good)]" aria-label="Rear travel" />
              <span className="w-24 tabular-nums">Cage {kin.snapshots[Math.min(travelIndex, kin.snapshots.length - 1)].cage_deg.toFixed(1)}°</span>
            </div>
          )}
          {mode === "kinematics" && kin !== null && (
            <div className="absolute left-3 top-3 flex gap-1 rounded-[var(--radius)] bg-[var(--surface)]/90 p-1 text-xs">
              {(
                [
                  ["axlePath", "Axle path"],
                  ["icPath", "Instant centre"],
                  ["squat", "Anti-squat lines"],
                ] as const
              ).map(([k, label]) => (
                <Button key={k} size="sm" filled={overlays[k]} emphasis={overlays[k] ? "good" : undefined} aria-pressed={overlays[k]} onClick={() => setOverlays((o) => ({ ...o, [k]: !o[k] }))}>
                  {label}
                </Button>
              ))}
            </div>
          )}
        </div>

        {/* setup's parameters live in the sidebar, so the photo takes this column too */}
        <aside hidden={mode === "setup"} className="max-h-[50vh] w-full overflow-y-auto border-t border-[var(--rule)] p-3 lg:max-h-none lg:w-[380px] lg:border-l lg:border-t-0">
          {mode === "kinematics" && (
            <KinematicsPanel
              kin={kin}
              gear={gear}
              travelIndex={travelIndex}
              surfaceNames={setup?.surfaces.map((s) => s.name) ?? []}
              cogHeightM={kin?.cog_height_m ?? setup?.params.cog_height_m ?? 1.1}
              cogFromPoint={setup?.points.centre_of_mass !== undefined}
              onCogHeight={(h) => setup && edit({ ...setup, params: { ...setup.params, cog_height_m: h } })}
            />
          )}
          {mode === "suspension" && setup !== null && bikeId !== null && (
            <SuspensionPanel bikeId={bikeId} setup={setup} variant={doc.bike?.variant_of !== undefined} onParamsChanged={() => setParamsVersion((v) => v + 1)} />
          )}
          {mode === "playback" && (
            <PlaybackPanel {...playback.panel} />
          )}
        </aside>
      </div>
      {sidebar !== null && createPortal(bikeTree, sidebar)}
    </div>
  );
}
