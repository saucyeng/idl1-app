/** Builds the maths graph from the document, whether or not it has been evaluated. The line scan
 *  here is quick and not authoritative: the engine decides whether a math cell is valid. */

import type { CellOutput } from "../../../../ipc/workbook";
import { scanCells } from "./cells";
import { readGraphLayout } from "./graphLayout";
import { extractChannelCalls, extractCalls } from "./jsCellCalls";
import { scanMathExpr } from "./mathExpr";
import { tokenizeMath } from "./mathMode";
import { cellLabelFromBody } from "../graph/cellDisplayName";
import { fftFormat } from "../plotForm/formats/fft";
import { parse as parsePlotForm } from "../plotForm/parse";
import type { MarkProps } from "../plotForm/types";

/** A definition, a chart, or a name that no cell defines: a channel, or a typo, which
 *  `graphStatus.ts` tells apart. */
export interface GraphNode {
  /** Changes only when the name does. */
  id: string;
  kind: "definition" | "channel" | "chart";
  /** The definition's or channel's name; a chart's cell id. */
  name: string;
  /** The `# label:` text, or null. */
  label: string | null;
  /** Null for a channel. */
  cellId: string | null;
  /** The right-hand side of a definition, else null. */
  exprText: string | null;
  /** For the icon of a chart the form can read, else null. */
  mark: MarkProps["mark"] | null;
}

/** `target` reads `source`. */
export interface GraphEdge {
  id: string;
  source: string;
  target: string;
}

/** The nodes of one math cell. */
export interface GraphGroup {
  id: string;
  /** The `# label:` text, or null. */
  label: string | null;
  /** In source order. */
  nodeIds: string[];
}

export interface GraphModel {
  nodes: GraphNode[];
  edges: GraphEdge[];
  groups: GraphGroup[];
}

interface DefLine {
  name: string;
  exprText: string;
  label: string | null;
}

function stripCr(line: string): string {
  return line.replace(/\r$/, "");
}

/** `const` lines are left out: they aren't nodes. */
function parseDefLines(body: string): DefLine[] {
  const defs: DefLine[] = [];

  for (const raw of body.split("\n")) {
    const line = stripCr(raw);
    if (line.trim().length === 0) continue;

    const tokens = tokenizeMath(line);
    const first = tokens[0];
    if (first === undefined) continue;
    if (first.kind === "comment" || first.kind === "labelComment") continue;
    if (first.kind === "keyword" && first.text === "const") continue;
    if (first.kind !== "identifier") continue;

    const eqToken = tokens.find((t) => t.kind === "operator" && t.text === "=");
    if (eqToken === undefined) continue;

    const trailing = tokens.find((t) => t.kind === "comment" || t.kind === "labelComment");
    const exprEnd = trailing !== undefined ? trailing.start : line.length;
    const exprText = line.slice(eqToken.end, exprEnd).trim();
    const label = trailing !== undefined && trailing.kind === "labelComment"
      ? trailing.text.replace(/^#\s*label\s*:\s*/, "").trim()
      : null;

    defs.push({ name: first.text, exprText, label });
  }

  return defs;
}

const definitionNodeId = (name: string): string => `def:${name}`;
const channelNodeId = (name: string): string => `channel:${name}`;
const chartNodeId = (cellId: string): string => `chart:${cellId}`;

/** The mark the author picked, or null for custom code and for chart kinds whose mark is fixed. */
function chartMarkOf(code: string): MarkProps["mark"] | null {
  const props = parsePlotForm(code);
  if (props === null) return null;
  if (props.chart === "time") return props.marks[0]?.mark ?? null;
  if (props.chart === "fft") return props.mark.mark;
  return null;
}

/** Which cell declares each definition. When two do, which the engine rejects, the last. */
export function definitionCellIds(markdown: string): ReadonlyMap<string, string> {
  const doc = scanCells(markdown);
  const bytes = new TextEncoder().encode(markdown);
  const decoder = new TextDecoder();

  const cellIds = new Map<string, string>();
  for (const cell of doc.cells) {
    if (cell.kind !== "math" || cell.id === null) continue;
    const body = decoder.decode(bytes.subarray(cell.bodyRange[0], cell.bodyRange[1]));
    for (const def of parseDefLines(body)) cellIds.set(def.name, cell.id);
  }
  return cellIds;
}

/** A node per definition, per `js` cell and per name read but not defined or placed on the canvas;
 *  an edge per reference; a group per math cell. `outputs` only adds labels. */
export function buildGraphModel(markdown: string, outputs: CellOutput[]): GraphModel {
  const doc = scanCells(markdown);
  const bytes = new TextEncoder().encode(markdown);
  const decoder = new TextDecoder();

  const outputsByCellId = new Map(outputs.map((o) => [o.cell_id, o]));

  // Every definition's name first: names are shared by the whole document.
  const perCellDefs = new Map<string, DefLine[]>();
  const definitionNames = new Set<string>();
  for (const cell of doc.cells) {
    if (cell.kind !== "math" || cell.id === null) continue;
    const body = decoder.decode(bytes.subarray(cell.bodyRange[0], cell.bodyRange[1]));
    const defs = parseDefLines(body);
    perCellDefs.set(cell.id, defs);
    for (const def of defs) definitionNames.add(def.name);
  }

  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const groups: GraphGroup[] = [];
  const channelNames = new Set<string>();

  for (const cell of doc.cells) {
    if (cell.kind !== "math" || cell.id === null) continue;
    const body = decoder.decode(bytes.subarray(cell.bodyRange[0], cell.bodyRange[1]));
    const defs = perCellDefs.get(cell.id) ?? [];
    const output = outputsByCellId.get(cell.id);
    const resultsByName = new Map((output?.defs ?? []).map((d) => [d.name, d]));
    const nodeIds: string[] = [];

    for (const def of defs) {
      const result = resultsByName.get(def.name);
      const id = definitionNodeId(def.name);
      nodes.push({
        id,
        kind: "definition",
        name: def.name,
        label: result?.label ?? def.label,
        cellId: cell.id,
        exprText: def.exprText,
        mark: null,
      });
      nodeIds.push(id);

      const { refs } = scanMathExpr(def.exprText);
      for (const ref of refs) {
        const isDefinition = definitionNames.has(ref);
        const targetId = isDefinition ? definitionNodeId(ref) : channelNodeId(ref);
        if (!isDefinition && !channelNames.has(ref)) {
          channelNames.add(ref);
          nodes.push({ id: targetId, kind: "channel", name: ref, label: null, cellId: null, exprText: null, mark: null });
        }
        edges.push({ id: `${targetId}->${id}`, source: targetId, target: id });
      }
    }

    groups.push({ id: cell.id, label: cellLabelFromBody(body), nodeIds });
  }

  // A chart reads what its data calls name.
  for (const cell of doc.cells) {
    if (cell.kind !== "js" || cell.id === null) continue;
    const code = decoder.decode(bytes.subarray(cell.bodyRange[0], cell.bodyRange[1]));
    const id = chartNodeId(cell.id);
    nodes.push({ id, kind: "chart", name: cell.id, label: null, cellId: cell.id, exprText: null, mark: chartMarkOf(code) });

    const refs = [...extractChannelCalls(code).map((c) => c.channel), ...extractCalls(code, fftFormat.dataCall!).map(([channel]) => channel)];
    for (const ref of new Set(refs)) {
      const isDefinition = definitionNames.has(ref);
      const sourceId = isDefinition ? definitionNodeId(ref) : channelNodeId(ref);
      if (!isDefinition && !channelNames.has(ref)) {
        channelNames.add(ref);
        nodes.push({ id: sourceId, kind: "channel", name: ref, label: null, cellId: null, exprText: null, mark: null });
      }
      edges.push({ id: `${sourceId}->${id}`, source: sourceId, target: id });
    }
  }

  // A channel placed on the canvas is a node even while nothing reads it.
  for (const name of Object.keys(readGraphLayout(markdown).channels).sort()) {
    if (channelNames.has(name) || definitionNames.has(name)) continue;
    channelNames.add(name);
    nodes.push({ id: channelNodeId(name), kind: "channel", name, label: null, cellId: null, exprText: null, mark: null });
  }

  return { nodes, edges, groups };
}
