import { useEffect, useRef } from "react";

import { createStore } from "../state/createStore";

/** What a command does. Only `workbook.openPath` reads `arg`, the catalog id
 *  of the workbook to open. */
type Handler = (arg?: string) => void;

const handlers = new Map<string, Handler>();

/** The ids that have a handler. A command without one shows disabled in the
 *  menus. */
const registeredIds = createStore<ReadonlySet<string>>(new Set());

const publish = () => registeredIds.set(new Set(handlers.keys()));

/** Registers `handler` under `id`, replacing any previous one. From a
 *  component, use {@link useCommand}. */
export function registerCommand(id: string, handler: Handler): void {
  handlers.set(id, handler);
  publish();
}

/** Removes `id`'s handler if `handler` is still the registered one: under
 *  `StrictMode` a remount registers before the old effect cleans up. */
export function unregisterCommand(id: string, handler: Handler): void {
  if (handlers.get(id) !== handler) return;
  handlers.delete(id);
  publish();
}

/** Runs `id`'s handler. Returns whether there was one, so a keyboard shortcut
 *  knows whether to swallow the key press. */
export function runCommand(id: string, arg?: string): boolean {
  const handler = handlers.get(id);
  if (handler === undefined) return false;
  handler(arg);
  return true;
}

/** React hook: the ids that have a handler. */
export const useRegisteredCommands = () => registeredIds.use();

/** Registers `handler` under `id` while the caller is mounted and `available`
 *  holds. Every route stays mounted, so this says nothing about which screen
 *  is showing. A fresh `handler` each render is fine: the registry keeps one
 *  callable that forwards to the newest. */
export function useCommand(id: string, available: boolean, handler: Handler): void {
  const latest = useRef(handler);
  latest.current = handler;

  useEffect(() => {
    if (!available) return;
    const stable = (arg?: string) => latest.current(arg);
    registerCommand(id, stable);
    return () => unregisterCommand(id, stable);
  }, [id, available]);
}
