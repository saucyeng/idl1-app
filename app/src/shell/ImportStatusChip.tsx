import { useEffect, useState } from "react";

import { indexJob, rebuildJob, type JobStatus, type LibraryJob } from "../ipc/library_jobs";
import { isDrained, useImportQueue } from "../state/ImportQueue";
import { importChip, INDEX_WORDS, jobChip, REBUILD_WORDS } from "./importStatus";

/** A background job's status, and when a run was last seen to end, ms since the
 *  Unix epoch. With `startsIt`, asks for a run once it is listening. */
function useLibraryJob<Run>(job: LibraryJob<Run>, startsIt: boolean): { status: JobStatus<Run> | null; finishedAtMs: number | null } {
  const [status, setStatus] = useState<JobStatus<Run> | null>(null);
  const [finishedAtMs, setFinishedAtMs] = useState<number | null>(null);

  useEffect(() => {
    let mounted = true;
    let unlisten = () => {};
    void (async () => {
      const stop = await job.onChange((next) => {
        setStatus(next);
        setFinishedAtMs(next.running ? null : Date.now());
      });
      if (!mounted) {
        stop();
        return;
      }
      unlisten = stop;
      const current = await job.status();
      // A change that came meanwhile is newer than what was read.
      if (mounted) setStatus((changed) => changed ?? current);
      if (mounted && startsIt) await job.start();
    })();
    return () => {
      mounted = false;
      unlisten();
    };
  }, [job, startsIt]);

  return { status, finishedAtMs };
}

/** Props for {@link ImportStatusChip}. */
export interface ImportStatusChipProps {
  /** Opens the Data tab, where the import panel is. */
  onOpenImportPanel: () => void;
}

/** The status bar's one line on work in the background: imports first, then a
 *  catalog rebuild, then indexing, which this starts on launch. Nothing when
 *  all is quiet. */
export default function ImportStatusChip({ onOpenImportPanel }: ImportStatusChipProps) {
  const [state] = useImportQueue();
  const [drainedAtMs, setDrainedAtMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const rebuild = useLibraryJob(rebuildJob, false);
  const index = useLibraryJob(indexJob, true);
  const drained = isDrained(state);

  useEffect(() => {
    if (!drained) {
      setDrainedAtMs(null);
      return;
    }
    const at = Date.now();
    setDrainedAtMs(at);
    setNowMs(at);
  }, [drained]);

  // Lets a "done" chip expire; running work re-renders by itself.
  const ticking = drained || index.finishedAtMs !== null || rebuild.finishedAtMs !== null;
  useEffect(() => {
    if (!ticking) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ticking]);

  const msSince = (atMs: number | null) => (atMs === null ? null : nowMs - atMs);
  const chip =
    importChip(state, msSince(drainedAtMs)) ??
    jobChip(REBUILD_WORDS, rebuild.status, msSince(rebuild.finishedAtMs)) ??
    jobChip(INDEX_WORDS, index.status, msSince(index.finishedAtMs));
  if (chip === null) return null;

  const toneClass =
    chip.tone === "failed" ? "text-brand-accent" : chip.tone === "done" ? "text-good" : "text-fg-dim";

  return (
    <button
      type="button"
      onClick={onOpenImportPanel}
      aria-label="Background work status — open the import panel"
      className="flex h-full max-w-[42ch] items-center gap-2 px-2 text-left font-mono text-label-2 hover:bg-surface-2"
    >
      <span className={`truncate ${toneClass}`}>{chip.text}</span>
      {chip.fraction !== null && (
        <progress className="h-1 w-16 shrink-0 accent-good" value={chip.fraction * 100} max={100} />
      )}
    </button>
  );
}
