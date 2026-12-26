import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  Background,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeMouseHandler,
  type NodeTypes,
  type OnConnectEnd,
  type OnNodeDrag,
  type OnReconnect,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
// After xyflow's own stylesheet, so that these colours win.
import "./graphCanvasTheme.css";

import type { SessionDetail } from "../../../../ipc/catalog";
import type { CellOutput, UnitLabel, Window as SelectedWindow } from "../../../../ipc/workbook";
import { computeAutoLayoutPositions } from "../model/graphAutoLayout";
import { graphViewportAction, isTextEntry } from "../model/graphViewportKeys";
import type { GraphModel, GraphNode } from "../model/graphModel";
import { EMPTY_GRAPH_LAYOUT, readGraphLayout } from "../model/graphLayout";
import type { NodeEvalView } from "../model/graphEvalView";
import { scanMathExpr, type MathExprCall } from "../model/mathExpr";
import { rawUnitToLabel } from "../model/unitLabel";
import { subgraphsFor, searchNodeIds, visibleNodeIds } from "../model/graphSubgraph";
import { collapsedNodePosition, collapsedSubgraphNodesFor, subgraphFramesFor, FRAME_NODE_HEIGHT, FRAME_NODE_WIDTH } from "../model/graphSubgraphFrame";
import { deleteNode, editLiteralArg, renameDefinition, rewireInput, type UnresolvedRenameRef } from "../model/graphEdits";
import { dropPaletteSource, type PaletteDragSource } from "../model/graphPaletteDrop";
import { buildSourcePalette } from "../model/sourcePalette";
import { hex8FromBytes, insertVideoCell, replaceCellBody, scanCells } from "../model/cells";
import { appendNote, appendTableCell, applyFunction, starterChartChannel, type FunctionTemplate } from "../model/canvasBuild";
import { documentCellDisplayNames, setCellLabelLine } from "./cellDisplayName";
import CanvasMenu, { type CanvasMenuInput, type CanvasMenuTarget } from "./CanvasMenu";
import { commitDrag, commitTidy, removePlacedChannel } from "./dragCommit";
import type { ChartTypeId } from "./chartTypeCatalog";
import { insertChartCell } from "./graphToChart";
import EvalLegend from "./EvalLegend";
import NodeCard, { type MathNodeData } from "./NodeCard";
import { shapeOf } from "./portShape";
import SourcePaletteRail, { PALETTE_DRAG_MIME } from "./SourcePaletteRail";
import SubgraphCollapsedNode, { type SubgraphCollapsedData } from "./SubgraphCollapsedNode";
import SubgraphFrameNode, { type SubgraphFrameData } from "./SubgraphFrameNode";

const NODE_TYPES: NodeTypes = { mathNode: NodeCard, subgraphFrame: SubgraphFrameNode, subgraphCollapsed: SubgraphCollapsedNode };

/** Far enough out to show about 50 definitions. */
const GRAPH_MIN_ZOOM = 0.05;
const GRAPH_MAX_ZOOM = 4;
/** ms. */
const ZOOM_STEP_MS = 150;
const CLUSTER_BUTTON_CLASS =
  "flex h-[var(--nb-control-h)] min-w-[var(--nb-control-h)] items-center justify-center rounded-[var(--radius-structural)] border border-rule bg-control px-[var(--nb-pad)] font-mono text-[length:var(--nb-text-label)] text-fg-dim hover:bg-control-active hover:text-fg";

/** A definition, channel or chart; the frame round a cell; or a collapsed cell. */
type FlowNode = Node<MathNodeData, "mathNode"> | Node<SubgraphFrameData, "subgraphFrame"> | Node<SubgraphCollapsedData, "subgraphCollapsed">;

export interface GraphCanvasProps {
  markdown: string;
  /** The primary window's results: labels and shapes. */
  outputs: CellOutput[];
  model: GraphModel;
  /** What each node is doing, by node id. */
  evalViews: ReadonlyMap<string, NodeEvalView>;
  /** Edges from a failed node to what it blocks. */
  blockedEdges: ReadonlySet<string>;
  selectedWindows: SelectedWindow[];
  /** By session id. */
  sessionDetails: Map<string, SessionDetail>;
  /** The document after an edit. Never called during a drag. */
  onCommit: (markdown: string) => void;
  /** A card that belongs to a cell was clicked. */
  onSelectCell: (cellId: string) => void;
  colourCodeNodes: boolean;
  selectedCellId: string | null;
}

function valueFor(node: GraphNode, outputs: CellOutput[]) {
  if (node.kind !== "definition" || node.cellId === null) return null;
  const output = outputs.find((o) => o.cell_id === node.cellId);
  return output?.defs.find((d) => d.name === node.name)?.value ?? null;
}

/** A channel's recorded unit or a definition's evaluated one; null until known. */
function unitFor(node: GraphNode, outputs: CellOutput[], sessionDetails: Map<string, SessionDetail>): UnitLabel | null {
  if (node.kind === "channel") {
    for (const detail of sessionDetails.values()) {
      const channel = detail.channels.find((c) => c.channel_id === node.name);
      if (channel !== undefined) return rawUnitToLabel(channel.unit);
    }
    return null;
  }
  if (node.cellId === null) return null;
  const output = outputs.find((o) => o.cell_id === node.cellId);
  return output?.defs.find((d) => d.name === node.name)?.unit ?? null;
}

/** Eight hex digits. */
function freshCellId(): string {
  return hex8FromBytes(crypto.getRandomValues(new Uint8Array(4)));
}

/** Where the menu was opened, on screen and on the canvas, and on what. */
interface OpenMenu {
  clientX: number;
  clientY: number;
  flowX: number;
  flowY: number;
  target: CanvasMenuTarget;
}

function describeUnresolved(oldName: string, newName: string, unresolved: UnresolvedRenameRef[]): string {
  const cellIds = [...new Set(unresolved.map((u) => u.cellId))];
  return `Renamed ${oldName} → ${newName}. ${unresolved.length} reference(s) in cell(s) ${cellIds.join(", ")} could not be updated automatically (custom code or prose) — check them by hand.`;
}

/** The maths graph: the document's definitions, channels and charts, at the places the document
 *  stores or, failing that, laid out in layers. Every edit writes the document once, when the
 *  gesture ends. */
export default function GraphCanvas(props: GraphCanvasProps) {
  // `useReactFlow` needs the provider above it, and the search box is outside the canvas.
  return (
    <ReactFlowProvider>
      <GraphCanvasInner {...props} />
    </ReactFlowProvider>
  );
}

function GraphCanvasInner({ markdown, outputs, model, evalViews, blockedEdges, selectedWindows, sessionDetails, onCommit, onSelectCell, colourCodeNodes, selectedCellId }: GraphCanvasProps) {
  const handleChart = useCallback(
    (nodeName: string, chartType: ChartTypeId) => {
      const next = insertChartCell(markdown, nodeName, chartType, freshCellId());
      if (next !== markdown) onCommit(next);
    },
    [markdown, onCommit]
  );

  // Custom code and prose that still use the old name can't be rewritten, so the reader is told.
  const [renameNotice, setRenameNotice] = useState<string | null>(null);
  const handleRename = useCallback(
    (oldName: string, newName: string) => {
      const result = renameDefinition(markdown, oldName, newName);
      if (result.markdown !== markdown) onCommit(result.markdown);
      setRenameNotice(result.unresolved.length > 0 ? describeUnresolved(oldName, newName, result.unresolved) : null);
    },
    [markdown, onCommit]
  );

  const handleEditArg = useCallback(
    (cellId: string, defName: string, argIndex: number, newText: string) => {
      const next = editLiteralArg(markdown, cellId, defName, argIndex, newText);
      if (next !== markdown) onCommit(next);
    },
    [markdown, onCommit]
  );

  const reactFlow = useReactFlow();


  // A cell without a label is named by its place among all the document's cells.
  const scannedCells = useMemo(() => scanCells(markdown).cells, [markdown]);
  const displayNames = useMemo(() => documentCellDisplayNames(markdown), [markdown]);

  // Only math cells: `#` isn't a comment in the others.
  const handleRenameCell = useCallback(
    (cellId: string, label: string) => {
      const cell = scannedCells.find((c) => c.id === cellId);
      if (cell === undefined || cell.kind !== "math") return;
      const bytes = new TextEncoder().encode(markdown);
      const body = new TextDecoder().decode(bytes.subarray(cell.bodyRange[0], cell.bodyRange[1]));
      const next = replaceCellBody(markdown, cellId, setCellLabelLine(body, label));
      if (next !== markdown) onCommit(next);
    },
    [markdown, onCommit, scannedCells]
  );

  const layout = useMemo(() => readGraphLayout(markdown), [markdown]);
  const positions = useMemo(() => computeAutoLayoutPositions(model, layout), [model, layout]);

  /** From an empty layout, or the stored places would hold every node where it is. */
  const handleTidy = useCallback(() => {
    const fresh = computeAutoLayoutPositions(model, EMPTY_GRAPH_LAYOUT);
    const names = new Map(model.nodes.filter((node) => node.kind === "definition").map((node) => [node.id, node.name]));
    const channelNames = new Map(model.nodes.filter((node) => node.kind === "channel").map((node) => [node.id, node.name]));
    const next = commitTidy(markdown, fresh, names, channelNames);
    if (next !== markdown) onCommit(next);
  }, [model, markdown, onCommit]);

  const sourcePalette = useMemo(
    () => buildSourcePalette({ markdown, model, selectedWindows, sessionDetails, outputs }),
    [markdown, model, selectedWindows, sessionDetails, outputs]
  );

  // The dropped source becomes a definition, placed where it was dropped. A document with no math
  // cell can't take it, and says so.
  const { screenToFlowPosition } = reactFlow;
  const [paletteNotice, setPaletteNotice] = useState<string | null>(null);
  const handlePaletteDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      const raw = event.dataTransfer.getData(PALETTE_DRAG_MIME);
      if (raw === "") return;
      let source: PaletteDragSource;
      try {
        source = JSON.parse(raw) as PaletteDragSource;
      } catch {
        return; // Something else was dropped.
      }
      const result = dropPaletteSource(markdown, model, source, freshCellId());
      if (result.placed === null) {
        setPaletteNotice(`No math cell to add "${source.name}" to yet -- right-click the canvas to add one.`);
        return;
      }
      const { x, y } = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      onCommit(commitDrag(result.markdown, result.placed, x, y));
    },
    [markdown, model, onCommit, screenToFlowPosition]
  );

  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenuAt = useCallback(
    (clientX: number, clientY: number, target: CanvasMenuTarget) => {
      const { x, y } = screenToFlowPosition({ x: clientX, y: clientY });
      setMenu({ clientX, clientY, flowX: x, flowY: y, target });
    },
    [screenToFlowPosition]
  );
  const placedChannels = useMemo(() => new Set(Object.keys(layout.channels)), [layout]);
  const sourceTarget = useCallback(
    (node: GraphNode): CanvasMenuTarget | null =>
      node.kind === "chart" ? null : { kind: "source", name: node.name, nodeKind: node.kind, placed: placedChannels.has(node.name), cellId: node.cellId },
    [placedChannels]
  );

  const menuInputs = useMemo<CanvasMenuInput[]>(() => {
    const channels = new Set<string>();
    for (const detail of sessionDetails.values()) for (const c of detail.channels) channels.add(c.channel_id);
    const defs = model.nodes.filter((n) => n.kind === "definition").map((n) => n.name);
    return [...[...channels].sort().map((name) => ({ name, kind: "channel" as const })), ...defs.sort().map((name) => ({ name, kind: "definition" as const }))];
  }, [sessionDetails, model.nodes]);

  const eventChannels = useMemo(() => {
    const set = new Set<string>();
    for (const detail of sessionDetails.values()) for (const c of detail.channels) if (c.channel_kind === "event") set.add(c.channel_id);
    return set;
  }, [sessionDetails]);

  const handlePlaceChannel = useCallback(
    (name: string) => {
      if (menu === null) return;
      onCommit(commitDrag(markdown, { kind: "channel", name }, menu.flowX, menu.flowY));
    },
    [menu, markdown, onCommit]
  );
  const handleApply = useCallback(
    (inputName: string, template: FunctionTemplate) => {
      if (menu === null) return;
      const result = applyFunction(markdown, model, inputName, template, freshCellId());
      // Opened on a node, the new one goes just right of it.
      const fromNode = menu.target.kind === "source";
      onCommit(commitDrag(result.markdown, { kind: "node", name: result.newDefName }, fromNode ? menu.flowX + 220 : menu.flowX, menu.flowY));
      onSelectCell(result.cellId);
    },
    [menu, markdown, model, onCommit, onSelectCell]
  );
  const handleAddChart = useCallback(() => {
    const channel = starterChartChannel(sessionDetails);
    if (channel === null) {
      setPaletteNotice("Select a session first -- a new chart starts from one of its channels.");
      return;
    }
    handleChart(channel, "lineY");
  }, [sessionDetails, handleChart]);
  const handleAddTable = useCallback(() => {
    const id = freshCellId();
    onCommit(appendTableCell(markdown, id));
    onSelectCell(id);
  }, [markdown, onCommit, onSelectCell]);
  const handleAddNote = useCallback(() => {
    onCommit(appendNote(markdown));
    setPaletteNotice("Note added at the end of the workbook -- edit it in the document view.");
  }, [markdown, onCommit]);
  const handleAddVideo = useCallback(() => {
    const id = freshCellId();
    onCommit(insertVideoCell(markdown, id));
    onSelectCell(id);
  }, [markdown, onCommit, onSelectCell]);
  const handleRemoveChannel = useCallback(
    (name: string) => {
      const next = removePlacedChannel(markdown, name);
      if (next !== markdown) onCommit(next);
    },
    [markdown, onCommit]
  );
  const handleDeleteDefinition = useCallback(
    (cellId: string, name: string) => {
      const next = deleteNode(markdown, cellId, name);
      if (next !== markdown) onCommit(next);
    },
    [markdown, onCommit]
  );

  const [collapsedCellIds, setCollapsedCellIds] = useState<Set<string>>(new Set());
  const subgraphs = useMemo(() => subgraphsFor(model), [model]);
  const visibleIds = useMemo(() => visibleNodeIds(model, subgraphs, collapsedCellIds), [model, subgraphs, collapsedCellIds]);

  // A cell is a frame behind its cards or, collapsed, one node with its inputs and outputs.
  const subgraphFrames = useMemo(() => subgraphFramesFor(subgraphs, positions, collapsedCellIds), [subgraphs, positions, collapsedCellIds]);
  const collapsedSubgraphNodes = useMemo(() => collapsedSubgraphNodesFor(subgraphs, model, collapsedCellIds), [subgraphs, model, collapsedCellIds]);
  const collapsedCellIdByMemberId = useMemo(() => {
    const map = new Map<string, string>();
    for (const sg of subgraphs) {
      if (!collapsedCellIds.has(sg.cellId)) continue;
      for (const id of [...sg.internalIds, ...sg.outputIds]) map.set(id, sg.cellId);
    }
    return map;
  }, [subgraphs, collapsedCellIds]);

  const [searchQuery, setSearchQuery] = useState("");
  const matchedIds = useMemo(() => new Set(searchNodeIds(model, searchQuery)), [model, searchQuery]);

  // Goes to the first match, or to the collapsed cell that holds it.
  const { setCenter } = reactFlow;
  const firstMatchId = matchedIds.size > 0 ? [...matchedIds][0] : null;
  useEffect(() => {
    if (firstMatchId === null) return;
    const collapsedInto = collapsedCellIdByMemberId.get(firstMatchId);
    const sg = collapsedInto !== undefined ? subgraphs.find((s) => s.cellId === collapsedInto) : undefined;
    const [x, y] = sg !== undefined ? collapsedNodePosition(sg, positions) : positions[firstMatchId] ?? [0, 0];
    setCenter(x + FRAME_NODE_WIDTH / 2, y + FRAME_NODE_HEIGHT / 2, { zoom: 1, duration: 300 });
  }, [firstMatchId, collapsedCellIdByMemberId, subgraphs, positions, setCenter]);

  const mathFlowNodes = useMemo<Node<MathNodeData, "mathNode">[]>(() => {
    return model.nodes
      .filter((graphNode) => visibleIds.has(graphNode.id) && !collapsedCellIdByMemberId.has(graphNode.id))
      .map((graphNode) => {
        const call: MathExprCall | null = graphNode.exprText !== null ? scanMathExpr(graphNode.exprText).call : null;
        const position = positions[graphNode.id] ?? [0, 0];
        return {
          id: graphNode.id,
          type: "mathNode",
          position: { x: position[0], y: position[1] },
          data: {
            graphNode,
            // The views are of this same model, so none is missing.
            evalView: evalViews.get(graphNode.id)!,
            shape: shapeOf(valueFor(graphNode, outputs)),
            call,
            unit: unitFor(graphNode, outputs, sessionDetails),
            onChart: handleChart,
            onRename: handleRename,
            onEditArg:
              graphNode.kind === "definition" && graphNode.cellId !== null
                ? (argIndex: number, newText: string) => handleEditArg(graphNode.cellId as string, graphNode.name, argIndex, newText)
                : undefined,
            highlighted: matchedIds.has(graphNode.id),
            displayName: graphNode.cellId !== null ? displayNames.get(graphNode.cellId) : undefined,
            colourCoded: colourCodeNodes,
            selected: graphNode.cellId !== null && graphNode.cellId === selectedCellId,
          },
        };
      });
  }, [model.nodes, positions, evalViews, outputs, sessionDetails, handleChart, handleRename, handleEditArg, visibleIds, matchedIds, collapsedCellIdByMemberId, displayNames, colourCodeNodes, selectedCellId]);

  const frameFlowNodes = useMemo<Node<SubgraphFrameData, "subgraphFrame">[]>(
    () =>
      subgraphFrames.map((frame) => ({
        id: `frame:${frame.cellId}`,
        type: "subgraphFrame",
        position: { x: frame.x, y: frame.y },
        zIndex: -1,
        draggable: false,
        selectable: false,
        data: {
          frame,
          onCollapse: toggleCollapsed,
          displayName: displayNames.get(frame.cellId) ?? frame.cellId,
          renameable: scannedCells.find((c) => c.id === frame.cellId)?.kind === "math",
          onRename: handleRenameCell,
          onSelect: onSelectCell,
          selected: frame.cellId === selectedCellId,
        },
      })),
    [subgraphFrames, displayNames, scannedCells, handleRenameCell, onSelectCell, selectedCellId]
  );

  const collapsedFlowNodes = useMemo<Node<SubgraphCollapsedData, "subgraphCollapsed">[]>(
    () =>
      collapsedSubgraphNodes.map((collapsed) => {
        const sg = subgraphs.find((s) => s.cellId === collapsed.cellId);
        const [x, y] = sg !== undefined ? collapsedNodePosition(sg, positions) : [0, 0];
        return {
          id: `subgraph:${collapsed.cellId}`,
          type: "subgraphCollapsed",
          position: { x, y },
          data: { collapsed, onExpand: toggleCollapsed, displayName: displayNames.get(collapsed.cellId) ?? collapsed.cellId },
        };
      }),
    [collapsedSubgraphNodes, subgraphs, positions, displayNames]
  );

  const flowNodes = useMemo<FlowNode[]>(() => [...frameFlowNodes, ...mathFlowNodes, ...collapsedFlowNodes], [frameFlowNodes, mathFlowNodes, collapsedFlowNodes]);

  // An edge to a node in a collapsed cell goes to that cell's port, whose handle has the node's
  // id. One wholly inside is hidden.
  const flowEdges = useMemo<Edge[]>(() => {
    const endpoint = (id: string): { node: string; handle: string | undefined } => {
      const cellId = collapsedCellIdByMemberId.get(id);
      return cellId !== undefined ? { node: `subgraph:${cellId}`, handle: id } : { node: id, handle: undefined };
    };
    return model.edges
      .filter((edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target))
      .map((edge) => {
        const source = endpoint(edge.source);
        const target = endpoint(edge.target);
        // Dashed, because grey already means a channel that isn't in this session.
        const dashed = blockedEdges.has(edge.id);
        return {
          id: edge.id,
          source: source.node,
          sourceHandle: source.handle,
          target: target.node,
          targetHandle: target.handle,
          style: dashed ? { strokeDasharray: "4 3", opacity: 0.5 } : undefined,
          // xyflow takes `ariaLabel` and ignores "aria-label".
          ariaLabel: dashed ? "blocked by an upstream failure" : undefined,
        };
      })
      .filter((edge) => edge.source !== edge.target);
  }, [model.edges, visibleIds, collapsedCellIdByMemberId, blockedEdges]);

  const [nodes, setNodes, onNodesChange] = useNodesState(flowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(flowEdges);

  // Never during a drag, which changes neither the document nor its results.
  useEffect(() => setNodes(flowNodes), [flowNodes, setNodes]);
  useEffect(() => setEdges(flowEdges), [flowEdges, setEdges]);

  const handleNodeDragStop = useCallback<OnNodeDrag<FlowNode>>(
    (_event, draggedNode) => {
      if (draggedNode.type !== "mathNode" || draggedNode.data.graphNode.kind === "chart") return; // Frames and collapsed cells don't move.
      const { kind, name } = draggedNode.data.graphNode;
      const next = commitDrag(markdown, kind === "channel" ? { kind: "channel", name } : { kind: "node", name }, draggedNode.position.x, draggedNode.position.y);
      if (next !== markdown) onCommit(next);
    },
    [markdown, onCommit]
  );

  const handlePaneContextMenu = useCallback(
    (event: { preventDefault: () => void; clientX: number; clientY: number }) => {
      event.preventDefault();
      openMenuAt(event.clientX, event.clientY, { kind: "pane" });
    },
    [openMenuAt]
  );
  const handleNodeContextMenu = useCallback<NodeMouseHandler<FlowNode>>(
    (event, node) => {
      if (node.type !== "mathNode") return;
      const target = sourceTarget(node.data.graphNode);
      if (target === null) return;
      event.preventDefault();
      openMenuAt(event.clientX, event.clientY, target);
    },
    [openMenuAt, sourceTarget]
  );
  // A wire dropped on empty canvas opens its node's menu there.
  const handleConnectEnd = useCallback<OnConnectEnd>(
    (event, connectionState) => {
      if (connectionState.toNode !== null || connectionState.fromNode === null) return;
      const fromId = connectionState.fromNode.id;
      const graphNode = model.nodes.find((n) => n.id === fromId);
      const target = graphNode !== undefined ? sourceTarget(graphNode) : null;
      if (target === null) return;
      const point = "changedTouches" in event ? event.changedTouches[0] : event;
      openMenuAt(point.clientX, point.clientY, target);
    },
    [openMenuAt, sourceTarget, model.nodes]
  );

  const handleNodeClick = useCallback<NodeMouseHandler<FlowNode>>(
    (_event, clickedNode) => {
      if (clickedNode.type !== "mathNode") return; // Frames and collapsed cells have their own click.
      const cellId = clickedNode.data.graphNode.cellId;
      if (cellId !== null) onSelectCell(cellId);
    },
    [onSelectCell]
  );

  // Moving an edge's end to another node replaces the name in the expression. New edges can't be
  // drawn, as an edge is only ever a name that is read.
  const nodesById = useMemo(() => new Map(model.nodes.map((n) => [n.id, n])), [model.nodes]);
  const handleReconnect = useCallback<OnReconnect<Edge>>(
    (oldEdge, newConnection) => {
      const target = nodesById.get(oldEdge.target);
      const oldSource = nodesById.get(oldEdge.source);
      const newSource = newConnection.source !== null ? nodesById.get(newConnection.source) : undefined;
      if (target?.cellId === undefined || target?.cellId === null || oldSource === undefined || newSource === undefined) return;
      const next = rewireInput(markdown, target.cellId, target.name, oldSource.name, newSource.name);
      if (next !== markdown) onCommit(next);
    },
    [markdown, onCommit, nodesById]
  );

  const { fitView, zoomIn, zoomOut, zoomTo } = reactFlow;
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const handleFit = useCallback(() => void fitView({ duration: ZOOM_STEP_MS, padding: 0.15 }), [fitView]);
  // Back to scale 1 without moving the view.
  const handleReset = useCallback(() => void zoomTo(1, { duration: ZOOM_STEP_MS }), [zoomTo]);
  const handleZoomIn = useCallback(() => void zoomIn({ duration: ZOOM_STEP_MS }), [zoomIn]);
  const handleZoomOut = useCallback(() => void zoomOut({ duration: ZOOM_STEP_MS }), [zoomOut]);

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const action = graphViewportAction({ key: event.key, fromTextField: isTextEntry(event.target) });
      if (action === null) return;
      // Only for a key of ours, so that typing and Tab still work.
      event.preventDefault();
      if (action === "fit") handleFit();
      else if (action === "reset") handleReset();
      else if (action === "zoom-in") handleZoomIn();
      else handleZoomOut();
    },
    [handleFit, handleReset, handleZoomIn, handleZoomOut]
  );

  function toggleCollapsed(cellId: string): void {
    setCollapsedCellIds((prev) => {
      const next = new Set(prev);
      if (next.has(cellId)) next.delete(cellId);
      else next.add(cellId);
      return next;
    });
  }

  return (
    <div className="idl-dense flex h-full w-full flex-col bg-bg">
      <div className="flex items-center gap-3 border-b border-rule px-3 py-2">
        <input
          type="text"
          placeholder="Search nodes…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="rounded-[var(--radius-structural)] border border-rule bg-control px-2 py-1 text-label-2 text-fg"
        />
        <button type="button" onClick={handleTidy} title="Re-run the automatic layered layout (overwrites the arrangement on this machine)" className={CLUSTER_BUTTON_CLASS}>
          Tidy
        </button>
        {}
        <EvalLegend buttonClass={CLUSTER_BUTTON_CLASS} />
        {subgraphs.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {subgraphs.map((sg) => (
              <button
                key={sg.cellId}
                type="button"
                onClick={() => toggleCollapsed(sg.cellId)}
                aria-pressed={collapsedCellIds.has(sg.cellId)}
                className="rounded-[var(--radius-structural)] border border-rule px-2 py-0.5 text-label-2 text-fg-dim hover:text-fg"
              >
                {collapsedCellIds.has(sg.cellId) ? "▸" : "▾"} {displayNames.get(sg.cellId) ?? sg.cellId}
              </button>
            ))}
          </div>
        )}
      </div>
      {renameNotice !== null && (
        <div className="flex items-center justify-between gap-3 border-b border-rule bg-surface-2 px-3 py-1 text-label-2 text-fg-dim">
          <span>{renameNotice}</span>
          <button type="button" onClick={() => setRenameNotice(null)} className="text-fg-faint hover:text-fg">
            Dismiss
          </button>
        </div>
      )}
      {paletteNotice !== null && (
        <div className="flex items-center justify-between gap-3 border-b border-rule bg-surface-2 px-3 py-1 text-label-2 text-fg-dim">
          <span>{paletteNotice}</span>
          <button type="button" onClick={() => setPaletteNotice(null)} className="text-fg-faint hover:text-fg">
            Dismiss
          </button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <SourcePaletteRail palette={sourcePalette} colourCoded={colourCodeNodes} />
        {/* On the canvas, not `window`: "f" is also a letter in the editors. */}
        <div
          ref={canvasRef}
          tabIndex={-1}
          onKeyDown={handleKeyDown}
          className="idl-graph-canvas relative min-h-0 flex-1 outline-none"
          onDragOver={(e) => e.preventDefault()}
          onDrop={handlePaletteDrop}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={handleNodeDragStop}
            onNodeClick={handleNodeClick}
            onReconnect={handleReconnect}
            onPaneContextMenu={handlePaneContextMenu}
            onNodeContextMenu={handleNodeContextMenu}
            onConnectEnd={handleConnectEnd}
            edgesReconnectable
            fitView
            /* No extent is set: the canvas has no edge. */
            panOnDrag
            panActivationKeyCode="Space"
            zoomOnScroll
            zoomOnPinch
            minZoom={GRAPH_MIN_ZOOM}
            maxZoom={GRAPH_MAX_ZOOM}
          >
            <Background />
            {}
            {model.nodes.length === 0 && (
              <Panel position="top-center" className="pointer-events-none mt-16 max-w-sm text-center text-label-1 text-fg-dim">
                Pick a session (Data tab), then open Sources on the left and drag a channel here, or right-click the canvas to add a channel,
                math, a chart, a table or a note. Right-click a node, or drag from its right edge, to chart it or build on it.
              </Panel>
            )}
            {}
            <Panel position="bottom-right" className="idl-dense flex items-end gap-[var(--nb-gap)]">
              <div className="flex flex-col gap-[var(--nb-pad)]">
                <button type="button" onClick={handleFit} title="Fit every node in view (F)" className={CLUSTER_BUTTON_CLASS}>
                  Fit
                </button>
                <button type="button" onClick={handleReset} title="Reset zoom to 100 % (0)" className={CLUSTER_BUTTON_CLASS}>
                  100%
                </button>
                <div className="flex gap-[var(--nb-pad)]">
                  <button type="button" onClick={handleZoomOut} title="Zoom out (-)" aria-label="Zoom out" className={CLUSTER_BUTTON_CLASS}>
                    −
                  </button>
                  <button type="button" onClick={handleZoomIn} title="Zoom in (+)" aria-label="Zoom in" className={CLUSTER_BUTTON_CLASS}>
                    +
                  </button>
                </div>
              </div>
              {/* `static`, or the map would lie over the buttons. */}
              <MiniMap pannable zoomable className="!static !m-0 !h-[120px] !w-[160px] rounded-[var(--radius-structural)] border border-rule" />
            </Panel>
          </ReactFlow>
          {menu !== null && (
            <CanvasMenu
              clientX={menu.clientX}
              clientY={menu.clientY}
              target={menu.target}
              inputs={menuInputs}
              eventChannels={eventChannels}
              onPlaceChannel={handlePlaceChannel}
              onApply={handleApply}
              onChart={handleChart}
              onAddChart={handleAddChart}
              onAddTable={handleAddTable}
              onAddNote={handleAddNote}
              onAddVideo={handleAddVideo}
              onRemoveChannel={handleRemoveChannel}
              onDeleteDefinition={handleDeleteDefinition}
              onClose={closeMenu}
            />
          )}
        </div>
      </div>
    </div>
  );
}
