import type { SessionDetail } from "../../../../ipc/catalog";
import type { UnitLabel } from "../../../../ipc/workbook";
import { bindDataChart, type DataBinding } from "../charts";
import { channelKey, scopeFromOptions } from "../plotForm/channelKey";
import type { ChannelCall } from "../plotForm/formats/time";
import { extractChannelCalls } from "./jsCellCalls";
import { rawUnitToLabel, UNIT_NOT_YET_EVALUATED } from "./unitLabel";
import type { AbsoluteSpan } from "./viewportWindows";

/** One `channel(...)` a time chart draws. */
export interface JsCellBindingChannel {
  channelId: string;
  /** A definition is evaluated for the chart; it has no tiles or rate of its own. */
  source: "session" | "definition";
  /** Hz; 0 for a definition. */
  sampleRateHz: number;
  sampleCount: number;
  /** The sandbox variable it is sent as. */
  hostKey: string;
  /** What `{ lap }` or `{ from, to }` pins it to, session µs; null follows the chart's view. */
  fixedSpan: AbsoluteSpan | null;
  unit: UnitLabel;
}

/** A cell that draws channels against time, kept current by `TimeCharts`. */
export interface TimeCellBinding {
  kind: "time";
  channels: JsCellBindingChannel[];
  /** The channel the page draws an underlay and reads the cursor for: the
   *  first from the session that follows the view, or null. */
  mountedChannelId: string | null;
}

/** What a `js` cell draws from one session. */
export type JsCellBinding = TimeCellBinding | DataBinding;

function bindTime(
  calls: readonly ChannelCall[],
  detail: SessionDetail,
  definitionNames: ReadonlySet<string>,
  definitionUnits: ReadonlyMap<string, UnitLabel>
): TimeCellBinding | null {
  const channels = new Map<string, JsCellBindingChannel>();
  for (const { channel: channelId, lap: lapNumber, range } of calls) {
    let fixedSpan = range && { startUs: range.from * 1e6, endUs: range.to * 1e6 };
    if (lapNumber !== null) {
      const lap = detail.laps.find((l) => l.lap_number === lapNumber);
      if (lap === undefined) return null;
      fixedSpan = { startUs: lap.start_time_secs * 1e6, endUs: lap.end_time_secs * 1e6 };
    }
    const hostKey = channelKey(channelId, scopeFromOptions(range ?? (lapNumber === null ? undefined : { lap: lapNumber })));
    const channel = detail.channels.find((c) => c.channel_id === channelId);
    if (channel !== undefined) {
      const { nominal_rate_hz: sampleRateHz, sample_count: sampleCount } = channel;
      channels.set(hostKey, { channelId, source: "session", sampleRateHz, sampleCount, hostKey, fixedSpan, unit: rawUnitToLabel(channel.unit) });
    } else if (definitionNames.has(channelId)) {
      const unit = definitionUnits.get(channelId) ?? UNIT_NOT_YET_EVALUATED;
      channels.set(hostKey, { channelId, source: "definition", sampleRateHz: 0, sampleCount: 0, hostKey, fixedSpan, unit });
    } else {
      return null;
    }
  }
  const mounted = [...channels.values()].find((c) => c.source === "session" && c.fixedSpan === null);
  return { kind: "time", channels: [...channels.values()], mountedChannelId: mounted?.channelId ?? null };
}

/** What a cell's data calls ask of this session, whether the form or a person
 *  wrote them. Null when it makes none, when the session isn't loaded, or when
 *  it names something neither the session nor the workbook has
 *  ({@link unresolvedChannelId} says what).
 *
 *  @param definitionNames the definitions with an axis; a bare number can't be charted */
export function bindingFor(
  code: string,
  detail: SessionDetail | null,
  definitionNames: ReadonlySet<string>,
  definitionUnits: ReadonlyMap<string, UnitLabel> = new Map()
): JsCellBinding | null {
  if (detail === null) return null;
  const chart = bindDataChart(code, detail, { names: definitionNames, units: definitionUnits });
  if (chart !== null) return "missing" in chart ? null : chart;
  const calls = extractChannelCalls(code);
  return calls.length === 0 ? null : bindTime(calls, detail, definitionNames, definitionUnits);
}

/** Everything a time chart's data depends on, apart from the windows. */
export function bindingIdentity({ channels }: TimeCellBinding): string {
  return JSON.stringify(channels.map((c) => [c.hostKey, c.source, c.fixedSpan]));
}

/** The first name a cell asks for that isn't there, or null. Only a time
 *  chart can draw a definition. */
export function unresolvedChannelId(code: string, detail: SessionDetail, definitionNames: ReadonlySet<string>): string | null {
  const chart = bindDataChart(code, detail, { names: definitionNames, units: new Map() });
  if (chart !== null) return "missing" in chart ? chart.missing : null;
  const known = (id: string) => definitionNames.has(id) || detail.channels.some((c) => c.channel_id === id);
  return extractChannelCalls(code).find((call) => !known(call.channel))?.channel ?? null;
}
