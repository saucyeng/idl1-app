import type { HostToSandboxMessage, SandboxCell } from "./protocol";

/** What the host has told the sandbox and can say again to a fresh one. */
export interface SandboxState {
  cells: SandboxCell[] | null;
  /** Inline prose expressions by span id. */
  spans: readonly { id: string; expr: string }[];
  jsonVars: ReadonlyMap<string, unknown>;
}

/** Brings a fresh sandbox up to date. The order matters: nothing can be bound
 *  before `init`, and the cells should first run with their data, which
 *  `sendTables` sends because its buffers went with the first send. */
export function replay(post: (message: HostToSandboxMessage) => void, state: SandboxState, sendTables: () => void): void {
  post({ type: "init" });
  for (const [name, value] of state.jsonVars) post({ type: "setHostVar", name, value: { kind: "json", value } });
  sendTables();
  if (state.cells !== null) post({ type: "setCells", cells: state.cells });
  for (const { id, expr } of state.spans) post({ type: "evalInline", spanId: id, expr });
}
