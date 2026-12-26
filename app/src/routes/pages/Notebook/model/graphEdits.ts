/** The maths graph's edits, each a function from one document text to the next. */

import { generate } from "../plotForm/generate";
import { chartFormat } from "../plotForm/formats";
import { parse } from "../plotForm/parse";
import { decodeByteRange, replaceCellBody, scanCells } from "./cells";
import { readGraphLayout, writeGraphLayout } from "./graphLayout";
import { splitTopLevelArgs } from "./mathExpr";
import { tokenizeMath, type MathToken } from "./mathMode";

function cellBody(markdown: string, cellId: string): string | null {
  const cell = scanCells(markdown).cells.find((c) => c.id === cellId);
  return cell === undefined ? null : decodeByteRange(markdown, cell.bodyRange);
}

/** The name a line defines (`name = ...`), or null for any other line. */
function definedName(tokens: readonly MathToken[]): string | null {
  const [first] = tokens;
  return first?.kind === "identifier" && tokens.some((t) => t.kind === "operator" && t.text === "=") ? first.text : null;
}

/** Edits the line of `cellId` that defines `defName`: `edit` returns the lines
 *  that replace it, or null for no change. */
function editDefLine(markdown: string, cellId: string, defName: string, edit: (line: string) => string[] | null): string {
  const lines = cellBody(markdown, cellId)?.split("\n") ?? [];
  const at = lines.findIndex((line) => definedName(tokenizeMath(line)) === defName);
  const replacement = at === -1 ? null : edit(lines[at]);
  if (replacement === null) return markdown;
  lines.splice(at, 1, ...replacement);
  return replaceCellBody(markdown, cellId, lines.join("\n"));
}

/** `line` with some tokens' text replaced; spacing and the rest stay as they are. */
function mapTokens(line: string, map: (token: MathToken, index: number) => string): string {
  let result = "";
  let cursor = 0;
  tokenizeMath(line).forEach((token, i) => {
    result += line.slice(cursor, token.start) + map(token, i);
    cursor = token.end;
  });
  return result + line.slice(cursor);
}

function renameReferences(line: string, oldName: string, newName: string): string {
  return mapTokens(line, (token) => (token.kind === "channelRef" && token.text === `[${oldName}]` ? `[${newName}]` : token.text));
}

function renameInMathLine(line: string, oldName: string, newName: string): string {
  const defines = definedName(tokenizeMath(line)) === oldName;
  return mapTokens(renameReferences(line, oldName, newName), (token, i) => (i === 0 && defines ? newName : token.text));
}

/** A cell a rename couldn't update: hand-written chart code or prose that
 *  still says the old name. Rewriting free text could break working code. */
export interface UnresolvedRenameRef {
  cellId: string;
  kind: "custom-js" | "prose";
}

export interface RenameResult {
  markdown: string;
  unresolved: UnresolvedRenameRef[];
}

/** Renames a definition where it is defined, in every math reference and every
 *  chart the Properties form can read, and keeps its place on the canvas. */
export function renameDefinition(markdown: string, oldName: string, newName: string): RenameResult {
  const mentions = (text: string) => new RegExp(`\\b${oldName}\\b`).test(text);
  const unresolved: UnresolvedRenameRef[] = [];
  let next = markdown;

  for (const { id, kind } of scanCells(markdown).cells) {
    const body = id === null ? null : cellBody(next, id);
    if (id === null || body === null) continue;
    if (kind === "math") {
      const renamed = body.split("\n").map((line) => renameInMathLine(line, oldName, newName)).join("\n");
      if (renamed !== body) next = replaceCellBody(next, id, renamed);
    } else if (kind === "js") {
      const props = parse(body);
      if (props === null) {
        if (mentions(body)) unresolved.push({ cellId: id, kind: "custom-js" });
        continue;
      }
      let found = false;
      const renamed = chartFormat(props.chart).mapNames(props, (name) => {
        found ||= name === oldName;
        return name === oldName ? newName : name;
      });
      if (found) next = replaceCellBody(next, id, generate(renamed));
    }
  }

  for (const { id, proseBeforeRange, proseAfterRange } of scanCells(next).cells) {
    if (id !== null && [proseBeforeRange, proseAfterRange].some((range) => range !== null && mentions(decodeByteRange(next, range)))) {
      unresolved.push({ cellId: id, kind: "prose" });
    }
  }

  const layout = readGraphLayout(next);
  if (Object.prototype.hasOwnProperty.call(layout.nodes, oldName)) {
    const { [oldName]: position, ...rest } = layout.nodes;
    next = writeGraphLayout(next, { ...layout, nodes: { ...rest, [newName]: position } });
  }
  return { markdown: next, unresolved };
}

/** Points one definition's input at another name, leaving every other
 *  definition that reads the old one alone. */
export function rewireInput(markdown: string, cellId: string, defName: string, oldRefName: string, newRefName: string): string {
  return editDefLine(markdown, cellId, defName, (line) => {
    const rewired = renameReferences(line, oldRefName, newRefName);
    return rewired === line ? null : [rewired];
  });
}

/** Replaces the 0-based `argIndex` argument of a definition's outer call. The
 *  arguments' spacing is normalised; a trailing comment is kept. */
export function editLiteralArg(markdown: string, cellId: string, defName: string, argIndex: number, newArgText: string): string {
  return editDefLine(markdown, cellId, defName, (line) => {
    const tokens = tokenizeMath(line);
    const afterEquals = tokens.find((t) => t.kind === "operator" && t.text === "=")!.end;
    const comment = tokens.find((t) => t.kind === "comment" || t.kind === "labelComment");
    const expr = line.slice(afterEquals, comment?.start).trim();
    const open = expr.indexOf("(");
    if (open === -1 || !expr.endsWith(")")) return null;

    const args = splitTopLevelArgs(expr.slice(open + 1, -1));
    if (argIndex < 0 || argIndex >= args.length) return null;
    args[argIndex] = newArgText;
    return [`${line.slice(0, afterEquals)} ${expr.slice(0, open)}(${args.join(", ")})${comment === undefined ? "" : `  ${comment.text}`}`];
  });
}

/** Appends `newDefName = rhs` to a math cell. The caller picks an unused name. */
export function addDefinition(markdown: string, cellId: string, newDefName: string, rhs: string): string {
  const body = cellBody(markdown, cellId);
  if (body === null) return markdown;
  const separator = body.length === 0 || body.endsWith("\n") ? "" : "\n";
  return replaceCellBody(markdown, cellId, `${body}${separator}${newDefName} = ${rhs}\n`);
}

/** Removes a definition. Its canvas position stays, in case the definition comes back. */
export function deleteNode(markdown: string, cellId: string, defName: string): string {
  return editDefLine(markdown, cellId, defName, () => []);
}
