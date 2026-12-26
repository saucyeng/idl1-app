import type { SessionDetail } from "../../../../ipc/catalog";
import { toIpcError } from "../../../../ipc/ipcError";
import type { Window } from "../../../../ipc/workbook";
import type { DataBinding } from "../charts";
import type { HostVarPayload, WindowDescriptor } from "../host/protocol";

/** One selected window; `detail` is null until its session has loaded. */
export interface LoopWindow {
  key: string;
  window: Window;
  descriptor: WindowDescriptor;
  detail: SessionDetail | null;
}

export interface LoopInput {
  cells: readonly { id: string; code: string }[];
  /** In selection order; the first decides what kind of chart a cell is. */
  windows: readonly LoopWindow[];
  workbookId: string;
  /** Ties a cell to one session; null when it isn't a chart that fetches. */
  bind: (code: string, detail: SessionDetail) => DataBinding | null;
}

/** One window's answer. The object itself marks the request it belongs to: an
 *  answer whose slot has been replaced or removed is out of date. */
interface Slot {
  identity: string;
  data?: { value: unknown };
  error?: string;
}

interface Chart {
  kind: DataBinding["kind"];
  /** The binding whose variable the sandbox holds; null before the first send. */
  sent: DataBinding | null;
  /** By window key. */
  slots: Map<string, Slot>;
}

/** Keeps the data of every chart in `charts/` current: fetches what changed,
 *  once per cell and window, and sends each cell's windows as one variable. */
export class ChartDataLoop {
  private charts = new Map<string, Chart>();
  private windows: readonly LoopWindow[] = [];
  private lastErrors = "[]";

  /** `onErrors` gets the failed cells' messages whenever they change. */
  constructor(
    private readonly send: (name: string, payload: HostVarPayload) => void,
    private readonly onErrors: (byCell: ReadonlyMap<string, string>) => void
  ) {}

  /** Compares the notebook with what was last asked for. A cell that is gone,
   *  or no longer this kind of chart, loses its data and errors. */
  update({ cells, windows, workbookId, bind }: LoopInput): void {
    this.windows = windows;
    const previous = this.charts;
    this.charts = new Map();
    const primary = windows[0]?.detail ?? null;
    for (const { id, code } of cells) {
      const kind = primary === null ? null : (bind(code, primary)?.kind ?? null);
      if (kind === null) continue;
      const before = previous.get(id);
      const chart = before?.kind === kind ? before : { kind, sent: null, slots: new Map<string, Slot>() };
      this.charts.set(id, chart);
      if (this.dropWindows(chart)) this.push(chart);
      for (const w of windows) {
        if (w.detail !== null) this.request(chart, w, bind(code, w.detail), workbookId);
      }
    }
    this.reportErrors();
  }

  /** Sends everything again, to a sandbox that has nothing. */
  resend(): void {
    for (const chart of this.charts.values()) this.push(chart);
  }

  /** Forgets windows no longer selected; true when one had data. */
  private dropWindows(chart: Chart): boolean {
    let dropped = false;
    for (const [key, slot] of chart.slots) {
      if (this.windows.some((w) => w.key === key)) continue;
      chart.slots.delete(key);
      dropped ||= slot.data !== undefined;
    }
    return dropped;
  }

  /** Fetches one window's data unless this same request was already made. */
  private request(chart: Chart, { key, window }: LoopWindow, binding: DataBinding | null, workbookId: string): void {
    const current = chart.slots.get(key);
    // This window's session lacks the channel.
    if (binding === null || binding.kind !== chart.kind) {
      if (chart.slots.delete(key) && current?.data !== undefined) this.push(chart);
      return;
    }
    const { hostVarName, request, unrequestable } = binding;
    const identity = JSON.stringify([workbookId, hostVarName, request, unrequestable]);
    if (current?.identity === identity) return;
    const slot: Slot = { identity };
    chart.slots.set(key, slot);
    if (unrequestable !== null) {
      this.push(chart);
      return;
    }
    const settle = (result: Pick<Slot, "data" | "error">) => {
      if (![...this.charts.values()].includes(chart) || chart.slots.get(key) !== slot) return;
      Object.assign(slot, result);
      if (slot.data !== undefined) chart.sent = binding;
      this.push(chart);
      this.reportErrors();
    };
    binding.fetch(window, workbookId).then(
      (value) => settle({ data: { value } }),
      (error: unknown) => settle({ error: toIpcError(error).message })
    );
  }

  /** Sends the windows that have data, in selection order. */
  private push(chart: Chart): void {
    if (chart.sent === null) return;
    const parts = this.windows.flatMap(({ key, descriptor }) => {
      const data = chart.slots.get(key)?.data;
      return data === undefined ? [] : [{ descriptor, data: data.value }];
    });
    this.send(chart.sent.hostVarName, chart.sent.payload(parts));
  }

  private reportErrors(): void {
    const byCell = new Map<string, string>();
    for (const [id, chart] of this.charts) {
      const messages = this.windows.flatMap(({ key }) => chart.slots.get(key)?.error ?? []);
      if (messages.length > 0) byCell.set(id, messages.join("; "));
    }
    const errors = JSON.stringify([...byCell]);
    if (errors === this.lastErrors) return;
    this.lastErrors = errors;
    this.onErrors(byCell);
  }
}
