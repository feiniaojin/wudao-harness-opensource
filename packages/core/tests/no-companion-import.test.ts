// 宪法验收（M-Companion Plan3 T8）——core 零 companion import 棘轮。
// 宪法条款：`core` 对 `providers`（及一切上层包）零依赖，companion 接线只落
// `packages/cli`。本测试把这个架构不变量钉进 CI：扫描 `packages/core/src`
// 全部 .ts 源码的 import/export/动态 import/require 说明符——
//   1. 断言没有任何说明符指向 `@wudao-org/companion`（含子路径）；
//   2. 断言每个相对说明符解析后都落在 `core/src` 之内（任何逃逸——包括
//      解析进 `packages/companion` 的相对路径——直接红）；
//   3. 断言 core 的 package.json 四类依赖位都没有 companion；
//   4. 扫描面下限（文件数/说明符数）——防「扫描器坏了 → 空集 → 恒绿」的
//      空真通过。
// 解析用 TS 编译器 AST（core 自带 devDependency），不吃注释/字符串里的
// 假 import（regex 扫描会把 `from "the user said"` 这类注释文本误当说明符）。
// 确定性：纯本地文件系统扫描，无网络、无时钟、无并发。
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = dirname(fileURLToPath(import.meta.url));
const coreRoot = resolve(here, "..");
const srcRoot = join(coreRoot, "src");

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...listTsFiles(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

interface SpecifierHit {
  readonly file: string;
  readonly spec: string;
}

/** 用 TS AST 抽出全部模块说明符：静态 import/export、动态 import()、
 *  require()。AST 位（非 regex）天然跳过注释与普通字符串。 */
function collectSpecifiers(files: readonly string[]): SpecifierHit[] {
  const hits: SpecifierHit[] = [];
  for (const file of files) {
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true);
    const visit = (node: ts.Node): void => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier !== undefined &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        hits.push({ file, spec: node.moduleSpecifier.text });
      } else if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0] ?? undefined)) {
        const callee = node.expression;
        const isDynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
        const isRequire = ts.isIdentifier(callee) && callee.text === "require";
        if (isDynamicImport || isRequire) {
          hits.push({ file, spec: (node.arguments[0] as ts.StringLiteral).text });
        }
      }
      node.forEachChild(visit);
    };
    visit(sf);
  }
  return hits;
}

/** 相对说明符解析：源码写 `.js`（TS ESM 惯例）→ 尝试对应 `.ts`；无扩展名
 *  → `.ts` / `index.ts` 回落。返回首个存在的候选；全不存在时返回原拼接
 *  （让 containment 断言去红——比静默跳过安全）。 */
function resolveSpecifier(fromFile: string, spec: string): string {
  const base = resolve(dirname(fromFile), spec);
  const candidates = spec.endsWith(".js")
    ? [base.replace(/\.js$/, ".ts"), base, base.replace(/\.js$/, ".tsx")]
    : [`${base}.ts`, base, join(base, "index.ts"), join(base, "index.js")];
  return candidates.find((c) => existsSync(c)) ?? base;
}

describe("宪法棘轮 — core 对 companion 零 import", () => {
  const files = listTsFiles(srcRoot);
  const specs = collectSpecifiers(files);

  it("扫描面非空（防空真）：src 至少 100 个 .ts、至少 500 条说明符", () => {
    // 下限取当前实况（115 文件 / 600+ 说明符）的宽容折扣——显著缩水即红，
    // 提示扫描器或源码布局变化，而不是让棘轮静默失明。
    expect(files.length).toBeGreaterThanOrEqual(100);
    expect(specs.length).toBeGreaterThanOrEqual(500);
  });

  it("没有任何说明符指向 @wudao-org/companion（含子路径与任何 companion 命名）", () => {
    const banned = specs.filter(
      (h) => h.spec === "@wudao-org/companion" || h.spec.startsWith("@wudao-org/companion/") || h.spec.includes("companion"),
    );
    expect(
      banned.map((h) => `${relative(coreRoot, h.file)} → "${h.spec}"`),
      "core/src 里发现 companion 说明符——宪法红线：companion 接线只允许落 packages/cli",
    ).toEqual([]);
  });

  it("每个相对说明符都解析在 core/src 之内（无逃逸 → 不可能摸到 packages/companion）", () => {
    const rels = specs.filter((h) => h.spec.startsWith("."));
    expect(rels.length).toBeGreaterThan(0); // 相对面本身非空——扫描没瞎。
    const escapes = rels.filter((h) => {
      const resolved = resolveSpecifier(h.file, h.spec);
      return relative(srcRoot, resolved).startsWith("..");
    });
    expect(
      escapes.map((h) => `${relative(coreRoot, h.file)} → "${h.spec}" 解析出 core/src`),
      "core/src 的相对 import 逃逸出 src——core 必须自包含（companion/providers 一概不可达）",
    ).toEqual([]);
  });

  it("core 的 package.json 四类依赖位都没有 companion", () => {
    const pkg = JSON.parse(readFileSync(join(coreRoot, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
    const seats = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;
    const offenders: string[] = [];
    for (const seat of seats) {
      for (const [name, version] of Object.entries(pkg[seat] ?? {})) {
        if (name === "@wudao-org/companion" || name.includes("companion")) {
          offenders.push(`${seat}: ${name}@${version}`);
        }
      }
    }
    expect(offenders, "core 的依赖声明里出现 companion——core 对 companion 零依赖").toEqual([]);
  });
});
