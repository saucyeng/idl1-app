import { fetchGpsTrace, gpsBudgetForWidth, type DecodedGpsTrace } from "../../../../ipc/gps";
import { joinWindows, tablePayload } from "../host/protocol";
import { mapFormat } from "../plotForm/formats/map";
import { fromCall, NOMINAL_CELL_WIDTH_PX, type ChartType } from "./chartType";

interface MapRequest {
  colourBy: string | null;
  /** points */
  budget: number;
}

export const mapChart: ChartType<[colourBy: string | null], MapRequest, DecodedGpsTrace> = {
  kind: "map",
  ...fromCall(mapFormat.dataCall!),
  channels: (colourBy) => (colourBy === null ? [] : [colourBy]),
  request: ([colourBy]) => ({ colourBy, budget: gpsBudgetForWidth(NOMINAL_CELL_WIDTH_PX) }),
  fetch: ({ colourBy, budget }, window, workbookId) => fetchGpsTrace(workbookId, window, colourBy, budget),
  payload: (_, parts) => {
    const joined = joinWindows(
      parts.map(({ descriptor, data }) => ({
        descriptor,
        columns: { x: data.xs, y: data.ys, t: data.ts, c: data.cs ?? new Float64Array(data.xs.length).fill(NaN) },
      })),
      { breaks: true }
    );
    return tablePayload(joined, { hasC: parts.some((p) => p.data.cs !== null) });
  },
};
