import { AxisKind, type DecodedHostChannel } from "../../../../ipc/hostChannel";
import { fetchHostChannelV2, type UnitLabel } from "../../../../ipc/workbook";
import { joinWindows, tablePayload, unitProps } from "../host/protocol";
import { UNIT_NOT_YET_EVALUATED } from "../model/unitLabel";
import { parse } from "../plotForm/parse";
import type { ChartType } from "./chartType";

/** The engine's own cap; one point per lap never reaches it. */
const LAP_BUDGET = 65536;

interface LapRequest {
  definition: string;
  defined: boolean;
  unit: UnitLabel;
}

/** What a value that isn't per lap is, as the workbook writes shapes. */
function shapeName({ hasT, axisKind }: DecodedHostChannel): string {
  if (hasT && axisKind === AxisKind.Time) return "[t]";
  return hasT && axisKind === AxisKind.Frequency ? "[f]" : "[]";
}

export const lapChart: ChartType<[definition: string], LapRequest, DecodedHostChannel> = {
  kind: "lap",
  argsOf: (code) => {
    const props = parse(code);
    return props?.chart === "lap" ? [props.mark.definition] : null;
  },
  hostVar: (definition) => definition,
  channels: () => [],
  request: ([definition], _, { names, units }) => ({ definition, defined: names.has(definition), unit: units.get(definition) ?? UNIT_NOT_YET_EVALUATED }),
  refusal: ({ definition, defined }) => (defined ? null : `${definition} is not a definition in this workbook.`),
  fetch: async ({ definition }, window, workbookId) => {
    const series = await fetchHostChannelV2(workbookId, window, definition, LAP_BUDGET);
    if (series.axisKind !== AxisKind.Lap) {
      throw new Error(`${definition} is ${shapeName(series)}, and a lap chart draws a [lap] value — reduce it per lap first, e.g. mean([${definition}], "t:lap").`);
    }
    return series;
  },
  payload: ({ unit }, parts) => {
    const joined = joinWindows(
      parts.map(({ descriptor, data }) => ({ descriptor, columns: { lap: data.t, v: data.v } })),
      { breaks: true }
    );
    return tablePayload(joined, unitProps(unit));
  },
};
