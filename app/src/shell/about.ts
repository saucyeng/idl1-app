import type { CurrentBuild } from "../ipc/appUpdate";

/** A single label/value row in the About section. */
export interface AboutRow {
  /** Row label, e.g. `"App version"`. */
  label: string;
  /** Row value, already formatted for display. */
  value: string;
}

/** The version of a local build; keep equal to `tauri.conf.json`'s. */
const APP_VERSION = "0.1.0";

/** No command reports it; keep equal to `session.json`'s `schema_version`. */
const SCHEMA_VERSION = "session schema v1";

/** The rows of Settings › About. `engineVersion` is `null` while it is still
 *  being fetched; `build` is `null` for a local build. */
export function aboutRows(engineVersion: string | null, build: CurrentBuild | null = null): AboutRow[] {
  const buildLabel = build === null ? "dev" : `${build.build > 0 ? build.build : "?"} · ${build.build_channel}`;
  return [
    { label: "App version", value: build?.version ?? APP_VERSION },
    { label: "Engine version", value: engineVersion ?? "…" },
    { label: "Schema", value: SCHEMA_VERSION },
    { label: "Build", value: buildLabel },
  ];
}
