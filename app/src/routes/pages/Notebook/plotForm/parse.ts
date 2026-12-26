import { expect, tokenize, type Token } from "./grammar";
import { CHART_FORMATS, CHART_KINDS, chartFormat } from "./formats";
import type { ChartKind, PlotProps } from "./types";

/** Reads a cell the Properties pane can edit, or null when its code is
 *  anything but one `Plot.plot({...})` call within the grammar (C2 §5.3). */
export function parse(code: string): PlotProps | null {
  const tokens = tokenize(code);
  if (tokens === null) return null;
  const cursor = { tokens, pos: 0 };
  if (!expect(cursor, "Plot", ".", "plot", "(")) return null;
  const props = chartFormat(kindOf(tokens)).read(cursor);
  return props !== null && expect(cursor, ")") && cursor.pos === tokens.length ? props : null;
}

/** Which kind to try, from what the first mark draws: a data call, the track
 *  geometry only a map has, or a lap chart's bare definition. A wrong guess on
 *  malformed code costs nothing, since no reader accepts it. */
function kindOf(tokens: readonly Token[]): ChartKind {
  const marks = tokens.findIndex((t) => t.kind === "ident" && t.value === "marks");
  // marks : [ Plot . <mark> ( <source>
  const source = tokens[marks + 7];
  if (marks === -1 || tokens[marks + 2]?.value !== "[" || source?.kind !== "ident") return "time";
  if (source.value === "trackGeometry") return "map";
  if (tokens[marks + 8]?.value === ",") return "lap";
  return CHART_KINDS.find((kind) => CHART_FORMATS[kind].dataCall?.name === source.value) ?? "time";
}
