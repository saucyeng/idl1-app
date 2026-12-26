import { useEffect, useState } from "react";

/** The time now, ms since the Unix epoch, moving once a second while `running`. */
export function useSecondsClock(running: boolean): number {
  const [nowMs, setNowMs] = useState(Date.now);

  useEffect(() => {
    if (!running) return;
    const tick = () => setNowMs(Date.now());
    tick();
    const handle = window.setInterval(tick, 1000);
    return () => window.clearInterval(handle);
  }, [running]);

  return nowMs;
}
