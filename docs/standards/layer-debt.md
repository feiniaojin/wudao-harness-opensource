# 分层债务基线（layer debt）

> 生成于内核架构弧 P1（plan T1.1/T1.2，2026-12-05）。分层规则本身在
> `.dependency-cruiser.cjs`（六条，对应 spec `2026-12-04-kernel-architecture.md`
> §2）；本文件是**存量债务的入册清单**，与 `.dependency-cruiser-known-violations.json`
> 一一对应——基线文件是唯一真相，本文件的数字从它生成。
>
> 棘轮语义（与 `scripts/lint-baseline.json` 同族）：常规跑 `pnpm lint:layers`
> 豁免基线内违规、**只报新增**；基线只许降不许升。

## §1 门与再生成

| 操作 | 命令 |
|---|---|
| 常规门（CI/本地） | `pnpm lint:layers` |
| 清偿后收口（只删已修复项，永不新增） | `./node_modules/.bin/depcruise packages apps/desktop/scripts scripts --config .dependency-cruiser.cjs --baseline --baseline-mode shrink-only` |
| 重新定基（**只许在债务真正清偿或规则变更时**，会吸收新增违规） | `./node_modules/.bin/depcruise packages apps/desktop/scripts scripts --config .dependency-cruiser.cjs --baseline` |

口径注：规则计入 `import type` 边（`tsPreCompilationDeps`——type-only 越层同样是
编译期耦合）；`packages/*/dist` 是 gitignore 的构建产物，不作为违规起点（门不随
构建状态漂移）；扫描范围 = `packages` + `apps/desktop/scripts` + `scripts`，
仓外 `../wudao-brain` 永不在扫描路径。

## §2 规则清单与存量计数（基线 157 条，全部为 no-circular）

| # | 规则 | 语义 | 存量违规 | 涉及文件 |
|---|---|---|---|---|
| 1 | `no-circular` | 任何循环依赖（全范围） | **157** | **57** |
| 2 | `core-no-workspace-deps` | `packages/core` 不得 import 任何其它 `@wudao-org/*` / `wudao-harness` | 0 | 0 |
| 3 | `adapters-no-engine-or-entries` | `packages/providers`、`packages/browser` 不得 import engine/cli/server/slack | 0 | 0 |
| 4 | `engine-no-adapters` | `packages/engine` 不得 import providers/browser（**前瞻**，P4 前空转在册） | 0 | 0 |
| 5 | `entries-no-core-internals` | cli/server/slack 不得深导 `@wudao-org/core/<内部路径>`；包根与 exports 公共子路径（`./trace`）合法（P2 建 ports/ 后收紧） | 0 | 0 |
| 6 | `web-only-engine-surface` | `packages/web` 只可碰 `@wudao-org/engine`（**前瞻**，engine 落地后收窄到 viewmodel/协议类型出口） | 0 | 0 |

规则 2/5 的零违规与既有宪法钉一致（`packages/core/tests/no-companion-import.test.ts`
4/4 绿）；规则 3/4/6 已做点火验证（临时探针越层 import 各红一次后删除）。

## §3 no-circular 债务分解（157 条 / 57 文件）

| 包 | 违规 | 文件 | 主要环簇 | 清偿路径 |
|---|---|---|---|---|
| `packages/cli` | 144 | 44 | ① driver/UI 大环：`ui.ts ↔ driver/settings-ops.ts ↔ driver/provider-registry-ops.ts → driver/lane-manager.ts → driver/session-engine.ts → driver/agent-driver.ts → commands/*`（连同 `run.ts`/`tools.ts`/`schedules.ts`/`session-list.ts` 的 8–12 模块长环）；② memory 簇：`longterm-memory.ts ↔ memory/index.ts ↔ memory/migrate.ts ↔ memory/{dream,commands,auto-refine}.ts`；③ 零散：`permission.ts ↔ commands/permissions.ts`、`provider-registry.ts ↔ commands/cost.ts`、`agents/task-tool-support`、`workflow/scorers` 等 | **P3 拆解 + P4 迁包自然消失**：①随 driver 拆五块（§2.5 迁移表）把 ui/settings 依赖倒置；②随 memory 编排上收 engine；③零散双模块环可专项小清（改 re-export 方向即可） |
| `packages/core` | 6 | 6 | `defer.ts ↔ defer-catalog.ts`；`tools/critic-review.ts ↔ index.ts`（barrel 回环）；`loop.ts`、`session/store.ts`、`attachments.ts`、`agents/roster.ts` 的 type-only 环 | **专项清**：core 是领域层，P2 建 ports/ 不动它。barrel 环改为直接 re-export 源模块；type-only 环把共享类型下沉独立类型模块。规模小（6 条），不阻塞任何阶段 |
| `packages/web` | 5 | 5 | `components/ProviderTab ↔ ProviderDetail`；`components/PermissionModal`、`components/app-consts`、`pet/PetSprite`、`protocol-core` 各自的环 | **P5 自然消失为主**：viewmodel 迁 engine、web 薄壳化时这些环的成因（View 层互相引用状态类型）随数据流单向化消除；个别可专项小清 |
| `packages/providers` | 1 | 1 | `src/config.ts` | 专项小清（P4 adapters 改造时顺手） |
| `packages/browser` | 1 | 1 | `src/runtime.ts` | 专项小清（P4 adapters 改造时顺手） |

> 备注：P3/P4「自然消失」指环簇成因随架构迁移消除，届时跑 §1 的 shrink-only
> 收口，基线应单调下降。**若迁移后环仍在，就是迁移没做干净——不许用重新定基
> 掩盖。**

## §4 变更纪律

1. 新代码不得新增任何基线外违规（`pnpm lint:layers` 红 = 拒绝合入）。
2. 修复存量后跑 shrink-only 收口并提交基线 diff（数字下降可审）。
3. 重新定基（full 模式）需要理由：规则语义变更或计划内的大迁移落定，提交信息
   写明为什么存量口径变了。
4. 本文件数字与基线不一致时，以基线文件为准并再生成本文件。
