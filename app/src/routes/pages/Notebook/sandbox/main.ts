/**
 * The document that runs `js` cells, inside `<iframe sandbox="allow-scripts">`.
 * Cell code is untrusted and stays here: this is its own bundle, with its own
 * copies of Plot, d3 and the colour tokens, and it reaches the page only by
 * `postMessage` (`host/protocol.ts`).
 */
import "../../../../styles/tokens.css";
import "./sandboxCanvas.css"; // after tokens.css: undoes its page background
import { Runtime } from "@observablehq/runtime";
import * as Plot from "@observablehq/plot";
import * as d3 from "d3";
import * as Inputs from "@observablehq/inputs";
import { html } from "htl";

import type { HostToSandboxMessage, HostVarPayload, SandboxCell, SandboxToHostMessage } from "../host/protocol";
import { channelKey, scopeFromOptions } from "../plotForm/channelKey";
import { CHART_FORMATS } from "../plotForm/formats";
import type { DataCall } from "../plotForm/grammar";
import { EMPTY_READOUT_FRAME, type ReadoutFrame } from "../readout/frame";
import { readoutModule } from "../readout/module";
import { plotTheme } from "../theme/plotTheme";
import { documentVars } from "../theme/series";
import { cellInputNames } from "./cellInputs";
import { compileCell, compileCellOrThrower } from "./compileCell";
import { hostValue } from "./hostValue";
import { bindHostVariables, type HostVariableSink } from "./hostVariables";

/** `Plot` with the app's theme merged into every `Plot.plot(...)`. A cell's own
 *  options win, and its `style` keys are laid over the theme's one by one. */
function themedPlot(read: Parameters<typeof plotTheme>[0]): typeof Plot {
  const theme = plotTheme(read);
  return {
    ...Plot,
    plot(options: Plot.PlotOptions = {}): (SVGSVGElement | HTMLElement) & Plot.Plot {
      const themeStyle = typeof theme.style === "object" && theme.style !== null ? theme.style : undefined;
      const cellStyle = typeof options.style === "object" && options.style !== null ? options.style : undefined;
      const mergedStyle = themeStyle === undefined && cellStyle === undefined ? undefined : { ...themeStyle, ...cellStyle };
      return Plot.plot({
        grid: theme.grid,
        marginLeft: theme.marginLeft,
        ...options,
        style: mergedStyle ?? options.style ?? theme.style,
      });
    },
  };
}

/** `"*"` because this document's origin is opaque, so it can't name the page's. */
function postToHost(message: SandboxToHostMessage): void {
  window.parent.postMessage(message, "*");
}

/** Shows a cell's value: a DOM node as it is, anything else as text, never markup. */
function renderCellValue(container: HTMLElement, value: unknown): void {
  container.replaceChildren();
  if (value instanceof Node) {
    container.appendChild(value);
  } else {
    container.textContent = String(value);
  }
}

/** Each cell's own `position: fixed` box, placed by `layout` messages in the
 *  viewport coordinates of the page's matching frame above it. */
class CellContainers {
  private readonly byId = new Map<string, HTMLDivElement>();

  get(cellId: string): HTMLDivElement {
    let container = this.byId.get(cellId);
    if (container === undefined) {
      container = document.createElement("div");
      container.dataset.cellId = cellId;
      container.style.position = "fixed";
      container.style.transformOrigin = "left";
      document.body.appendChild(container);
      this.byId.set(cellId, container);
    }
    return container;
  }

  layout(cellId: string, top: number, left: number, width: number): void {
    const container = this.get(cellId);
    container.style.top = `${top}px`;
    container.style.left = `${left}px`;
    container.style.width = `${width}px`;
  }

  transform(cellId: string, translateXPx: number, scaleX: number): void {
    const container = this.byId.get(cellId);
    if (container === undefined) return;
    container.style.transform = `translateX(${translateXPx}px) scaleX(${scaleX})`;
  }

  /** Removes the boxes of cells that are gone, which would otherwise stay on
   *  screen where they last were. */
  retainOnly(cellIds: ReadonlySet<string>): void {
    for (const [cellId, container] of this.byId) {
      if (cellIds.has(cellId)) continue;
      container.remove();
      this.byId.delete(cellId);
    }
  }

  clear(): void {
    for (const container of this.byId.values()) {
      container.remove();
    }
    this.byId.clear();
  }
}

const cellContainers = new CellContainers();

/** Reports a cell's result to the page. An error also clears the last picture. */
function makeObserver(cellId: string) {
  return {
    fulfilled(value: unknown): void {
      const container = cellContainers.get(cellId);
      renderCellValue(container, value);
      const heightPx = container.getBoundingClientRect().height;
      postToHost({ type: "cellRendered", cellId, heightPx });
    },
    rejected(error: unknown): void {
      cellContainers.get(cellId).replaceChildren();
      const message = error instanceof Error ? error.message : String(error);
      postToHost({ type: "cellError", cellId, message });
    },
  };
}

/** The cells and everything they can name. */
class SandboxRuntime {
  private readonly runtime = new Runtime();
  private readonly module = this.runtime.module();
  private readonly hostVars = new Map<string, unknown>();
  private readonly hostVariables = new Map<string, HostVariableSink>();
  private readonly boundNames = new Set<string>();
  private readonly cellVariables = new Map<string, { delete(): void }>();

  constructor() {
    for (const [name, library] of Object.entries({ Plot: themedPlot(documentVars(document)), d3, Inputs, html })) {
      this.module.builtin(name, library);
      this.hostVars.set(name, library);
      this.boundNames.add(name);
    }
    // What a cell reads until the page sends the real thing.
    this.bindHostVar("laps", []);
    this.bindHostVar("session", null);
    this.bindHostVar("constants", {});
    this.bindHostVar("cursor", { t: null, playing: false });
    this.bindHostVar("Readout", readoutModule(EMPTY_READOUT_FRAME));
    this.bindHostVar("trackGeometry", { polyline: [], gates: [] });
    this.bindHostVar("channel", (name: string, opts?: { lap?: number; from?: number; to?: number }) =>
      this.lookup(channelKey(name, scopeFromOptions(opts)))
    );
    for (const { dataCall } of Object.values(CHART_FORMATS)) {
      if (dataCall === null) continue;
      const { name, key } = dataCall as DataCall<unknown[]>;
      this.bindHostVar(name, (...args: unknown[]) => this.lookup(key(...args)));
    }
  }

  private bindHostVar(name: string, value: unknown): void {
    this.hostVars.set(name, value);
    bindHostVariables(this.module, this.hostVariables, { [name]: value });
    // Bound names become a function's parameters, which a data call's key can't be.
    if (/^[A-Za-z_$][\w$]*$/.test(name)) this.boundNames.add(name);
  }

  /** The records the page sent for a data call. Until they come the cell draws
   *  empty axes, which look like a chart with no data, so it says so. */
  private lookup(key: string): unknown[] {
    const value = this.hostVars.get(key);
    if (Array.isArray(value)) return value;
    console.warn(`[sandbox] nothing is bound under ${JSON.stringify(key)}; known host vars: ${JSON.stringify([...this.hostVars.keys()])}`);
    return [];
  }

  setHostVar(name: string, payload: HostVarPayload): void {
    const value = hostValue(payload);
    this.bindHostVar(name, name === "Readout" ? readoutModule(value as ReadoutFrame) : value);
  }

  /** Evaluates one `${...}` of prose once, with the same names a cell has. */
  evalInline(spanId: string, expr: string): void {
    const inputNames = [...this.boundNames];
    try {
      const value = compileCell(inputNames, expr)(...inputNames.map((name) => this.hostVars.get(name)));
      postToHost({ type: "inlineResult", spanId, text: String(value) });
    } catch (error) {
      postToHost({ type: "spanError", spanId, message: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Replaces every cell and runs them all. */
  setCells(cells: SandboxCell[]): void {
    this.teardown();
    cellContainers.retainOnly(new Set(cells.map((cell) => cell.id)));
    const boundNames = [...this.boundNames];
    for (const cell of cells) {
      const inputNames = cellInputNames(cell.code, boundNames);
      const variable = this.module.variable(makeObserver(cell.id)).define(inputNames, compileCellOrThrower(inputNames, cell.code));
      this.cellVariables.set(cell.id, variable);
    }
  }

  teardown(): void {
    for (const variable of this.cellVariables.values()) variable.delete();
    this.cellVariables.clear();
  }
}

let sandboxRuntime: SandboxRuntime | null = null;

function handleMessage(message: HostToSandboxMessage): void {
  switch (message.type) {
    case "init":
      sandboxRuntime = new SandboxRuntime();
      break;
    case "setHostVar":
      sandboxRuntime?.setHostVar(message.name, message.value);
      break;
    case "setCells":
      sandboxRuntime?.setCells(message.cells);
      break;
    case "evalInline":
      sandboxRuntime?.evalInline(message.spanId, message.expr);
      break;
    case "transform":
      cellContainers.transform(message.cellId, message.translateXPx, message.scaleX);
      break;
    case "layout":
      cellContainers.layout(message.cellId, message.top, message.left, message.width);
      break;
    case "ping":
      postToHost({ type: "pong", nonce: message.nonce });
      break;
    case "teardown":
      sandboxRuntime?.teardown();
      sandboxRuntime = null;
      cellContainers.clear();
      break;
  }
}

window.addEventListener("message", (event: MessageEvent) => {
  if (event.source === window.parent) handleMessage(event.data as HostToSandboxMessage);
});

// Sent once listening; the page holds everything, `init` included, until then.
postToHost({ type: "ready" });
