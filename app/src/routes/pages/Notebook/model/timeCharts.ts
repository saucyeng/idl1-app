import { AxisKind, type AxisKindValue } from "../../../../ipc/hostChannel";
import { fetchTile, type DecodedTile } from "../../../../ipc/tiles";
import { fetchHostChannelV2, type HostChannelView, type UnitLabel, type Window } from "../../../../ipc/workbook";
import { channelPayload, combineChannelWindows, type CombinedChannelSeries, type HostVarPayload, type WindowDescriptor, type WindowSeries } from "../host/protocol";
import { tileToChannelData } from "./channelData";
import { bindingIdentity, type JsCellBindingChannel, type TimeCellBinding } from "./jsCellBinding";
import { planTiles, pointBudget } from "./tiers";
import { ensureTiles, type TileCache } from "./tileCache";
import type { Viewport } from "./viewport";
import { mapViewportToWindow, type AbsoluteSpan } from "./viewportWindows";

/** One selected window with its place in its session known. */
export interface BindWindow {
  window: Window;
  span: AbsoluteSpan;
  descriptor: WindowDescriptor;
}

/** What the mounted channel's own underlay and gestures draw. */
export interface ChartWindow {
  viewport: Viewport;
  tiles: DecodedTile[];
}

/** One channel's data as last sent to the sandbox, kept for the cursor card,
 *  the report and a rebuilt sandbox. */
export interface CombinedChannelPayload extends CombinedChannelSeries {
  /** Each window's own span, in step with `windows`. */
  spans: AbsoluteSpan[];
  axisKind: AxisKindValue;
}

/** What the charts show, and how wide and how finely to draw it. */
export interface TimeChartView {
  workbookId: string;
  /** The first is the primary window. */
  windows: readonly BindWindow[];
  /** The time shown, in the primary window's session, µs. */
  range: AbsoluteSpan;
  widthPx: number;
  /** Halves the points per pixel. */
  isMobile: boolean;
}

/** The engine's own cap on `fetch_host_channel`. */
const MAX_HOST_CHANNEL_BUDGET = 65536;

interface SentChannel {
  data: CombinedChannelPayload;
  unit: UnitLabel;
  /** What a definition was asked for: the same again needn't be fetched. */
  asked: string | null;
}

interface TimeChart {
  /** What was last fetched, apart from the time range, so an unrelated edit fetches nothing. */
  identity: string;
  /** The fetch in progress or last finished; an older one's answers are dropped. */
  run: object;
  /** By host variable name. */
  sent: Map<string, SentChannel>;
  window: ChartWindow | null;
}

/** Fetches every time chart's channels and sends them to the sandbox. One
 *  chart's fetches replace each other, whether an edit or a gesture asked. */
export class TimeCharts {
  private readonly charts = new Map<string, TimeChart>();

  constructor(
    readonly cache: TileCache,
    private readonly send: (name: string, payload: HostVarPayload) => void,
    /** {@link data} or {@link window} has something new. */
    private readonly onChange: () => void
  ) {}

  /** The channels last sent for a cell, by host variable name. */
  data(cellId: string): ReadonlyMap<string, CombinedChannelPayload> {
    return new Map(Array.from(this.charts.get(cellId)?.sent ?? [], ([name, { data }]) => [name, data]));
  }

  cellIds(): string[] {
    return [...this.charts.keys()];
  }

  window(cellId: string): ChartWindow | null {
    return this.charts.get(cellId)?.window ?? null;
  }

  /** Shows a gesture's own tiles at once, ahead of the fetch it starts. */
  setWindow(cellId: string, window: ChartWindow): void {
    const chart = this.charts.get(cellId);
    if (chart === undefined) return;
    chart.window = window;
    this.onChange();
  }

  /** Makes `cells` the notebook's time charts and fetches those that changed. */
  async update(cells: readonly { id: string; binding: TimeCellBinding }[], view: TimeChartView): Promise<void> {
    const live = new Set(cells.map((cell) => cell.id));
    for (const id of this.charts.keys()) if (!live.has(id)) this.charts.delete(id);
    if (view.windows.length === 0) return;

    const changed = cells.filter(({ id, binding }) => {
      const identity = JSON.stringify([bindingIdentity(binding), view.workbookId, view.windows, view.widthPx, view.isMobile]);
      const chart = this.charts.get(id) ?? { identity: "", run: {}, sent: new Map(), window: null };
      this.charts.set(id, chart);
      if (chart.identity === identity) return false;
      chart.identity = identity;
      for (const [name, sent] of chart.sent) {
        if (binding.channels.some((c) => c.hostKey === name)) sent.asked = null;
        else chart.sent.delete(name);
      }
      return true;
    });
    await this.fetch(changed, view);
  }

  /** Fetches every chart that has a session channel for a new time range. */
  async show(cells: readonly { id: string; binding: TimeCellBinding }[], view: TimeChartView): Promise<void> {
    await this.fetch(cells.filter((cell) => cell.binding.mountedChannelId !== null && this.charts.has(cell.id)), view);
  }

  /** Sends everything again, to a sandbox that has nothing. */
  resend(): void {
    for (const { sent } of this.charts.values()) {
      for (const [name, { data, unit }] of sent) this.send(name, channelPayload(data, unit, data.axisKind));
    }
  }

  private async fetch(cells: readonly { id: string; binding: TimeCellBinding }[], view: TimeChartView): Promise<void> {
    await Promise.all(cells.map(({ id, binding }) => this.fetchCell(id, binding, view)));
  }

  private async fetchCell(cellId: string, binding: TimeCellBinding, view: TimeChartView): Promise<void> {
    const chart = this.charts.get(cellId);
    if (chart === undefined || view.windows.length === 0) return;
    const run = {};
    chart.run = run;
    const isStale = () => this.charts.get(cellId) !== chart || chart.run !== run;

    for (const channel of binding.channels) {
      const channelRange = channel.fixedSpan ?? view.range;
      try {
        if (channel.source === "definition") {
          await this.fetchDefinition(chart, channel, channelRange, view, isStale);
        } else {
          await this.fetchChannel(chart, channel, channelRange, view, channel.channelId === binding.mountedChannelId, isStale);
        }
      } catch (error) {
        console.warn(`[notebook] fetching ${JSON.stringify(channel.channelId)} failed:`, error);
      }
      if (isStale()) return;
    }
  }

  /** A definition is evaluated over the primary window alone. */
  private async fetchDefinition(chart: TimeChart, channel: JsCellBindingChannel, range: AbsoluteSpan, view: TimeChartView, isStale: () => boolean): Promise<void> {
    const primary = view.windows[0];
    const visible = mapViewportToWindow(range, primary.span.startUs, primary.span);
    if (visible === null) return;
    const budget = Math.min(MAX_HOST_CHANNEL_BUDGET, Math.max(1, Math.round(pointBudget(view.widthPx, view.isMobile))));
    const slice: HostChannelView = { t0_us: Math.floor(visible.startUs), t1_us: Math.ceil(visible.endUs) };
    const asked = JSON.stringify([budget, slice]);
    if (chart.sent.get(channel.hostKey)?.asked === asked) return;

    const { hasT, t, v, axisKind } = await fetchHostChannelV2(view.workbookId, primary.window, channel.channelId, budget, slice);
    if (isStale() || !hasT) return;
    const data = { ...combineChannelWindows([{ descriptor: primary.descriptor, t, v }]), spans: [primary.span], axisKind };
    this.accept(chart, channel, data, asked);
  }

  /** A session channel is fetched for each window at the same place in it. A
   *  window that fails, or ends before that place, is left out. */
  private async fetchChannel(chart: TimeChart, channel: JsCellBindingChannel, range: AbsoluteSpan, view: TimeChartView, mounted: boolean, isStale: () => boolean): Promise<void> {
    const primary = view.windows[0];
    const series: WindowSeries[] = [];
    const spans: AbsoluteSpan[] = [];
    let window: ChartWindow | null = null;
    for (const w of view.windows) {
      const visible = mapViewportToWindow(range, primary.span.startUs, w.span);
      if (visible === null) continue;
      const tiles = await this.fetchTiles(w.window.session_id, channel, visible, view.widthPx).catch((error: unknown) => {
        console.warn(`[notebook] fetching ${JSON.stringify(channel.channelId)} of session ${w.window.session_id} failed:`, error);
        return null;
      });
      if (isStale()) return;
      if (tiles === null) continue;
      const { t, v } = tileToChannelData(tiles, visible.startUs, visible.endUs, pointBudget(view.widthPx, view.isMobile));
      series.push({ descriptor: w.descriptor, t, v });
      spans.push(w.span);
      if (w === primary && mounted) window = { viewport: { ...visible, pixelWidth: view.widthPx }, tiles };
    }
    if (window !== null) chart.window = window;
    if (series.length > 0) this.accept(chart, channel, { ...combineChannelWindows(series), spans, axisKind: AxisKind.Time }, null);
  }

  /** The tiles covering `range`, or null when the cache had no room for them all. */
  private async fetchTiles(sessionId: string, channel: JsCellBindingChannel, range: AbsoluteSpan, widthPx: number): Promise<DecodedTile[] | null> {
    const plan = planTiles(range.startUs, range.endUs, widthPx, channel.sampleRateHz, channel.sampleCount);
    const key = { sessionId, channelId: channel.channelId, tier: plan.tier, columnCount: widthPx };
    await ensureTiles(this.cache, key, plan.range, (tileIndex) => fetchTile(sessionId, channel.channelId, plan.tier, tileIndex, widthPx));
    const tiles: DecodedTile[] = [];
    for (let tileIndex = plan.range.first; tileIndex <= plan.range.last; tileIndex++) {
      const tile = this.cache.get({ ...key, tileIndex });
      if (tile === undefined) return null;
      tiles.push(tile);
    }
    return tiles;
  }

  private accept(chart: TimeChart, { hostKey, unit }: JsCellBindingChannel, data: CombinedChannelPayload, asked: string | null): void {
    chart.sent.set(hostKey, { data, unit, asked });
    this.send(hostKey, channelPayload(data, unit, data.axisKind));
    this.onChange();
  }
}
