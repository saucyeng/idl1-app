/** Reads and writes the video overlay's readout cells, `Readout.gauge(...)`
 *  and the like (C2 §5.3). Apart from `PlotProps` because a readout has none
 *  of a chart's axes, title, colour or marks. */
import { args, expect, literal, number, object, oneOf, string, tokenize, type Reader } from "./grammar";

/** A gauge's range: typed, in the channel's **recorded** unit (the form shows display units), or the whole ride's exact
 *  extent. */
export type GaugeRange = { kind: "fixed"; min: number; max: number } | { kind: "ride" };

/** `Readout.gauge(channel, { … })`. */
export interface GaugeReadoutProps {
  readout: "gauge";
  /** A session channel or `math` definition name. */
  channel: string;
  range: GaugeRange;
  label?: string;
  /** Decimals on the number; absent = 0. */
  digits?: number;
  /** Absent = `"speedo"`. */
  style?: "speedo" | "tach";
  icon?: "heart";
  /** Heart-rate zones on the dial. */
  zones?: "hr";
  /** Seconds averaged, > 0. */
  smoothS?: number;
}

/** `Readout.number(channel, { … })`. */
export interface NumberReadoutProps {
  readout: "number";
  channel: string;
  label?: string;
  digits?: number;
  icon?: "heart";
}

/** `Readout.gg(x, y, { … })`: x lateral, y longitudinal, both g. */
export interface GgReadoutProps {
  readout: "gg";
  xChannel: string;
  yChannel: string;
  /** g at the edge, > 0. */
  limit: number;
  /** Ring spacing, g, > 0. */
  rings: number;
  /** Tail length, s, >= 0 (0 = no tail). */
  tailS: number;
  label?: string;
  /** A third channel drawn as a vertical-g bar. */
  vertical?: string;
  /** g at the bar's top, > 0. */
  verticalLimit?: number;
}

export type ReadoutProps = GaugeReadoutProps | NumberReadoutProps | GgReadoutProps;

/** The three readout kinds, in the order the chart-type control shows them. */
export const READOUT_KINDS = ["gauge", "number", "gg"] as const satisfies readonly ReadoutProps["readout"][];

const digits: Reader<number> = (c) => {
  const n = number(c);
  return n !== null && Number.isInteger(n) && n >= 0 && n <= 6 ? n : null;
};
const positive: Reader<number> = (c) => {
  const n = number(c);
  return n !== null && n > 0 ? n : null;
};
const notNegative: Reader<number> = (c) => {
  const n = number(c);
  return n !== null && n >= 0 ? n : null;
};

const COMMON = { label: string, digits, icon: oneOf("heart") };
const gaugeArgs = args(string, object({ ...COMMON, min: number, max: number, range: oneOf("ride"), style: oneOf("speedo", "tach"), zones: oneOf("hr"), smooth_s: positive }));
const numberArgs = args(string, object(COMMON));
const ggArgs = args(
  string,
  string,
  object({ limit: positive, rings: positive, tail_s: notNegative, label: string, vertical: string, vertical_limit: positive }, ["limit", "rings", "tail_s"])
);

const READERS: Record<ReadoutProps["readout"], Reader<ReadoutProps>> = {
  gauge: (c) => {
    const call = gaugeArgs(c);
    if (call === null) return null;
    const [channel, { min, max, range, smooth_s, ...rest }] = call;
    const fixed = min !== undefined && max !== undefined && max > min;
    if (range === "ride" ? min !== undefined || max !== undefined : !fixed) return null;
    return {
      readout: "gauge",
      channel,
      range: fixed ? { kind: "fixed", min, max } : { kind: "ride" },
      ...rest,
      ...(smooth_s !== undefined && { smoothS: smooth_s }),
    };
  },
  number: (c) => {
    const call = numberArgs(c);
    return call && { readout: "number", channel: call[0], ...call[1] };
  },
  gg: (c) => {
    const call = ggArgs(c);
    if (call === null) return null;
    const [xChannel, yChannel, { tail_s, vertical_limit, ...rest }] = call;
    return { readout: "gg", xChannel, yChannel, tailS: tail_s, ...rest, ...(vertical_limit !== undefined && { verticalLimit: vertical_limit }) };
  },
};

/** Reads a readout cell, or null when `code` is anything else. */
export function parseReadout(code: string): ReadoutProps | null {
  const tokens = tokenize(code);
  if (tokens === null) return null;
  const cursor = { tokens, pos: 0 };
  const kind = READOUT_KINDS.find((k) => expect(cursor, "Readout", ".", k, "("));
  if (kind === undefined) return null;
  const props = READERS[kind](cursor);
  return props !== null && expect(cursor, ")") && cursor.pos === tokens.length ? props : null;
}

/** `v` to at most 6 decimals. */
function rounded(v: number): number;
function rounded(v: number | undefined): number | undefined;
function rounded(v: number | undefined): number | undefined {
  return v === undefined ? undefined : Number(v.toFixed(6));
}

/** Writes a readout cell; `parseReadout` reads it back. */
export function generateReadout(props: ReadoutProps): string {
  switch (props.readout) {
    case "gauge": {
      const { range, label, digits, style, icon, zones, smoothS } = props;
      const extent = range.kind === "ride" ? { range: "ride" } : { min: rounded(range.min), max: rounded(range.max) };
      return `Readout.gauge(${literal(props.channel)}, ${literal({ ...extent, label, digits, style, icon, zones, smooth_s: rounded(smoothS) })})`;
    }
    case "number": {
      const { label, digits, icon } = props;
      return `Readout.number(${literal(props.channel)}, ${literal({ label, digits, icon })})`;
    }
    case "gg": {
      const { limit, rings, tailS, label, vertical, verticalLimit } = props;
      const options = { limit: rounded(limit), rings: rounded(rings), tail_s: rounded(tailS), label, vertical, vertical_limit: rounded(verticalLimit) };
      return `Readout.gg(${literal(props.xChannel)}, ${literal(props.yChannel)}, ${literal(options)})`;
    }
  }
}
