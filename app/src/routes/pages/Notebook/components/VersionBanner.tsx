import {
  workbookVersionBannerMessage,
  type EngineVersionBanner,
  type WorkbookVersionBanner,
} from "../model/engineVersionBanner";

/** Props for {@link VersionBanner}. */
export interface VersionBannerProps {
  /** The sessions whose recorded engine version is behind the live one,
   *  and that live version (`model/engineVersionBanner.ts`). Never `null`:
   *  the caller renders nothing at all when there is nothing to announce. */
  banner: EngineVersionBanner;
  /**
   * Dismisses this banner for the current selection. `Notebook/index.tsx` re-shows it the next time the selection or
   * the live engine version changes; dismissal is not remembered across either.
   */
  onDismiss: () => void;
}

/**
 * Announces an engine version change that will regenerate derived files, as a dismissable banner on the workbook. Names
 * every outdated session, so the reader knows which of their selected sessions is affected.
 */
export default function VersionBanner({ banner, onDismiss }: VersionBannerProps) {
  return (
    <div className="workbook-version-banner" role="status">
      <p>
        The engine has moved to v{banner.currentEngineVersion} since{" "}
        {banner.outdated.length === 1 ? "this session was" : `${banner.outdated.length} of these sessions were`} last processed
        (recorded at {Array.from(new Set(banner.outdated.map((s) => s.engineVersion))).join(", ")}). Re-importing will regenerate its
        derived files.
      </p>
      <button type="button" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

/** Props for {@link WorkbookVersionBannerView}. */
export interface WorkbookVersionBannerProps {
  /** The build recorded in this workbook's front matter and the build the
   *  reader is on (`model/engineVersionBanner.ts`). Never `null`: the
   *  caller renders nothing at all when the two agree or nothing is
   *  recorded. */
  banner: WorkbookVersionBanner;
  /** Dismisses this banner until the recorded or live version changes again. */
  onDismiss: () => void;
  /**
   * Re-runs the workbook's evaluation now. The file is never rewritten: this re-evaluates and leaves the recorded
   * version alone.
   */
  onReevaluate: () => void;
}

/**
 * The workbook's own banner: the build that last evaluated this workbook differs from the one the reader is on. Nothing
 * is rewritten -- Re-evaluate re-runs the evaluation against the current build; it does not stamp the current version
 * into front matter.
 */
export function WorkbookVersionBannerView({ banner, onDismiss, onReevaluate }: WorkbookVersionBannerProps) {
  return (
    <div className="workbook-version-banner" role="status">
      <p>{workbookVersionBannerMessage(banner)}</p>
      <button type="button" onClick={onReevaluate}>
        Re-evaluate
      </button>
      <button type="button" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
