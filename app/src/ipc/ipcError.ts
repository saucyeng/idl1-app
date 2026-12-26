/** Why a command failed (C3 §2). Code branches on `kind`; `message` is for
 *  people. */
export interface IpcError {
  kind: string;
  message: string;
  detail?: Record<string, unknown>;
}

/** Whatever a rejected command threw, as an {@link IpcError}: the backend's
 *  own when it has that shape, else kind `internal` with the thrown text. */
export function toIpcError(thrown: unknown): IpcError {
  if (typeof thrown === "object" && thrown !== null) {
    const { kind, message, detail } = thrown as Partial<IpcError>;
    if (typeof kind === "string" && typeof message === "string") return detail === undefined ? { kind, message } : { kind, message, detail };
  }
  return { kind: "internal", message: thrown instanceof Error ? thrown.message : String(thrown) };
}
