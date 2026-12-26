import { CHART_FORMATS } from "../plotForm/formats";
import { callArgs, tokenize, type Cursor, type DataCall, type Reader } from "../plotForm/grammar";
import { readChannelCall, type ChannelCall } from "../plotForm/formats/time";

/** Comments, string and template literals, names and parentheses, in that order
 *  of preference, so a name or parenthesis inside a comment or a string is
 *  never seen on its own. */
const LEXEME = /\/\/[^\n]*|\/\*.*?(?:\*\/|$)|(["'`])(?:\\.|(?!\1)[^\\])*(?:\1|$)|[A-Za-z_$][\w$]*|[()]/gs;

/** Where the parenthesis opened at `open` closes, or null when it never does. */
function closingParen(code: string, open: number): number | null {
  let depth = 0;
  const lexeme = new RegExp(LEXEME);
  lexeme.lastIndex = open;
  for (let match = lexeme.exec(code); match !== null; match = lexeme.exec(code)) {
    if (match[0] === "(") depth++;
    if (match[0] === ")" && --depth === 0) return match.index;
  }
  return null;
}

/** Every `name(...)` in `code` that `read` accepts, in source order, whatever
 *  surrounds it. `x.name(...)` is some other object's method and is left out. */
function callsTo<T>(code: string, name: string, read: Reader<T>): T[] {
  const calls: T[] = [];
  const lexeme = new RegExp(LEXEME);
  for (let match = lexeme.exec(code); match !== null; match = lexeme.exec(code)) {
    if (match[0] !== name || code.slice(0, match.index).trimEnd().endsWith(".")) continue;
    const open = /^\s*\(/.exec(code.slice(lexeme.lastIndex));
    const close = open && closingParen(code, lexeme.lastIndex + open[0].length - 1);
    if (close === null) continue;
    const tokens = tokenize(code.slice(match.index, close + 1));
    lexeme.lastIndex = close + 1;
    if (tokens === null) continue;
    const cursor: Cursor = { tokens, pos: 0 };
    const call = read(cursor);
    if (call !== null && cursor.pos === tokens.length) calls.push(call);
  }
  return calls;
}

/** The arguments of every `call` a cell makes, hand-written or not. */
export function extractCalls<A extends unknown[]>(code: string, call: DataCall<A>): A[] {
  return callsTo(code, call.name, (c) => callArgs(c, call));
}

/** Every `channel(...)` call a cell makes. */
export function extractChannelCalls(code: string): ChannelCall[] {
  return callsTo(code, "channel", readChannelCall);
}

/** Whether a cell asks for ride data at all. */
export function readsData(code: string): boolean {
  return (
    extractChannelCalls(code).length > 0 ||
    Object.values(CHART_FORMATS).some(({ dataCall }) => dataCall !== null && extractCalls(code, dataCall as DataCall<unknown[]>).length > 0)
  );
}
