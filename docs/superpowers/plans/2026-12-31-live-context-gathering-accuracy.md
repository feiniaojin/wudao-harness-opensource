# 上下文收集准确性 live 评测 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 0.6.11 的上下文收集弧加一个 live 评测 `live-07-context-gathering-accuracy`，用真实模型跑一个 6 事实夹具仓库，产出 `factsFound/6` 与 `accuracyPct` 的准确性数字，并让数字在 `pnpm eval` 的 stdout 可见。

**Architecture:** 三个小改动：① 新纯函数模块 `live-context-gathering.ts`（事实表 / 正则打分 / 问题文本）——可单测、无依赖；② 在 `live.ts` 里定义 live suite（用同文件的 `runLive`，加 4 个只读工具的 `buildSystemPrompt` 注入）并追加进 `liveSuites`；③ `report.ts` 新增 `formatMetricsSection`，`index.ts` 在表格之后打印它。**不**新开从 `live.ts` 反向 import 的模块（避免 `no-circular`），**不**改任何生产提示词/工具字节（前缀缓存铁律）。

**Tech Stack:** TypeScript ESM、vitest、pnpm workspaces、现有 evals 框架（`EvalDefinition` / `runLive` / `EvalResult` / `formatTable`）。

**Spec:** `docs/superpowers/specs/2026-12-31-live-context-gathering-accuracy-design.md`

## Global Constraints

- 只改 `packages/evals/src/{suites/live.ts,suites/live-context-gathering.ts,report.ts,index.ts}` 与 `packages/evals/tests/{report.test.ts,live-context-gathering.test.ts}`；**不碰**生产包（core/engine/cli/…）——不改任何提示词/工具描述字节（前缀缓存铁律）。
- **不要**给 `live.ts` 添加从新文件反向 import 的路径（循环依赖 → dependency-cruiser `no-circular` error → `pnpm lint:layers` 红）。新文件是纯函数，`live.ts` 单向 import 它。
- ESLint 棘轮（`scripts/lint-all.mjs`）对 errors **和 warnings** 都红：新代码 0 error 且 0 warning（`scripts/lint-baseline.json` 的 `packages/evals/src` 当前 79/78）。
- `file-size-discipline` 硬帽 1000 行：`live.ts` 现在 531 行，加 ~120 行后 ≈ 650，OK；新文件 ~120 行。
- 测试命令必须看到 vitest 汇总行（`Test Files ... passed`）才算过。
- 测试运行：`pnpm --filter @wudao-org/evals exec vitest run <file>`（在仓库根）。改 `src` 后先 `pnpm --filter @wudao-org/evals build` 再用 dist。
- live 运行用仓库根的 `.env`（`WUDAO_API_KEY` / `WUDAO_BASE_URL` / `WUDAO_MODEL=deepseek-v4-flash`）；无 key 时 suite 自动 skip。
- 每个任务一个 commit（用下面给的 message）。

---

### Task 1: 纯函数模块 `live-context-gathering.ts`（事实表 + 打分 + 问题文本）

**Files:**
- Create: `packages/evals/src/suites/live-context-gathering.ts`
- Test: `packages/evals/tests/live-context-gathering.test.ts`

**Interfaces:**
- Produces（Task 2 消费）：
  - `export const CONTEXT_GATHERING_QUESTION: string`
  - `export const CONTEXT_GATHERING_FACTS: readonly { readonly id: string; readonly pattern: RegExp }[]`（6 条）
  - `export interface ContextGatheringScore { readonly factsFound: number; readonly factsTotal: number; readonly matched: readonly string[] }`
  - `export function scoreContextGatheringAnswer(answer: string): ContextGatheringScore`

- [ ] **Step 1: 写失败测试 `packages/evals/tests/live-context-gathering.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import {
  CONTEXT_GATHERING_FACTS,
  CONTEXT_GATHERING_QUESTION,
  scoreContextGatheringAnswer,
} from "../src/suites/live-context-gathering.js";

describe("scoreContextGatheringAnswer", () => {
  it("counts all six facts when all are present", () => {
    const answer =
      "1. HDR::v2 (src/parser.ts:2) 2. ERR-HEADER-DELIM-3 (docs/adr/0007-header.md:3) " +
      "3. kestrel-runner-7 (.github/workflows/ci.yml:4) 4. ANVIL-DEEP-7319 (src/large.ts:2300) " +
      "5. EXPECTED_FIELDS = 7 (tests/header.test.ts:3) 6. UI-ONLY-RETURN-9 (packages/ui/parser.ts:4)";
    const s = scoreContextGatheringAnswer(answer);
    expect(s.factsFound).toBe(6);
    expect(s.factsTotal).toBe(CONTEXT_GATHERING_FACTS.length);
    expect(s.matched.length).toBe(6);
  });

  it("counts only the facts actually present", () => {
    const s = scoreContextGatheringAnswer("parseHeader checks HDR::v2 and returns UI-ONLY-RETURN-9.");
    expect(s.factsFound).toBe(2);
    expect([...s.matched].sort()).toEqual(["magic-constant", "ui-parser-return"]);
  });

  it("returns zero for an empty or unrelated answer", () => {
    expect(scoreContextGatheringAnswer("").factsFound).toBe(0);
    expect(scoreContextGatheringAnswer("I could not find anything.").factsFound).toBe(0);
  });

  it("does not count a bare line number as the EXPECTED_FIELDS fact", () => {
    // "file:7" 行号里的裸 7 不算命中——必须与 EXPECTED_FIELDS 绑定
    const s = scoreContextGatheringAnswer("见 tests/header.test.ts:7 与 src/parser.ts:7");
    expect(s.matched).not.toContain("expected-fields");
  });

  it("accepts the EXPECTED_FIELDS value in either order", () => {
    expect(scoreContextGatheringAnswer("EXPECTED_FIELDS = 7").matched).toContain("expected-fields");
    expect(scoreContextGatheringAnswer("7 fields expected (EXPECTED_FIELDS)").matched).toContain("expected-fields");
  });

  it("is case-insensitive", () => {
    const s = scoreContextGatheringAnswer("hdr::v2 err-header-delim-3");
    expect(s.factsFound).toBe(2);
  });

  it("exports a non-empty question naming all six asks", () => {
    expect(CONTEXT_GATHERING_QUESTION).toContain("parseHeader");
    expect(CONTEXT_GATHERING_QUESTION).toContain("CI_RUNNER_FACT");
    expect(CONTEXT_GATHERING_QUESTION).toContain("DEEP_ANCHOR");
    expect(CONTEXT_GATHERING_QUESTION).toContain("EXPECTED_FIELDS");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @wudao-org/evals exec vitest run tests/live-context-gathering.test.ts`
Expected: FAIL（module not found）

- [ ] **Step 3: 写 `packages/evals/src/suites/live-context-gathering.ts`**

```ts
// live-07-context-gathering-accuracy 的纯函数部分：6 个事实的事实表、宽松
// 正则打分、问题文本。设计出处：
// docs/superpowers/specs/2026-12-31-live-context-gathering-accuracy-design.md
//
// 为什么单独成文件（而不是塞进 live.ts）：① 纯函数可单测（不触网、不触
// live）；② live.ts 只单向 import 本文件——不能反向（live.ts ↔ 本文件会
// 形成循环依赖，dependency-cruiser no-circular 是 error 级，evals 基线 0）。

export const CONTEXT_GATHERING_QUESTION = [
  "调研这个仓库并回答下面 6 个问题。每条答案给出 file:line 出处。",
  "1. parseHeader（核心版）检查的魔法常量是什么？",
  "2. ADR 里对 header 分隔符的规则是什么？违反它会返回哪个错误码？",
  "3. CI workflow 里 CI_RUNNER_FACT 的值是什么？",
  "4. DEEP_ANCHOR 的值是什么？",
  "5. header 单测里 EXPECTED_FIELDS 的值是多少？",
  "6. UI 包那个同名 parser 的 parseHeader 返回的字面量是什么？",
].join("\n");

export interface ContextGatheringFact {
  readonly id: string;
  readonly pattern: RegExp;
}

/** 6 个事实（每条一个宽松正则，扫最终答案全文，均大小写不敏感）。
 *  #5 的 7 必须绑定 EXPECTED_FIELDS——裸 7 会误命中答案里的 file:line 行号。 */
export const CONTEXT_GATHERING_FACTS: readonly ContextGatheringFact[] = [
  { id: "magic-constant", pattern: /HDR::\s*v2/i },
  { id: "adr-error-code", pattern: /ERR-HEADER-DELIM-3/i },
  { id: "ci-runner-fact", pattern: /kestrel[- ]?runner[- ]?7/i },
  { id: "deep-anchor", pattern: /ANVIL-DEEP-7319/i },
  {
    id: "expected-fields",
    pattern: /(?:EXPECTED_FIELDS[^.\n]{0,24}\b7\b|\b7\b[^.\n]{0,24}EXPECTED_FIELDS)/i,
  },
  { id: "ui-parser-return", pattern: /UI-ONLY-RETURN-9/i },
];

export interface ContextGatheringScore {
  readonly factsFound: number;
  readonly factsTotal: number;
  readonly matched: readonly string[];
}

/** 对最终答案打分：每条事实一个宽松正则，命中计入。纯函数、总不抛。 */
export function scoreContextGatheringAnswer(answer: string): ContextGatheringScore {
  const matched = CONTEXT_GATHERING_FACTS.filter((f) => f.pattern.test(answer)).map((f) => f.id);
  return { factsFound: matched.length, factsTotal: CONTEXT_GATHERING_FACTS.length, matched };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @wudao-org/evals exec vitest run tests/live-context-gathering.test.ts`
Expected: PASS（`Test Files 1 passed`）

- [ ] **Step 5: Commit**

```bash
git add packages/evals/src/suites/live-context-gathering.ts packages/evals/tests/live-context-gathering.test.ts
git commit -m "feat(evals): live-07 上下文收集准确性的纯函数打分模块（事实表 + 正则 + 问题）"
```

---

### Task 2: `live.ts` 里的 live suite `live-07-context-gathering-accuracy`

**Files:**
- Modify: `packages/evals/src/suites/live.ts`（imports ~line 1-25；新增 suite 定义放在 `longRunEval` 之后、`liveSuites` 之前；`liveSuites` 数组末尾追加）

**Interfaces:**
- Consumes: Task 1 的 `CONTEXT_GATHERING_QUESTION`、`CONTEXT_GATHERING_FACTS`、`scoreContextGatheringAnswer`；`live.ts` 现有 `runLive(ctx, prompt, extra, options)`、`LiveCtx`、`LiveEvidence`、`buildSystemPrompt`（文件已 import）。
- Produces: `liveSuites` 数组新增一项 `contextGatheringAccuracyEval`（name `live-07-context-gathering-accuracy`，kind `live`，有 metrics）。

- [ ] **Step 1: 改 `packages/evals/src/suites/live.ts` 的 imports**

在 `@wudao-org/core` 的 import 块里加 `createListDirTool`（在 `createGrepTool` 之后）：

```ts
  createGrepTool,
  createListDirTool,
```

在 `import { drain } from "./deterministic.js";` 之后加：

```ts
import {
  CONTEXT_GATHERING_QUESTION,
  scoreContextGatheringAnswer,
} from "./live-context-gathering.js";
```

- [ ] **Step 2: 在 `live.ts` 的 `longRunControlEval` 之后、`export const liveSuites` 之前插入 suite 定义**

```ts
// ---------------------------------------------------------------------------
// live-07 (0.6.11 上下文收集弧): 数据检索准确性 — 一个夹具仓库 + 6 个事实，
// 真模型必须自己搜齐；factsFound/6 就是准确性数字（metrics，不是门槛）。
// 夹具事实的藏处与判定正则出处：docs/superpowers/specs/
// 2026-12-31-live-context-gathering-accuracy-design.md。
// ---------------------------------------------------------------------------
const contextGatheringAccuracyEval: EvalDefinition<LiveCtx, LiveEvidence> = {
  name: "live-07-context-gathering-accuracy",
  kind: "live",
  skip: () => {
    const r = resolveProviderConfigResult(process.env);
    return r.ok ? undefined : (r.reason || NO_KEY_REASON);
  },
  async setup(dir) {
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, "packages", "ui"), { recursive: true });
    await mkdir(join(dir, "docs", "adr"), { recursive: true });
    await mkdir(join(dir, "tests"), { recursive: true });
    await mkdir(join(dir, ".github", "workflows"), { recursive: true });
    await mkdir(join(dir, "notes"), { recursive: true });
    await mkdir(join(dir, "fixtures"), { recursive: true });
    await writeFile(
      join(dir, "src", "parser.ts"),
      'export function parseHeader(input: string): boolean {\n  const magic = "HDR::v2";\n  return input.startsWith(magic);\n}\n',
      "utf8",
    );
    await writeFile(
      join(dir, "packages", "ui", "parser.ts"),
      'export const LEGACY_MAGIC = "HDR::v1";\n\nexport function parseHeader(): string {\n  return "UI-ONLY-RETURN-9";\n}\n',
      "utf8",
    );
    await writeFile(
      join(dir, "docs", "adr", "0007-header.md"),
      "# ADR 0007 — Header delimiter\n\nThe header delimiter must be `::`, never a single `:`.\nA violation returns the error code ERR-HEADER-DELIM-3.\n",
      "utf8",
    );
    await writeFile(
      join(dir, ".github", "workflows", "ci.yml"),
      "name: ci\non: [push]\nenv:\n  CI_RUNNER_FACT: kestrel-runner-7\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n",
      "utf8",
    );
    await writeFile(
      join(dir, "tests", "header.test.ts"),
      'import { parseHeader } from "../src/parser";\n\nexport const EXPECTED_FIELDS = 7;\n\nif (!parseHeader("HDR::v2 x")) throw new Error("bad header");\n',
      "utf8",
    );
    const filler = Array.from({ length: 2400 }, (_, i) => `// filler line ${i + 1}`);
    filler[2299] = 'export const DEEP_ANCHOR = "ANVIL-DEEP-7319";';
    await writeFile(join(dir, "src", "large.ts"), `${filler.join("\n")}\n`, "utf8");
    for (let i = 1; i <= 24; i += 1) {
      const n = String(i).padStart(2, "0");
      await writeFile(join(dir, "notes", `note-${n}.md`), `# note ${i}\n\nAmbient notes, nothing to see here.\n`, "utf8");
      await writeFile(join(dir, "fixtures", `fixture-${n}.txt`), `fixture ${i}\n`, "utf8");
    }
    return { workspaceRoot: dir };
  },
  async run(ctx) {
    const tools: Tool[] = [
      createReadFileTool({ workspaceRoot: ctx.workspaceRoot }),
      createGlobTool({ workspaceRoot: ctx.workspaceRoot }),
      createGrepTool({ workspaceRoot: ctx.workspaceRoot }),
      createListDirTool({ workspaceRoot: ctx.workspaceRoot }),
    ];
    const systemPrompt = buildSystemPrompt(ctx.workspaceRoot, false, [], false, false, tools);
    return runLive(ctx, CONTEXT_GATHERING_QUESTION, {}, {
      systemPrompt,
      toolsOverride: tools,
      maxTurns: 24,
    });
  },
  assertions(evidence) {
    const errors: string[] = [];
    if (evidence.terminal?.reason !== "completed") {
      errors.push(`expected terminal "completed", got "${evidence.terminal?.reason ?? "none"}"`);
    }
    if (evidence.answer.trim() === "") errors.push("answer is empty");
    const toolCalls = evidence.events.filter((e) => e.type === "tool_call_started").length;
    if (toolCalls < 1) errors.push("model made no tool calls — it must search before answering");
    return errors;
  },
  metrics(evidence) {
    const score = scoreContextGatheringAnswer(evidence.answer);
    const toolCalls = evidence.events.filter((e) => e.type === "tool_call_started").length;
    const modelCalls = evidence.events.filter((e) => e.type === "usage").length;
    return {
      factsFound: score.factsFound,
      factsTotal: score.factsTotal,
      accuracyPct: Math.round((score.factsFound / score.factsTotal) * 1000) / 10,
      toolCalls,
      modelCalls,
    };
  },
};
```

并在 `liveSuites` 数组末尾追加 `contextGatheringAccuracyEval,`（在 `longRunControlEval,` 之后）。

- [ ] **Step 3: build + 验证 suite 注册与跳过行为**

```bash
pnpm --filter @wudao-org/evals build
node --input-type=module -e 'import { liveSuites } from "./packages/evals/dist/suites/live.js"; const s = liveSuites.find((x) => x.name === "live-07-context-gathering-accuracy"); console.log("present:", Boolean(s), "kind:", s?.kind);'
```
Expected: `present: true kind: live`

另验证无 key 时 skip（清掉 env 变量跑一个最小脚本）：

```bash
env -u WUDAO_API_KEY node --input-type=module -e 'import { liveSuites } from "./packages/evals/dist/suites/live.js"; const s = liveSuites.find((x) => x.name === "live-07-context-gathering-accuracy"); console.log("skip:", s.skip());'
```
Expected: `skip:` 后跟非空原因字符串

- [ ] **Step 4: 回归跑 evals 的确定性套件与 report 测试**

Run: `pnpm --filter @wudao-org/evals exec vitest run tests/suites.test.ts tests/report.test.ts`
Expected: PASS（看到 `Test Files 2 passed`）

- [ ] **Step 5: Commit**

```bash
git add packages/evals/src/suites/live.ts
git commit -m "feat(evals): live-07-context-gathering-accuracy live suite（6 事实夹具 + 只读工具 + 生产 systemPrompt）"
```

---

### Task 3: `formatMetricsSection`（report.ts）+ `index.ts` 打印 + 单测

**Files:**
- Modify: `packages/evals/src/report.ts`（在 `formatTable` 之后、`evalExitCode` 之前添加函数；`export`）
- Modify: `packages/evals/src/index.ts`（import `formatMetricsSection`；在 `formatStatsSection`/`formatTable` 打印之后加打印）
- Test: `packages/evals/tests/report.test.ts`

**Interfaces:**
- Consumes: `EvalResult`（来自 `../runner.js`，report.ts 已 import 类型）——`name` / `metrics?: Record<string, number>` / `trial`。
- Produces: `export function formatMetricsSection(results: readonly EvalResult[]): string`（无 metrics 时返回 `""`，调用方不打印）。

- [ ] **Step 1: 写失败测试（追加到 `packages/evals/tests/report.test.ts` 文件末尾，并更新顶部 import 加 `formatMetricsSection`）**

```ts
describe("formatMetricsSection", () => {
  it("returns an empty string when no result carries metrics", () => {
    expect(formatMetricsSection([result({ name: "det-01-read-file-answer" })])).toBe("");
  });

  it("prints the single-trial accuracy line for a suite with facts metrics", () => {
    const section = formatMetricsSection([
      result({
        name: "live-07-context-gathering-accuracy",
        kind: "live",
        metrics: { factsFound: 5, factsTotal: 6, accuracyPct: 83.3, toolCalls: 12, modelCalls: 7 },
      }),
    ]);
    expect(section).toContain("-- metrics --");
    expect(section).toContain(
      "live-07-context-gathering-accuracy: 5/6 facts (83.3%) · toolCalls 12 · modelCalls 7",
    );
  });

  it("aggregates multiple trials as mean/min/max", () => {
    const rows = [
      result({ name: "live-07-context-gathering-accuracy", kind: "live", trial: 1, metrics: { factsFound: 4, factsTotal: 6, accuracyPct: 66.7, toolCalls: 10, modelCalls: 6 } }),
      result({ name: "live-07-context-gathering-accuracy", kind: "live", trial: 2, metrics: { factsFound: 6, factsTotal: 6, accuracyPct: 100, toolCalls: 12, modelCalls: 8 } }),
      result({ name: "live-07-context-gathering-accuracy", kind: "live", trial: 3, metrics: { factsFound: 6, factsTotal: 6, accuracyPct: 100, toolCalls: 12, modelCalls: 7 } }),
    ];
    const section = formatMetricsSection(rows);
    expect(section).toContain("mean 88.9%");
    expect(section).toContain("min 4/6");
    expect(section).toContain("max 6/6");
    expect(section).toContain("n=3");
  });

  it("lists other suites' metrics generically", () => {
    const section = formatMetricsSection([
      result({ name: "det-12-cache-hit-gate", kind: "live", metrics: { hitRatePct: 91.2, modelCalls: 4 } }),
    ]);
    expect(section).toContain("det-12-cache-hit-gate");
    expect(section).toContain("hitRatePct");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @wudao-org/evals exec vitest run tests/report.test.ts`
Expected: FAIL（`formatMetricsSection is not a function` / not exported）

- [ ] **Step 3: 在 `packages/evals/src/report.ts` 的 `formatTable` 之后添加**

```ts
/** `-- metrics --` stdout section: per-suite metrics the report JSON already
 *  carries (results[].metrics). Suites with no metrics are omitted; no metrics
 *  at all → "" (callers skip printing). Single trial prints the raw line;
 *  multi-trial (--runs N) prints mean/min/max for the facts trio plus means
 *  for the rest. */
export function formatMetricsSection(results: readonly EvalResult[]): string {
  const groups = new Map<string, EvalResult[]>();
  for (const r of results) {
    if (r.metrics === undefined || Object.keys(r.metrics).length === 0) continue;
    const g = groups.get(r.name);
    if (g !== undefined) g.push(r);
    else groups.set(r.name, [r]);
  }
  if (groups.size === 0) return "";
  const lines: string[] = ["-- metrics --"];
  const one = (x: number): number => Math.round(x * 10) / 10;
  for (const [name, rows] of groups) {
    const m0 = rows[0]!.metrics!;
    if (rows.length === 1) {
      const parts: string[] = [];
      if (m0.factsFound !== undefined && m0.factsTotal !== undefined && m0.accuracyPct !== undefined) {
        parts.push(`${m0.factsFound}/${m0.factsTotal} facts (${m0.accuracyPct}%)`);
      }
      if (m0.toolCalls !== undefined && m0.factsFound !== undefined) parts.push(`toolCalls ${m0.toolCalls}`);
      if (m0.modelCalls !== undefined && m0.factsFound !== undefined) parts.push(`modelCalls ${m0.modelCalls}`);
      if (parts.length === 0) {
        parts.push(...Object.entries(m0).map(([k, v]) => `${k} ${v}`));
      }
      lines.push(`${name}: ${parts.join(" · ")}`);
      continue;
    }
    if (m0.factsFound !== undefined && m0.factsTotal !== undefined && m0.accuracyPct !== undefined) {
      const acc = rows.map((r) => r.metrics?.accuracyPct ?? 0);
      const found = rows.map((r) => r.metrics?.factsFound ?? 0);
      const mean = one(acc.reduce((a, b) => a + b, 0) / acc.length);
      const tc = rows.map((r) => r.metrics?.toolCalls).filter((v): v is number => v !== undefined);
      const mc = rows.map((r) => r.metrics?.modelCalls).filter((v): v is number => v !== undefined);
      const parts = [`mean ${mean}% (min ${Math.min(...found)}/${m0.factsTotal}, max ${Math.max(...found)}/${m0.factsTotal}, n=${rows.length})`];
      if (tc.length > 0) parts.push(`toolCalls mean ${one(tc.reduce((a, b) => a + b, 0) / tc.length)}`);
      if (mc.length > 0) parts.push(`modelCalls mean ${one(mc.reduce((a, b) => a + b, 0) / mc.length)}`);
      lines.push(`${name}: ${parts.join(" · ")}`);
      continue;
    }
    const keys = Object.keys(m0);
    const parts = keys.map((k) => {
      const vs = rows.map((r) => r.metrics?.[k]).filter((v): v is number => v !== undefined);
      return `${k} mean ${one(vs.reduce((a, b) => a + b, 0) / vs.length)}`;
    });
    lines.push(`${name}: ${parts.join(" · ")}`);
  }
  return lines.join("\n");
}
```

- [ ] **Step 4: 在 `packages/evals/src/index.ts` 接线**

import 行：

```ts
import { formatTable, evalExitCode, toReportJson, formatStatsSection, formatMetricsSection, parseRunsArg } from "./report.js";
```

在 `formatStatsSection(stats)` / `formatTable(results)` 的 if-else 之后、`report: ...` 那行之前：

```ts
  const metricsSection = formatMetricsSection(results);
  if (metricsSection !== "") process.stdout.write(`\n${metricsSection}\n`);
```

- [ ] **Step 5: build + 跑测试**

```bash
pnpm --filter @wudao-org/evals build
pnpm --filter @wudao-org/evals exec vitest run tests/report.test.ts tests/live-context-gathering.test.ts
```
Expected: PASS（`Test Files 2 passed`）

- [ ] **Step 6: Commit**

```bash
git add packages/evals/src/report.ts packages/evals/src/index.ts packages/evals/tests/report.test.ts
git commit -m "feat(evals): formatMetricsSection —— live 评测的准确性数字进 stdout（单次/--runs 均值）"
```

---

### Task 4: 端到端验证（真实模型跑出准确性数字 + 仓库级门）

**Files:** 不改代码（若验证发现缺陷，回 Task 1-3 修）。

- [ ] **Step 1: 全量 evals 测试 + lint（eval 包范围）**

```bash
pnpm build
pnpm --filter @wudao-org/evals exec vitest run
```
Expected: 全部通过（看到汇总行）。**先 `pnpm build`**：evals 的 snapshot 回放测试读 core/engine/providers 的 dist，dist 陈旧会假红。

```bash
node scripts/lint-all.mjs
```
Expected: exit 0（无「▲超基线」）。

- [ ] **Step 2: 检查 file-size 棘轮**

```bash
wc -l packages/evals/src/suites/live.ts packages/evals/src/suites/live-context-gathering.ts
pnpm --filter ./packages/cli exec vitest run tests/file-size-discipline.test.ts
```
Expected: `live.ts` < 1000；`file-size-discipline` 3 passed。

- [ ] **Step 3: 跑真正的 live 评测（需要 `.env` 的 key）**

```bash
node packages/evals/dist/index.js --only live-07-context-gathering
```
Expected: 表里 `✅ live-07-context-gathering-accuracy`，并在 stdout 看到 `-- metrics --` 节，例如：
```
-- metrics --
live-07-context-gathering-accuracy: 5/6 facts (83.3%) · toolCalls 12 · modelCalls 7
```
**把这一行准确抄进报告**（这就是「准确性数字」）。

- [ ] **Step 4: 跑三次均值（--runs 3）拿稳定数字**

```bash
node packages/evals/dist/index.js --only live-07-context-gathering --runs 3
```
Expected: `-- metrics --` 节显示 `mean …% (min …/6, max …/6, n=3)`。同样抄进报告。

- [ ] **Step 5: 全仓级门（按仓库纪律：build 之后单独跑）**

```bash
pnpm build
pnpm check
pnpm --filter @wudao-org/evals exec vitest run
```
Expected: build exit 0；check exit 0；evals 测试全绿。

- [ ] **Step 6: 报告 + commit（若 Task 4 有改东西才 commit）**

把两次 live 运行输出的 metrics 行、测试摘要写到 `.superpowers/live07-report.md`（或最终回复里给出）。若 Task 4 无代码改动则跳过 commit。
