/**
 * The builtin function catalog, generated: `idl-rs docs workbook --json` emits the engine's own catalog, checked in as
 * `functionCatalog.json` beside this file and compared in CI. {@link MATH_FUNCTIONS} below is that file, typed.
 *
 * Sorted by name. A signature row naming several functions together (e.g. `floor` `ceil` `round`) is expanded into one
 * entry per name in the Rust catalog itself. `and`/`or`/`not` are C2 §3.2 grammar operators, not catalog entries
 * (`mathMode.ts`'s `KEYWORDS` set); `main(col[])` (C2 §4) works only in table cells. To regenerate, from the repository
 * root:
 *
 *     cargo run --manifest-path rust/Cargo.toml -p idl-rs-cli -- \
 *       docs workbook --json \
 *       --out app/src/routes/pages/Notebook/model/functionCatalog.json
 */

import functionCatalogJson from "./functionCatalog.json";

/** The generated file's own shape — narrower than {@link CatalogEntry}: no
 *  `description`/`units` reach `MATH_FUNCTIONS` below, because nothing in
 *  this lane's consumers (`CodePane`'s completion, `mathMode.ts`'s
 *  tokenizer, {@link diffFunctionCatalog}) reads either yet. Kept as its
 *  own type rather than widening {@link CatalogEntry} so a future reader of
 *  one is not misled about what the other carries. */
interface GeneratedFunctionCatalogEntry {
  name: string;
  signature: string;
  category: string;
  status: "implemented" | "notImplemented";
  description: string;
  units: string | null;
}

/** The checked-in file, typed. `as unknown as` is `cliTable.ts`'s own
 *  pattern for a generated JSON import: nothing here re-validates the
 *  shape beyond it, because CI's diff gate is what keeps this file honest
 *  against the engine that generated it, not a runtime check. */
const GENERATED_FUNCTIONS = (functionCatalogJson as { functions: GeneratedFunctionCatalogEntry[] }).functions;

/** Whether a catalog entry's engine implementation is complete. A
 *  `"notImplemented"` entry still parses and validates in the grammar (C2
 *  §3.3) — it is shown in completion, greyed, rather than omitted. */
export type CatalogStatus = "implemented" | "notImplemented";

/** One `MATH_FUNCTIONS` row: a single callable name, its call signature as
 *  C2 §3.3 documents it, its category column, and its implementation
 *  status. */
export interface CatalogEntry {
  /** The bare function name as it appears before `(` in a math expression. */
  name: string;
  /** The call signature, transcribed from C2 §3.3's Signature column
   *  (one alternative per `name` when the source row covers several call
   *  shapes with `|`). A `key=value` segment is a keyword argument (C2
   *  §3.2) — additive to the positional form shown alongside it. */
  signature: string;
  /** C2 §3.3's Category column verbatim. */
  category: string;
  status: CatalogStatus;
}

/** The generated catalog (`functionCatalog.json`), narrowed to the four
 *  fields this lane's consumers read — see the module doc for why
 *  `description`/`units` are not carried through. Order follows the
 *  generated file's own name-sorted order; nothing here re-sorts it. */
export const MATH_FUNCTIONS: CatalogEntry[] = GENERATED_FUNCTIONS.map((entry) => ({
  name: entry.name,
  signature: entry.signature,
  category: entry.category,
  status: entry.status,
}));

/**
 * The subset of `ipc/workbook.ts`'s `MathBuiltinDto` this module's self-check needs. The caller fetches the list and
 * passes it in.
 */
export interface RemoteMathBuiltin {
  name: string;
  status: "implemented" | "not_implemented";
}

/** One disagreement between this module's hand-transcribed `MATH_FUNCTIONS`
 *  and the engine's own `list_math_builtins` catalog. */
export interface FunctionCatalogMismatch {
  /** `"missing_locally"`: the engine has this builtin, this transcription
   *  doesn't (a completion gap, not a correctness bug — the function still
   *  works, this file's own list is just stale). `"missing_remotely"`: this
   *  transcription names a builtin the engine does not — a copy/paste or
   *  spelling error, or a builtin the engine has since removed.
   *  `"status_mismatch"`: both have `name`, but one says `"implemented"`
   *  and the other `"notImplemented"`/`"not_implemented"`. */
  kind: "missing_locally" | "missing_remotely" | "status_mismatch";
  name: string;
  /** Present only for `"status_mismatch"`: `"local=<x> remote=<y>"`. */
  detail?: string;
}

/** Where the editor's own function list differs from the engine's. The list is never changed from
 *  the answer, or completion would depend on when it arrived. */
export function diffFunctionCatalog(
  remote: RemoteMathBuiltin[],
  local: CatalogEntry[] = MATH_FUNCTIONS
): FunctionCatalogMismatch[] {
  const remoteByName = new Map(remote.map((r) => [r.name, r]));
  const localByName = new Map(local.map((l) => [l.name, l]));
  const mismatches: FunctionCatalogMismatch[] = [];

  for (const l of local) {
    const r = remoteByName.get(l.name);
    if (r === undefined) {
      mismatches.push({ kind: "missing_remotely", name: l.name });
      continue;
    }
    const localStatus = l.status === "implemented" ? "implemented" : "not_implemented";
    if (localStatus !== r.status) {
      mismatches.push({ kind: "status_mismatch", name: l.name, detail: `local=${localStatus} remote=${r.status}` });
    }
  }

  for (const r of remote) {
    if (!localByName.has(r.name)) {
      mismatches.push({ kind: "missing_locally", name: r.name });
    }
  }

  return mismatches;
}
