/**
 * Reads the small, closed subset of JavaScript the Properties pane can edit.
 * A {@link Reader} takes tokens from a cursor and returns a value, or null
 * when the code is outside the subset; one null makes the whole cell custom
 * code, so a failed reader needn't put the cursor back.
 */
export type Token =
  | { kind: "ident"; value: string }
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "punct"; value: string };

export interface Cursor {
  tokens: Token[];
  pos: number;
}

export type Reader<T> = (c: Cursor) => T | null;

const WHITESPACE = /[ \t\r\n]+/y;
const IDENTIFIER = /[A-Za-z_$][A-Za-z0-9_$]*/y;
const NUMBER = /-?\d+(\.\d+)?([eE][+-]?\d+)?/y;
const STRING = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/sy;
const PUNCTUATION = /[{}[\](),:.]/y;
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", '"': '"', "'": "'", "\\": "\\", "/": "/" };

const hasOwn = (o: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(o, key);

/** The text of a quoted literal, or null for an escape outside the subset. */
function unquote(literal: string): string | null {
  let supported = true;
  const text = literal.slice(1, -1).replace(/\\(?:u([0-9a-fA-F]{4})|(.))/gs, (_, hex: string | undefined, char: string) => {
    if (hex !== undefined) return String.fromCharCode(parseInt(hex, 16));
    if (!hasOwn(ESCAPES, char)) supported = false;
    return ESCAPES[char] ?? "";
  });
  return supported ? text : null;
}

/** Splits `code` into tokens, or null when it holds a comment, a template
 *  literal, an operator or anything else outside the subset. */
export function tokenize(code: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  const match = (pattern: RegExp): string | null => {
    pattern.lastIndex = i;
    const text = pattern.exec(code)?.[0] ?? null;
    if (text !== null) i += text.length;
    return text;
  };
  while (i < code.length) {
    if (match(WHITESPACE) !== null) continue;
    let text: string | null;
    if ((text = match(STRING)) !== null) {
      const value = unquote(text);
      if (value === null) return null;
      tokens.push({ kind: "string", value });
    } else if ((text = match(NUMBER)) !== null) {
      const value = Number(text);
      if (!Number.isFinite(value)) return null;
      tokens.push({ kind: "number", value });
    } else if ((text = match(IDENTIFIER)) !== null) {
      tokens.push({ kind: "ident", value: text });
    } else if ((text = match(PUNCTUATION)) !== null) {
      tokens.push({ kind: "punct", value: text });
    } else {
      return null;
    }
  }
  return tokens;
}

/** Takes the next token's value if it is of this kind. */
function token<T extends string | number>(kind: Token["kind"]): Reader<T> {
  return (c) => {
    const next = c.tokens[c.pos];
    if (next?.kind !== kind) return null;
    c.pos++;
    return next.value as T;
  };
}

export const string = token<string>("string");
export const number = token<number>("number");
export const identifier = token<string>("ident");

/** Takes the next tokens if they are exactly these identifiers and punctuation. */
export function expect(c: Cursor, ...texts: string[]): boolean {
  const matches = texts.every((text, i) => {
    const token = c.tokens[c.pos + i];
    return (token?.kind === "ident" || token?.kind === "punct") && token.value === text;
  });
  if (matches) c.pos += texts.length;
  return matches;
}

export const boolean: Reader<boolean> = (c) => {
  if (expect(c, "true")) return true;
  return expect(c, "false") ? false : null;
};

/** One of these literal strings or numbers. */
export function oneOf<const T extends string | number>(...values: readonly T[]): Reader<T> {
  return (c) => {
    const value = string(c) ?? number(c);
    return (values as readonly (string | number | null)[]).includes(value) ? (value as T) : null;
  };
}

/** What `first` reads or, when it can't, what `second` does. */
export function either<A, B>(first: Reader<A>, second: Reader<B>): Reader<A | B> {
  return (c) => {
    const start = c.pos;
    const value = first(c);
    if (value !== null) return value;
    c.pos = start;
    return second(c);
  };
}

/** `Plot.<name>`, for one of `names`. */
export function plotMark<const T extends string>(...names: readonly T[]): Reader<T> {
  return (c) => {
    if (!expect(c, "Plot", ".")) return null;
    const name = identifier(c);
    return (names as readonly (string | null)[]).includes(name) ? (name as T) : null;
  };
}

/** `[min, max]`. */
export const domain: Reader<[number, number]> = (c) => {
  if (!expect(c, "[")) return null;
  const min = number(c);
  if (min === null || !expect(c, ",")) return null;
  const max = number(c);
  return max === null || !expect(c, "]") ? null : [min, max];
};

type Value<R> = R extends Reader<infer T> ? T : never;
type Fields<F, K extends keyof F> = { [P in K]: Value<F[P]> } & { [P in Exclude<keyof F, K>]?: Value<F[P]> };

/** `{ key: value, ... }` in any order. An unknown or repeated key, or a
 *  missing required one, is outside the subset. */
export function object<F extends Record<string, Reader<unknown>>, const K extends keyof F = never>(readers: F, required: readonly K[] = []): Reader<Fields<F, K>> {
  return (c) => {
    if (!expect(c, "{")) return null;
    const result: Record<string, unknown> = {};
    if (!expect(c, "}")) {
      do {
        const key = identifier(c);
        if (key === null || !hasOwn(readers, key) || hasOwn(result, key) || !expect(c, ":")) return null;
        const value = readers[key](c);
        if (value === null) return null;
        result[key] = value;
      } while (expect(c, ","));
      if (!expect(c, "}")) return null;
    }
    return required.every((key) => hasOwn(result, key)) ? (result as Fields<F, K>) : null;
  };
}

/** `[item, item, ...]`, at least one. */
export function list<T>(item: Reader<T>): Reader<T[]> {
  return (c) => {
    if (!expect(c, "[")) return null;
    const items: T[] = [];
    do {
      const value = item(c);
      if (value === null) return null;
      items.push(value);
    } while (expect(c, ","));
    return expect(c, "]") ? items : null;
  };
}

/** `[item]`, exactly one. */
export function single<T>(item: Reader<T>): Reader<T> {
  const read = list(item);
  return (c) => {
    const items = read(c);
    return items?.length === 1 ? items[0] : null;
  };
}

/** A JavaScript literal as the generator writes it, leaving out undefined
 *  fields. */
export function literal(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(literal).join(", ")}]`;
  if (typeof value === "object" && value !== null) {
    const fields = Object.entries(value).filter(([, field]) => field !== undefined);
    if (fields.length === 0) return "{}";
    return `{ ${fields.map(([key, field]) => `${key}: ${literal(field)}`).join(", ")} }`;
  }
  return String(value);
}

/** A data call a cell makes, such as `spectrum("fork", {...})`. The sandbox
 *  answers it with the host variable that `key` names, and the page fetches
 *  into that same variable, so both sides must use this one definition. */
export interface DataCall<A extends unknown[]> {
  name: string;
  /** Reads what stands between the parentheses. */
  args: Reader<A>;
  key: (...args: A) => string;
}

/** Comma-separated arguments, each by its own reader. */
export function args<A extends unknown[]>(...readers: { [K in keyof A]: Reader<A[K]> }): Reader<A> {
  return (c) => {
    const values: unknown[] = [];
    for (const read of readers as readonly Reader<unknown>[]) {
      if (values.length > 0 && !expect(c, ",")) return null;
      const value = read(c);
      if (value === null) return null;
      values.push(value);
    }
    return values as A;
  };
}

/** Reads one `name(args)` and returns its arguments. */
export function callArgs<A extends unknown[]>(c: Cursor, call: DataCall<A>): A | null {
  if (!expect(c, call.name, "(")) return null;
  const values = call.args(c);
  return values !== null && expect(c, ")") ? values : null;
}
