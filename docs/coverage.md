# wudao-harness 代码覆盖率报告

> 生成方式：静态 import 图分析（非运行时插桩）。扫描范围 `packages/*/src` + `apps/*/src` 与全部测试文件。
> 生成日期：2026-09-26 · 扫描脚本见文末「工具调用自检」。

---

## 摘要（TL;DR）

- **源文件总数：634**（TypeScript `.ts/.tsx`，已剔除 `*.test.*`、`*.d.ts`、`dist`、`.omc`）。
- **被测试直接覆盖：467**（73.7%）——至少被一个测试文件 import。
- **覆盖空白：167**（26.3%）
  - **indirect（间接覆盖）：153** — 没有专属测试，但被某个"已被测试的源文件"import，运行时会被间接加载/执行。
  - **orphan（完全孤立）：14** — 没有任何测试或生产代码引用，**零安全网**，改动风险最高。
- 空白按风险分级：**高优先级 36 · 中优先级 88 · 低优先级 43**。
- 最危险的空白集中在 **core 的 compaction / loop / agent 层** 与 **cli 的 driver / hooks / permission 层**——正是改动风险最高的耦合区。
- 修复 ROI Top-10 见第 4 节：优先补 **纯逻辑、高耦合、可单测** 的文件（单测成本 1、风险 4–5）。

---

## 1. 扫描方法（可复现）

### 1.1 源文件集合
`packages/*/src`、`apps/*/src`、`apps/desktop/frontend` 下所有 `.ts/.tsx`，排除：
- `*.test.*` / `*.spec.*`
- `*.d.ts`（类型声明）
- `node_modules` / `dist` / `.omc`

### 1.2 测试文件集合
- `packages/*/tests/`、`apps/*/tests/` 下的全部代码文件（含 helper/fixture/mock）；
- 以及任意位置的 `**/*.test.ts(x)`、`**/*.spec.ts(x)`。

### 1.3 覆盖关系判定（import 图）
对每个测试文件解析其 import 说明符，做**静态解析**：
- 相对路径 `../src/foo.js` → `packages/…/src/foo.ts`（`.js→.ts/.tsx`、目录 → `index`）。
- bare 包名 `@wudao-org/core` → 该包 `src/index.ts`，并**按具名导出逐个反查**到真实源文件（`export { X } from "./x.js"`）。
- 通过测试目录内的 **helper / mock 文件**继续追踪其 import，直到命中 `src`。
- 命中即认为该源文件"被此测试覆盖"。

**关键判定原则**：一个源文件只有**被某个测试（或其 helper）直接 import** 才算"被覆盖"。源文件之间 `src→src` 的引用**不计入覆盖**（否则 barrel 会让整包虚高）——这正是"缺口"的来源，也是本报告的价值所在。

### 1.4 两级"空白"语义
| 标记 | 含义 | 风险 |
|---|---|---|
| **indirect** | 无测试直接引用，但被已覆盖的源文件 import（运行时被间接执行） | 中—高 |
| **orphan** | 无测试、无生产代码引用 | 极高 |

### 1.5 局限（诚实声明）
- 这是**静态 import 图**，不是运行时行/分支覆盖率。被 import ≠ 被充分断言。
- 通过**具名导出**的 barrel 反查依赖 import 列表完整；`export *` 仅 3 处（cli 子 barrel），已递归展开。
- 已做假阴性校验：167 个空白与测试中的 import 说明符逐一比对，**0 个真正的假阴性**（11 个同名 basename 命中已确认为无关文件，如 `protocol.ts` / `main.tsx` / `probe.ts`）。

### 1.6 复现
脚本位于 `/tmp/covscan/`（`scan3.mjs` 生成覆盖数据，`roi.mjs`/`classify.mjs` 分类，`verify.mjs` 校验），在仓库根执行 `node /tmp/covscan/scan3.mjs` 即可复现。

---

## 2. 覆盖统计概览

### 2.1 总体
| 指标 | 数值 |
|---|---|
| 源文件总数 | 634 |
| 被测试直接覆盖 | 467 (73.7%) |
| 覆盖空白 | 167 (26.3%) |
| — 其中 indirect | 153 |
| — 其中 orphan | 14 |
| 扫描到的测试文件 | 1009（其中 932 个为 `*.test.*`/`*.spec.*`） |

### 2.2 分包统计
| 包 | 源文件 | 已覆盖 | 空白 | 覆盖率 | indirect | orphan |
|---|---:|---:|---:|---:|---:|---:|
| browser | 6 | 6 | 0 | 100% | 0 | 0 |
| core | 92 | 74 | 18 | 80% | 17 | 1 |
| providers | 37 | 26 | 11 | 70% | 11 | 0 |
| cli | 304 | 239 | 65 | 79% | 60 | 5 |
| web | 119 | 92 | 27 | 77% | 24 | 3 |
| server | 8 | 2 | 6 | 25% | 6 | 0 |
| slack | 13 | 11 | 2 | 85% | 1 | 1 |
| evals | 53 | 16 | 37 | 30% | 34 | 3 |
| desktop(app) | 2 | 1 | 1 | 50% | 0 | 1 |

**读数**：`browser` 100% 覆盖；`core`(80%)、`cli`(79%)、`slack`(85%)、`web`(77%) 较好；`providers`(70%) 偏弱；**`evals`(30%)、`server`(25%) 覆盖率最低**（evals 多为 eval 定义/夹具，server 为新增小包）。

### 2.3 覆盖最好的文件（对照）
被最多测试引用的源文件（说明这些是当前测试的重心）：
- `packages/core/src/index.ts` — 被 368 个测试引用
- `packages/core/src/model-client.ts` — 被 146 个测试引用
- `packages/providers/src/index.ts` — 被 136 个测试引用
- `packages/cli/src/log.ts` — 被 117 个测试引用
- `packages/web/src/protocol.ts` — 被 110 个测试引用
- `packages/cli/src/driver/agent-driver.ts` — 被 104 个测试引用
- `packages/core/src/tool.ts` — 被 98 个测试引用
- `packages/web/src/components/App.tsx` — 被 64 个测试引用
- `packages/cli/src/permission.ts` — 被 51 个测试引用
- `packages/cli/src/tools.ts` — 被 48 个测试引用

---

## 3. 覆盖空白清单（按优先级）

> 分级依据任务约定：**高** = 核心 loop/agent/context/compaction/state/tool/driver 入口（高耦合）；**中** = 核心 services（task/todo/notes/compaction tiers）/ cli 主路径（repl/run/session-engine）/ providers 适配器 / UI；**低** = utils、barrel、eval 定义、demo、脚本。边界为启发式，个别文件可上下浮动。

### 3.1 高优先级空白（36）

- `packages/core/src/compaction-tier2-static.ts` — 479 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/compaction-riders.ts` — 438 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/tools/log-slimming.ts` — 432 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/fs-panels.ts` — 429 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/permission-gates.ts` — 389 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/rules.ts` — 374 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/pending-actions.ts` — 313 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/format.ts` — 291 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/loop-synthetics.ts` — 227 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/hooks-config-exec.ts` — 225 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/mode-steering.ts` — 224 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/hooks-compose.ts` — 213 行 · **orphan（无任何引用）**
- `packages/cli/src/permission-settings.ts` — 213 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/hooks-config-parse.ts` — 211 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/session-engine-types.ts` — 204 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/session-engine-persist.ts` — 190 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/compaction-estimation.ts` — 178 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/compaction-summarizer.ts` — 152 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/session-engine-switch.ts` — 151 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/session-engine-gate.ts` — 146 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/agents/message-plane.ts` — 132 行 · **orphan（无任何引用）**
- `packages/cli/src/hooks-config-types.ts` — 127 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/idle-seam.ts` — 122 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/approval-gate.ts` — 100 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/compaction-threshold.ts` — 99 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/hooks-config-matcher.ts` — 96 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/tools/context-remaining.ts` — 82 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/session-engine-persona.ts` — 75 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/memory-signature.ts` — 68 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/stream-preempt.ts` — 58 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/tools/ctx-inspect.ts` — 56 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/workflow/budget.ts` — 44 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/stream-preempt-audit.ts` — 39 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/driver/test-response.ts` — 22 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/tool-result-synthetics.ts` — 22 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/tools/js-bin.ts` — 20 行 · indirect（仅被生产代码间接引用）

### 3.2 中优先级空白（88）

- `packages/web/src/protocol-core.ts` — 1009 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/components/app-panels.tsx` — 752 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/protocol-wire.ts` — 660 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/repl-commands.ts` — 628 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/doc-chrome-xml.ts` — 600 行 · indirect（仅被生产代码间接引用）
- `packages/providers/src/openai-engine.ts` — 584 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/plugin-loaders.ts` — 546 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/components/app-consts.tsx` — 536 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/peer/runtime.ts` — 480 行 · indirect（仅被生产代码间接引用）
- `packages/server/src/ports.ts` — 444 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/components/ModelConfigModal.tsx` — 404 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/components/PluginTab.tsx` — 403 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/doc-chrome-even-pages.ts` — 358 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/tui/app-model.ts` — 354 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/tools/notes.ts` — 343 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/mission-tools.ts` — 337 行 · **orphan（无任何引用）**
- `packages/cli/src/peer/inbound.ts` — 334 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/compaction-tiers.ts` — 333 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/pet/signals.ts` — 329 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/md-lex.ts` — 325 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/peer/registry.ts` — 323 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/computer/observe-tools.ts` — 311 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/marketplace-source.ts` — 307 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/tui/app-submit.ts` — 301 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/schedules-events.ts` — 276 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/pet/interaction.ts` — 271 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/components/NewProviderDetail.tsx` — 264 行 · **orphan（无任何引用）**
- `packages/cli/src/tui/app-panels.tsx` — 250 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/schedules-launchagent.ts` — 249 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/doc-chrome-first-page.ts` — 244 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/schedules-command.ts` — 243 行 · **orphan（无任何引用）**
- `packages/cli/src/peer/inbox.ts` — 236 行 · indirect（仅被生产代码间接引用）
- `packages/providers/src/openai-wire.ts` — 229 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/tui/app-agent-opts.ts` — 227 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/window-chain.ts` — 221 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/schedules-logic.ts` — 209 行 · indirect（仅被生产代码间接引用）
- `packages/providers/src/stream-idle.ts` — 195 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/peer/protocol.ts` — 191 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/output-styles.ts` — 189 行 · indirect（仅被生产代码间接引用）
- `packages/providers/src/json-arguments.ts` — 185 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/tui/app-permissions.ts` — 181 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/tui/app-persist.ts` — 178 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/pet/PetApp.tsx` — 175 行 · indirect（仅被生产代码间接引用）
- `packages/providers/src/quota-park.ts` — 170 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/mission-store.ts` — 166 行 · indirect（仅被生产代码间接引用）
- `packages/slack/src/main.ts` — 166 行 · **orphan（无任何引用）**
- `packages/cli/src/tui/app-props.ts` — 162 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/use-recap.ts` — 157 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/agents/registry-tools.ts` — 155 行 · **orphan（无任何引用）**
- `packages/providers/src/openai-messages.ts` — 146 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/memory/refinements.ts` — 132 行 · indirect（仅被生产代码间接引用）
- `packages/server/src/vault.ts` — 128 行 · indirect（仅被生产代码间接引用）
- `packages/server/src/lanes.ts` — 125 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/computer/settle.ts` — 118 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/tui/teams-panel.tsx` — 113 行 · indirect（仅被生产代码间接引用）
- `packages/core/src/todo-transition.ts` — 113 行 · indirect（仅被生产代码间接引用）
- `packages/server/src/probe.ts` — 107 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/computer/tool-helpers.ts` — 106 行 · indirect（仅被生产代码间接引用）
- `packages/providers/src/pricing.ts` — 99 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/one-shot-settle.ts` — 98 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/components/BranchPanel.tsx` — 98 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/schedules-sleep.ts` — 97 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/main.tsx` — 96 行 · **orphan（无任何引用）**
- `packages/web/src/use-jump-bottom.tsx` — 96 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/pet/pet-md.tsx` — 94 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/components/provider-detail-fields.ts` — 92 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/tui/ask-user.tsx` — 85 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/use-awaiting-sessions.ts` — 85 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/peer/tools.ts` — 79 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/tui/app-keys.ts` — 79 行 · indirect（仅被生产代码间接引用）
- `packages/providers/src/error-body.ts` — 79 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/file-change.ts` — 75 行 · indirect（仅被生产代码间接引用）
- `packages/providers/src/models.ts` — 66 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/components/SpoofReveal.tsx` — 61 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/use-finish-notify.ts` — 59 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/components/AgentRootCard.tsx` — 58 行 · indirect（仅被生产代码间接引用）
- `packages/providers/src/missing-reasoning-circuit.ts` — 55 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/peer/defs.ts` — 54 行 · indirect（仅被生产代码间接引用）
- `packages/server/src/placeholder.ts` — 48 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/use-recent-workspaces.ts` — 44 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/protocol-commands.ts` — 42 行 · **orphan（无任何引用）**
- `packages/providers/src/dispatcher.ts` — 36 行 · indirect（仅被生产代码间接引用）
- `packages/server/src/pet-turns.ts` — 31 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/commands/perms.ts` — 30 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/detach-op.ts` — 20 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/use-focus-return.ts` — 18 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/components/Tokens.tsx` — 15 行 · indirect（仅被生产代码间接引用）
- `packages/web/src/use-ui.ts` — 11 行 · indirect（仅被生产代码间接引用）

### 3.3 低优先级空白（43）

- `packages/evals/src/suites/det-46-m62-config-economy.ts` — 1071 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-52-cc-plugins.ts` — 954 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-53-m63-provider-desktop.ts` — 896 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-51-workspace-dual-root.ts` — 553 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-48-m61-scheduling.ts` — 528 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-55-persona.ts` — 501 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-56-provider-registry.ts` — 496 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-47-m60-slack.ts` — 448 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-50-m64-fleet.ts` — 414 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-49-m63-hooks2.ts` — 407 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/live.ts` — 386 行 · **orphan（无任何引用）**
- `packages/evals/src/suites/det-58-night-porting-2.ts` — 385 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-60-night-porting-3.ts` — 283 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-59-effort-language-tiering.ts` — 231 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-57-night-porting.ts` — 210 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-67-night-porting-10.ts` — 207 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-65-night-porting-8.ts` — 201 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-75-night-porting-18.ts` — 199 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-73-night-porting-16.ts` — 195 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-68-night-porting-11.ts` — 186 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-69-night-porting-12.ts` — 185 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-74-night-porting-17.ts` — 178 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-63-night-porting-6.ts` — 172 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-62-night-porting-5.ts` — 166 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-64-night-porting-7.ts` — 164 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/index.ts` — 156 行 · **orphan（无任何引用）**
- `packages/evals/src/suites/det-70-night-porting-13.ts` — 129 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-79-night-porting-22.ts` — 126 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-81-night-porting-24.ts` — 122 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-80-night-porting-23.ts` — 118 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-77-night-porting-20.ts` — 111 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-66-night-porting-9.ts` — 108 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-72-night-porting-15.ts` — 101 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/suites/det-76-night-porting-19.ts` — 79 行 · indirect（仅被生产代码间接引用）
- `packages/evals/src/gate-cli.ts` — 75 行 · **orphan（无任何引用）**
- `packages/evals/src/suites/det-71-night-porting-14.ts` — 73 行 · indirect（仅被生产代码间接引用）
- `apps/desktop/src/smoke.ts` — 72 行 · **orphan（无任何引用）**
- `packages/evals/src/suites/det-78-night-porting-21.ts` — 66 行 · indirect（仅被生产代码间接引用）
- `packages/slack/src/index.ts` — 66 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/extensions/index.ts` — 49 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/react-prod.ts` — 18 行 · indirect（仅被生产代码间接引用）
- `packages/cli/src/improve/index.ts` — 11 行 · **orphan（无任何引用）**
- `packages/cli/src/teams/index.ts` — 7 行 · indirect（仅被生产代码间接引用）

---

## 4. ROI Top-10 修复建议

**ROI = 风险 / 成本**。风险 1–5（耦合度 + 是否在关键路径；orphan 记 5）；成本 1–5（纯逻辑单测=1，需 IO/React/ink 集成=3–5）。

| # | 文件 | 优先级 | 覆盖 | LOC | 风险 | 成本 | ROI | 修复建议 |
|---|---|---|---:|---:|---:|---:|---:|---|
| 1 | `packages/core/src/agents/message-plane.ts` | HIGH | orphan | 132 | 5 | 1 | 5.0 | agent 消息面：无任何测试直接引用、也无生产代码可达 → 完全无安全网。纯逻辑，补一组 unit test 即可兜底。 |
| 2 | `packages/core/src/compaction-threshold.ts` | HIGH | indirect | 99 | 4 | 1 | 4.0 | 压缩阈值判定（context 生命线）。纯函数，mock 输入即可全覆盖，成本极低。 |
| 3 | `packages/core/src/tool-result-synthetics.ts` | HIGH | indirect | 22 | 4 | 1 | 4.0 | 工具结果合成，位于 tool 热路径。仅 22 行，单测成本几乎为 0。 |
| 4 | `packages/core/src/stream-preempt.ts` | HIGH | indirect | 58 | 4 | 1 | 4.0 | 流抢占（打断在途流），loop 关键路径。小文件纯逻辑。 |
| 5 | `packages/core/src/compaction-estimation.ts` | HIGH | indirect | 178 | 4 | 1 | 4.0 | token 估算数学，压缩决策的输入。纯函数，边界值单测即可。 |
| 6 | `packages/cli/src/hooks-config-parse.ts` | HIGH | indirect | 211 | 4 | 1 | 4.0 | hooks 配置解析（含 matcher）。解析器最容易藏边界 bug，纯逻辑单测 ROI 极高。 |
| 7 | `packages/providers/src/quota-park.ts` | MID | indirect | 170 | 4 | 1 | 4.0 | 配额 park 判定逻辑，provider 适配器关键分支，纯逻辑；目前只被 provider 源码间接引用，无专属测试。 |
| 8 | `packages/core/src/todo-transition.ts` | MID | indirect | 113 | 3 | 1 | 3.0 | todo 状态机（spec 归为核心 service）。纯状态转换，表驱动单测成本低。 |
| 9 | `packages/core/src/loop-synthetics.ts` | HIGH | indirect | 227 | 4 | 2 | 2.0 | loop 合成消息。逻辑较纯但面较大，中等成本。 |
| 10 | `packages/core/src/pending-actions.ts` | HIGH | indirect | 313 | 4 | 2 | 2.0 | 待决动作/审批队列，状态耦合高，需构造多步场景（成本中）。 |

**建议的落地顺序**：先做 1–6（全部为**纯逻辑 + 高耦合**，每组单测 ≤ 半天），把 core 压缩/loop/agent 与 cli hooks 解析的安全网补上；再做 7–10（稍大，但仍是单测量级）。

**次优候选（ROI 紧随其后）**：
- packages/core/src/window-chain.ts (221 行, context 窗口链, 纯逻辑)
- packages/core/src/compaction-tiers.ts (333 行, 压缩分级阶梯)
- packages/core/src/tools/context-remaining.ts (82) + tools/ctx-inspect.ts (56) (context 工具)
- packages/providers/src/json-arguments.ts (185, 参数解析/修复)
- packages/cli/src/permission-settings.ts (213) / permission-gates.ts (389)

**不建议优先投入**：`packages/evals/src/suites/*`（37 个 eval 定义文件）本质是"测试的定义/夹具"而非被测单元，补单测价值低；`orphan` 中的入口文件（`web/src/main.tsx`、`slack/src/main.ts`、`evals/src/index.ts`）多为装配入口，适合 e2e 而非单测。

---

## 5. 工具调用自检

| 工具 | 用途 |
|---|---|
| `shell`（find/ls/grep/for 循环） | 摸清目录结构、逐包统计源文件/测试文件数量、抽取 import 说明符分布以确定解析规则（`from "` 双引号、`../src/x.js`、`@wudao-org/core` 具名导入） |
| `read_file` | 读取 `tsconfig.base.json`、`package.json`、`core/src/index.ts` 头部，确认路径别名与 barrel 的具名导出风格 |
| `grep` | 校验同名 basename 的"假阴性"候选（`ask-user`/`quota-park`/`peer/*` 等），确认它们是无关文件而非扫描漏判 |
| `write_file`/`shell heredoc` | 在 `/tmp/covscan/` 编写扫描脚本（不污染仓库）：`scan.mjs`→`scan3.mjs` 计算覆盖图与间接可达，`verify.mjs` 假阴性校验，`roi.mjs`/`classify.mjs` 分级与 ROI |
| `node`（经 shell） | 运行上述脚本完成静态分析（634 源文件 × 1009 测试文件的全量 import 解析） |
| `note_write` | 外化阶段性结论（覆盖数字、orphan 列表），防上下文压缩丢失 |
| `todo_write` | 5 阶段任务看板（扫描源→测试→计算→分级→写报告） |

**为什么这样做**：全套分析用**确定性脚本**而非逐文件阅读完成——634+1009 个文件逐个展开会耗尽上下文，脚本一次跑完给出可复现、可核对的确切数字；再配合 `grep` 抽样校验关键结论（无假阴性、关键文件确已覆盖）。

---

<DONE>
