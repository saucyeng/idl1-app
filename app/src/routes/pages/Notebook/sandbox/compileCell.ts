/**
 * Compiles a `js` cell's fenced source into a function the sandbox's
 * Runtime calls with the cell's inputs (host variables) as positional
 * arguments. Pure: no DOM, no Runtime.
 */

/**
 * Compiles `code` into a function of `inputNames`. It tries the common case
 * first, a single implicit-return expression (`Plot.plot({...})`). If that
 * does not parse, it treats `code` as a statement body that needs an
 * explicit `return`, the way a multi-statement cell must be written.
 *
 * The statement body is wrapped in a block, so a cell may declare a local
 * with a host variable's name (`const breaks = …` in a workbook that
 * defines `breaks`): the local shadows the input, as in any JS function.
 * Without the block, the declaration redeclares a parameter, which is a
 * SyntaxError (found 2026-11-05 in the Lower Broken Bomber workbook).
 *
 * When both forms fail, the statement form's error is thrown: a cell that
 * fails as an expression is usually a statement body, and the expression
 * form's error ("Unexpected token 'const'") would point at the wrong thing.
 *
 * // TODO(idl0): this has no free-identifier analysis — every cell receives
 * // every currently bound host-variable name as an input regardless of
 * // whether its code uses it, and cells cannot reference each other by
 * // name. A real Observable-style compiler (AST-based free-variable
 * // extraction) is out of scope until cross-cell references are needed.
 *
 * @param inputNames The cell's inputs, each a legal identifier.
 * @param code The cell's fenced source text.
 * @throws SyntaxError when `code` parses as neither form.
 */
export function compileCell(inputNames: readonly string[], code: string): (...args: unknown[]) => unknown {
  try {
    return new Function(...inputNames, `return (\n${code}\n);`) as (...args: unknown[]) => unknown;
  } catch {
    // The expression form failed, so the cell may be a statement body
    // (`const x = ...; return x`). The fallback has no implicit `return`: a
    // cell that *was* an expression would evaluate to `undefined` and show the
    // text "undefined", which is what an illegal parameter name in
    // `inputNames` once caused for every cell at once (a spectrum's host-var
    // key is not an identifier). If the statement form fails too, the code
    // itself is bad, and the error must reach the cell.
    return new Function(...inputNames, `{\n${code}\n}`) as (...args: unknown[]) => unknown;
  }
}

/**
 * {@link compileCell}, but a cell that does not compile becomes a function
 * that throws its compile error when run. The Runtime then reports it on
 * that cell like any other failure, and the cells after it are still
 * defined. A throw out of `setCells` used to leave them all undefined.
 */
export function compileCellOrThrower(inputNames: readonly string[], code: string): (...args: unknown[]) => unknown {
  try {
    return compileCell(inputNames, code);
  } catch (error) {
    return () => {
      throw error;
    };
  }
}
