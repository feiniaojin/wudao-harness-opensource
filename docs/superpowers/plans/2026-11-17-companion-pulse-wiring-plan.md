# 活体系统 Plan 3：心跳内核 + 运行时接线（它开始活着）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans.

**Goal:** M-Pulse P1/P2 落地：companion 纯库（信号评估/beat 决策/脉搏预算）+ cli 运行时（单例 tick/事件摄取/注入车道/两态判定/让位）——潜意识层第一次在真实 harness 里跳动。

**Architecture:** companion 包新增纯模块（pulse/budget，零依赖红线不变）；cli 新增 `companion-runtime.ts`（持久化 store + tick + 注入），沿 cron 范式接入 steering 低优先 drain 的**最末位**；companion turn = 注入自启的 run，带只读工具面过滤与用户让位。宪法验收：core 零 import companion 棘轮 + 字节全等冒烟 + no-catch-up + 幂等记账。

**Tech Stack:** 同前；cli 侧遵循 `packages/cli/src/cron.ts` 的 runtime 范式（unref 定时、注入队列、CRON_TICK_MS=15s 先例）。

## Global Constraints

- 宪法（`2026-11-16-companion-boundary-design.md`）全部不变量逐字有效，尤其：任务态零激活（字节全等）、记录≠激活、用户优先让位、工作区单例 tick、no-catch-up、日预算持久化、出厂 off。
- companion 包零 npm/workspace 依赖不变；cli 可依赖 @wudao-org/companion（这是宪法允许的唯一方向）。
- 确定性红线在纯模块；cli runtime 允许真实时钟但一切决策可注入时钟测试。
- commit 风格 `feat(companion-runtime|cli): 中文摘要`。
- 集成点（已勘察）：`packages/cli/src/repl.ts:1408`（TUI steering drain：`cron ?? peer ?? monitor` 链）、`repl.ts:1780`（REPL drain）、`packages/cli/src/driver/agent-driver.ts:1353-1427`（driver 侧 drain 四车道）、`packages/cli/src/cron.ts`（runtime 范式模板）、`packages/cli/src/mission.ts:208`（createMissionController）、`packages/core/src/goal-state.ts:184/206`（replayGoalStates/goalRemainingTokens——core 纯面，companion 不 import core，由 cli 适配喂数）。

---

### Task 1: `companion/src/pulse.ts` — 信号评估 + beat 决策代数（纯）

**Files:** Create `packages/companion/src/pulse.ts`; Test `packages/companion/tests/pulse.test.ts`

**Interfaces (Produces):**
- `PULSE_PARAMS = { missionStallAfterMs: 3×86400_000, goalStallAfterMs: 2×86400_000 } as const`（defaulted，注释声明）
- `interface SignalInputs { nowMs: number; mission: { active: boolean; oldestTodoSinceMs: number | null }; goal: { active: boolean; budgetRemaining: boolean; lastSettlementMs: number | null } }`
- `evaluateSignals(i: SignalInputs): { missionStall: boolean; goalStall: boolean; anySignal: boolean }`（missionStall = active 且 oldestTodo 距今超阈；goalStall = active 且 budgetRemaining 且 lastSettlement 距今超阈）
- `type BeatMode = "off" | "signal" | "always"`；`type BeatReason = "off" | "quiet" | "budget" | "cap" | "cooldown" | "task-busy" | "no-signal" | "signal" | "always-mode"`
- `decideBeat(i: { signals: ReturnType<typeof evaluateSignals>; mode: BeatMode; quietHours: boolean; budgetRemainingPermil: number; beatsToday: number; msSinceLastBeat: number; runInFlight: boolean }): { beat: boolean; reason: BeatReason }`——判定顺序（fail-closed）：off→quiet→task-busy→budget(<1)→cap(≥12)→cooldown(<30min)→mode: always→beat("always-mode")；signal→anySignal?beat("signal"):no-signal
- 全部纯函数、表驱动测试（≥20 例覆盖每条 reason 与边界 11/12、29/30min、0/1 permil）；确定性重放。

- [ ] TDD 红→绿→Commit `feat(companion): 心跳决策代数——信号评估+九因 beat 判定（M-Pulse Plan3 T1）`

### Task 2: `companion/src/budget.ts` — 脉搏预算账本（纯）

**Files:** Create `packages/companion/src/budget.ts`; Test `packages/companion/tests/budget.test.ts`

**Interfaces:**
- `PULSE_BUDGET_PARAMS = { dailyCapPermil: 2000 } as const`
- `interface BudgetLedgerState { dayUtc: string; spentPermil: number }`
- `createBudgetLedger(dayUtc: string): BudgetLedgerState`
- `rollover(state, dayUtc): BudgetLedgerState`（同日原样；跨日新账——**no-catch-up：不按错过天数补记**）
- `canSpend(state, askPermil): boolean`（spent+ask ≤ cap；fail-closed）
- `settle(state, askPermil, actualPermil): BudgetLedgerState`（actual 可超 ask——诚实记账，只记 actual）
- 测试：日界 rollover、fail-closed 边界（1999+1 过/1999+2 拒）、settle 只记 actual、重放。

- [ ] TDD 红→绿→Commit `feat(companion): 脉搏预算账本——日顶 fail-closed+诚实结算（M-Pulse Plan3 T2）`

### Task 3: cli 侧 companion store（.wudao/companion/，sourceId 幂等）

**Files:** Create `packages/cli/src/companion-store.ts`; Test `packages/cli/tests/companion-store.test.ts`（夹具只写 tmpdir——never-delete 红线）

**Interfaces:**
- `createCompanionStore(rootDir)` → `{ events, thoughts, budget }` 三面：
  - `events.append({ sourceId, kind, payload, atMs })`（**sourceId 重复 → no-op 返回 false**；JSONL append-only：`.wudao/companion/events.jsonl`）
  - `events.list(kinds?)`
  - `thoughts.append({ id, topic, text, createdAtMs, adoptedCount: 0, ignoredCount: 0, vindicated: false })` / `thoughts.list()`（pulse-thoughts.jsonl）
  - `budget.read()/write(state)`（budget.json，写=临时文件+rename 原子替换）
- 测试：幂等（同 sourceId 二次 append 拒）、JSONL 行完整、原子写（读回等）、目录自动创建、**绝不触碰 .wudao/companion/ 之外的任何路径**（路径拼接测试钉死）。

- [ ] TDD 红→绿→Commit `feat(cli): companion store——事件/念头/预算持久化+sourceId 幂等（M-Companion Plan3 T3）`

### Task 4: CompanionRuntime tick + 工作区单例选主 + no-catch-up

**Files:** Create `packages/cli/src/companion-runtime.ts`; Test `packages/cli/tests/companion-runtime.test.ts`

**Interfaces:**
- `createCompanionRuntime(opts: { rootDir; now?: () => number; tickMs?: number })` → `{ tick(): CompanionTickResult; takeInjection(): string | undefined; isOwner(): boolean; setMode(m: BeatMode): void; getMode(): BeatMode; stop(): void }`
  - 选主：`.wudao/companion/owner.json` `{ ownerId, lastSeenAtMs }`；每次 tick touch lastSeenAt（写穿）；stale 判定 = lastSeen 距今 > 90s → 接管（新 ownerId 随机一次生成后稳定）；非 owner 且未 stale → 零动作（返回 `{ acted: false, reason: "not-owner" }`）。 ownerId 生成允许随机（runtime 层，非纯模块——测试注入时钟/固定 id）。
  - `tick()` 流程：now（注入时钟）→ 选主判定 → 读 budget（rollover 到今日 UTC 日）→ 评估信号（T5 的 provider 注入，v4 任务先接 stub）→ `decideBeat` → beat 则组 beam+directive（v1 source="pressure"（decoder 量化在 T6 接）/ "wander" 1/8 概率——种子化按日+beat 序号）→ 入注入队列（**队列深度 1：已有 pending 则丢弃本次，不堆积=no-catch-up 语义的注入侧**）→ 预算 ask 预扣（canSpend 拒则不入队）。
  - `takeInjection()`：取出并清空队列（drain 语义对齐 cron）。
- 测试：选主接管/让位（构造 stale owner 文件）、注入队列深度 1、预算拒→不入队、mode off→零 beat、时钟全注入、tick 幂等重放（同 now 序列同结果）。

- [ ] TDD 红→绿→Commit `feat(cli): companion runtime——单例选主+beat tick+深度 1 注入队列（M-Pulse/M-Companion Plan3 T4）`

### Task 5: 信号适配器（mission-stall / goal-stall 喂数）

**Files:** Create `packages/cli/src/companion-signals.ts`; Test `packages/cli/tests/companion-signals.test.ts`

**Interfaces:**
- `readSignalInputs(deps: { missionFace: { listMissions(): { status: string; oldestTodoSinceMs: number | null }[] }; goalFace: { replay(): { status: string; budgetRemainingPermil: number | null; lastSettlementMs: number | null } | null }; nowMs: number }): SignalInputs`
  - missionFace/goalFace 是**注入的窄接口**（structural）：实现侧由调用方从 `createMissionController`（cli/src/mission.ts）与 session 条目 `replayGoalStates`（core）+ `goalRemainingTokens` 适配——适配代码在 runtime 接线处（T6），本任务只做纯投影+测试（mock faces）。
  - 映射：mission.active = 存在 status 为活跃的 mission；oldestTodoSinceMs 直取；goal.active = replay 非 null 且 status ∈ live；budgetRemaining = remaining>0。
- 测试：三态 mission（无/活跃带停滞 todo/活跃无停滞）、goal（无/live 有预算/live 无预算）、时钟注入。

- [ ] TDD 红→绿→Commit `feat(cli): companion 信号适配——mission/goal 停滞投影（M-Pulse Plan3 T5）`

### Task 6: 注入车道接线 + companion turn 工具面过滤（最重的集成任务）

**Files:** Modify `packages/cli/src/repl.ts`（drain 链最末位 + runtime 装配）; Modify `packages/cli/src/driver/agent-driver.ts`（companion drain + turn 标记）; Modify 工具组装处（实现者勘察：`packages/cli/src/tools.ts` 的 createTools 组装面）; Test `packages/cli/tests/companion-lane.test.ts`

**要求：**
- drain 链扩展：`cron ?? peer ?? monitor ?? **companion**`（两处 repl.ts:1408/1780 + agent-driver.ts 对应位——保持 companion 最末位=最低优先）。
- **companion turn 标记**：drain 到 companion 注入时给 run 打 `companionTurn: true`（沿 driver 选项传递——勘察 agent-driver 的 run options 面后落位）。
- **工具面过滤**：companion turn 的工具数组过滤为只读族 + schedule_wakeup（白名单名称以 `packages/cli/src/tools.ts` 实名为准：grep/read/glob 类 + memory_search（如已装配） + mission/goal 只读面 + schedule_wakeup；**不含** write/edit/shell 族——白名单外的全不装载，fail-closed）。过滤在 run 装配处实施，不改工具定义本身。
- runtime 装配：repl 装配处创建 CompanionRuntime（store+signals 适配+decoder 电路状态存 `.wudao/companion/`——电路状态持久化 v1：每次 tick 后把 MB/dFB/flip 状态序列化进 `circuits.json`，启动时载入），tick 定时器 unref（沿 cron 范式），出厂 mode="off"。
- dFB/MB 喂入：tick 时用活动证据（v1：最近 run 收口时间与用户轮时间——从 store events 读）推进电路；decoder 量化 → beam salience 基数（pressure→source="pressure"）。
- 测试：drain 链序（mock 四车道断言 companion 最末）、companion turn 工具面白名单快照（组装后数组不含写族）、off 模式下 drain 恒 undefined（**字节全等的结构面**）、注入文本=directive 格式。

- [ ] TDD 红→绿→Commit `feat(cli): companion 注入车道——最末位 drain+companion turn 只读工具面+电路状态持久化（M-Pulse/M-Companion Plan3 T6）`

### Task 7: 让位 + 两态判定

**Files:** Modify `packages/cli/src/companion-runtime.ts` + repl 提交路径（勘察用户输入提交 seam）; Test 扩展 `companion-runtime.test.ts`

**要求：**
- 两态：runtime tick 先查"工作区 run 在途"（勘察 driver/busy 面——repl 已有 idle 判定供 cron 自启，复用同源）→ `runInFlight=true` → decideBeat 的 task-busy 拒；任务期事件照常记账（store.append——记录≠激活）。
- 让位：companion turn 的 run 在途时用户输入提交 → **abort 该 run**（勘察 repl 的提交/abort seam——Esc/中断路径既有；companion turn 标记下走同机制），abort 后不记心情惩罚（无 affect 事件——Plan 4 才有 affect），注入队列清空。
- 测试：runInFlight→task-busy reason；用户提交触发 abort（mock run 句柄断言 abort 被调）；让位后队列空。

- [ ] TDD 红→绿→Commit `feat(cli): companion 让位——用户输入中断陪伴轮+两态判定（M-Companion Plan3 T7）`

### Task 8: 宪法验收测试（棘轮 + 字节全等冒烟）

**Files:** Create `packages/core/tests/no-companion-import.test.ts`; Create `packages/evals/src/suites/companion-byte-equality.ts`（或 cli 集成测试——实现者按既有 scripted-model 冒烟模式勘察落位，二选一，优先已有模式）

**要求：**
- **core 棘轮**：扫描 `packages/core/src` 全部 import → 断言无 `@wudao-org/companion` 与无 `packages/companion` 相对引用（CI 钉）。
- **字节全等冒烟**：用既有确定性 model 冒烟（M1 验收的 scripted model 模式——勘察 cli/evals 既有冒烟测试），同一任务跑两次：companion mode off vs on（signal 模式且预置一条 pending 注入被 drain 前的任务轮）——断言任务轮的请求 payload（system+tools+messages 序列化字节）两次全等。若既有模式不可复用，降级为：drain 单测证明 off 时零注入 + 注入只在轮间发生（结构面），并在 ledger 记录降级理由。
- 全仓 `pnpm --filter @wudao-org/companion test` + cli 包测试绿 + root `pnpm run check`（tsc 全仓）绿。

- [ ] 红→绿→Commit `feat(companion): 宪法验收——core 零 import 棘轮+任务轮字节全等冒烟（M-Companion Plan3 T8）`

### Task 9: demo 扩展 + 收口

**Files:** Modify `packages/companion/examples/demo.mjs`; 全量绿确认

**要求：** demo 追加第 [5] 段：beam→gain→directive 全链（用第 [4] 段的三种量实时组装 beam 并打印 directive 全文）——试用面直达放大器。全量测试（companion+cli 相关）绿 + `pnpm build` 绿。
- [ ] Commit `feat(companion): demo 扩展——放大器全链试用段（M-Amplify Plan3 T9）`

---

## Plan 3 完成定义

- 全部新测试绿；root check 绿；core 棘轮绿；字节全等冒烟绿（或降级并记账）。
- 试用路径：`cd packages/companion && pnpm demo`（含放大器段）；把 `.wudao/companion/budget.json` 的 cap 调小可在真实 cli 会话观察到 mode=signal 下的心跳注入（出厂 off，需手动 setMode）。
