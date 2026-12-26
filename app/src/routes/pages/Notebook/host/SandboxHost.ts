import { isHostMessage, transferList, type HostToSandboxMessage, type HostVarPayload, type SandboxCell } from "./protocol";
import { createBootTimer, type BootTimer } from "./bootTimer";
import { OutboundQueue } from "./outboundQueue";
import { replay } from "./rebuildReplay";
import { makeRerenderCoalescer, type RerenderCoalescer } from "./rerenderCoalescer";
import { FRAME_RATE_NAMES } from "../sandbox/cellInputs";
import { createWatchdog, PING_INTERVAL_MS, type Watchdog } from "./watchdog";

/** ms without new data before the cells re-run, so a page load's many answers
 *  re-run them once. */
const RERENDER_COALESCE_MS = 50;

interface OutboundEnvelope {
  message: HostToSandboxMessage;
  transfer: Transferable[];
}

/** Vite serves and builds this HTML entry at its source path. */
const SANDBOX_PATH = "src/routes/pages/Notebook/sandbox/index.html";

export interface SandboxHostCallbacks {
  /** `heightPx` is the rendered height, CSS px. */
  onCellRendered: (cellId: string, heightPx: number) => void;
  onCellError: (cellId: string, message: string) => void;
  onInlineResult: (spanId: string, text: string) => void;
  onSpanError: (spanId: string, message: string) => void;
  /** The sandbox never started. {@link SandboxHost.retry} tries again. */
  onSandboxUnavailable: () => void;
}

/** The sandboxed iframe that runs the notebook's cells. What it is told while
 *  stopped is sent when it starts; a cell that hangs it gets it rebuilt. */
export class SandboxHost {
  private container: HTMLElement | null = null;
  private iframe: HTMLIFrameElement | null = null;
  private watchdog: Watchdog | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | undefined;
  private nextPingNonce = 0;
  /** Holds messages until the iframe says it is ready. */
  private readonly outboundQueue = new OutboundQueue<OutboundEnvelope>();
  private generation = 0;
  private readonly bootTimer: BootTimer;
  private cells: SandboxCell[] | null = null;
  private spans: readonly { id: string; expr: string }[] = [];
  private readonly jsonVars = new Map<string, unknown>();
  private readonly tableSenders = new Set<() => void>();
  private readonly rerenderCoalescer: RerenderCoalescer = makeRerenderCoalescer(RERENDER_COALESCE_MS, () => {
    if (this.cells !== null) this.post({ type: "setCells", cells: this.cells });
  });
  private readonly onMessage = (event: MessageEvent): void => {
    // Untrusted: read nothing from the event before this check.
    if (this.iframe === null || event.source !== this.iframe.contentWindow || !isHostMessage(event.data)) {
      return;
    }

    const message = event.data;
    switch (message.type) {
      case "ready":
        this.bootTimer.onReady();
        this.outboundQueue.markReady(this.generation, this.deliver);
        break;
      case "pong":
        this.watchdog?.onPong();
        break;
      case "cellRendered":
        this.callbacks.onCellRendered(message.cellId, message.heightPx);
        break;
      case "cellError":
        this.callbacks.onCellError(message.cellId, message.message);
        break;
      case "inlineResult":
        this.callbacks.onInlineResult(message.spanId, message.text);
        break;
      case "spanError":
        this.callbacks.onSpanError(message.spanId, message.message);
        break;
    }
  };

  private readonly deliver = ({ message, transfer }: OutboundEnvelope): void => {
    this.iframe?.contentWindow?.postMessage(message, "*", transfer);
  };

  constructor(private readonly callbacks: SandboxHostCallbacks) {
    this.bootTimer = createBootTimer({
      schedule: (fn, delayMs) => setTimeout(fn, delayMs),
      cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      onUnavailable: () => this.callbacks.onSandboxUnavailable(),
    });
  }

  /** Runs the cells in an iframe added to `container`, until {@link stop}. */
  start(container: HTMLElement): void {
    this.container = container;
    this.watchdog = createWatchdog({
      now: () => Date.now(),
      send: () => this.post({ type: "ping", nonce: this.nextPingNonce++ }),
      onStalled: () => this.rebuild(),
    });
    this.watchdogTimer = setInterval(() => this.watchdog?.tick(Date.now()), PING_INTERVAL_MS);
    window.addEventListener("message", this.onMessage);
    this.boot(container);
  }

  /** Ends the iframe and everything running in it. */
  stop(): void {
    clearInterval(this.watchdogTimer);
    window.removeEventListener("message", this.onMessage);
    this.bootTimer.dispose();
    this.rerenderCoalescer.cancel();
    this.removeIframe();
    this.container = null;
  }

  /** Starts over with a fresh iframe, after {@link SandboxHostCallbacks.onSandboxUnavailable}. */
  retry(): void {
    this.rebuild();
  }

  /** `send` is asked for every table and raster again whenever the iframe is
   *  replaced. Returns the way to stop that. */
  addTableSender(send: () => void): () => void {
    this.tableSenders.add(send);
    return () => this.tableSenders.delete(send);
  }

  /** Replaces the sandbox's whole cell set. */
  setCells(cells: SandboxCell[]): void {
    this.cells = cells;
    this.post({ type: "setCells", cells });
  }

  /** Replaces the inline prose expressions and evaluates them. */
  setSpans(spans: readonly { id: string; expr: string }[]): void {
    this.spans = spans;
    this.evalSpans();
  }

  /** Evaluates the prose again, after a value it reads changed. */
  evalSpans(): void {
    for (const { id, expr } of this.spans) this.post({ type: "evalInline", spanId: id, expr });
  }

  /** Binds a host variable and, unless cells already follow it on their own
   *  (`cursor`, every frame), re-runs them: data that arrives after the cells
   *  ran is otherwise never read. */
  setHostVar(name: string, value: HostVarPayload): void {
    if (value.kind === "json") this.jsonVars.set(name, value.value);
    this.post({ type: "setHostVar", name, value }, transferList(value));
    if (!FRAME_RATE_NAMES.has(name)) this.rerenderCoalescer.notify();
  }

  /** One gesture frame. Not sent again to a new iframe. */
  sendTransform(cellId: string, translateXPx: number, scaleX: number): void {
    this.post({ type: "transform", cellId, translateXPx, scaleX });
  }

  /** Where the cell's frame is, viewport CSS px. */
  sendLayout(cellId: string, rect: { top: number; left: number; width: number }): void {
    this.post({ type: "layout", cellId, ...rect });
  }

  private rebuild(): void {
    if (this.container === null) return;
    this.removeIframe();
    this.boot(this.container);
  }

  /** Never add `allow-same-origin`: without it the iframe can't reach Tauri,
   *  which is what keeps cell code away from the machine. */
  private boot(container: HTMLElement): void {
    this.generation = this.outboundQueue.startGeneration();
    const iframe = document.createElement("iframe");
    iframe.sandbox.add("allow-scripts");
    iframe.src = `${import.meta.env.BASE_URL}${SANDBOX_PATH}`;
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    iframe.style.border = "none";
    container.appendChild(iframe);
    this.iframe = iframe;
    this.bootTimer.arm();
    replay((message) => this.post(message), { cells: this.cells, spans: this.spans, jsonVars: this.jsonVars }, () => {
      for (const send of this.tableSenders) send();
    });
  }

  private removeIframe(): void {
    this.post({ type: "teardown" });
    this.iframe?.remove();
    this.iframe = null;
  }

  private post(message: HostToSandboxMessage, transfer: Transferable[] = []): void {
    if (this.iframe !== null) this.outboundQueue.send({ message, transfer }, this.deliver);
  }
}
