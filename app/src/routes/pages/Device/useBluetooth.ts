import { useCallback, useEffect, useState } from "react";

import { bluetoothState, requestBluetoothOn } from "../../../ipc/device";
import { linkKick } from "../../../ipc/link";

/** Whether this device's Bluetooth is known to be off, and a check that asks
 *  the system to turn it on (Android) and resolves with whether it is. Paired
 *  loggers try again as soon as it is on. */
export function useBluetooth(): { off: boolean; turnOn: () => Promise<boolean> } {
  const [off, setOff] = useState(false);

  const check = useCallback(async (ask: boolean): Promise<boolean> => {
    try {
      let state = await bluetoothState();
      if (!state.on && ask && state.can_request) state = await requestBluetoothOn();
      setOff(!state.on);
      if (state.on) void linkKick();
      return state.on;
    } catch {
      return true; // can't tell: the scan or the link reports what it finds
    }
  }, []);
  const turnOn = useCallback(() => check(true), [check]);

  // It may have been switched on while the app was behind another one.
  useEffect(() => {
    if (!off) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void check(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [off, check]);

  return { off, turnOn };
}
