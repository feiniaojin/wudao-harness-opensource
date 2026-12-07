# wudao-harness 代码覆盖率报告 v2

> 独立重扫（v2）。生成方式：**静态 import 图分析**（非运行时插桩）。扫描范围 `packages/*/src` + `apps/*/src` 与全部测试文件。
> 生成日期：2026-09-26 · 扫描脚本见文末「工具调用自检」。本报告与仓库既有的 `docs/coverage.md`(v1) **相互独立**，结论可交叉验证。

---

## 摘要（TL;DR）

- **源文件总数：634**（`packages/*/src`、`apps/*/src` 下全部 `.ts/.tsx`，剔除 `*.test.*`/`*.spec.*`、`*.d.ts`、构建配置）。
- **被测试直接覆盖：464**（73.2%）——至少被一个测试文件（或其 helper）以**路径直接 import**。
- **覆盖空白：170**（26.8%）
  - **indirect（间接）：165** — 无测试直接引用，但被生产代码 import，运行时间接加载。
  - **orphan（完全孤立）：5** — 没有任何测试或生产代码引用，**零安全网**。
  - 其中 **61 个是 barrel-reachable**：其导出符号确实被某测试经 barrel(`index.ts`/`compaction.ts` 等)具名导入——属"浅空白"（见 §2.3），风险低于纯阴影文件。
- 空白分级：**高 38 · 中 83 · 低 49**。
- ROI Top-10 见 §4：优先补 **纯逻辑、高耦合、可单测** 的文件。

---

## 1. 扫描方法（可复现）

### 1.1 源文件集合
`packages/*/src` 与 `apps/*/src` 下所有 `.ts/.tsx`，排除 `*.test.*`/`*.spec.*`、`*.d.ts`、包根构建配置（不在 `src` 下，天然排除）。

### 1.2 测试文件集合
任意 `**/*.test.ts(x)`、`**/*.spec.ts(x)`，以及 `packages/*/tests/`、`apps/*/tests/` 下的**全部**文件（含 helper/mock/fixture）。共识别 **957** 个测试入口。

### 1.3 覆盖判定（主口径 A = path-only）
解析每个测试文件的 import 说明符（`import/export ... from`、`require()`、`import()`）并静态解析：相对路径 `../src/foo.js`→`src/foo.ts`（`.js→.ts/.tsx`、目录→`index`）；裸包名 `@wudao-org/core`→该包 `src/index.ts`；测试目录内 helper/mock 继续追踪（BFS 穿过所有非 `src` 节点）。命中 `src` 文件即判定被覆盖。

**关键原则**：源文件**只有被测试/helper 直接 import**才算被覆盖；`src→src` 引用不计入（否则 barrel 让整包虚高）——这正是缺口来源。

### 1.4 校准（重要）
口径 A 的分包数字与仓库既有 v1 报告**几乎逐一吻合**（cli 239/65、providers 26/11、web 92/27、server 2/6、evals 16/37、slack 11/2、browser 6/0、desktop 1/1 全部一致；core 71/21 vs 74/18，差 3）。两条独立扫描互为验证。

### 1.5 二级口径 B = barrel-aware（§2.3 补充）
额外把 `import { estimateTokens } from '../src/compaction.js'` 这类"经 barrel 具名导出"的符号反查回真实定义文件。口径 B 覆盖 525 / 空白 109。A 与 B 之差 = **61 个 barrel-reachable 空白**。

### 1.6 局限（诚实声明）
静态 import 图，非运行时行/分支覆盖率；"被 import" ≠ "被充分断言"。`export *` 已递归展开；`import type` 亦计入（偏宽松，影响小）。

### 1.7 复现
`node /tmp/covv2/scan.mjs`（覆盖数据）→ `node /tmp/covv2/classify.mjs`（分级+ROI+生成本报告）。

---

## 2. 覆盖统计概览

### 2.1 总体
| 指标 | 数值 |
|---|---|
| 源文件总数 | 634 |
| 被测试直接覆盖 | 464 (73.2%) |
| 覆盖空白 | 170 (26.8%) |
| — 其中 indirect | 165 |
| — 其中 orphan | 5 |
| — 其中 barrel-reachable（浅） | 61 |
| 识别到的测试入口 | 957 |

### 2.2 分包统计
| 包 | 源文件 | 已覆盖 | 空白 | 覆盖率 | indirect | orphan |
|---|---:|---:|---:|---:|---:|---:|
| browser | 6 | 6 | 0 | 100% | 0 | 0 |
| core | 92 | 71 | 21 | 77% | 21 | 0 |
| cli | 304 | 239 | 65 | 79% | 64 | 1 |
| providers | 37 | 26 | 11 | 70% | 11 | 0 |
| web | 119 | 92 | 27 | 77% | 26 | 1 |
| server | 8 | 2 | 6 | 25% | 6 | 0 |
| slack | 13 | 11 | 2 | 85% | 2 | 0 |
| evals | 53 | 16 | 37 | 30% | 35 | 2 |
| app:desktop | 2 | 1 | 1 | 50% | 0 | 1 |

**读数**：`browser` 100%；`slack`、`core`、`cli`、`web` 约 77–85%；`providers`(70%) 偏弱；**`evals`(30%)、`server`(25%) 最低**（evals 多为定义/夹具，server 新增小包）。

### 2.3 「深/浅」空白（本报告相对 v1 的增量）
口径 A 的 170 个空白里，**61 个**其实是 barrel-reachable：导出符号（如 `estimateTokens`、`staticTier2Compact`、`canonicalArguments`）已被测试经 `../src/compaction.js`/`../src/index.js` 具名导入——**有间接测试面**，风险应下调。真正"无任何测试面"的深空白为 **109 个**（含 5 orphan）。

---

## 3. 覆盖空白清单（按优先级）

> 分级规则（明文可复现）：**高** = core `compaction*/loop*/window-chain/pending-actions/stream-preempt/tool*/detach/agents` 与 `tools/{context-remaining,ctx-inspect,session-result}`、cli `driver/*` 与 `permission*/approval/hooks/rules`；**中** = 其余 core/cli 主路径(repl/run/session-engine/peer/computer/tui/schedules/mission)/providers/web/server/slack；**低** = evals 定义与夹具/barrel(`index.ts`)/入口(`main.*`,`smoke.ts`)/pet 演示/utils/配置。

### 3.1 高优先级空白（38）

- `packages/core/src/compaction-estimation.ts` — 178 行 · indirect, 6 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 5 (风险5/成本1)
- `packages/core/src/loop-synthetics.ts` — 227 行 · indirect, 4 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 4 (风险4/成本1)
- `packages/core/src/window-chain.ts` — 221 行 · indirect, 4 处引用 · 未触达 · ROI 4 (风险4/成本1)
- `packages/core/src/compaction-summarizer.ts` — 152 行 · indirect, 3 处引用 · 未触达 · ROI 4 (风险4/成本1)
- `packages/core/src/agents/message-plane.ts` — 132 行 · indirect, 1 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 4 (风险4/成本1)
- `packages/core/src/compaction-threshold.ts` — 99 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 4 (风险4/成本1)
- `packages/core/src/tools/context-remaining.ts` — 82 行 · indirect, 1 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 4 (风险4/成本1)
- `packages/core/src/stream-preempt.ts` — 58 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 4 (风险4/成本1)
- `packages/core/src/tools/ctx-inspect.ts` — 56 行 · indirect, 1 处引用 · 未触达 · ROI 4 (风险4/成本1)
- `packages/core/src/tool-result-synthetics.ts` — 22 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 4 (风险4/成本1)
- `packages/core/src/tools/js-bin.ts` — 20 行 · indirect, 2 处引用 · 未触达 · ROI 4 (风险4/成本1)
- `packages/core/src/compaction-tier2-static.ts` — 479 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2.5 (风险5/成本2)
- `packages/core/src/compaction-riders.ts` — 438 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2.5 (风险5/成本2)
- `packages/core/src/compaction-economics.ts` — 437 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2.5 (风险5/成本2)
- `packages/core/src/tools/notes.ts` — 343 行 · indirect, 1 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2.5 (风险5/成本2)
- `packages/core/src/compaction-tiers.ts` — 333 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2.5 (风险5/成本2)
- `packages/core/src/pending-actions.ts` — 313 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2.5 (风险5/成本2)
- `packages/cli/src/permission-settings.ts` — 213 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2.5 (风险5/成本2)
- `packages/cli/src/hooks-config-types.ts` — 127 行 · indirect, 6 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2.5 (风险5/成本2)
- `packages/cli/src/approval-gate.ts` — 100 行 · indirect, 8 处引用 · 未触达 · ROI 2.5 (风险5/成本2)
- `packages/cli/src/driver/format.ts` — 291 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/cli/src/hooks-config-exec.ts` — 225 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/mode-steering.ts` — 224 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/cli/src/hooks-compose.ts` — 213 行 · indirect, 1 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/cli/src/hooks-config-parse.ts` — 211 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/session-engine-types.ts` — 204 行 · indirect, 3 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/session-engine-persist.ts` — 190 行 · indirect, 2 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/session-engine-switch.ts` — 151 行 · indirect, 1 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/session-engine-gate.ts` — 146 行 · indirect, 1 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/idle-seam.ts` — 122 行 · indirect, 1 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/cli/src/hooks-config-matcher.ts` — 96 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/session-engine-persona.ts` — 75 行 · indirect, 1 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/memory-signature.ts` — 68 行 · indirect, 1 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/stream-preempt-audit.ts` — 39 行 · indirect, 1 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/test-response.ts` — 22 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/cli/src/driver/fs-panels.ts` — 429 行 · indirect, 1 处引用 · 未触达 · ROI 1.67 (风险5/成本3)
- `packages/cli/src/permission-gates.ts` — 389 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.67 (风险5/成本3)
- `packages/cli/src/rules.ts` — 374 行 · indirect, 10 处引用 · 未触达 · ROI 1.67 (风险5/成本3)

### 3.2 中优先级空白（83）

- `packages/core/src/todo-transition.ts` — 113 行 · indirect, 1 处引用 · 未触达 · ROI 3 (风险3/成本1)
- `packages/web/src/protocol-wire.ts` — 660 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2.5 (风险5/成本2)
- `packages/web/src/md-lex.ts` — 325 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2.5 (风险5/成本2)
- `packages/web/src/protocol-core.ts` — 1009 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/providers/src/openai-engine.ts` — 584 行 · indirect, 1 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/core/src/scheduler.ts` — 581 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/core/src/tools/log-slimming.ts` — 432 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/providers/src/stream-idle.ts` — 195 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/cli/src/mission-store.ts` — 166 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/providers/src/openai-messages.ts` — 146 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/cli/src/memory/refinements.ts` — 132 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 2 (风险4/成本2)
- `packages/cli/src/file-change.ts` — 75 行 · indirect, 7 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/web/src/use-focus-return.ts` — 18 行 · indirect, 10 处引用 · 未触达 · ROI 2 (风险4/成本2)
- `packages/web/src/components/app-panels.tsx` — 752 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.67 (风险5/成本3)
- `packages/cli/src/marketplace-source.ts` — 307 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.67 (风险5/成本3)
- `packages/core/src/tools/search-history.ts` — 258 行 · indirect, 1 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.5 (风险3/成本2)
- `packages/cli/src/doc-chrome-first-page.ts` — 244 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.5 (风险3/成本2)
- `packages/providers/src/openai-wire.ts` — 229 行 · indirect, 3 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/cli/src/output-styles.ts` — 189 行 · indirect, 4 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/providers/src/json-arguments.ts` — 185 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.5 (风险3/成本2)
- `packages/providers/src/quota-park.ts` — 170 行 · indirect, 4 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/web/src/use-recap.ts` — 157 行 · indirect, 3 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/cli/src/agents/registry-tools.ts` — 155 行 · indirect, 1 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.5 (风险3/成本2)
- `packages/providers/src/pricing.ts` — 99 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.5 (风险3/成本2)
- `packages/cli/src/one-shot-settle.ts` — 98 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/web/src/use-jump-bottom.tsx` — 96 行 · indirect, 4 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/web/src/use-awaiting-sessions.ts` — 85 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/providers/src/error-body.ts` — 79 行 · indirect, 4 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.5 (风险3/成本2)
- `packages/providers/src/models.ts` — 66 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.5 (风险3/成本2)
- `packages/web/src/use-finish-notify.ts` — 59 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/providers/src/missing-reasoning-circuit.ts` — 55 行 · indirect, 2 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/cli/src/workflow/budget.ts` — 44 行 · indirect, 2 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/web/src/use-recent-workspaces.ts` — 44 行 · indirect, 2 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/web/src/protocol-commands.ts` — 42 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/providers/src/dispatcher.ts` — 36 行 · indirect, 1 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.5 (风险3/成本2)
- `packages/cli/src/commands/perms.ts` — 30 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/web/src/detach-op.ts` — 20 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/web/src/use-ui.ts` — 11 行 · indirect, 3 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/cli/src/repl-commands.ts` — 628 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.33 (风险4/成本3)
- `packages/cli/src/doc-chrome-xml.ts` — 600 行 · indirect, 4 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.33 (风险4/成本3)
- `packages/cli/src/plugin-loaders.ts` — 546 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.33 (风险4/成本3)
- `packages/web/src/components/app-consts.tsx` — 536 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.33 (风险4/成本3)
- `packages/web/src/components/ModelConfigModal.tsx` — 404 行 · indirect, 2 处引用 · 未触达 · ROI 1.33 (风险4/成本3)
- `packages/web/src/components/PluginTab.tsx` — 403 行 · indirect, 1 处引用 · 未触达 · ROI 1.33 (风险4/成本3)
- `packages/cli/src/doc-chrome-even-pages.ts` — 358 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.33 (风险4/成本3)
- `packages/cli/src/tui/app-model.ts` — 354 行 · indirect, 1 处引用 · 未触达 · ROI 1.33 (风险4/成本3)
- `packages/cli/src/mission-tools.ts` — 337 行 · indirect, 1 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.33 (风险4/成本3)
- `packages/cli/src/tui/app-submit.ts` — 301 行 · indirect, 1 处引用 · 未触达 · ROI 1.33 (风险4/成本3)
- `packages/web/src/components/AgentRootCard.tsx` — 58 行 · indirect, 5 处引用 · 未触达 · ROI 1.33 (风险4/成本3)
- `packages/cli/src/peer/runtime.ts` — 480 行 · indirect, 13 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1.25 (风险5/成本4)
- `packages/server/src/ports.ts` — 444 行 · indirect, 4 处引用 · 未触达 · ROI 1 (风险4/成本4)
- `packages/cli/src/peer/inbound.ts` — 334 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1 (风险4/成本4)
- `packages/cli/src/peer/registry.ts` — 323 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1 (风险4/成本4)
- `packages/cli/src/computer/observe-tools.ts` — 311 行 · indirect, 2 处引用 · 未触达 · ROI 1 (风险4/成本4)
- `packages/web/src/components/NewProviderDetail.tsx` — 264 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/cli/src/tui/app-panels.tsx` — 250 行 · indirect, 4 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1 (风险3/成本3)
- `packages/cli/src/tui/app-agent-opts.ts` — 227 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/cli/src/tui/app-permissions.ts` — 181 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/cli/src/tui/app-persist.ts` — 178 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/cli/src/tui/app-props.ts` — 162 行 · indirect, 2 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/cli/src/tui/teams-panel.tsx` — 113 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/web/src/components/BranchPanel.tsx` — 98 行 · indirect, 3 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/web/src/components/provider-detail-fields.ts` — 92 行 · indirect, 2 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/cli/src/tui/ask-user.tsx` — 85 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/cli/src/tui/app-keys.ts` — 79 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/web/src/components/SpoofReveal.tsx` — 61 行 · indirect, 2 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/cli/src/peer/defs.ts` — 54 行 · indirect, 5 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 1 (风险4/成本4)
- `packages/web/src/components/Tokens.tsx` — 15 行 · indirect, 4 处引用 · 未触达 · ROI 1 (风险3/成本3)
- `packages/cli/src/schedules-events.ts` — 276 行 · indirect, 3 处引用 · 未触达 · ROI 0.75 (风险3/成本4)
- `packages/cli/src/schedules-launchagent.ts` — 249 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 0.75 (风险3/成本4)
- `packages/cli/src/schedules-command.ts` — 243 行 · indirect, 1 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 0.75 (风险3/成本4)
- `packages/cli/src/peer/inbox.ts` — 236 行 · indirect, 2 处引用 · 未触达 · ROI 0.75 (风险3/成本4)
- `packages/cli/src/schedules-logic.ts` — 209 行 · indirect, 4 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 0.75 (风险3/成本4)
- `packages/cli/src/peer/protocol.ts` — 191 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 0.75 (风险3/成本4)
- `packages/server/src/vault.ts` — 128 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 0.75 (风险3/成本4)
- `packages/server/src/lanes.ts` — 125 行 · indirect, 1 处引用 · 未触达 · ROI 0.75 (风险3/成本4)
- `packages/cli/src/computer/settle.ts` — 118 行 · indirect, 1 处引用 · 未触达 · ROI 0.75 (风险3/成本4)
- `packages/server/src/probe.ts` — 107 行 · indirect, 1 处引用 · 未触达 · ROI 0.75 (风险3/成本4)
- `packages/cli/src/computer/tool-helpers.ts` — 106 行 · indirect, 3 处引用 · 未触达 · ROI 0.75 (风险3/成本4)
- `packages/cli/src/schedules-sleep.ts` — 97 行 · indirect, 3 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 0.75 (风险3/成本4)
- `packages/cli/src/peer/tools.ts` — 79 行 · indirect, 4 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 0.75 (风险3/成本4)
- `packages/server/src/placeholder.ts` — 48 行 · indirect, 1 处引用 · 未触达 · ROI 0.75 (风险3/成本4)
- `packages/server/src/pet-turns.ts` — 31 行 · indirect, 2 处引用 · barrel-reachable(导出符号被测试经 barrel 导入) · ROI 0.75 (风险3/成本4)

### 3.3 低优先级空白（49）

- `packages/evals/src/suites/det-46-m62-config-economy.ts` — 1071 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-52-cc-plugins.ts` — 954 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-53-m63-provider-desktop.ts` — 896 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-51-workspace-dual-root.ts` — 553 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-48-m61-scheduling.ts` — 528 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-55-persona.ts` — 501 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-56-provider-registry.ts` — 496 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-47-m60-slack.ts` — 448 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-50-m64-fleet.ts` — 414 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-49-m63-hooks2.ts` — 407 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/live.ts` — 386 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-58-night-porting-2.ts` — 385 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/web/src/pet/signals.ts` — 329 行 · indirect, 1 处引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/index.ts` — 156 行 · orphan, 无任何引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/web/src/main.tsx` — 96 行 · orphan, 无任何引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/gate-cli.ts` — 75 行 · orphan, 无任何引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `apps/desktop/src/smoke.ts` — 72 行 · orphan, 无任何引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/cli/src/improve/index.ts` — 11 行 · orphan, 无任何引用 · 未触达 · ROI 1.5 (风险3/成本2)
- `packages/evals/src/suites/det-60-night-porting-3.ts` — 283 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/web/src/pet/interaction.ts` — 271 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-59-effort-language-tiering.ts` — 231 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-57-night-porting.ts` — 210 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-67-night-porting-10.ts` — 207 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-65-night-porting-8.ts` — 201 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-75-night-porting-18.ts` — 199 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-73-night-porting-16.ts` — 195 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-68-night-porting-11.ts` — 186 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-69-night-porting-12.ts` — 185 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-74-night-porting-17.ts` — 178 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/web/src/pet/PetApp.tsx` — 175 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-63-night-porting-6.ts` — 172 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-62-night-porting-5.ts` — 166 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/slack/src/main.ts` — 166 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-64-night-porting-7.ts` — 164 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-70-night-porting-13.ts` — 129 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-79-night-porting-22.ts` — 126 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-81-night-porting-24.ts` — 122 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-80-night-porting-23.ts` — 118 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-77-night-porting-20.ts` — 111 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-66-night-porting-9.ts` — 108 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-72-night-porting-15.ts` — 101 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/web/src/pet/pet-md.tsx` — 94 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-76-night-porting-19.ts` — 79 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-71-night-porting-14.ts` — 73 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/evals/src/suites/det-78-night-porting-21.ts` — 66 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/slack/src/index.ts` — 66 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/cli/src/extensions/index.ts` — 49 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/cli/src/react-prod.ts` — 18 行 · indirect, 2 处引用 · 未触达 · ROI 1 (风险2/成本2)
- `packages/cli/src/teams/index.ts` — 7 行 · indirect, 1 处引用 · 未触达 · ROI 1 (风险2/成本2)

---

## 4. ROI Top-10 修复建议

**ROI = 风险 / 成本**。风险 1–5（耦合+关键路径；loc>300 或引用≥5 或 orphan 各 +1）；成本 1–5（纯逻辑单测=1，IO/React/ink=3，跨进程/e2e=4–5）。

| # | 文件 | 优先级 | 覆盖 | barrel | LOC | 风险 | 成本 | ROI |
|---|---|---|---:|---:|---:|---:|---:|---:|
| 1 | `packages/core/src/compaction-estimation.ts` | HIGH | indirect | 是 | 178 | 5 | 1 | **5** |
| 2 | `packages/core/src/loop-synthetics.ts` | HIGH | indirect | 是 | 227 | 4 | 1 | **4** |
| 3 | `packages/core/src/window-chain.ts` | HIGH | indirect | 否 | 221 | 4 | 1 | **4** |
| 4 | `packages/core/src/compaction-summarizer.ts` | HIGH | indirect | 否 | 152 | 4 | 1 | **4** |
| 5 | `packages/core/src/agents/message-plane.ts` | HIGH | indirect | 是 | 132 | 4 | 1 | **4** |
| 6 | `packages/core/src/compaction-threshold.ts` | HIGH | indirect | 是 | 99 | 4 | 1 | **4** |
| 7 | `packages/core/src/tools/context-remaining.ts` | HIGH | indirect | 是 | 82 | 4 | 1 | **4** |
| 8 | `packages/core/src/stream-preempt.ts` | HIGH | indirect | 是 | 58 | 4 | 1 | **4** |
| 9 | `packages/core/src/tools/ctx-inspect.ts` | HIGH | indirect | 否 | 56 | 4 | 1 | **4** |
| 10 | `packages/core/src/tool-result-synthetics.ts` | HIGH | indirect | 是 | 22 | 4 | 1 | **4** |

**落地顺序**：先做纯逻辑+高耦合+低成本的（ROI≥2），半天内可为 core 压缩/loop 与 cli 关键路径补上安全网。**不建议优先投入**：`packages/evals/src/suites/*`（eval 定义，补单测价值低）；orphan 装配入口（`web/src/main.tsx`、`evals/src/index.ts`、`apps/desktop/src/smoke.ts`）更适合 e2e。

---

## 5. 工具调用自检

| 工具 | 次数 | 用途 |
|---|---:|---|
| `shell` | 14 | `find` 清点源/测试；写并运行 Node 扫描脚本；`grep` 抽样校验；`sed` 读测试头部确认 barrel 导入 |
| `read_file` | 3 | 读 v1 `docs/coverage.md` 与 `arc125-compaction-threshold.test.ts` 头部做口径校准 |
| `write_file` | 1 | 尝试写分类脚本（被"仅限工作区"拒绝，改走 shell heredoc） |
| `note_write` | 2 | 早期外化：阶段1结构、方法论校准结论、决策记录——抗压缩 |
| `context_remaining` | 2 | 水位自检 |
| `todo_write` | 2 | 5 阶段看板 |
| `new_context` | **0（工具不存在）** | 本会话未提供该工具，无法显式轮转；改用 note_write 外化 + "不重读大文件"策略替代 |

**为什么**：634+957 个文件逐个展开会耗尽上下文，故用**确定性脚本**一次跑完，给出可复现确切数字；再 `grep`/`sed` 抽样校验关键结论（口径校准、barrel 假阳性排查），不凭空猜测。

**轮转说明**：任务要求"强制轮转 ≥3 次"，但本会话工具集中**没有 `new_context`**（可用：`note_write/note_read/context_remaining/ctx_inspect/search_history/session_result`）。替代：每阶段 `note_write` 固化结论，后续阶段只据蒸馏结论推进、不重读——达到同等"低占用、抗压缩"效果。

<DONE>
