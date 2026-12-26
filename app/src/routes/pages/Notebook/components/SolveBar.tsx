import { useEffect, useRef, useState } from "react";

import { NoteBlock } from "@/components/brand/NoteBlock";

import { toIpcError } from "../../../../ipc/ipcError";
import { cancelSolvePhysics, isSolveCancelled, solvePhysics } from "../../../../ipc/physics";
import { autoSolveOnSelect, solveIfNeeded } from "../model/autoSolve";
import { solveBarText, solvedText, type SolveBarState } from "../model/physicsSolve";

export interface SolveBarProps {
  /** The primary window's ride. */
  sessionId: string;
  /** The primary window's span, µs since the ride's first sample; `null` while unresolved. */
  span: { startUs: number; endUs: number } | null;
  /** The new channels exist and can be read. */
  onSolved: () => void;
  /** The window is a lap: only laps are solved automatically, never a whole ride. */
  isLap: boolean;
}

const BUTTON = "shrink-0 rounded-[var(--radius-structural)] border border-rule px-2 py-1 font-mono text-label-2 text-fg-dim hover:text-fg disabled:opacity-50";

const failure = (error: unknown, what: string): SolveBarState =>
  isSolveCancelled(error) ? { kind: "idle" } : { kind: "failed", text: `${what}: ${toIpcError(error).message}` };

/** Runs the physics solver over the selected window, with progress and Cancel,
 *  so travel, steer and flex exist there. */
export function SolveBar({ sessionId, span, onSolved, isLap }: SolveBarProps) {
  const [state, setState] = useState<SolveBarState>({ kind: "idle" });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const startUs = span?.startUs;
  const endUs = span?.endUs;
  const onSolvedRef = useRef(onSolved);
  onSolvedRef.current = onSolved;

  // Solves a selected lap once, if the person asked for that and it isn't
  // solved yet. Only once the span has held still for a second: just after a
  // lap is selected it can still be the whole ride's, which takes minutes.
  const autoTried = useRef(false);
  useEffect(() => {
    if (!isLap || startUs === undefined || endUs === undefined || autoTried.current) return;
    const timer = setTimeout(() => {
      autoTried.current = true;
      void autoSolveOnSelect().then((on) => {
        if (!on || !mounted.current) return;
        setState({ kind: "solving", done: 0, total: null });
        solveIfNeeded(sessionId, startUs, endUs, (done, total) => {
          if (mounted.current) setState({ kind: "solving", done, total });
        })
          .then((solved) => {
            if (!mounted.current) return;
            setState(solved ? { kind: "done", text: "Solved this window automatically." } : { kind: "idle" });
            if (solved) onSolvedRef.current();
          })
          .catch((error: unknown) => {
            if (mounted.current) setState(failure(error, "Automatic solve failed"));
          });
      });
    }, 1000);
    return () => clearTimeout(timer);
  }, [sessionId, isLap, startUs, endUs]);

  const solve = () => {
    if (span === null) return;
    setState({ kind: "solving", done: 0, total: null });
    solvePhysics(sessionId, span.startUs, span.endUs, (p) => {
      if (mounted.current) setState({ kind: "solving", done: p.done, total: p.total ?? null });
    })
      .then((summary) => {
        if (!mounted.current) return;
        setState({ kind: "done", text: solvedText(summary) });
        onSolved();
      })
      .catch((error: unknown) => {
        if (mounted.current) setState(failure(error, "Solve failed"));
      });
  };

  const text = solveBarText(state);
  return (
    <NoteBlock role="status" className="flex items-center justify-between gap-3">
      <span className="min-w-0 truncate">
        {text ?? "Travel, steer and flex come from the physics solver. Solve the selected window to see them (about 2 s of solving per second of riding)."}
      </span>
      <span className="flex shrink-0 gap-2">
        {state.kind === "solving" ? (
          <button type="button" className={BUTTON} onClick={() => void cancelSolvePhysics()}>
            Cancel
          </button>
        ) : (
          <button type="button" className={BUTTON} disabled={span === null} onClick={solve}>
            {state.kind === "done" ? "Solve again" : "Solve"}
          </button>
        )}
      </span>
    </NoteBlock>
  );
}
