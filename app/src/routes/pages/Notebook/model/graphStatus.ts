/** A status per node of the maths graph. A node's status is the worst of its selected windows',
 *  with a note when they differ. A name no selected session has is an error; a channel that only
 *  this window's session lacks greys the node and everything fed by it, because nothing is wrong
 *  with the workbook. A window that has no entry hasn't run yet; one whose whole evaluation failed
 *  is left out, as the page says so once. */

import type { SessionDetail } from "../../../../ipc/catalog";
import type { Window as SelectedWindow } from "../../../../ipc/workbook";
import type { GraphModel, GraphNode } from "./graphModel";
import { wireWindowKey, type WindowEvalState } from "./workbookState";

/** "grey": a session lacks an input this node needs. */
export type NodeStatus = "pending" | "ok" | "error" | "grey";

export interface NodeStatusResult {
  status: NodeStatus;
  /** "2 of 3 windows", how many have {@link status}; null when they agree. */
  split: string | null;
}

export interface GraphStatusInputs {
  model: GraphModel;
  selectedWindows: SelectedWindow[];
  windows: Map<string, WindowEvalState>;
  /** By session id. A session that isn't here hasn't loaded. */
  sessionDetails: Map<string, SessionDetail>;
}

type PerWindowStatus = "pending" | "ok" | "error" | "grey";

/** Worst wins. */
const STATUS_RANK: Record<PerWindowStatus, number> = { error: 3, grey: 2, pending: 1, ok: 0 };

function aggregate(perWindow: PerWindowStatus[]): NodeStatusResult {
  if (perWindow.length === 0) return { status: "pending", split: null };

  let worst: PerWindowStatus = "ok";
  for (const status of perWindow) {
    if (STATUS_RANK[status] > STATUS_RANK[worst]) worst = status;
  }

  const agreeing = perWindow.filter((s) => s === worst).length;
  const split = perWindow.length > 1 && agreeing < perWindow.length ? `${agreeing} of ${perWindow.length} windows` : null;

  return { status: worst, split };
}

function hasChannel(detail: SessionDetail, name: string): boolean {
  return detail.channels.some((c) => c.channel_id === name);
}

/** False for a typo: no selected session has the channel. */
function resolvesSomewhere(name: string, selectedWindows: SelectedWindow[], sessionDetails: Map<string, SessionDetail>): boolean {
  return selectedWindows.some((w) => {
    const detail = sessionDetails.get(w.session_id);
    return detail !== undefined && hasChannel(detail, name);
  });
}

function channelWindowStatus(name: string, w: SelectedWindow, sessionDetails: Map<string, SessionDetail>, isTypo: boolean): PerWindowStatus {
  const detail = sessionDetails.get(w.session_id);
  if (detail === undefined) return "pending";
  if (hasChannel(detail, name)) return "ok";
  return isTypo ? "error" : "grey";
}

export function computeNodeStatuses(inputs: GraphStatusInputs): Map<string, NodeStatusResult> {
  const { model, selectedWindows, windows, sessionDetails } = inputs;

  const usableWindows = selectedWindows.filter((w) => windows.get(wireWindowKey(w))?.kind !== "error");

  // 1. Each channel's status, per window.
  const channelPerWindow = new Map<string, PerWindowStatus[]>();
  const channelStatusByWindow = new Map<string, Map<string, PerWindowStatus>>(); // nodeId -> windowKey -> status
  for (const node of model.nodes) {
    if (node.kind !== "channel") continue;
    const isTypo = !resolvesSomewhere(node.name, selectedWindows, sessionDetails);
    const perWindow: PerWindowStatus[] = [];
    const byWindow = new Map<string, PerWindowStatus>();
    for (const w of usableWindows) {
      const status = channelWindowStatus(node.name, w, sessionDetails, isTypo);
      perWindow.push(status);
      byWindow.set(wireWindowKey(w), status);
    }
    channelPerWindow.set(node.id, perWindow);
    channelStatusByWindow.set(node.id, byWindow);
  }

  // 2. What each grey channel feeds, per window.
  const forwardTargets = new Map<string, string[]>(); // nodeId -> [nodeIds it feeds]
  for (const edge of model.edges) {
    const list = forwardTargets.get(edge.source);
    if (list) list.push(edge.target);
    else forwardTargets.set(edge.source, [edge.target]);
  }
  const greyEligible = new Map<string, Set<string>>(); // nodeId -> windowKeys it may grey for

  for (const [rootId, byWindow] of channelStatusByWindow) {
    const greyWindowKeys = [...byWindow.entries()].filter(([, s]) => s === "grey").map(([k]) => k);
    if (greyWindowKeys.length === 0) continue;

    const queue = [...(forwardTargets.get(rootId) ?? [])];
    const visited = new Set<string>();
    while (queue.length > 0) {
      const id = queue.shift() as string;
      if (visited.has(id)) continue;
      visited.add(id);
      const set = greyEligible.get(id);
      if (set) for (const k of greyWindowKeys) set.add(k);
      else greyEligible.set(id, new Set(greyWindowKeys));
      for (const next of forwardTargets.get(id) ?? []) queue.push(next);
    }
  }

  // 3. Each definition's status, per window.
  const result = new Map<string, NodeStatusResult>();
  for (const node of model.nodes) {
    if (node.kind === "channel") {
      result.set(node.id, aggregate(channelPerWindow.get(node.id) ?? []));
      continue;
    }
    if (node.kind === "chart") {
      result.set(node.id, aggregate(chartPerWindow(node, usableWindows, windows, greyEligible)));
      continue;
    }
    result.set(node.id, aggregate(definitionPerWindow(node, usableWindows, windows, greyEligible)));
  }

  return result;
}

function definitionPerWindow(
  node: GraphNode,
  usableWindows: SelectedWindow[],
  windows: Map<string, WindowEvalState>,
  greyEligible: Map<string, Set<string>>
): PerWindowStatus[] {
  const eligibleWindowKeys = greyEligible.get(node.id);

  return usableWindows.map((w) => {
    const key = wireWindowKey(w);
    const state = windows.get(key);
    if (state === undefined) return "pending"; // This window hasn't run yet.
    const output = state.kind === "ok" ? state.outputs.get(node.cellId ?? "") : undefined;
    const defResult = output?.defs.find((d) => d.name === node.name);
    // The window has run, so a missing result is a failure; "pending" would spin forever.
    if (defResult === undefined) return "error";
    if (defResult.error === null) return "ok";
    return eligibleWindowKeys?.has(key) ? "grey" : "error";
  });
}

/** A `js` cell declares nothing, so its errors are its status. */
function chartPerWindow(
  node: GraphNode,
  usableWindows: SelectedWindow[],
  windows: Map<string, WindowEvalState>,
  greyEligible: Map<string, Set<string>>
): PerWindowStatus[] {
  const eligibleWindowKeys = greyEligible.get(node.id);

  return usableWindows.map((w) => {
    const key = wireWindowKey(w);
    const state = windows.get(key);
    if (state === undefined) return "pending"; // This window hasn't run yet.
    const output = state.kind === "ok" ? state.outputs.get(node.cellId ?? "") : undefined;
    if (output === undefined || output.errors.length > 0) {
      return eligibleWindowKeys?.has(key) ? "grey" : "error";
    }
    return "ok";
  });
}
