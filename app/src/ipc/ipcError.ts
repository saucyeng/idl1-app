/** Why a command failed (C3 §2). Code branches on `kind`; `message` is for
 *  people. */
export interface IpcError {
  kind: string;
  message: string;
  detail?: Record<string, unknown>;
}

/** Whether a rejected command threw the backend's own error. */
export function isIpcError(thrown: unknown): thrown is IpcError {
  if (typeof thrown !== "object" || thrown === null) return false;
  const { kind, message } = thrown as Partial<IpcError>;
  return typeof kind === "string" && typeof message === "string";
}

/** Whatever a rejected command threw, as an {@link IpcError}: the backend's
 *  own when it has that shape, else kind `internal` with the thrown text. */
export function toIpcError(thrown: unknown): IpcError {
  if (isIpcError(thrown)) {
    const { kind, message, detail } = thrown;
    return detail === undefined ? { kind, message } : { kind, message, detail };
  }
  return { kind: "internal", message: thrown instanceof Error ? thrown.message : String(thrown) };
}

/** What to show per error kind: the sentence, or a function of the error for
 *  a sentence that names something in it. */
export type ErrorTexts = Record<string, string | ((error: IpcError) => string)>;

/** Builds a screen's `describe(thrown)` from its {@link ErrorTexts}. The
 *  backend may add kinds at any time, so a kind without a text, and a thrown
 *  value that isn't an {@link IpcError}, get `fallback`. */
export function errorDescriber(texts: ErrorTexts, fallback: ErrorTexts[string]): (thrown: unknown) => string {
  return (thrown) => {
    const text = (isIpcError(thrown) ? texts[thrown.kind] : undefined) ?? fallback;
    return typeof text === "string" ? text : text(toIpcError(thrown));
  };
}
