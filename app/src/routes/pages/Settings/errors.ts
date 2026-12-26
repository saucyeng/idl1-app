import { errorDescriber } from "../../../ipc/ipcError";

export type { IpcError as IpcErrorLike } from "../../../ipc/ipcError";

/** What a failed Settings command (sync, pairing, folders, firmware) says. */
export const describeIpcError = errorDescriber(
  {
    sync: ({ message }) =>
      `LAN sync ran into a problem (${message}). Check that both devices are on the same network and try again.`,
    invalid_argument: "That value isn't valid. If you were entering a pairing code, double-check it and try again.",
    not_found: "That item couldn't be found. It may have been removed or moved.",
    io: "A file on disk couldn't be read or written. Check available disk space and permissions.",
    internal: "Something went wrong on our end. If this keeps happening, please report it.",
  },
  "Something unexpected happened. Please try again.",
);
