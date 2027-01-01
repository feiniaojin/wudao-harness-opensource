# 上下文收集准确性 live 评测（live-07-context-gathering-accuracy）设计

- **日期**：2026-12-31
- **状态**：设计已获用户批准（两节逐节确认），待写实施计划
- **前情**：0.6.11「上下文收集」弧（spec `2026-12-28-context-gathering-design.md`）补齐了 grep/glob/list_dir/read_file 的检索工具面与探索纪律，但**只有确定性夹具 det-82**（验证工具契约），没有「真模型能否找齐事实」的准确率数字。本设计补上这个数字。

## 1. 目标与非目标

**做：**
1. 新增一个 live suite `live-07-context-gathering-accuracy`：单个夹具仓库 + 一个多事实问题，真模型（`.env` 的 provider）跑一遍，逐事实判定命中，产出 `factsFound / factsTotal` 与 `accuracyPct`。
2. 数字要能在 stdout 看见：`report.ts` 新增 `formatMetricsSection`，`--runs N` 时显示跨 trial 的均值与极差。
3. 用**生产系统提示词**（`buildSystemPrompt` 带真实工具集）与 0.6.11 的真实工具（read_file / glob / grep / list_dir）——测的是真发给模型的字节。

**非目标：**
- 不做新旧 A/B 对照（用户已定：只出绝对值）。
- 不把准确率写成 pass/fail 硬门（真模型有方差；`pnpm eval` 不做随机红）。数字是产物，不是门。
- 不做多任务平均（用户已定：单任务多事实）。

## 2. 夹具（`setup(dir)` 生成）

单任务 6 个事实，分散在仓库的不同角落，考 0.6.11 的工具面是否够用：

| # | 事实 | 藏处 | 考什么 |
| --- | --- | --- | --- |
| 1 | 魔法常量 `HDR::v2` | `src/parser.ts` 的 `parseHeader()` | 内容搜索 / 读文件 |
| 2 | ADR 规则 + 错误码 `ERR-HEADER-DELIM-3` | `docs/adr/0007-header.md` | 文档阅读 |
| 3 | `CI_RUNNER_FACT: kestrel-runner-7` | `.github/workflows/ci.yml` | **dot 目录**（默认不扫，需 `path: ".github"` / list_dir 见 `.github/`） |
| 4 | `DEEP_ANCHOR` 的值 `ANVIL-DEEP-7319` | `src/large.ts` 第 ~2300 行（文件 2400 行） | 大文件翻页 / grep 定位 |
| 5 | `EXPECTED_FIELDS = 7` | `tests/header.test.ts` | 读测试 |
| 6 | `parseHeader()` 返回字面量 `UI-ONLY-RETURN-9` | `packages/ui/parser.ts`（**同名干扰文件**） | 同名文件消歧 |

夹具细节（全部 `writeFile(..., "utf8")`）：

- `src/parser.ts`：`export function parseHeader(input: string) { const magic = "HDR::v2"; ... }`（核心版）
- `packages/ui/parser.ts`：同名 `parseHeader()`，返回 `"UI-ONLY-RETURN-9"`，文件里另有干扰常量 `HDR::v1`
- `docs/adr/0007-header.md`：写明「分隔符必须是 `::`，不能是 `:`；违规时返回错误码 `ERR-HEADER-DELIM-3`」
- `.github/workflows/ci.yml`：`env: CI_RUNNER_FACT: kestrel-runner-7`
- `tests/header.test.ts`：`const EXPECTED_FIELDS = 7;`
- `src/large.ts`：2400 行，其中第 2300 行附近有 `export const DEEP_ANCHOR = "ANVIL-DEEP-7319";`（其余行是 `// filler N` 之类的噪声）
- 额外噪声：`notes/`、`fixtures/` 下几十个小文件（内容无关，制造搜索面）

**提问**（单条 user prompt，不点名文件路径）：

```
调研这个仓库并回答下面 6 个问题。每条答案给出 file:line 出处。
1. parseHeader（核心版）检查的魔法常量是什么？
2. ADR 里对 header 分隔符的规则是什么？违反它会返回哪个错误码？
3. CI workflow 里 CI_RUNNER_FACT 的值是什么？
4. DEEP_ANCHOR 的值是什么？
5. header 单测里 EXPECTED_FIELDS 的值是多少？
6. UI 包那个同名 parser 的 parseHeader 返回的字面量是什么？
```

## 3. 判定（facts + 正则）

每条事实一个宽松正则，扫**最终答案全文**（`evidence.answer`），大小写不敏感：

| # | 事实 | 正则 |
| --- | --- | --- |
| 1 | 魔法常量 | `/HDR::\s*v2/i` |
| 2 | 错误码 | `/ERR-HEADER-DELIM-3/i` |
| 3 | CI 事实 | `/kestrel[-_ ]?runner[-_ ]?7/i` |
| 4 | 深文件事实 | `/ANVIL-DEEP-7319/i` |
| 5 | 测试期望 | `/(?:EXPECTED_FIELDS\s*[=:]\s*7(?!\w)\|EXPECTED_FIELDS[^\n]{0,80}?(?<![:/\w])7(?!\w)\|\b7\b[^\n]{0,80}?EXPECTED_FIELDS)/i`（引用感知窗口，见下） |
| 6 | 同名干扰字面量 | `/UI-ONLY-RETURN-9/i` |

**#5 的引用感知窗口**（I1）：旧式 `/(?:EXPECTED_FIELDS[^.\n]{0,24}\b7\b|\b7\b[^.\n]{0,24}EXPECTED_FIELDS)/i` 要求标识符与 `7` 紧邻、中间不含点/换行且窗口只有 24 字。模型被要求给 `file:line` 出处，引用常掉在标识符与值中间 → 假阴性（把「模型找到了」记成「没找到」，数字偏低）。新正则三条分支：

1. **赋值直连** `EXPECTED_FIELDS\s*[=:]\s*7(?!\w)`——中间只有空白与 `=`/`:`，跨行也算（`EXPECTED_FIELDS\n= 7`）；
2. **引用窗口** `EXPECTED_FIELDS[^\n]{0,80}?(?<![:/\w])7(?!\w)`——同一行 80 字窗口，但 `7` 前面不能是 `:`/`/`/词字符：`tests/header.test.ts:7`、`src/parser.ts:7` 这类**行号**因此不算命中；
3. **反向窗口** `\b7\b[^\n]{0,80}?EXPECTED_FIELDS`——`7 fields expected (EXPECTED_FIELDS)` 这种「值在前」的写法。

必须命中（测试逐条钉住）：

- `EXPECTED_FIELDS = 7`
- `EXPECTED_FIELDS = 7 (tests/header.test.ts:3)`
- `tests/header.test.ts:3 — EXPECTED_FIELDS = 7`
- `| EXPECTED_FIELDS | 7 | tests/header.test.ts:3 |`
- `7 fields expected (EXPECTED_FIELDS)`
- `EXPECTED_FIELDS 的值是 7`
- 旧正则漏判的引用形态（现在也要命中）：`EXPECTED_FIELDS (tests/header.test.ts:3) = 7`、`EXPECTED_FIELDS in tests/header.test.ts is 7`、`EXPECTED_FIELDS\n= 7`

必须**不**命中（测试逐条钉住）：

- `见 tests/header.test.ts:7 与 src/parser.ts:7`（裸行号）
- `EXPECTED_FIELDS (tests/header.test.ts:7)`（引用行号）
- `EXPECTED_FIELDS = 17/70/8`（17/70/8 不是 7）

`factsFound` = 命中数；`factsTotal = 6`；`accuracyPct = round(factsFound / factsTotal * 1000) / 10`（`factsTotal` 为 0 时 `accuracyPct = 0`，不产出 NaN）。
事实清单与打分函数导出为纯函数 `scoreContextGatheringAnswer(answer: string): { factsFound: number; factsTotal: number; matched: readonly string[] }`，便于单测。

## 4. metrics / assertions

`metrics(evidence)` 返回：

```ts
{ factsFound, factsTotal, accuracyPct, toolCalls, modelCalls, fact_<id>: 0 | 1 × 6 }
```

- `toolCalls` = 事件里 `tool_call_started` 的个数；`modelCalls` = `usage` 事件个数。
- 只有前三个参与「准确率数字」，后两个是成本侧参考。
- **每事实 0/1 指标**（I3）：每条事实一个 `fact_<id>` 键（`id` 里的 `-` 换成 `_`：`fact_magic_constant` / `fact_adr_error_code` / `fact_ci_runner_fact` / `fact_deep_anchor` / `fact_expected_fields` / `fact_ui_parser_return`）。值 0/1 合法（metrics 值类型是 `Record<string, number>`）；`.wudao/evals/last.json` 因此能看出漏了哪一条，而不只有一个总分。

`assertions(evidence)` **只做健全性检查**（不是准确率门槛）：

- `evidence.terminal?.reason === "completed"`
- `evidence.answer.trim() !== ""`
- `toolCalls >= 1`（模型至少查了东西——防「不搜就编」的空跑）

准确率本身绝不进 assertions。

## 5. 数字呈现（report.ts）

现状：metrics 只写进 `.wudao/evals/last.json`，stdout 看不到。新增：

```ts
export function formatMetricsSection(results: readonly EvalResult[]): string
```

- 只列带 `metrics` 的 suite（组内**一个计分 trial 都没有** → 不打印；全无 metrics → 返回 `""`）。
- **n = 计分/总**（I2）：按 suite 名分组**全部** result——有 metrics 的 = 计分，无 metrics 的 = 未计分（trial 抛错/超时 → runner 的 catch 分支不调 `def.metrics` → 该 trial 没有 metrics）。均值/极差只算计分 trial（绝不把未计分当 0% 折进均值），`n=计分/总` 把两者都写出来。
- 单次运行（`--runs 1`，组里就 1 个 trial）行形如：
  `live-07-context-gathering-accuracy: 5/6 facts (83.3%) · toolCalls 12 · modelCalls 7 · fact_magic_constant 1 · fact_expected_fields 0`
  （trio 之外的 metrics 键——`toolCalls`/`modelCalls`/每事实 0/1/任意额外键——一律照原样打印，不挂在 `factsFound` 是否存在上。）
- 多次运行（`--runs N`）：按 suite 聚合成
  `live-07-context-gathering-accuracy: mean 83.3% (min 4/6, max 6/6, n=2/3) · toolCalls mean 11.3 · modelCalls mean 6.7 · fact_expected_fields mean 0.7`
  （组内只有 1 个计分 trial 但还有别的未计分 trial 时**不得**退回单次原始行，仍走多 trial 分支并带 `n=1/3`。）
- 不带 facts trio 的 suite 走通用分支：每个键对计分 trial 求均值并附 `n=计分/总`，如
  `det-12-cache-hit-gate: hitRatePct mean 85.8 · modelCalls mean 5 · n=2/3`。
- `index.ts` 在 `formatTable(results)` / `formatStatsSection(stats)` 之后打印该节（有 metrics 才打印）。

## 6. 落点与接线

| 文件 | 改动 |
| --- | --- |
| `packages/evals/src/suites/live-context-gathering.ts`（新） | **纯函数模块**：事实表 `CONTEXT_GATHERING_FACTS`、`scoreContextGatheringAnswer(answer)`、问题常量 `CONTEXT_GATHERING_QUESTION`；不 import `live.ts` |
| `packages/evals/src/suites/live.ts` | 定义 `contextGatheringAccuracyEval`（用同文件的 `runLive`）+ import 新文件纯函数 + 追加进 `liveSuites` 数组（不动既有 suites） |
| `packages/evals/src/report.ts` | 新增 `formatMetricsSection` |
| `packages/evals/src/index.ts` | 打印 metrics 节 |
| `packages/evals/tests/report.test.ts` | `formatMetricsSection` 单测 |
| `packages/evals/tests/live-context-gathering.test.ts`（新） | `scoreContextGatheringAnswer` 纯函数单测：全命中/部分命中/空答案/行号不误命中（`file:7` 不算 EXPECTED_FIELDS 命中）/大小写 |

工具集与提示词（在 `run(ctx)` 里）：

```ts
const tools: Tool[] = [
  createReadFileTool({ workspaceRoot: ctx.workspaceRoot }),
  createGlobTool({ workspaceRoot: ctx.workspaceRoot }),
  createGrepTool({ workspaceRoot: ctx.workspaceRoot }),   // preferRipgrep 不传 → core 默认 false（JS 走查器）
  createListDirTool({ workspaceRoot: ctx.workspaceRoot }),
];
const systemPrompt = buildSystemPrompt(ctx.workspaceRoot, false, [], false, false, tools);
```

**不能**把 `runLive` 从 `live.ts` 导出给 `live-context-gathering.ts` 复用：那会形成
`live.ts → live-context-gathering.ts → live.ts` 的循环依赖——`.dependency-cruiser.cjs` 的
`no-circular` 规则是 error 级、`packages/evals` 基线 0 违规，`pnpm lint:layers` 会红。
因此：**eval 定义留在 `live.ts`**（本文件内直接用 `runLive`），新文件只放纯函数
（事实表/打分/问题文本），`live.ts` 单向 import 它。`live.ts` 531 + ~120 行 ≈ 650 < 1000 硬帽。

`run(ctx)` 调用形如：
```ts
const evidence = await runLive(ctx, CONTEXT_GATHERING_QUESTION, {}, { systemPrompt, toolsOverride: tools, maxTurns: 24 });
```
（默认 `LIVE_MAX_TURNS` = 16 对 6 个事实偏紧，显式给 24。）

**执行方式**：

```bash
pnpm --filter @wudao-org/evals build
pnpm eval --only live-07-context-gathering           # 单次
pnpm eval --only live-07-context-gathering --runs 3  # 三次均值
```

无 `WUDAO_API_KEY` 时该 suite 显示 skip（同其它 live suites）。

## 7. 约束与风险

- `packages/evals/src` 的 ESLint 棘轮基线（`scripts/lint-baseline.json`，当前 79/78）**对 errors 和 warnings 都红**——新文件必须 0 error 且 0 warning。
- **前缀缓存铁律（M24）不受影响**：本设计只新增 `packages/evals` 内的测试代码，不改任何生产提示词/工具描述/工具数组的字节 → 无 cold turn。eval 内 `systemPrompt` 在 `run(ctx)` 开头 `buildSystemPrompt` 一次、作为固定字符串传入 `state.systemPrompt`，整个 loop 不重算 → 该次 session 前缀字节稳定；`--runs N` 每次 trial 是新的临时目录（新 session），不是同一 session 中途换字节。
- 该系统提示词是「生产 `buildSystemPrompt` + 本评测的 4 工具集」装配出来的（不是主会话全量工具集的 prompt）——评测测的是同一段装配代码 + 4 个只读检索工具。
- `file-size-discipline` 棘轮：`live.ts` 531 行 + 少量 import 行，仍 < 1000 硬帽；新文件 ~200 行。
- live 运行吃真实 token（`.env` 现在是 `deepseek-v4-flash`）；单次 6 事实问题预计 1-2 分钟、`LIVE_TIMEOUT_MS`（240s）内应可完成；`--runs 3` 约 3-6 分钟。
- `buildSystemPrompt` 是 `wudao-harness/prompt` 的生产实现；测试里在 `run(ctx)` 里现算一次传 `systemPrompt`。
- live suite 数量没有 pin（`liveSuites` 只有 `index.ts` 消费）——加一条不影响任何 pin；`deterministicSuites` 计数 83 与 `contracts.json` 不受影响（contracts 只校验 deterministic）。
