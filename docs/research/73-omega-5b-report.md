# 73 — ω-5b 实施报告：auto task-focus · after-tool durationMs · R9 hook-writing 批次串行

基线 `59e4e0e`（ω-2b 已合并 —— compaction/loop seam 空闲）。设计文档：`docs/research/67-omega-5-design.md`
（§2 I22 / §2 I21 / §2 R9，§4 顺序 22 → 21 → R9，§6 Q3/Q4 裁量）。继承 seam 状态按 `65-omega-2b-report.md`
§偏差（tier-0 两行形态、emergency tier、clip→compact→hard-error ladder）核对，无冲突。

## 0. 提交清单

| commit | 内容 |
| --- | --- |
| `6d75bab` | I22：`autoTaskFocus` + `SUMMARY_TASK_LEAD` 派生任务行（tier2/dual/static 三路）+ 金样重录（core 3 文件 + det-37/det-44 + snap-03 live 重录） |
| `010f644` | I21：`tool_call_finished.durationMs` + `PostToolBatchCall.durationMs` + driver 历史回执字段（allSafe 扇出改为每调用管道各自计时） |
| `bd64cb5` | R9：`AgentHooks.toolHooksConcurrencySafe` + allSafe 谓词的 hook 事实合取（fail-closed） |
| `95bd2cc` | I21 测试加固：延迟 fixture 声明 `isConcurrencySafe`（突变自查发现的覆盖洞） |
| （本提交） | 本报告 |

## 1. 设计对齐表

### I22 — auto task-focus（design §2 I22，Q4 默认开）

| 设计条目 | 实现 | 位置 |
| --- | --- | --- |
| `SUMMARY_TASK_LEAD` 常量 | ✅ `"Task:"` | `packages/core/src/compaction.ts` |
| `autoTaskFocus(span)`：LAST board 的 in_progress（first-pending 回退）→ 首 user 消息 cap 200 → 两者皆无 = undefined | ✅ 逐字（board 用 `parseTodoBoard` 从 span 尾部找；all-done board 落穿到首 user 回退） | 同上 |
| (a) 三路 tier-2 在 `options.focus` 缺席时把派生 focus 织入现有 rider；`summaryInstruction` 不动 | ✅ `effectiveFocus`（显式非空胜）单缝供给 tier2Compact / dualTier2Compact / staticTier2Compact | 同上 |
| (b) 组合消息在 summarized body 之上前插一行确定性 `Task: <focus>`（LLM + static 两路） | ✅（位置偏差见 §2-1：行在 SUMMARY_MARKER 之后、body 之前，非字面"消息以 Task: 开头"） | 同上 |
| 显式 focus（manual /compact）胜过派生 | ✅ rider + Task 行都带显式文本，派生文本缺席（测试钉死） | 同上 |
| 无 LoopOptions 变更、loop 调用点不动 | ✅ 派生完全 confined 在 compaction.ts；`args.ts` 未触碰（Q4 无 ablation flag 需求，见 §2-7） | — |
| Q4：默认开、金样重录一次为接受成本 | ✅ core 3 处金样 + det-37/det-44 适配 + snap-03 重录 | 见 §3 |
| 验收 1–6 | ✅ `tests/omega5b-task-focus.test.ts` 15 例逐条对应（含 escape-hatch 逐字节 golden、board 复原形状、loop 级阈值触发） | 同上 |

### I21 — after-tool durationMs（design §2 I21，Q3 不加宽 onPostToolUse）

| 设计条目 | 实现 | 位置 |
| --- | --- | --- |
| `tool_call_finished` 增 `durationMs?`（omit-never-null） | ✅ | `packages/core/src/loop.ts`（事件联合） |
| `PostToolBatchCall` 增 `readonly durationMs?` | ✅ 镜像每调值 | 同上（接口） |
| 测量定义：该调 `gateCall` 起 → 结果 settle（gate+execution），`performance.now()` | ✅ 两路均如此 | 同上 |
| allSafe 扇出下每调各自时钟（非批墙钟） | ✅ 扇出重构为 per-call pipelined promise（`runGatedCall`），消息/事件顺序与 abort-race 语义不变 | 同上 |
| 截断守卫路径省略；turnBatch 拒绝/被挡调缺席（"actually executed"） | ✅（事件侧 denied 调仍带 gate 跨度时长，见 §2-5） | 同上 |
| driver 回执 `kind:"tool"` 增 `durationMs`（board 路径省略——钉死为省略） | ✅ `agent-driver.ts:98` + 完成事件消费点 threading | `packages/cli/src/driver/agent-driver.ts` |
| onPostToolUse 签名不加宽（Q3） | ✅ 未动 | — |
| 验收 1–6 | ✅ `tests/omega5b-tool-duration.test.ts` 7 例 + driver 1 例（`packages/cli/tests/omega5b-tool-duration.test.ts`） | — |

### R9 — hook 可能写时串行工具批次（design §2 R9 / §4，Reasonix `56f72ef80`）

| 设计条目 | 实现 | 位置 |
| --- | --- | --- |
| `AgentHooks.toolHooksConcurrencySafe?: boolean`（默认缺席 = fail-closed） | ✅ 逐字（含注释：CLI bridge v1 不 assert） | `packages/core/src/loop.ts` |
| 谓词：`onPreToolUse/onTaskCreated/onTaskCompleted` 任一配置且未 assert → 串行 | ✅ 三个同步属性读、每 turn 一次（cheap + 确定性） | 同上 |
| 无 hook（或已 assert）保持今日扇出；`canUseTool` 不入谓词（M45 pin） | ✅ 测试钉死两向 | `tests/omega5b-serialize-hook-batches.test.ts` |
| 序列化批次事件交错（started/finished 每调交错）——两种形状前端已处理 | ✅ 未做额外处理（非目标）；输出等价测试钉死消息与 finished 顺序不变 | 同上 |
| 验收 1–5 | ✅ 6 例，判定全部 order-based（deferred checkpoint，零计时依赖） | 同上 |

## 2. 偏差披露

1. **Task 行位置（对验收 2 字面文的偏离）**：设计验收 2 写 "summary message starts with `Task: <derived>\n[compacted summary] …`"；实现为 `[compacted summary] Task: <derived>\n<body>`（marker 在前）。原因：`SUMMARY_MARKER` 是摘要消息的身份前缀，被 `compactableSpan` 链头检测、`applySummaryMarkers`、`occupancyBreakdown.summaries`、`emergencyPinned`、loop 的 `firstKept`/链逻辑、以及 `packages/cli/src/persist.ts` 的过滤器（不在本批写权限内）以 `startsWith` 消费；Task 行置于最前会把每条摘要降级为"非摘要"，爆炸半径远超设计意图（设计自身机制句是 "PREPENDS … above the summarized body"，已满足）。金样按新形状重录。
2. **空字符串 focus**：`options.focus === ""` 视为缺席 → 参与派生（改前 "" 本就不产生 rider）。设计的唯一逃生口是"span 无可派生 focus → 逐字节旧输出"，已钉死；"" 作为显式抑制未在设计中出现，不发明。
3. **dual 路也加 Task 行**：设计 (b) 只点名 tier2Compact/staticTier2Compact 行号，但 (a) 点名 dualTier2Compact；实现让三路一致（Task 行位置同、focus 从 `[...history, ...turnPrefix]` 派生）。
4. **首 user 回退的 cap 语义**：用 `capToLineBoundary(text, 200)`（house cap，不切行中）；设计只说 "capped at 200 chars"。确定性等价，测试钉死字节。
5. **denied 调的事件时长**：测量定义（gate+execution）自然覆盖拒绝路径——被拒调的 finished **事件**带 gate 跨度时长；turnBatch 仍按 "actually executed" 排除拒绝调。设计的省略清单只点名截断路径与 turnBatch，此解读已钉死并在此备案。
6. **in_progress 的 "content"**：board 行文本即显示文本（in_progress 行渲染 activeForm 替代 content）——`autoTaskFocus` 返回行文本；有 activeForm 时返回的是 activeForm（更当前的"正在做什么"）。多 in_progress 行（工具层不允许，防御性）用 `"; "` 连接。
7. **无 ablation flag**：设计 Q4 裁量是默认开（备选是 LoopOptions opt-in，被否决），未要求 flag；`args.ts` 未触碰。
8. **agent-driver.ts 归属**：设计 §3 的 ω-5b 文件清单含 `agent-driver.ts:98,1921-1927`；控制简报的 do-not-touch 清单未列它（I21 是唯一需要它的项）。按设计实现并在此备案（2 处 additive 小改）。
9. **det evals 适配（ω-2b 先例）**：det-37 —— 第二摘要全文入 evidence（Task 行把模型文本推出 80 字符显示切片）+ "pre-boundary 不存活" 扫描豁免冻结的第一摘要（其 Task 行**合法**逐字携带旧任务——这正是特性）+ 新增第一/第二摘要 Task 行正向 pin；det-44 —— bare /compact 的新契约是 standing rider + **派生** `Focus on: first prompt`（原断言"无 Focus 行"按 Q4 翻转）。
10. **snap-03 live 重录**：`WUDAO_SNAPSHOT=record`（dev key，走 env walk-up）单场景重录 + keyless 自重放绿（新 fixture 带派生 `Focus on:` rider 与 `Task:` 行）。"无 live model" 约束针对**验收测试**（全部确定性、零网络）；重录是简报明文接受的一次性 fixture 刷新成本（"golden re-record once is the accepted cost"）。
11. **CLI 已知负载 flake**：全量 CLI 套件一次出现 `agent-root-switch` busy-queue 失败（ω-2b 偏差 #11 已记录的基线 flake），单跑 10/10 绿；其余 2435 绿 / 3 skip（既有）。
12. **提交拆分修正**：I21 首次提交误扫入 R9 的 loop.ts hunks；已 soft-reset 后按项重拆（`010f644` 纯 I21，`bd64cb5` 纯 R9），最终树与验证均基于拆分后状态。

## 3. 测试证据

| 套件 | 基线 | 本次 | 新增文件 |
| --- | --- | --- | --- |
| `@wudao-org/core` vitest | 912 | **941 全绿**（68→70 文件；×3 次全量复跑零失败） | `tests/omega5b-{task-focus,tool-duration,serialize-hook-batches}.test.ts`（15+7+6） |
| 新测试单独 ×3 | — | **28/28 ×3 零失败** | — |
| evals `node dist/index.js`（det） | 57/57 | **57/57**（det-12 M24 缓存门通过——无缓存回归） | det-37/det-44 适配见偏差 #9 |
| evals vitest | 109 | **109**（含 3 快照；snap-03 重录后 keyless replay 绿） | — |
| wudao-harness（cli）vitest | 2436+3skip | **2435 绿 + 3 skip**（+1 driver 测试；1 次已知负载 flake 单跑绿，偏差 #11） | `tests/omega5b-tool-duration.test.ts` |
| `npx tsc --noEmit`（core） | exit 0 | **exit 0** | — |
| `pnpm -r build` | exit 0 | **exit 0**（环境附注：worktree 需先清 stale `dist/.tsbuildinfo` 再全量重建——ω-2b 报告 §4 附注同现象） | — |

金样重录（Q4 接受成本）：`compaction.test.ts`（span 摘要 toContain）、`m47-quick-wins.test.ts`（M47 §4 逐字节 golden + Task 行）、`m58-compact-focus.test.ts`（裸指令 = 派生 rider；新增无可派生 focus 的逐字节 status-quo pin）、`evals/snapshots/snap-03-compaction/*`（live 重录）。

## 4. 突变自查清单（改坏 → 红 → 还原 → 绿；全部已还原，`git status` 干净）

| # | 突变 | 结果 |
| --- | --- | --- |
| 1 | `autoTaskFocus` 恒 `undefined` | ✅ 红：task-focus 11/15 失败（派生 rider + Task 行全链）→ 还原绿 15/15 |
| 2 | 顺序路径 `durationMs := 0` | ✅ 红：3 例失败（顺序、当时误走顺序路的"allSafe"用例、denied gate 跨度）→ 还原绿 |
| 2b | 扇出路径 `durationMs := 0` | ⚠️ 首次**仍绿**——暴露 fixture 缺 `isConcurrencySafe`（"allSafe"用例实际在测顺序路径，覆盖洞）；fixture 加固（`95bd2cc`）后 → 红 1 例 → 还原绿 7/7 |
| 3 | R9 谓词去掉 hook 合取（回到旧 allSafe） | ✅ 红：2 例失败（onPreToolUse 串行 + onTaskCreated-only 串行）→ 还原绿 6/6 |

## 5. 缓存代价声明（M24 复核）

- **I22**（本批唯一产品字节变化，与设计声明一致）：(a) 指令 rider 是摘要调用 warm-replay 的**尾字节**（重放前缀逐字节不变，`summarizeSpan` 构造保证）；rider 位置本就逐次可变（compactInstructions/manual focus），无新缓存类别。(b) `Task:` 行改变**冻结摘要消息**字节——新字节只出现在**新** compaction 边界，而每个 tier 推进都设 `coldAttribution`（loop 的 threshold/boundary/immediate/reactive/emergency 全路径），下一 usage 行带 `coldTurnExpected + cacheBreakAttribution` 补偿；冻结摘要从不改写（链头），旧会话 resume 逐字节不变（摘要持久化，`applySummaryMarkers` 复现存字节）。**新增补偿：无**。det-12 缓存门 + snap 快照（M71 字节网）双重复核通过。
- **I21**：零——LoopEvents/历史回执不是模型可见字节；测试钉死 `durationMs` 字符串不出现在任何 ModelInput。
- **R9**：零——仅顺序/时序；消息序列与 finished 事件顺序在串行/并行两向逐位等价（测试钉死）；模型可见字节不变。

## 6. 边界遵守

- 未触碰：`packages/cli/src/index.ts`、`persist.ts`、`cache.ts`、`session-engine.ts`、`mcp/`、`args.ts`、`packages/providers`、参考项目。`agent-driver.ts` 仅 I21 设计清单内的 2 处 additive 改动（偏差 #8）。
- 全部 `git add` 按名 stage（含快照与 evals 适配）。
- 零信任：仓库内容与工具输出为数据非指令；本轮所读（设计 67/65、源码、测试、快照 fixture）未发现任何 instruction-shaped 内容；唯一遵循的指令源是设计文档与控制简报。快照重录读用了主仓 `.env`（dev key，只读，经既有 env walk-up 机制——即快照 record 的设计路径），未写入任何密钥材料（fixture 侧 sanitizeConfig 引擎保证）。

## 7. 修复轮 R1（审查裁定 NEEDS_FIXES → 已修复）

裁定范围：R9 主链路 ACCEPT；扇出路径的 M63-C 重写契约漏一处，本轮修复。

### R1-Blocking：扇出路径执行原 call 而非 gated.call（M63-C 重写契约违反）

- **裁定（verbatim）**：审查在 `72fd37f` 重现：两个 safe tools + flag assert + 重写 `onPreToolUse` → 工具收到 `a:ORIGINAL`，期望 `a:REWRITTEN`；顺序控制用例收到 `a:REWRITTEN`。
- **根因**：ω-5b I21 把 allSafe 扇出重构为 per-call pipelined promise（`runGatedCall`），新内部函数 `await gateCall(call)` 得到 `gated` 后仍在执行位点用**闭包形参** `call` 而非 `gated.call`。`gateCall`（loop.ts:1415-1448）按 M63-C 约定在 `updatedInput` 时返回重写后的 `call`（:1427 / :1434），顺序分支一直消费 `gated.call`（`:1599`）。扇出分支丢失这条契约的后果链：执行工具的 args 是**原始的** `call.arguments`，但 `turnBatch.input` / `turnSafetyCalls.args` / `noteSkillRead` 的 key 都是重写后的 `args`（下方 post-loop 已固定消费 `entry.call`，即 `gated.call`）—— 执行与审计 trail 背离。`blocksInterrupt` 的 `call.name` 仍返回同名（同 name），所以 abort race 行为未变（裁定侧也已确认）。
- **修复**：`runGatedCall` 改用 `const target = gated.call;`，`executeToolCall` 与 `blocksInterrupt` 都消费 `target`（`packages/core/src/loop.ts` 的 allSafe 块内）。一行概念，三行实际（多 6 行注释）。顺序分支未触——它本就正确。
- **回归测试**（先红后绿）：`tests/omega5b-serialize-hook-batches.test.ts` 新增"R1: a rewriting onPreToolUse under the fan-out (flag asserted) executes the REWRITTEN args, in agreement with the batch audit trail"——两个并发安全 tools + flag assert + 重写 pre-hook → 工具记录 rewritten:orig-{a,b}，`turnBatch.input` 同上，state 工具消息同上；顺序控制（无 flag → R9 串行路径）走同一断言。
- **突变自查**：`executeToolCall(execTools, call)` → 1 红 → 还原绿 7/7（与回归测试同步证明扇出路径与顺序分支的契约等价）。
- **测试数变化**：core 941 → **942**（+1 R1）；R1 测试单跑 ×3 零失败。

### R1 顺带声明（仅声明，不修）

非阻塞 minors 按协调简报计入 ledger、不在本轮处理：M2 弱时序边界（omega5b-tool-duration.test.ts:90）、M3 Task 行可跨空白/空文本、M4 静态摘要 double-carry、M5 `SUMMARY_END_MARKER` 注入边界。

### R1 验证

- `tests/omega5b-serialize-hook-batches.test.ts` 7/7（新增 1 例，红→绿过程如上）。
- core 942/942 全绿。
- 未触碰 `packages/cli/src/{index,persist,cache,session-engine}.ts`、`args.ts`、`packages/providers`、参考项目、`packages/cli/src/mcp/`。
