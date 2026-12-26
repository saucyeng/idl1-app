import { disconnectDevice } from "../ipc/device";
import { linkKick, linkPair, linkWatch } from "../ipc/link";
import type { LinkView } from "../ipc/link";
import { createStore } from "../state/createStore";
import { asText, savedValue } from "../state/savedValue";
import type { DeviceLink } from "./activityBadges";

/** One logger's link as Rust reports it, plus when this app first saw the
 *  recording that is running. */
export interface LoggerLink extends LinkView {
  /** ms since the Unix epoch; null while it isn't recording. */
  recordingSinceMs: number | null;
}

/** A logger that has connected since it was paired. */
export type KnownLogger = LoggerLink & { info: NonNullable<LinkView["info"]> };

/** Every logger the app wants connected, and the one the rider picked. Rust
 *  owns the links; this only mirrors what it reports. */
export interface Links {
  views: ReadonlyMap<string, LoggerLink>;
  picked: string | null;
}

const paired = savedValue<string[]>("idl1.pairedLoggers", [], (raw) =>
  Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : undefined,
);
const lastPicked = savedValue<string | null>("idl1.device.lastDeviceId.v1", null, asText);

/** Reads and re-renders on every link change. */
export const links = createStore<Links>({ views: new Map(), picked: lastPicked.read() });

/** `views` after Rust reported `view` at `nowMs`; an `idle` logger leaves. */
export function applyView(views: Links["views"], view: LinkView, nowMs: number): Links["views"] {
  const next = new Map(views);
  if (view.phase === "idle") {
    next.delete(view.device_id);
  } else {
    const since = next.get(view.device_id)?.recordingSinceMs ?? nowMs;
    next.set(view.device_id, { ...view, recordingSinceMs: view.status?.logging === true ? since : null });
  }
  return next;
}

/** The loggers that can be shown, in the order they connected. */
export function knownLoggers({ views }: Links): KnownLogger[] {
  return [...views.values()].filter((view): view is KnownLogger => view.info !== null);
}

/** The logger the screens show: the picked one, else the first there is. */
export function activeLogger(state: Links): KnownLogger | null {
  const known = knownLoggers(state);
  return known.find((logger) => logger.device_id === state.picked) ?? known[0] ?? null;
}

/** Whether a wanted link is down and being looked for. */
export function isLinkLost({ phase }: LinkView): boolean {
  return phase === "seeking" || phase === "connecting";
}

/** The active logger's link in one word, for the shell's badge and status bar. */
export function deviceLink(state: Links): DeviceLink {
  const active = activeLogger(state);
  return active === null ? "disconnected" : isLinkLost(active) ? "lost" : "connected";
}

let started = false;

/** Starts mirroring Rust's links and connects every paired logger. Once per launch. */
export function startLinks(): void {
  if (started) return;
  started = true;
  void linkWatch((view) => {
    links.set({ ...links.get(), views: applyView(links.get().views, view, Date.now()) });
  });
  const { picked } = links.get();
  for (const id of new Set([...paired.read(), ...(picked === null ? [] : [picked])])) void linkPair(id);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void linkKick();
  });
}

/** Shows `deviceId`, now and at the next launch. */
export function pickLogger(deviceId: string): void {
  lastPicked.write(deviceId);
  links.set({ ...links.get(), picked: deviceId });
}

/** Connects to `deviceId`, shows it, and keeps it connected from now on. */
export function pairLogger(deviceId: string): void {
  paired.write([...new Set([...paired.read(), deviceId])]);
  pickLogger(deviceId);
  void linkPair(deviceId);
}

/** Disconnects `deviceId` and stops wanting it. */
export function unpairLogger(deviceId: string): void {
  paired.write(paired.read().filter((id) => id !== deviceId));
  void disconnectDevice(deviceId);
}
