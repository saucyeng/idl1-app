import type { AppSettings } from "../../../ipc/app";
import { DEFAULT_PREFS, type Prefs, type PrefsStore } from "../../../state/prefs";
import { asBoolean, savedValue, type SavedValue } from "../../../state/savedValue";

/** Whether this machine's old settings have been brought over. */
export const migrationDone = savedValue("idl1.settings.prefs.migrated.v1", false, asBoolean);

/** The settings an older app kept only in the webview's storage. */
const FIELDS = ["rider_name", "unit_system"] as const;

type Field = (typeof FIELDS)[number];

/** A setting both copies had, differently: `settings.json`'s was kept. */
export interface SkippedField {
  field: Field;
  onDisk: string;
  local: string;
}

/** What {@link runPrefsMigration} did. */
export type MigrationOutcome =
  | { kind: "already-done" }
  | { kind: "nothing-to-migrate"; skipped: SkippedField[] }
  | { kind: "migrated"; imported: Partial<AppSettings>; skipped: SkippedField[] }
  | { kind: "failed" };

/** What to bring over: only what `settings.json` still has at its default,
 *  since anything else there was set on purpose. */
export function migrationPlan(
  local: AppSettings,
  onDisk: AppSettings,
): { imported: Partial<Pick<AppSettings, Field>>; skipped: SkippedField[] } {
  const differing = FIELDS.filter((field) => local[field] !== onDisk[field]);
  const atDefault = (field: Field) => onDisk[field] === DEFAULT_PREFS.engine[field];
  return {
    imported: Object.fromEntries(differing.filter(atDefault).map((field) => [field, local[field]])),
    skipped: differing
      .filter((field) => !atDefault(field))
      .map((field) => ({ field, onDisk: onDisk[field], local: local[field] })),
  };
}

/** Brings an older app's settings into `settings.json`, once per machine; a
 *  failed attempt is made again at the next launch. Never throws. */
export async function runPrefsMigration(io: {
  done: SavedValue<boolean>;
  saved: SavedValue<Prefs | null>;
  getSettings: () => Promise<AppSettings>;
  setEngine: PrefsStore["setEngine"];
}): Promise<MigrationOutcome> {
  if (io.done.read()) return { kind: "already-done" };
  const local = io.saved.read();
  if (local === null) return { kind: "nothing-to-migrate", skipped: [] };

  let onDisk: AppSettings;
  try {
    onDisk = await io.getSettings();
  } catch {
    return { kind: "failed" };
  }
  const { imported, skipped } = migrationPlan(local.engine, onDisk);
  if (Object.keys(imported).length === 0) return { kind: "nothing-to-migrate", skipped };
  if (!(await io.setEngine(imported))) return { kind: "failed" };
  io.done.write(true);
  return { kind: "migrated", imported, skipped };
}

const FIELD_LABELS: Record<Field, string> = { rider_name: "rider name", unit_system: "unit system" };

/** What to tell the reader beside `field`, or `null` for nothing. */
export function migrationNotice(outcome: MigrationOutcome | null, field: Field): string | null {
  if (outcome === null || outcome.kind === "already-done") return null;
  if (outcome.kind === "failed") {
    return "A saved setting from this browser could not be copied to the settings file. It will be retried next time you open the app.";
  }
  if (outcome.kind === "migrated" && field in outcome.imported) {
    return `Your ${FIELD_LABELS[field]} was carried over from this browser's saved settings.`;
  }
  const skipped = outcome.skipped.find((entry) => entry.field === field);
  if (skipped === undefined) return null;
  return `Kept ${FIELD_LABELS[field]} '${skipped.onDisk}' from settings.json; your browser had '${skipped.local}'.`;
}
