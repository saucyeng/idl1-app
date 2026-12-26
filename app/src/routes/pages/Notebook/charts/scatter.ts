import { equalAspectDomain, fetchScatter, MAX_SCATTER_POINTS, type DecodedScatter } from "../../../../ipc/scatter";
import type { UnitLabel } from "../../../../ipc/workbook";
import { joinWindows, tablePayload, unitProps } from "../host/protocol";
import { rawUnitToLabel } from "../model/unitLabel";
import { scatterFormat } from "../plotForm/formats/scatter";
import type { ScatterParams } from "../plotForm/types";
import { fromCall, type ChartType } from "./chartType";

interface ScatterRequest extends ScatterParams {
  x: string;
  y: string;
  unitX: UnitLabel;
  unitY: UnitLabel;
}

/** One range for both axes that holds every cloud, or null for none. */
function sharedDomain(clouds: readonly DecodedScatter[]): [number, number] | null {
  return equalAspectDomain({
    xs: new Float64Array(0),
    ys: new Float64Array(0),
    xMin: Math.min(...clouds.map((c) => c.xMin)),
    xMax: Math.max(...clouds.map((c) => c.xMax)),
    yMin: Math.min(...clouds.map((c) => c.yMin)),
    yMax: Math.max(...clouds.map((c) => c.yMax)),
  });
}

export const scatterChart: ChartType<[xChannel: string, yChannel: string, params: ScatterParams], ScatterRequest, DecodedScatter> = {
  kind: "scatter",
  ...fromCall(scatterFormat.dataCall!),
  channels: (xChannel, yChannel) => [xChannel, yChannel],
  request: ([, , { pointBudget, equalAspect }], [x, y]) => ({
    x: x.channel_id,
    y: y.channel_id,
    pointBudget,
    equalAspect,
    unitX: rawUnitToLabel(x.unit),
    unitY: rawUnitToLabel(y.unit),
  }),
  refusal: ({ pointBudget }) =>
    Number.isInteger(pointBudget) && pointBudget >= 1 && pointBudget <= MAX_SCATTER_POINTS
      ? null
      : `Point budget must be a whole number between 1 and ${MAX_SCATTER_POINTS}.`,
  fetch: ({ x, y, pointBudget }, window) => fetchScatter(window, x, y, pointBudget),
  payload: ({ equalAspect, unitX, unitY }, parts) => {
    const joined = joinWindows(
      parts.map(({ descriptor, data }) => ({ descriptor, columns: { x: data.xs, y: data.ys } })),
      { breaks: false }
    );
    const y = unitProps(unitY);
    return tablePayload(joined, {
      domain: equalAspect ? sharedDomain(parts.map((p) => p.data)) : null,
      ...unitProps(unitX),
      unitY: y.unit,
      unitYState: y.unitState,
    });
  },
};
