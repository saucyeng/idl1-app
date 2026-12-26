import { CHART_KINDS, chartFormat } from "../plotForm/formats";
import type { ChartKind, MarkProps } from "../plotForm/types";

/** What the graph's chart picker offers: each mark of a time chart, every
 *  other chart kind, and the lap variance preset. */
export type ChartTypeId = MarkProps["mark"] | Exclude<ChartKind, "time"> | "variance";

export interface ChartTypeInfo {
  id: ChartTypeId;
  /** The time chart mark it draws, or null when it isn't one plain mark. */
  mark: MarkProps["mark"] | null;
  chart: ChartKind;
  label: string;
  blurb: string;
}

const MARKS: Record<MarkProps["mark"], { label: string; blurb: string }> = {
  lineY: { label: "Line", blurb: "Value over time, one line." },
  dot: { label: "Dot", blurb: "One point per sample." },
  areaY: { label: "Area", blurb: "Value over time, filled to the axis." },
  rectY: { label: "Bar", blurb: "One bar per sample." },
  ruleY: { label: "Rule", blurb: "A horizontal reference line." },
};

/** Every chart type, in the order the picker shows them. */
export const CHART_TYPE_CATALOG: readonly ChartTypeInfo[] = [
  ...Object.entries(MARKS).map(([mark, text]) => ({ id: mark as MarkProps["mark"], mark: mark as MarkProps["mark"], chart: "time" as const, ...text })),
  ...CHART_KINDS.filter((kind) => kind !== "time").map((kind) => {
    const { label, blurb } = chartFormat(kind);
    return { id: kind, mark: null, chart: kind, label, blurb };
  }),
  { id: "variance", mark: null, chart: "time", label: "Lap variance", blurb: "One lap-delta definition, every selected lap on one axis." },
];

/** The catalog entry of `id`. */
export function chartTypeInfo(id: ChartTypeId): ChartTypeInfo {
  return CHART_TYPE_CATALOG.find((c) => c.id === id)!;
}
