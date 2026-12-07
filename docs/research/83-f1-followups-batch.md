# 83 — B-track F1 follow-ups batch: monitor group kill + 4 pins/guards

> Ticket: F1-follow-ups 五项（monitor 进程组击杀 v2、onPromptSubmit×monitor 载荷 pin、
> REPL 程序化提交 busy-guard、REPL/session-engine wiring pin、authz-evidence 行号）。
> Worktree branches from main @ `e4d1cea`。每项独立 commit（5 + 本报告）。

## Status

**DONE_WITH_CONCERNS** — 5/5 落地；1/3 走真 RED→绿；2/4 带突变红证；4 的前提偏差已按实际代码改向（见 Concerns）。

## Per-item

| # | 变更 | 证据 |
| --- | --- | --- |
| 1 | `packages/cli/src/monitor.ts`：v2 进程组击杀。默认 spawn 加 `detached`（POSIX；win32 无进程组，detached 在那里只会弹新 console，故 `process.platform !== "win32"`——对派单"detached: true"的有记录偏离）；`MonitorChild` 加 `pid?`，`MonitorSpawnFn` opts 加 `detached`，新增 `MonitorKillFn` 测试缝（默认 `process.kill`）；`killChild` 先 `killProcess(-pid, signal)` 组杀，win32 / 无 pid / 组杀抛出（ESRCH/EPERM）回退直接 `child.kill`，SIGTERM→grace→SIGKILL 升级计时器原样保留；模块头注的 v2 遗留段改写为已落地。 | **RED→GREEN**：新测 5 个中 2 个对旧代码红（detached 捕获、负 pid 组杀）；fallback/win32/无 pid 三测属新实现的降级钉（与旧直接杀路径重合，构造上无法对旧代码红）。win32 守卫用 `Object.defineProperty(process,"platform")` 临时改写（scoped+finally 还原；仓库无先例，风险已知——仅本测内生效）。monitor.test.ts **28/28**（20 旧 + 5 新 + 3 项 2）。 |
| 2 | `packages/cli/tests/monitor.test.ts` 新 describe：pending monitor 载荷 × 用户提交同窗口，钉 **当前设计**（未改行为）：① 无 gate——用户 prompt 不丢、monitor 载荷落在其后同一首 ModelInput（append-only）；② 同一 `onPromptSubmit` gate 按序看两段文本（run-start gate 先、drain 后——M63-A same-gate 规则）；③ gate 仅 block monitor 载荷 → 载荷被丢弃（`steered` 事件带 blockedReason），用户 prompt 原样存活。 | **突变红证**（core loop.ts scratch 改 + 重建 dist + 还原）：drain 处跳过 gate → 2 测红；载荷 unshift 到 prompt 前 → 2 测红。首次 splice(1,0) 突变是 no-op（长度 1 数组上等价 append），已换成 unshift 重证。 |
| 3 | `packages/cli/src/repl.ts`：新导出 `createProgrammaticSubmitGate`（busy → FIFO park + 一行 park 通知；settle 排水一次一个；镜像 M61 driver submitCore 的 busy-park 语义，busy 事实同 cronPoll 的 `activeGen !== null`）。两个 fire-and-forget 缝改走 gate：cronPoll monitor 唤醒（原 `void runTurn(injection,false)`）与 /loop 控制器 submit（原 `void runTurn(prompt,false)`）；runTurn 尾部 `settleDrain()`。交互式用户提交保持原路径（主循环 await runTurn，未动）。 | **RED→GREEN**：4 新测全对旧代码红（gate 不存在 + 两缝仍是直呼形态）。repl.test.ts **36/36**（32 旧 + 4 新：3 单元 + 1 源码钉——后者沿用 plan-approval-wrapper-uuid 的 src 断言先例）。 |
| 4 | 前提偏差：**REPL 不经 session-engine**（repl.ts 直驱 loop，resumeHistory 由 index.ts 递入；engine 消费方是 `wudao ui`/Slack）。按派单意图（construction/init/resume）改钉 **engine 侧** 未钉缝：新 `packages/cli/tests/session-engine-wiring.test.ts`——① resumeHistory 种入 driver（首个 ModelInput 逐字携带恢复链+新 prompt）；② SessionStart 恰一次、派生 source="resume"；③ onRunComplete 只把**新**消息落入 `<ws>/.wudao/sessions/<id>.jsonl`（identity-based 不重追加恢复链）。 | **突变红证**（session-engine.ts scratch 改 + 还原）：driver 构建去掉 `initialMessages` → 红（source 变 "startup"、链缺失）；`toPersist = messages` 全量落盘 → 红（4 行 vs 2 行）。1/1 绿。 |
| 5 | `packages/core/src/authz-evidence.ts:81`：注释引用 `cli plan.ts:63` → `plan.ts:64`（grep 实证 `<plan-approved>` 字面量在本树 plan.ts:64；同行 `index.ts:1621` 复核仍准确，未动）。 | comment-only；core tsc 0 errors。 |

## 验证命令（实录）

- `pnpm install` → OK；`pnpm --filter @wudao-org/core --filter @wudao-org/providers --filter @wudao-org/server build` → OK（cli 测试跑 core **dist**，突变需重建——已按此执行）。
- 新 worktree 无 `packages/cli/dist` → 首轮全量 12 失败全部是 dist 依赖的 spawn 型测试（teams-m64c 等；doc 80 已记该前置"dist must be built first"）。`pnpm --filter wudao-harness build` 后重跑（下方 ×2 即验收跑）。
- `cd packages/cli && npx tsc --noEmit` → 0 errors；`cd packages/core && npx tsc --noEmit` → 0 errors。
- 全量 cli（包名 `wudao-harness`，派单写的 `@wudao/cli` 不存在）：vitest run **×2 连续全绿**——两次完全一致：157 files passed | 1 skipped；**2541 passed | 6 skipped | 0 failed**（新增 13 测：项 1×5、项 2×3、项 3×4、项 4×1）。
- `cd packages/core && npx vitest run tests/compaction.test.ts` → 40/40 未触及、保持绿（ω-3b 并行批负责）。

## Concerns / 偏差（zero-trust 备案）

1. **CLI 包过滤器名**：验收命令 `--filter @wudao/cli` 无此包（实为 `wudao-harness`）；已用等价命令跑。
2. **Item 4 前提**：代码中不存在 REPL↔session-engine 接线（见上）；按意图钉 engine 侧。若原意是钉 index.ts→runRepl 的 resume 递入，该缝在 main() 内、无进程内测试缝（approval-trace-e2e 的 spawn+env-gate 模式是唯一路，超出本批确定性约束）。
3. **Item 3 残余（未修，备案）**：交互式提交仍可与在飞的程序化 turn 并发（派单明示交互路径保持现状）——monitor 唤醒 runTurn 在飞时用户敲一行即并发两个 runTurn；另 cronPoll 的 `activeGen` 检查与主循环"question 已解析、runTurn 未启动"之间存在 expandMentions await 窗口（程序化提交可在此窗启动并随后与用户 turn 并发）。两者同属一类，建议后续单列。
4. **Item 2 顺带观察（未修）**：drain 的 `steered` 事件在 block 路径 yield 后 `continue` 继续排空——多个 monitor 载荷被同一 gate 连续 block 时逐个丢弃且各得一事件，行为合理，仅备案。
5. 本任务文本未含对派单方之外的指令注入；repo 内未发现 instruction-shaped 内容针对本 agent。
