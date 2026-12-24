import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { ChevronLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/number-field";
import { SelectField } from "@/components/ui/select-field";
import { copyBike, createBike, listBikes, type Bike, type BikeNaming } from "@/ipc/bikelog";
import { resolveLayout } from "@/shell/layout";
import { useSidebarSlotNode } from "@/shell/sidebarSlot";
import { getActiveRoute } from "@/shell/routeVisibility";
import {
  DEFAULT_BUMPS,
  getBikePhoto,
  getSimSetup,
  runDrivetrainSim,
  saveSimSetup,
  setBikePhoto,
  simKinematics,
  type BumpTrain,
  type KinematicsView,
  type P2,
  type PhotoFrame,
  type ReplayRequest,
  type RideShape,
  type SetupPx,
  type SimSetupView,
} from "@/ipc/simulate";

import NotesSheet from "../Device/NotesSheet";
import { BikeTree } from "./BikeTree";
import { KinematicsPanel } from "./KinematicsPanel";
import { SuspensionPanel } from "./SuspensionPanel";
import { deleteVertex, insertVertex, isPhotoPath, movePoint, PHOTO_EXTENSIONS, playbackFrame, runFrame } from "./model";
import { ParamFamilies } from "./ParamFamilies";
import { PlaybackPanel, type LabelledRun } from "./PlaybackPanel";
import { SetupPanel } from "./SetupPanel";
import { Stage, type Overlays } from "./Stage";

type Mode = "setup" | "kinematics" | "suspension" | "playback";

/** Pixels per metre of the blank canvas a bike without a photo is drawn on. */
const BLANK_PPM = 1000;
const KIN_SAMPLES = 17;
const PREF_KEY = "idl1.simulate.bike";

function blankFrame(wheelbase_m: number): PhotoFrame {
  return { rear_axle_px: [450, 800], front_axle_px: [450 + wheelbase_m * BLANK_PPM, 800], wheelbase_m };
}

function readPref(): string | null {
  try {
    return localStorage.getItem(PREF_KEY);
  } catch {
    return null;
  }
}

function writePref(v: string): void {
  try {
    localStorage.setItem(PREF_KEY, v);
  } catch {
    // a per-viewer convenience only
  }
}

function message(e: unknown): string {
  if (e !== null && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}

/** Tracks `window.innerWidth` for `shell/layout.ts` — each width-dependent
 *  page keeps its own copy of this listener (`Notebook/index.tsx`). */
function useWindowWidth(): number {
  const [widthPx, setWidthPx] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidthPx(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return widthPx;
}

/**
 * The Simulate tab (drivetrain sim spec §7): the bike's photo with its
 * linkage and drivetrain placed on it, the chain's growth through travel,
 * and a played-back run of the chain loop over bumps.
 */
export default function SimulatePage() {
  const [bikes, setBikes] = useState<Bike[]>([]);
  const [bikeId, setBikeId] = useState<string | null>(null);
  const [compare, setCompare] = useState<ReadonlySet<string>>(new Set());
  const sidebar = useSidebarSlotNode("simulate");
  const [view, setView] = useState<SimSetupView | null>(null);
  const [setup, setSetup] = useState<SetupPx | null>(null);
  const [axles, setAxles] = useState<Record<string, P2>>({});
  const [wheelbaseMm, setWheelbaseMm] = useState(1250);
  const [photo, setPhoto] = useState<{ url: string; w: number; h: number } | null>(null);
  const [blank, setBlank] = useState(false);
  const [mode, setMode] = useState<Mode>("setup");
  // the open bike's effective parameters (geometry for the stage), and a
  // count bumped when a panel other than the families changes them
  const [params, setParams] = useState<Record<string, unknown>>({});
  const [paramsVersion, setParamsVersion] = useState(0);
  // Playback rides each bike's springs over the bumps, or prescribes the travel (null)
  const [ride, setRide] = useState<RideShape | null>({ bump_height_m: 0.08, bump_length_m: 0.6 });
  // or a recorded stretch drives the run (null: the bumps above)
  const [replay, setReplay] = useState<ReplayRequest | null>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const geometryDropRef = useRef<((path: string) => void) | null>(null);
  const [placing, setPlacing] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ kind: "roller" | "surface"; index: number } | null>(null);
  const [kin, setKin] = useState<KinematicsView | null>(null);
  const [kinError, setKinError] = useState<string | null>(null);
  const [gear, setGear] = useState(5);
  const [travelIndex, setTravelIndex] = useState(0);
  const [overlays, setOverlays] = useState<Overlays>({ axlePath: true, icPath: false, squat: false });
  const [bumps, setBumps] = useState<BumpTrain>(DEFAULT_BUMPS);
  const [runs, setRuns] = useState<LabelledRun[]>([]);
  const [shown, setShown] = useState(0);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [runError, setRunError] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(0.25);
  const [status, setStatus] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const phone = resolveLayout(useWindowWidth()) === "narrow";
  const [stageOpen, setStageOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const openBikeName = bikes.find((b) => b.bike_id === bikeId)?.name ?? null;

  // --- bikes ---
  const refreshBikes = useCallback(async () => {
    try {
      const list = await listBikes();
      setBikes(list);
      setBikeId((cur) => cur ?? (list.find((b) => b.bike_id === readPref())?.bike_id ?? list[0]?.bike_id ?? null));
    } catch (e) {
      setStatus(message(e));
    }
  }, []);
  useEffect(() => {
    void refreshBikes();
  }, [refreshBikes]);

  // --- load a bike's setup and photo ---
  const loadPhoto = useCallback(async (id: string, file: string) => {
    const bytes = await getBikePhoto(id, file);
    const type = file.endsWith(".png") ? "image/png" : file.endsWith(".webp") ? "image/webp" : "image/jpeg";
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const img = new Image();
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error("the photo didn't load"));
      img.src = url;
    });
    setPhoto((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return { url, w: img.naturalWidth, h: img.naturalHeight };
    });
  }, []);

  const loadBike = useCallback(
    async (id: string) => {
      setStatus(null);
      setKin(null);
      setRuns([]);
      setSetup(null);
      setAxles({});
      setPlaying(false);
      setBlank(false);
      setPhoto(null);
      try {
        const v = await getSimSetup(id, null);
        setView(v);
        setWheelbaseMm(Math.round(v.wheelbase_m * 1000));
        if (v.photo_file !== null) {
          await loadPhoto(id, v.photo_file);
        }
        if (v.setup !== null) {
          setSetup(v.setup);
        } else if (v.photo_file === null && v.has_linkage) {
          // a linkage from the photo tool but no photo here yet: draw it on a blank canvas
          const b = await getSimSetup(id, blankFrame(v.wheelbase_m));
          setBlank(true);
          setSetup(b.setup);
        }
        setDirty(false);
      } catch (e) {
        setStatus(message(e));
      }
    },
    [loadPhoto]
  );
  useEffect(() => {
    if (bikeId !== null) {
      writePref(bikeId);
      void loadBike(bikeId);
    }
  }, [bikeId, loadBike]);

  // --- kinematics on settle (newest wins) ---
  const kinSeq = useRef(0);
  const kinTimer = useRef<number | null>(null);
  const setupRef = useRef<SetupPx | null>(null);
  setupRef.current = setup;
  const requestKin = useCallback(
    (delayMs = 250) => {
      if (kinTimer.current !== null) window.clearTimeout(kinTimer.current);
      kinTimer.current = window.setTimeout(async () => {
        const s = setupRef.current;
        if (s === null) return;
        const seq = ++kinSeq.current;
        try {
          const k = await simKinematics(s, gear, KIN_SAMPLES);
          if (seq !== kinSeq.current) return;
          setKin(k);
          setKinError(null);
        } catch (e) {
          if (seq !== kinSeq.current) return;
          setKinError(message(e));
        }
      }, delayMs);
    },
    [gear]
  );
  useEffect(() => {
    if (setup !== null) requestKin(0);
    // a new bike's setup, or a new gear
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, gear, setup === null]);

  const edit = (next: SetupPx) => {
    setSetup(next);
    setDirty(true);
    requestKin();
  };

  // --- photo ---
  async function addPhoto(): Promise<void> {
    if (bikeId === null) return;
    try {
      const path = await open({ multiple: false, filters: [{ name: "Photo", extensions: [...PHOTO_EXTENSIONS] }] });
      if (path === null) return;
      await takePhoto(path);
    } catch (e) {
      setStatus(message(e));
    }
  }

  // a photo dropped on the window while this tab is showing
  const takePhotoRef = useRef<(path: string) => Promise<void>>(async () => undefined);
  takePhotoRef.current = async (path: string) => {
    try {
      await takePhoto(path);
    } catch (e) {
      setStatus(message(e));
    }
  };
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type !== "drop" || getActiveRoute() !== "simulate") return;
        const photo = event.payload.paths.find(isPhotoPath);
        if (photo === undefined) return;
        // an open geometry import takes the drop; otherwise it's the bike's photo
        if (geometryDropRef.current !== null) geometryDropRef.current(photo);
        else void takePhotoRef.current(photo);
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

  async function takePhoto(path: string): Promise<void> {
    if (bikeId === null) return;
    {
      const file = await setBikePhoto(bikeId, path);
      await loadPhoto(bikeId, file);
      setView((v) => (v ? { ...v, photo_file: file } : v));
      // a new photo needs its axles clicked; the metres stay
      setSetup(null);
      setBlank(false);
      setAxles({});
      setPlacing("rear_axle");
      setMode("setup");
    }
  }

  async function startBlank(): Promise<void> {
    if (bikeId === null) return;
    try {
      const b = await getSimSetup(bikeId, blankFrame(wheelbaseMm / 1000));
      setBlank(true);
      setSetup(b.setup);
      setDirty(true);
    } catch (e) {
      setStatus(message(e));
    }
  }

  async function confirmAxles(): Promise<void> {
    if (bikeId === null || !axles.rear_axle || !axles.front_axle) return;
    try {
      const frame: PhotoFrame = { rear_axle_px: axles.rear_axle, front_axle_px: axles.front_axle, wheelbase_m: wheelbaseMm / 1000 };
      const v = await getSimSetup(bikeId, frame);
      const s = v.setup;
      if (s === null) return;
      setSetup({ ...s, photo_file: view?.photo_file ?? null });
      setPlacing(null);
      setDirty(true);
    } catch (e) {
      setStatus(message(e));
    }
  }

  async function save(): Promise<void> {
    if (bikeId === null || setup === null) return;
    try {
      const v = await saveSimSetup(bikeId, { ...setup, photo_file: blank ? null : (view?.photo_file ?? null) });
      setView(v);
      setDirty(false);
      setStatus("Saved to the bike file.");
    } catch (e) {
      setStatus(message(e));
    }
  }

  // --- bikes in the sidebar ---
  async function openBike(id: string): Promise<void> {
    if (id === bikeId) return;
    // the open bike's edits are kept: saved before another opens
    if (dirty && setup !== null && bikeId !== null) await save();
    setBikeId(id);
  }

  async function makeBike(naming: BikeNaming): Promise<void> {
    const b = await createBike(naming);
    await refreshBikes();
    await openBike(b.bike_id);
  }

  async function copyFrom(fromId: string, naming: BikeNaming, kind: "variant" | "copy"): Promise<void> {
    if (fromId === bikeId && dirty) await save();
    const b = await copyBike(fromId, naming, kind);
    await refreshBikes();
    setCompare((c) => new Set([...c, fromId, b.bike_id]));
    await openBike(b.bike_id);
  }

  // --- run ---
  const groupSeq = useRef(0);
  async function run(): Promise<void> {
    if (setup === null || bikeId === null) return;
    setRunning(true);
    setRunError(null);
    setProgress(0);
    const group = ++groupSeq.current;
    // the open bike first (as edited), then every other ticked bike as saved
    const others = bikes.filter((b) => compare.has(b.bike_id) && b.bike_id !== bikeId);
    const total = 1 + others.length;
    const nameOf = (id: string) => bikes.find((b) => b.bike_id === id)?.name ?? id;
    const teeth = setup.params.cassette_teeth[Math.min(gear, setup.params.cassette_teeth.length - 1)];
    const made: LabelledRun[] = [];
    const skipped: string[] = [];
    try {
      const jobs: { id: string; setup: SetupPx | null }[] = [{ id: bikeId, setup }];
      for (const b of others) {
        const v = await getSimSetup(b.bike_id, null);
        jobs.push({ id: b.bike_id, setup: v.setup });
      }
      for (const [k, job] of jobs.entries()) {
        if (job.setup === null) {
          skipped.push(nameOf(job.id));
          continue;
        }
        const r = await runDrivetrainSim(
          job.setup,
          gear,
          bumps,
          (p) => {
            setPhase(p.total ? null : p.phase.replace(/_/g, " "));
            setProgress((k + (p.total ? p.done / p.total : 0)) / total);
          },
          ride === null || replay !== null ? null : { ...ride, bike_id: job.id },
          replay,
        );
        made.push({ label: `${nameOf(job.id)} · ${teeth}T`, run: r, group });
      }
      setRuns((rs) => {
        const next = [...rs.filter((r) => r.group !== group), ...made].slice(-8);
        setShown(next.length - made.length);
        return next;
      });
      setFrame(0);
      setPlaying(true);
      if (skipped.length > 0) setRunError(`Not run (no points placed yet): ${skipped.join(", ")}`);
    } catch (e) {
      setRunError(message(e));
    } finally {
      setRunning(false);
      setPhase(null);
    }
  }

  // --- playback clock ---
  const shownRun = runs[shown]?.run ?? null;
  const frameRef = useRef(frame);
  frameRef.current = frame;
  useEffect(() => {
    if (!playing || shownRun === null || mode !== "playback") return;
    const start = performance.now();
    const startFrame = frameRef.current;
    let id = 0;
    const tick = (now: number) => {
      setFrame(playbackFrame(shownRun, startFrame, (now - start) / 1000, speed));
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, shownRun, speed, mode]);

  // --- what the stage shows ---
  const size = photo !== null ? { w: photo.w, h: photo.h } : { w: 450 + (setup?.wheelbase_m ?? wheelbaseMm / 1000) * BLANK_PPM + 350, h: 1200 };
  const frameOf: PhotoFrame | null =
    setup !== null && setup.points.rear_axle && setup.points.front_axle ? { rear_axle_px: setup.points.rear_axle, front_axle_px: setup.points.front_axle, wheelbase_m: setup.wheelbase_m } : null;
  const axleStep = setup === null && (photo !== null || blank);
  const stageSetup: SetupPx | null = setup ?? (axleStep && view ? { photo_file: null, wheelbase_m: wheelbaseMm / 1000, rear_travel_m: view.rear_travel_m, points: axles, rollers: [], surfaces: [], params: view.params } : null);
  // setup shows the bike as photographed; kinematics the chosen gear at the chosen travel
  const snapshot = mode === "setup" ? (kin?.drawn ?? null) : (kin?.snapshots[Math.min(travelIndex, (kin?.snapshots.length ?? 1) - 1)] ?? null);
  const rf = mode === "playback" && shownRun !== null ? runFrame(shownRun, frame) : null;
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
        onOpen={(id) => void openBike(id)}
        onToggleCompare={(id) => setCompare((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
        onCreate={makeBike}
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
        <span className="self-center text-sm font-medium">{openBikeName ?? "No bike open"}{dirty ? " •" : ""}</span>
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
          <Button size="sm" filled emphasis="good" disabled={setup === null || !dirty} onClick={() => void save()}>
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
                  setAxles(next);
                  setPlacing(key === "rear_axle" && !next.front_axle ? "front_axle" : null);
                } else {
                  edit(movePoint(setup, key, at));
                  setPlacing(null);
                }
              }}
              onMovePoint={(key, at) => {
                if (setup === null) setAxles((a) => ({ ...a, [key]: at }));
                else {
                  setSetup(movePoint(setup, key, at));
                  setDirty(true);
                }
              }}
              onMoveRoller={(i, at) => setup && (setSetup({ ...setup, rollers: setup.rollers.map((r, k) => (k === i ? { ...r, centre_px: at } : r)) }), setDirty(true))}
              onMoveSurfaceVertex={(i, v, at) =>
                setup && (setSetup({ ...setup, surfaces: setup.surfaces.map((s, k) => (k === i ? { ...s, polyline_px: s.polyline_px.map((p, j) => (j === v ? at : p)) } : s)) }), setDirty(true))
              }
              onInsertSurfaceVertex={(i, seg, at) =>
                setup && (setSetup({ ...setup, surfaces: setup.surfaces.map((sf, k) => (k === i ? { ...sf, polyline_px: insertVertex(sf.polyline_px, seg, at) } : sf)) }), setDirty(true))
              }
              onDeleteSurfaceVertex={(i, v) =>
                setup && (setSetup({ ...setup, surfaces: setup.surfaces.map((sf, k) => (k === i ? { ...sf, polyline_px: deleteVertex(sf.polyline_px, v) } : sf)) }), setDirty(true))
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
              <Button disabled={bikeId === null} onClick={() => void startBlank()}>
                Start on a blank canvas
              </Button>
            </div>
          )}
          {axleStep && setup === null && (
            <div className="absolute left-3 top-3 flex max-w-sm flex-col gap-2 rounded-[var(--radius)] border border-[var(--rule)] bg-[var(--surface)] p-3 text-sm">
              <p>{!axles.rear_axle ? "Click the rear axle's centre." : !axles.front_axle ? "Now click the front axle's centre." : "Give the wheelbase, then place the rest."}</p>
              <NumberField label="Wheelbase" unit="mm" value={wheelbaseMm} step={1} min={900} max={1500} onChange={(v) => setWheelbaseMm(v ?? wheelbaseMm)} />
              <div className="flex gap-2">
                <Button size="sm" onClick={() => { setAxles({}); setPlacing("rear_axle"); }}>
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
            <SuspensionPanel bikeId={bikeId} setup={setup} variant={bikes.find((b) => b.bike_id === bikeId)?.variant_of !== undefined} onParamsChanged={() => setParamsVersion((v) => v + 1)} />
          )}
          {mode === "playback" && (
            <PlaybackPanel
              bumps={bumps}
              onBumps={setBumps}
              ride={ride}
              onRide={setRide}
              replay={replay}
              onReplay={setReplay}
              running={running}
              progress={progress}
              phase={phase}
              onRun={() => void run()}
              runs={runs}
              shown={shown}
              onShown={(i) => { setShown(i); setFrame(0); }}
              frame={frame}
              playing={playing}
              speed={speed}
              onPlay={setPlaying}
              onSpeed={setSpeed}
              onFrame={(k) => { setPlaying(false); setFrame(k); }}
              error={runError}
            />
          )}
        </aside>
      </div>
      {sidebar !== null &&
        createPortal(
          bikeTree,
          sidebar
        )}
    </div>
  );
}
