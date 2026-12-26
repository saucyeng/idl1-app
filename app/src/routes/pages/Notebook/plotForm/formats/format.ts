import { boolean, domain, literal, object, oneOf, number, string, type DataCall, type Reader } from "../grammar";
import type { ChartKind, ColorProps, FftXAxisProps, PlotProps, YAxisProps } from "../types";

/** A channel or definition a chart can draw. */
export interface ChannelOption {
  id: string;
  label: string;
  unit?: string;
}

/** How one chart kind is written in a cell: everything about it that doesn't
 *  need the engine, so the sandbox can use it too. `charts/` has the other
 *  half, fetching its data. */
export interface ChartFormat<P extends { chart: ChartKind }, A extends unknown[] = never> {
  label: string;
  /** What the chart picker says under the label. */
  blurb: string;
  /** The call that supplies the chart's data; null when a mark takes its data
   *  another way. */
  dataCall: DataCall<A> | null;
  /** Reads the object inside `Plot.plot(...)`. */
  read: Reader<P>;
  /** Writes the whole `Plot.plot(...)` call. */
  generate: (props: P) => string;
  /** A new chart of `channel`; `channels` is everything else on offer. */
  defaults: (channel: ChannelOption, channels: readonly ChannelOption[]) => P;
  /** `props` with `rename` applied to every channel and definition name. */
  mapNames: (props: P, rename: (name: string) => string) => P;
}

export type PropsOf<K extends ChartKind> = Extract<PlotProps, { chart: K }>;

/** `label (unit)`, or undefined when the unit isn't known. */
export function axisLabel(channel: ChannelOption | undefined): string | undefined {
  return channel?.unit ? `${channel.label} (${channel.unit})` : undefined;
}

/** `{ label }` for an axis, or undefined for none. */
export function labelled(label: string | undefined): { label: string } | undefined {
  return label === undefined ? undefined : { label };
}

const yAxis: Reader<YAxisProps> = (c) => {
  const y = object({ label: string, domain, type: oneOf("linear", "log", "sqrt", "pow"), exponent: number })(c);
  return y !== null && (y.type === "pow") === (y.exponent !== undefined) ? y : null;
};
const onlyTrue: Reader<true> = (c) => (boolean(c) === true ? true : null);

export const legend = object({ legend: onlyTrue }, ["legend"]);
export const legendAndDomain: Reader<ColorProps> = (c) => {
  const color = object({ legend: onlyTrue, domain })(c);
  return color !== null && Object.keys(color).length > 0 ? color : null;
};

const COMMON = { title: string, x: object({ label: string, domain }), y: yAxis };

/** Reads a `plot_options` object: the options every chart has, plus or
 *  replaced by `own`. An axis with nothing in it reads as absent, which is how
 *  {@link renderPlot} writes it. */
export function plotOptions<F extends Record<string, Reader<unknown>>, const K extends keyof F>(own: F, required: readonly K[]) {
  const read = object({ ...COMMON, ...own }, required);
  return ((c) => {
    const options: Record<string, unknown> | null = read(c);
    if (options === null) return null;
    for (const axis of ["x", "y"]) {
      if (options[axis] !== undefined && Object.keys(options[axis] as object).length === 0) delete options[axis];
    }
    return options;
  }) as typeof read;
}

/** Writes `Plot.plot({...})`, one option to a line, skipping undefined and
 *  empty ones, with each mark on its own line at the end. */
export function renderPlot(options: Record<string, unknown>, marks: readonly string[]): string {
  const lines = Object.entries(options)
    .filter(([, value]) => value !== undefined && literal(value) !== "{}")
    .map(([key, value]) => `${key}: ${literal(value)}`);
  lines.push(marks.length === 0 ? "marks: []" : `marks: [\n${marks.map((mark) => `    ${mark}`).join(",\n")}\n  ]`);
  return `Plot.plot({\n${lines.map((line) => `  ${line}`).join(",\n")}\n})`;
}

/** The common options in the order they are written. */
export function commonOptions({ title, x, y, color }: { title?: string; x?: Partial<FftXAxisProps>; y?: YAxisProps; color?: ColorProps }) {
  return {
    title,
    x: x && { label: x.label, domain: x.domain, type: x.type },
    y: y && { label: y.label, domain: y.domain, type: y.type, exponent: y.type === "pow" ? y.exponent : undefined },
    color: color && { legend: color.legend, domain: color.domain },
  };
}

/** Names the data call and writes its arguments. */
export function renderCall(name: string, ...args: unknown[]): string {
  return `${name}(${args.map(literal).join(", ")})`;
}
