/**
 * The engine's command table, as the app sees it.
 *
 * `cliTable.json` is generated (`idl-rs docs cli --json --out app/src/shell/cliTable.json`) and checked in; CI
 * regenerates it and fails on a diff. The engine's tests own its contents.
 *
 * It exists so `commandTiers.ts` can be checked against the engine on the ids they share (`cliTable.test.ts`). It
 * doesn't feed the ribbon: UI commands and CLI commands are different sets.
 */

import table from "./cliTable.json";

/** How often a command is reached for. The same three values the Rust
 *  table's `Tier` serialises, and the same union as
 *  `commandTiers.ts`'s `CommandTier`. */
export type CliTier = "core" | "occasional" | "rare";

/** Whether a row is the current spelling or one kept for a release. */
export type CliStatus = "current" | "deprecated";

/** What a positional argument or a flag's value is. */
export type CliValueKind = "path" | "text" | "integer" | "choice";

/** One positional argument. */
export interface CliArg {
  name: string;
  kind: CliValueKind;
  required: boolean;
  repeatable: boolean;
  choices: readonly string[];
  help: string;
}

/** One long flag. `kind` is `null` for a boolean switch. */
export interface CliFlag {
  long: string;
  kind: CliValueKind | null;
  repeatable: boolean;
  choices: readonly string[];
  default: string | null;
  help: string;
}

/** One command. `id` is `noun.verbInCamelCase`, the spelling
 *  `commandTiers.ts` uses. */
export interface CliCommand {
  id: string;
  noun: string;
  verb: string;
  usage: string;
  help: string;
  tier: CliTier;
  status: CliStatus;
  core_fn: string;
  json_shape: string | null;
  data_dir: boolean;
  writer: boolean;
  args: readonly CliArg[];
  flags: readonly CliFlag[];
}

/** The whole generated table. */
export interface CliTable {
  schema_version: number;
  nouns: readonly string[];
  verbs: readonly string[];
  verbs_ruled: readonly { verb: string; ruling: string }[];
  commands: readonly CliCommand[];
}

/** The checked-in table. */
export const CLI_TABLE = table as unknown as CliTable;

/** Every command the engine registers, in table order. */
export const CLI_COMMANDS: readonly CliCommand[] = CLI_TABLE.commands;

/** `id`'s row, or `undefined` when the engine does not register it. */
export function cliCommandById(id: string): CliCommand | undefined {
  return CLI_COMMANDS.find((command) => command.id === id);
}
