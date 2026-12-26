import { useEffect, useRef, useState } from "react";

import type { Bike } from "@/ipc/bikelog";
import { toIpcError } from "@/ipc/ipcError";
import { DEFAULT_BUMPS, getSimSetup, runDrivetrainSim, type BumpTrain, type ReplayRequest, type RideShape, type SetupPx } from "@/ipc/simulate";

import { playbackFrame } from "./model";
import type { LabelledRun, PlaybackPanelProps } from "./PlaybackPanel";

/** Runs kept side by side; the oldest go first. */
const KEPT_RUNS = 8;

/** The press of Run under way. */
interface RunProgress {
  /** 0 to 1, over every bike of the run. */
  fraction: number;
  /** What a replay is doing before it simulates, else `null`. */
  phase: string | null;
}

/** The dynamic runs and the playback of one of them. `panel` is what
 *  {@link PlaybackPanel} takes. The clock runs while `visible`. */
export function useSimRun(
  { bikes, bikeId, setup }: { bikes: Bike[]; bikeId: string | null; setup: SetupPx | null },
  gear: number,
  compare: ReadonlySet<string>,
  visible: boolean,
) {
  const [bumps, setBumps] = useState<BumpTrain>(DEFAULT_BUMPS);
  const [ride, setRide] = useState<RideShape | null>({ bump_height_m: 0.08, bump_length_m: 0.6 });
  const [replay, setReplay] = useState<ReplayRequest | null>(null);
  const [{ runs, shown }, setShelf] = useState<{ runs: LabelledRun[]; shown: number }>({ runs: [], shown: 0 });
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(0.25);
  const shownRun = runs[shown]?.run ?? null;

  useEffect(() => {
    setShelf({ runs: [], shown: 0 });
    setPlaying(false);
  }, [bikeId]);

  const frameNow = useRef(frame);
  useEffect(() => {
    frameNow.current = frame;
  }, [frame]);
  useEffect(() => {
    if (!playing || shownRun === null || !visible) return;
    const start = performance.now();
    const startFrame = frameNow.current;
    let id = 0;
    const tick = (now: number) => {
      setFrame(playbackFrame(shownRun, startFrame, (now - start) / 1000, speed));
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, shownRun, speed, visible]);

  const lastGroup = useRef(0);
  /** Runs the open bike as edited, then every other ticked bike as saved. */
  async function run(): Promise<void> {
    if (setup === null || bikeId === null) return;
    setProgress({ fraction: 0, phase: null });
    setError(null);
    const group = ++lastGroup.current;
    const others = bikes.filter((b) => compare.has(b.bike_id) && b.bike_id !== bikeId);
    const nameOf = (id: string) => bikes.find((b) => b.bike_id === id)?.name ?? id;
    const teeth = setup.params.cassette_teeth[Math.min(gear, setup.params.cassette_teeth.length - 1)];
    try {
      const jobs: { id: string; setup: SetupPx | null }[] = [{ id: bikeId, setup }];
      for (const b of others) jobs.push({ id: b.bike_id, setup: (await getSimSetup(b.bike_id, null)).setup });

      const made: LabelledRun[] = [];
      const skipped: string[] = [];
      for (const [k, job] of jobs.entries()) {
        if (job.setup === null) {
          skipped.push(nameOf(job.id));
          continue;
        }
        const result = await runDrivetrainSim(
          job.setup,
          gear,
          bumps,
          (p) =>
            setProgress({
              fraction: (k + (p.total ? p.done / p.total : 0)) / jobs.length,
              phase: p.total ? null : p.phase.replace(/_/g, " "),
            }),
          ride === null || replay !== null ? null : { ...ride, bike_id: job.id },
          replay,
        );
        made.push({ label: `${nameOf(job.id)} · ${teeth}T`, run: result, group });
      }
      setShelf((shelf) => {
        const kept = [...shelf.runs, ...made].slice(-KEPT_RUNS);
        return { runs: kept, shown: kept.length - made.length };
      });
      setFrame(0);
      setPlaying(true);
      if (skipped.length > 0) setError(`Not run (no points placed yet): ${skipped.join(", ")}`);
    } catch (e) {
      setError(toIpcError(e).message);
    } finally {
      setProgress(null);
    }
  }

  const panel: PlaybackPanelProps = {
    bumps,
    onBumps: setBumps,
    ride,
    onRide: setRide,
    replay,
    onReplay: setReplay,
    running: progress !== null,
    progress: progress?.fraction ?? 0,
    phase: progress?.phase ?? null,
    onRun: () => void run(),
    runs,
    shown,
    onShown: (i) => {
      setShelf((shelf) => ({ ...shelf, shown: i }));
      setFrame(0);
    },
    frame,
    playing,
    speed,
    onPlay: setPlaying,
    onSpeed: setSpeed,
    onFrame: (k) => {
      setPlaying(false);
      setFrame(k);
    },
    error,
  };
  return { panel, shownRun, frame };
}
