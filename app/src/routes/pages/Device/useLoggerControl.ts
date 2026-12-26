import { useState } from "react";
import { toast } from "sonner";

import { deviceControl } from "../../../ipc/device";
import type { DeviceControlCommand } from "../../../ipc/device";
import type { KnownLogger } from "../../../shell/links";
import { describeLoggerError } from "../../../state/loggerErrors";
import { transitionObserved } from "./control";
import type { ControlOutcomeView } from "./DeviceControls";
import { isTransferring } from "./transfers";

/** Starting and stopping the logger's recording and WiFi. */
export interface LoggerControl {
  /** The command being carried out, or null. */
  pending: DeviceControlCommand | null;
  /** How the last one ended, or null. */
  outcome: ControlOutcomeView | null;
  error: string | null;
  send: (command: DeviceControlCommand) => void;
}

export function useLoggerControl(logger: KnownLogger | null): LoggerControl {
  const [pending, setPending] = useState<DeviceControlCommand | null>(null);
  const [outcome, setOutcome] = useState<ControlOutcomeView | null>(null);
  const [error, setError] = useState<string | null>(null);

  function send(command: DeviceControlCommand): void {
    if (logger === null || pending !== null) return;
    if (logger.phase !== "ready") {
      // Rust holds a recording request until the logger is back, however long.
      if (command === "wifi_on" || command === "wifi_off") return;
      deviceControl(logger.device_id, command).catch((e: unknown) => toast.error("Couldn't change recording", { description: describeLoggerError(e) }));
      if (command === "stop_recording") return;
      if (isTransferring()) toast.info("Stopping the download to record", { description: "The logger leaves WiFi and starts recording." });
      else toast.info("Recording as soon as the logger is back");
      return;
    }
    setError(null);
    setPending(command);
    deviceControl(logger.device_id, command)
      .then((status) => setOutcome({ command, outcome: transitionObserved(command, status) }))
      .catch((e: unknown) => setError(describeLoggerError(e)))
      .finally(() => setPending(null));
  }

  return { pending, outcome, error, send };
}
