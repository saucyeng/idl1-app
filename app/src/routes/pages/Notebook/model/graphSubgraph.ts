/**
 * Subgraph collapse/expand and canvas search over `graphModel.ts`'s `GraphModel`. A math cell's subgraph boundary is C2
 * §3.7.3's own definition, computed from `GraphModel.edges`' cell membership.
 *
 * **Known gap.** §3.7.3 also counts a `js` cell's chart binding and a prose `${…}` span as making a definition an
 * "output". `graphModel.ts` tracks neither, so `subgraphsFor` only sees a definition referenced by another cell's
 * definition: one charted only by a `js` cell, or interpolated only in prose, is classified `"internal"` here and hides
 * when its cell collapses, though §3.7.3 says it should stay visible.
 */

import type { GraphModel } from "./graphModel";

/** One math cell's subgraph boundary (§3.7.3), as this module computes it
 *  — see the module doc comment for its known gap against the full
 *  contract definition of "output". */
export interface SubgraphInfo {
  /** The cell's `hex8` id — matches `GraphModel.groups[].id`. */
  cellId: string;
  label: string | null;
  /** Node ids referenced by this cell's definitions but not defined in it
   *  — another cell's definition, or a `"channel"` root. */
  inputIds: string[];
  /** This cell's own definition node ids that some other cell's
   *  definition references. */
  outputIds: string[];
  /**
   * This cell's own definition node ids that are neither an input nor referenced from outside; these hide when the cell
   * collapses.
   */
  internalIds: string[];
}

/** Computes every math cell's {@link SubgraphInfo} from `model`. */
export function subgraphsFor(model: GraphModel): SubgraphInfo[] {
  const cellIdByNodeId = new Map(model.nodes.filter((n) => n.cellId !== null).map((n) => [n.id, n.cellId as string]));

  const outputsByCell = new Map<string, Set<string>>();
  const inputsByCell = new Map<string, Set<string>>();

  const addTo = (map: Map<string, Set<string>>, key: string, value: string) => {
    const set = map.get(key);
    if (set) set.add(value);
    else map.set(key, new Set([value]));
  };

  for (const edge of model.edges) {
    const sourceCellId = cellIdByNodeId.get(edge.source) ?? null; // null for a "channel" root
    const targetCellId = cellIdByNodeId.get(edge.target) ?? null; // always set — only a definition is ever an edge target

    if (targetCellId === null || sourceCellId === targetCellId) continue; // same-cell edge crosses no boundary

    addTo(inputsByCell, targetCellId, edge.source);
    if (sourceCellId !== null) addTo(outputsByCell, sourceCellId, edge.source);
  }

  return model.groups.map((group) => {
    const outputs = outputsByCell.get(group.id) ?? new Set<string>();
    const inputs = inputsByCell.get(group.id) ?? new Set<string>();
    return {
      cellId: group.id,
      label: group.label,
      inputIds: [...inputs],
      outputIds: [...outputs],
      internalIds: group.nodeIds.filter((id) => !outputs.has(id)),
    };
  });
}

/**
 * The node ids that should render given `collapsedCellIds` — every node except a collapsed cell's `internalIds` (read
 * through {@link SubgraphInfo}). A `"channel"` root and every input/output node always renders, regardless of collapse
 * state — collapsing a cell hides only what is wholly internal to it.
 */
export function visibleNodeIds(model: GraphModel, subgraphs: readonly SubgraphInfo[], collapsedCellIds: ReadonlySet<string>): Set<string> {
  const hidden = new Set<string>();
  for (const sg of subgraphs) {
    if (!collapsedCellIds.has(sg.cellId)) continue;
    for (const id of sg.internalIds) hidden.add(id);
  }
  return new Set(model.nodes.filter((n) => !hidden.has(n.id)).map((n) => n.id));
}

/**
 * Canvas search: every node id whose display name (`# label:`, falling back to the identifier — the same precedence
 * `NodeCard.tsx` renders) contains `query`, case-insensitively. `[]` for a blank query — search finds nothing until the
 * user types something, never "everything".
 */
export function searchNodeIds(model: GraphModel, query: string): string[] {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return [];
  return model.nodes.filter((n) => (n.label ?? n.name).toLowerCase().includes(q)).map((n) => n.id);
}
