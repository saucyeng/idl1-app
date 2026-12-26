import { useCallback, useEffect, useRef, useState } from "react";

import { toIpcError } from "@/ipc/ipcError";
import { simKinematics, type KinematicsView, type SetupPx, type SimSetupView } from "@/ipc/simulate";

/** Travel positions the kinematics are worked out at. */
const SAMPLES = 17;

/** Milliseconds after the last edit before they are worked out again. */
const SETTLE_MS = 250;

/** The open bike's kinematics in `gear`: again for each bike read or saved and
 *  each gear, and after `request`, once an edit has settled. The newest answer
 *  wins, and the last one stays up until it arrives. */
export function useKinematics(bikeId: string | null, view: SimSetupView | null, setup: SetupPx | null, gear: number) {
  const [kin, setKin] = useState<KinematicsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const newest = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const latestSetup = useRef(setup);
  useEffect(() => {
    latestSetup.current = setup;
  }, [setup]);

  const request = useCallback(
    (delayMs = SETTLE_MS) => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(async () => {
        if (latestSetup.current === null) return;
        const mine = ++newest.current;
        try {
          const next = await simKinematics(latestSetup.current, gear, SAMPLES);
          if (mine !== newest.current) return;
          setKin(next);
          setError(null);
        } catch (e) {
          if (mine === newest.current) setError(toIpcError(e).message);
        }
      }, delayMs);
    },
    [gear],
  );

  useEffect(() => {
    newest.current += 1; // drops an answer still on its way for the last bike
    setKin(null);
  }, [bikeId]);

  const drawn = setup !== null;
  useEffect(() => {
    if (drawn) request(0);
  }, [view, drawn, request]);

  return { kin, error, request };
}
