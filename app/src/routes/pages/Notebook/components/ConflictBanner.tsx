/**
 * Shown when `saveFlow`'s state reaches `"conflict"` (a `save_workbook` rejection with the `conflict` kind, C3 §2) --
 * the file on disk changed since this document's `hash` was last read. Offers two coarse resolutions, reload or
 * overwrite; there is no per-cell merge (C4 §4) yet.
 */
export interface ConflictBannerProps {
  /** Discard local edits: re-run `readWorkbook`/N1's replacement and replace `workbookState`'s markdown/cells/hash with disk's current content. */
  onReloadFromDisk: () => void;
  /** Re-read disk's current content, re-apply local edits on top, and save again with the freshly read hash. */
  onOverwrite: () => void;
}

/** "Reload from disk" discards every local, unsaved edit, so it asks first. */
const RELOAD_DISCARDS_EDITS_MESSAGE =
  "Reload from disk? This discards your unsaved edits in this document.";

// TODO: replace this banner's two buttons with a per-cell merge UI (C4 §4).
export default function ConflictBanner({ onReloadFromDisk, onOverwrite }: ConflictBannerProps) {
  function handleReloadFromDisk() {
    if (window.confirm(RELOAD_DISCARDS_EDITS_MESSAGE)) {
      onReloadFromDisk();
    }
  }

  return (
    <div className="workbook-conflict-banner" role="alert">
      <p>This workbook changed on disk since it was last read here.</p>
      <button type="button" onClick={handleReloadFromDisk} title="Discards your unsaved edits">
        Reload from disk
      </button>
      <button type="button" onClick={onOverwrite}>
        Overwrite
      </button>
    </div>
  );
}
