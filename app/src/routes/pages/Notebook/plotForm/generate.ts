import { chartFormat } from "./formats";
import type { PlotProps } from "./types";

/** Writes the cell code for a chart; `parse` reads it back unchanged. */
export function generate(props: PlotProps): string {
  return chartFormat(props.chart).generate(props as never);
}
