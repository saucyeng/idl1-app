import { useEffect, useState } from "react";

import { NoteBlock } from "@/components/brand/NoteBlock";
import { fetchEngineVersion } from "../../../../ipc/engine";
import { windowsKey } from "../../../../state/selection";
import { useMathBuiltins } from "../hooks/useMathBuiltins";
import type { Notebook } from "../hooks/useNotebook";
import { engineVersionBanner, workbookVersionBanner } from "../model/engineVersionBanner";
import { NO_WINDOW_KEY } from "../model/workbookState";
import ConflictBanner from "./ConflictBanner";
import MigrationBanner from "./MigrationBanner";
import VersionBanner, { WorkbookVersionBannerView } from "./VersionBanner";

/** What keeps the whole notebook from working: the cell runtime, the function
 *  reference, the document's text or its evaluation. */
export function NotebookErrors({ notebook: { sandbox, document } }: { notebook: Notebook }) {
  const mismatches = useMathBuiltins();
  const { markdownStatus, markdownError, windows } = document.state;
  const evaluation = windows.get(NO_WINDOW_KEY);
  return (
    <>
      {sandbox.unavailable && (
        <NoteBlock role="alert" className="border-brand-accent text-brand-accent flex items-center justify-between gap-3">
          <span>The cell runtime failed to start, so cell output is unavailable.</span>
          <button
            type="button"
            onClick={sandbox.retry}
            className="shrink-0 rounded-[var(--radius-structural)] border border-rule px-2 py-1 font-mono text-label-2 text-fg-dim hover:text-fg"
          >
            Retry
          </button>
        </NoteBlock>
      )}
      {mismatches.length > 0 && (
        <p role="status" className="notebook-function-catalog-warning">
          The function reference is out of date with the engine ({mismatches.length} mismatch{mismatches.length === 1 ? "" : "es"}). Completions and signatures may be
          inaccurate for those functions.
        </p>
      )}
      {markdownStatus === "error" && markdownError !== null && <p className="workbook-markdown-error">Notebook error: {markdownError}</p>}
      {evaluation?.kind === "error" && (
        <p role="alert" className="workbook-eval-error">
          {evaluation.error.message}
        </p>
      )}
    </>
  );
}

/** What the open document needs decided or known: a conflict on disk, results
 *  from another engine version, renamed functions. */
export function DocumentBanners({ notebook: { workbooks, document, selection, sessions } }: { notebook: Notebook }) {
  const { handle, markdown, markdownStatus, conflict, hash, pendingMigrations, appliedMigrations } = document.state;
  const engineVersion = useEngineVersion();
  /** What each banner was dismissed for: it returns when that changes. */
  const [dismissed, setDismissed] = useState<{ sessions?: string; workbook?: string; migrations?: string | null }>({});

  const versionOf = (sessionId: string) => sessions.library.find((s) => s.session_id === sessionId)?.engine_version;
  const outdatedSessions =
    engineVersion === null
      ? null
      : engineVersionBanner(
          selection.map(({ sessionId }) => ({ sessionId, engineVersion: versionOf(sessionId) ?? engineVersion })),
          engineVersion
        );
  const sessionsKey = `${windowsKey(selection)}::${engineVersion}`;
  const outdatedWorkbook = workbookVersionBanner(markdown, engineVersion);
  const workbookKey = `${outdatedWorkbook?.evaluatedWith}::${outdatedWorkbook?.currentVersion}`;

  return (
    <>
      {workbooks.workbookId !== null && handle === null && markdownStatus === "loading" && <p>Opening notebook...</p>}
      {conflict && <ConflictBanner onReloadFromDisk={() => void document.reload()} onOverwrite={() => void document.overwrite()} />}
      {outdatedSessions !== null && dismissed.sessions !== sessionsKey && (
        <VersionBanner banner={outdatedSessions} onDismiss={() => setDismissed({ ...dismissed, sessions: sessionsKey })} />
      )}
      {outdatedWorkbook !== null && dismissed.workbook !== workbookKey && (
        <WorkbookVersionBannerView
          banner={outdatedWorkbook}
          onDismiss={() => setDismissed({ ...dismissed, workbook: workbookKey })}
          onReevaluate={document.reevaluate}
        />
      )}
      <MigrationBanner variant="pending" migrations={pendingMigrations} />
      {dismissed.migrations !== hash && (
        <MigrationBanner variant="applied" migrations={appliedMigrations} onDismiss={() => setDismissed({ ...dismissed, migrations: hash })} />
      )}
    </>
  );
}

/** What the workbook list is doing: the first look, a rebuild, or a failure. */
export function WorkbookNotices({ notebook: { workbooks } }: { notebook: Notebook }) {
  const { entry, error, lastRebuild, rescanning } = workbooks;
  const looking = entry === null;
  const empty = entry !== null && entry.kind === "empty";
  if (!looking && !empty && error === null && lastRebuild === null) return null;

  return (
    <div className="flex flex-wrap items-center gap-[var(--space-4)] border-b border-rule bg-surface-2 px-2 py-1 font-mono text-[length:var(--nb-text-label)] text-fg-dim">
      {looking && <span>{rescanning ? "Rebuilding the catalog…" : "Looking for workbooks…"}</span>}
      {empty && <span>No workbooks yet. Name one and select Create.</span>}
      {lastRebuild !== null && (
        <span>
          Rescan found {lastRebuild.workbooks_indexed} workbook(s) in {lastRebuild.duration_ms} ms. The whole catalog was rebuilt, not only workbooks.
        </span>
      )}
      {error !== null && (
        <span role="alert" className="text-accent">
          {error.message}
        </span>
      )}
    </div>
  );
}

/** The running engine's version; null until it answers. */
function useEngineVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    void fetchEngineVersion().then((answer) => {
      if (!stale) setVersion(answer);
    });
    return () => {
      stale = true;
    };
  }, []);
  return version;
}
