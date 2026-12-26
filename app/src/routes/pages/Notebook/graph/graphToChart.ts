import { generate } from "../plotForm/generate";
import { chartFormat } from "../plotForm/formats";
import { varianceChart } from "../plotForm/formats/time";
import type { PlotProps } from "../plotForm/types";
import type { MathExprCall } from "../model/mathExpr";
import { chartTypeInfo, type ChartTypeId } from "./chartTypeCatalog";
import type { PortShape } from "./portShape";

/** What a graph card's chart button offers. `"unknown"` is not "can't be
 *  charted": a value of rank 2 or more can't be told from an unresolved one. */
export type ChartEligibility = "chart" | "spectrogram" | "unknown";

/** What to offer for a node, from its port shape and outer call. */
export function chartEligibilityFor(shape: PortShape, call: MathExprCall | null): ChartEligibility {
  if (call !== null && call.name === "spectrogram") return "spectrogram";
  if (shape === "[]" || shape === "[t]") return "chart";
  return "unknown";
}

/** A new chart of `chartType` drawing the graph node `nodeName`. */
export function plotPropsForChartType(chartType: ChartTypeId, nodeName: string): PlotProps {
  const channel = { id: nodeName, label: nodeName };
  if (chartType === "variance") return varianceChart(channel);
  const { mark, chart } = chartTypeInfo(chartType);
  if (mark !== null) return { chart: "time", marks: [{ channel: nodeName, mark }] };
  return chartFormat(chart).defaults(channel, [channel]);
}

/** Appends a cell charting `nodeName` to the end of the document. `id`, when
 *  given, lets the cell evaluate at once; without it the engine assigns one on save. */
export function insertChartCell(markdown: string, nodeName: string, chartType: ChartTypeId, id?: string): string {
  const code = generate(plotPropsForChartType(chartType, nodeName));
  const separator = markdown.length === 0 || markdown.endsWith("\n") ? "" : "\n";
  const info = id === undefined ? "js" : `js id=${id}`;
  return `${markdown}${separator}\`\`\`${info}\n${code}\n\`\`\`\n`;
}
