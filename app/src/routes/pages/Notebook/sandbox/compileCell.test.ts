import { describe, expect, it } from "vitest";

import { compileCell, compileCellOrThrower } from "./compileCell";

describe("compileCell", () => {
  it("compileCell — a single expression — returns its value", () => {
    const fn = compileCell(["breaks"], "breaks.length * 2");

    const value = fn([1, 2, 3]);

    expect(value).toBe(6);
  });

  it("compileCell — a statement body with return — returns the returned value", () => {
    const fn = compileCell(["x"], "const y = x + 1;\nreturn y * 2;");

    const value = fn(4);

    expect(value).toBe(10);
  });

  it("compileCell — a local with an input's name — the local shadows the input", () => {
    const fn = compileCell(["breaks"], "const breaks = [1, 2];\nreturn breaks.length;");

    const value = fn([1, 2, 3, 4, 5]);

    expect(value).toBe(2);
  });

  it("compileCell — a statement body ending in a line comment — compiles", () => {
    const fn = compileCell([], "const a = 3;\nreturn a; // done");

    const value = fn();

    expect(value).toBe(3);
  });

  it("compileCell — a statement body with a syntax error — throws the statement form's error", () => {
    const code = "const a = ;\nreturn a;";

    const compile = () => compileCell([], code);

    expect(compile).toThrow(SyntaxError);
    expect(compile).not.toThrow(/Unexpected token 'const'/);
  });
});

describe("compileCellOrThrower", () => {
  it("compileCellOrThrower — code that does not compile — a function that throws the compile error", () => {
    const fn = compileCellOrThrower([], "const a = ;");

    const run = () => fn();

    expect(run).toThrow(SyntaxError);
  });

  it("compileCellOrThrower — code that compiles — the compiled function", () => {
    const fn = compileCellOrThrower(["x"], "x + 1");

    const value = fn(1);

    expect(value).toBe(2);
  });
});
