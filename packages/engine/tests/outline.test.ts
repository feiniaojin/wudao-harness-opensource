import { describe, it, expect } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOutlineTool, outlineContent } from "../src/outline/tool.js";
import { formatOutline, heuristicOutline, OUTLINE_MAX_SYMBOLS, type OutlineSymbol } from "../src/outline/symbols.js";
import { treeSitterOutline } from "../src/outline/treesitter.js";

const TS_SOURCE = `import { x } from "./x";

export interface Options {
  verbose: boolean;
}

export type Mode = "fast" | "safe";

export enum Color { Red, Green }

export function greet(name: string): string {
  return \`hi \${name}\`;
}

export const helper = (n: number): number => n * 2;

export class Greeter {
  private prefix = "hi";
  greet(name: string): string {
    return this.prefix + name;
  }
}

namespace Inner {
  export function deep(): void {}
}
`;

const TS_EXPECTED = [
  "3\tinterface\texport interface Options",
  "7\ttype\texport type Mode = \"fast\" | \"safe\"",
  "9\tenum\texport enum Color",
  "11\tfunction\texport function greet(name: string): string",
  "15\tconst\texport const helper",
  "17\tclass\texport class Greeter",
  "19\tmethod\tgreet(name: string): string",
  "24\tnamespace\tnamespace Inner",
  "25\tfunction\texport function deep(): void",
].join("\n");

const PY_SOURCE = `import os

VERSION = "1.0"

def greet(name):
    return f"hi {name}"

class Greeter:
    prefix = "hi"

    def greet(self, name):
        return self.prefix + name

    async def agreet(self):
        return self.greet("x")
`;

const PY_EXPECTED = [
  "5\tfunction\tdef greet(name)",
  "8\tclass\tclass Greeter",
  "11\tmethod\tdef greet(self, name)",
  "14\tmethod\tasync def agreet(self)",
].join("\n");

describe("outline extraction (tree-sitter)", () => {
  it("extracts TypeScript symbols with line, kind and signature", async () => {
    const symbols = await outlineContent(TS_SOURCE, "fixture.ts");
    expect(formatOutline(symbols)).toBe(TS_EXPECTED);
  });

  it("extracts Python symbols (class methods are methods)", async () => {
    const symbols = await outlineContent(PY_SOURCE, "fixture.py");
    expect(formatOutline(symbols)).toBe(PY_EXPECTED);
  });
});

describe("outline heuristic fallback", () => {
  it("the zero-dependency heuristic matches the tree-sitter output on both fixtures", () => {
    expect(formatOutline(heuristicOutline(TS_SOURCE))).toBe(TS_EXPECTED);
    expect(formatOutline(heuristicOutline(PY_SOURCE))).toBe(PY_EXPECTED);
  });

  it("an unsupported extension goes through the heuristic without consulting a grammar", async () => {
    let calls = 0;
    const symbols = await outlineContent(TS_SOURCE, "fixture.kt", async () => {
      calls += 1;
      return undefined;
    });
    expect(calls).toBe(0);
    expect(formatOutline(symbols)).toBe(TS_EXPECTED);
  });

  it("a missing grammar falls back to the heuristic (loader consulted once, returns undefined)", async () => {
    let calls = 0;
    const symbols = await outlineContent(TS_SOURCE, "fixture.ts", async () => {
      calls += 1;
      return undefined;
    });
    expect(calls).toBe(1);
    expect(formatOutline(symbols)).toBe(TS_EXPECTED);
  });

  it("the tree-sitter path is primary (not just the heuristic fallback)", async () => {
    expect(await treeSitterOutline(TS_SOURCE, "typescript")).toBeDefined();
  });

  it("skips function-local const/let/var and nested blocks (scope tracking)", () => {
    const src = [
      "export const top = 1;",
      "let topLet = 2;",
      "export function f(): void {",
      "  const local = 1;",
      "  let localLet = 2;",
      "  if (true) {",
      "    const nested = 3;",
      "  }",
      "}",
      "export class C {",
      "  private field = 1;",
      "  method(): void {",
      "    const insideMethod = 1;",
      "  }",
      "}",
    ].join("\n");
    const out = formatOutline(heuristicOutline(src));
    const sigs = out.split("\n").map((l) => l.split("\t").slice(2).join("\t"));
    expect(sigs).toEqual(["export const top", "let topLet", "export function f(): void", "export class C", "method(): void"]);
    expect(out).not.toContain("local");
    expect(out).not.toContain("nested");
    expect(out).not.toContain("insideMethod");
  });

  it("block comments and regex literals do not desync the brace scanner", () => {
    const src = [
      "/**",
      ' * odd quotes in JSDoc: {"continue":true,"feedback} and an apostrophe\'s',
      " */",
      "export const re = /^([a-z]+)\\{2,\\}$/;",
      "export const after = 1;",
      "export function f(): void {",
      "  const local = 2;",
      "}",
      "export const tail = 3;",
    ].join("\n");
    const sigs = formatOutline(heuristicOutline(src)).split("\n").map((l) => l.split("\t").slice(2).join("\t"));
    expect(sigs).toEqual(["export const re", "export const after", "export function f(): void", "export const tail"]);
  });

  it("a multi-line template literal with a multi-line ${…} inside a function does not desync the scope stack", () => {
    const src = [
      "export function f(): void {",
      "  const msg = `text ${",
      "    x ? \"a\"",
      "      : \"b\"",
      "  }`;",
      "  const localAfter = 1;",
      "}",
      "export const topAfter = 2;",
    ].join("\n");
    const sigs = formatOutline(heuristicOutline(src)).split("\n").map((l) => l.split("\t").slice(2).join("\t"));
    expect(sigs).toEqual(["export function f(): void", "export const topAfter"]);
  });

  it("a regex literal after return is not treated as division (following top-level const survives)", () => {
    const src = [
      "export function f(): void {",
      "  return /^\\{/;",
      "}",
      "export const after = 1;",
    ].join("\n");
    const sigs = formatOutline(heuristicOutline(src)).split("\n").map((l) => l.split("\t").slice(2).join("\t"));
    expect(sigs).toEqual(["export function f(): void", "export const after"]);
  });

  it("an Allman-style class header keeps its methods (pending class scope)", () => {
    const src = [
      "export class C",
      "{",
      "  method(): void {",
      "    const local = 1;",
      "  }",
      "}",
      "export const after = 2;",
    ].join("\n");
    const sigs = formatOutline(heuristicOutline(src)).split("\n").map((l) => l.split("\t").slice(2).join("\t"));
    expect(sigs).toEqual(["export class C", "method(): void", "export const after"]);
  });

  it("symbols beyond the cap are trimmed with an honest note", () => {
    const many: OutlineSymbol[] = Array.from({ length: OUTLINE_MAX_SYMBOLS + 5 }, (_, i) => ({ line: i + 1, kind: "function", signature: `function f${i + 1}()` }));
    const out = formatOutline(many);
    const lines = out.split("\n");
    expect(lines.length).toBe(OUTLINE_MAX_SYMBOLS + 1);
    expect(lines[OUTLINE_MAX_SYMBOLS]).toContain("5 more symbols omitted");
  });
});

describe("outline tool", () => {
  it("outlines a workspace file, rejects escapes, and reports missing files as tool errors", async () => {
    const root = await mkdtemp(join(tmpdir(), "outline-"));
    try {
      await writeFile(join(root, "a.ts"), TS_SOURCE, "utf8");
      const tool = createOutlineTool({ workspaceRoot: root });
      const ok = await tool.execute({ path: "a.ts" });
      expect(ok.isError).toBeFalsy();
      expect(ok.content).toBe(TS_EXPECTED);
      const escape = await tool.execute({ path: "../outside.ts" });
      expect(escape.isError).toBe(true);
      expect(escape.content).toContain("escapes workspace");
      const missing = await tool.execute({ path: "nope.ts" });
      expect(missing.isError).toBe(true);
      expect(missing.content).toContain("outline failed");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
