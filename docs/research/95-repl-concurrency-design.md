# Report 95 — REPL / agent-loop concurrency seams (r10)

Date: 2026-08-24 · Scope: who owns "one turn at a time" in the wudao REPL, and what the references do about it. Read-only research; no code changed.

---

## §1 wudao 现状精确图（缝、守卫、缺口）

### 1.1 三个"回合所有权"层（今天实际存在的）

**A. 主循环（interactive）— 靠 `await` 串行，无准入检查。**
`packages/cli/src/repl.ts:1404` 的 `while (true) { const line = await rl.question("wudao> "); ... }` 主循环在每次 `await runTurn(...)` 后才回到 question，所以**主循环自身的输入天然串行**。交互式 runTurn 调用点共 8 处：`repl.ts:1489`(/goal set)、`:1909`(/init)、`:1950`(/review)、`:2063`(/plan)、`:2186`(extension submit)、`:2204`(plan approve)、`:2208`(plan revise)、`:2244`(普通 prompt)。**没有任何一处检查 busy** —— 串行是 `await` 的副作用，不是被守卫的不变量。

**B. 程序化提交门（F1 item 3, commit cbd40c7）— 检查时机正确，覆盖面不全。**
`createProgrammaticSubmitGate`（`repl.ts:450-472`）：`submit(text)` 同步检查 `isBusy()`（= `activeGen !== null`, `repl.ts:1303`）→ busy 则入 FIFO park（带一行 `⏸ parked` 通知），idle 则 `run(text)` = `void runTurn(text,false)`（`repl.ts:1302`）。门的使用者只有两个：`/loop` 首轮（`commands/loop.ts:245` resolveAndSubmit → `repl.ts:1361-1363` 的 submit 回调）和 cronPoll 里的 monitor 唤醒（`repl.ts:1388`）。后续 /loop 轮次走 cron 任务 → cronPoll 的 `rl.write` 路径（`repl.ts:1391`），由主循环串行化，不过门。

**C. 驱动器（TUI/web 前端）— 已经是正确形态。**
`driver/agent-driver.ts` 的 `submitCore`（`:2440-2476`）是**同步**准入函数：`busy` 检查（`:2443`）与 `startRun`（`:2474`）之间零 await；busy → park 进 steering 队列（`queueRef.current`, `:2456`）。`startRun` 头部同步置 `busy = true`（`:1604-1605`）。注意：driver 的 mention 展开在 `routedSubmit` 的异步路由里（`await expandMentions`, `agent-driver.ts:3765`），但**展开后的最终准入仍在 submitCore 内同步复检 busy** —— 展开窗口里的迟到提交退化为 steer，而不是并发 run。TUI 全部经 `a.submit(...)`（`tui/app.tsx:1576,1589,1605,1657,1661`）。REPL 缺的正是 driver 已有的这一形状。

### 1.2 精确缺口（按危害排序）

**缺口 ①（真 bug，可复现）：交互 × 程序化交错 — 展开窗口无准入。**
主循环从 `rl.question` 返回到 `runTurn` 内部 `activeGen = gen`（`repl.ts:1142`）之间存在多个 await：`expandMentions`（`repl.ts:2211/2219`）、`buildExpandedSkillMessage`（`:2154`）、`runBangCommand`（`:1411`）、`goal.set`（`:1487`）、`runExtensionCommand`（`:2181`）、`applyRewind`（`:2125`）。此窗口内 `activeGen === null`，但"回合即将开始"。此刻 1s cronPoll（`repl.ts:1374`）里落一个 monitor 唤醒 → 门看到 idle → `void runTurn(...)` 立即起回合；主循环展开完成后 `await runTurn(userText)`（`:2244`）→ **两个并发 runTurn** 共享 `state.messages` / `activeGen` / `activeAbort` / /loop re-arm。同理：`/loop 30m …` 首轮经门 fire-and-forget 起跑后（`:1465` await 返回、continue 回到 question），用户输入下一条 prompt → 展开 → 直接 runTurn → 与仍在跑的 loop 轮并发。次生危害：`activeAbort` 只指向最后一个回合的 AbortController（`repl.ts:1142-1143` 覆盖写）→ SIGINT（`:1035-1038`）杀不掉另一个回合。注：runTurn 内部从函数头到 `activeGen = gen` 全程同步（1053→1142 无 await），所以**门自身**的 check→start 无窗口；窗口只在交互路径的前置展开段。

**缺口 ②（潜在 footgun，今日单点安全）：settleDrain 不复检 isBusy。**
`repl.ts:466-469`：`settleDrain()` shift 后直接 `run(next)`，不复检 `isBusy()`。唯一调用点 `repl.ts:1293` 位于回合 settle 尾部 —— `activeGen = null`（`:1207`）到 `:1293` 之间全同步（1265/1269/1284 均为 void fire-and-forget），所以今天安全。任何第二个调用点（TUI 化、drain-wait、错误恢复路径）都会立刻破坏它。Driver 侧同构缝：`agent-driver.ts` run-settle finally 里 `busy = false`（`:2214`）→ `pendingAgentRoot` 路径有 `await sameAgentRoot/applyAgentRoot`（`:2368-2370`，罕见但存在）→ 队列 drain **无条件** `startRun(next)`（`:2372-2375`）。若 15s 周期的 pollCron/pollPeer/pollMonitor（`:1434/:1459/:1484`，都检查 busy）或用户 submitCore 恰在该 await 窗口落地并 startRun，settle 尾部再 `startRun(next)` → 并发 run。窗口毫秒级 + 需 pendingAgentRoot，但同类。

**缺口 ③（行为缺口，非损坏）：回合进行中用户输入被丢弃。**
repl.ts 只注册 `rl.on("SIGINT")`（`:1045`）和 `rl.on("close")`（`:1394`），**没有 "line" 监听**。`await runTurn` 期间无 pending question → 用户敲入的行作为无监听的 'line' 事件被 readline 丢弃。参考项目（真 CC / pi）一律入队（steer 或 follow-up）。cronPoll 的 `rl.write` 注入不受影响（它只在 `activeGen===null` 时写，此时 question pending）。

### 1.3 现有守卫清单（file:line 汇总）

| 守卫 | 位置 | 保护什么 |
| --- | --- | --- |
| `createProgrammaticSubmitGate` park-FIFO | repl.ts:450-472 | 程序化提交不与**已起跑**的回合并发 |
| `isBusy = activeGen!==null` | repl.ts:1303 | busy 判定源（起跑后才有值 → 展开窗口盲区） |
| 主循环 `await runTurn` 串行 | repl.ts:1404-2244 | 交互输入彼此串行 |
| runTurn 头部→activeGen 全同步 | repl.ts:1051-1142 | 门的 check→start 原子（JS 单线程） |
| cronPoll 顶部 activeGen 检查 | repl.ts:1375 | 空闲才注入 |
| SIGINT abort activeGen | repl.ts:1030-1038 | 中断在跑回合（单回合假设下） |
| driver `submitCore` 同步 busy 复检 | agent-driver.ts:2443-2475 | driver 全部前端的回合准入（正确形态） |
| driver steering take + settle drain | agent-driver.ts:1708-1715, 2372-2375 | mid-run steer / 尾部续跑 |
| 单测钉住门语义 | tests/repl.test.ts:170-204 | park/drain FIFO |

---

## §2 参考项目解法对比

| 项目 | 机制 | 关键 file:line | 对 wudao 缺口的适配度 |
| --- | --- | --- | --- |
| **claude-code-sourcemap（真 CC）** | ① `QueryGuard`：同步三态机 idle/dispatching/running + **generation 计数**；`tryStart()` 已 running 则拒（并发守卫），`end(gen)` 代际不符则跳过清理（防 stale finally）；`reserve()` 专门覆盖"dequeue → onQuery 起跑"之间的异步间隙。② 统一优先级队列（`now>next>later`）：用户输入默认 `next`；提交时 query active → `enqueue({mode:'prompt'})`（只有 prompt/bash 可入队），且若在跑回合的工具全部 interruptBehavior 'cancel' 则**直接 abort 当前回合**（interrupt_on_submit）。③ mid-turn drain：query 循环每轮模型调用前按 agent 作用域 drain 队列作 attachment（slash 命令排除在外，必须回合后走 processSlashCommand）。 | `utils/QueryGuard.ts:30-80`；`utils/handlePromptSubmit.ts:313-349`（active→enqueue+条件 abort）；`hooks/useQueueProcessor.ts:48-67`（idle 时 dequeue，注释明言"reserve 在第一个真实 await 之前运行"）；`src/query.ts:1547-1643`（mid-turn drain + removeFromQueue）；`utils/messageQueueManager.ts:126-231`（优先级队列） | **最高**。dispatching 态 = wudao 展开窗口的精确解法（"reserve 在第一个 await 之前"正是缺口 ① 的习语）；generation 计数是 settleDrain 复检（缺口 ②）的更强形态。但 QueryGuard 为 React useSyncExternalStore 设计，REPL 无需照搬 —— 取"准入先于展开 + 尾部 drain 复检"两条筋即可。 |
| **pi** | `Agent.activeRun` 单飞互斥（`{promise,resolve,abortController}`，重入直接 throw）；`AgentSession.prompt()` 在 isStreaming 时按**调用方声明**分类 steer（Enter）/followUp（Alt+Enter）入 `_steeringMessages`/`_followUpMessages` 双队列；纯循环 `runLoop` 在回合边界 drain：steer 在每次 turn_end 后注入为 user 消息，followUp 只在 agent 将停时重启外循环；Esc 先把两个队列**倒回编辑器**再 abort（队列永不孤儿）；`PendingMessageQueue` 支持 one-at-a-time/all 两种 drain 粒度。 | `packages/agent/src/agent.ts:486-509`（runWithLifecycle 互斥）、`:125-153`（队列）；`packages/coding-agent/src/core/agent-session.ts:1177-1191`（分类路由）、`:1390-1419`（双队列）；`packages/agent/src/agent-loop.ts:155-275`（边界 drain）；`modes/interactive/interactive-mode.ts:3137-3144`（Enter→steer）、`:4360-4379`（Esc 恢复） | **高**。activeRun 互斥 = wudao `activeGen` 的显式化（throw-on-reenter 比"覆盖写"安全）；steer/followUp 双分类对 R3 的队列形态最有参考价值。REPL 无编辑器，"倒回编辑器"不可移植，但"abort 前清队列"的原则可移植。 |
| **CodeWhale (Rust)** | Actor 模型：整个引擎是**一个** tokio 任务（"engine-event-loop"），独占 `Session`（全库无 `Arc<Mutex<Session>>` —— 不共享即不竞争，最强形态）；回合在该任务内联执行 → 单飞由构造保证。外部输入经有界 op mailbox（mpsc(32)）排队 FIFO；专用 steer 通道 mpsc(64) + `reserve_steer()` 返回 OwnedPermit；turn loop 中途 drain steer 驱动 CONTINUE 续跑；abort = 共享 CancellationToken + 锁存原因（`CancelReason::Preempted` = 新回合抢占在跑回合）；TUI 侧 `queued_messages`（Enter while busy → 下一轮队列）与 `pending_steers`（Ctrl+Enter → 本轮 steer）双队列。 | `crates/tui/src/core/engine.rs:2319`（run 单任务）、`:87,1299`（mailbox(32)）、`:1303`（steer(64)）、`:572-576`（cancel token）；`engine/handle.rs:126,234,242-244`（steer/reserve/snapshot oneshot）；`engine/turn_loop.rs:43,639-655`（mid-turn drain）；`tui/app.rs:1786-1801,4754-4759`（UI 双队列） | **概念高 / 形态不直接可移植**。"回合所有权 = 单一属主 + 队列"与 R1 的 promise-chain 同构（JS 无 actor，但"一切经唯一入口排队"等价）；`Preempted` 锁存原因对应 CC 的 interrupt_on_submit —— 都是 wudao 可后置的高级位。工具级 RwLock/Semaphore 超出本报告范围。 |
| **claude-code（CCB 复刻+扩展）** | 与真 CC 同构且把纪律钉得更死：`reserve()` 在 `executeUserInput` 顶部、**任何 await 之前**调用（关闭 dequeue→onQuery 异步间隙）；`tryStart()` 撞车时把冲突用户消息**重新入队**（telemetry `tengu_concurrent_onquery_detected`，最后防线）；Esc → `forceEnd()` 递增 generation 使 stale query 的 finally 跳过清理；队列 drain 处 slash 命令逐条、同 mode 非 slash 批量；steering = `'now'` 优先级 + abort-with-reason（不做生成器内注入 —— query.ts 本体零守卫，只认 abort signal reason）；`interruptBehavior: 'cancel'|'block'` 工具契约决定 submit-interrupt 能否杀回合。 | `utils/QueryGuard.ts:29,38,49,61,74,88`；`utils/handlePromptSubmit.ts:323-349`（active→enqueue / 条件 abort）、`:429-449`（reserve 先于 await）；`screens/REPL.tsx:3641-3658`（tryStart 撞车重入队）、`:2595-2597`（Esc forceEnd）；`hooks/useQueueProcessor.ts:28-68`；`utils/queueProcessor.ts:58-93`；`Tool.ts:427`（interruptBehavior 契约） | **最高（与真 CC 并列）**。两处 wudao 应直接取：①"reserve 在第一个 await 之前"的纪律（= R1 的入链同步性）；②"stale settle 不得 dispatch/清理"（= R2 的 generation 形态，比布尔复检更强）。`interruptBehavior` 工具契约是远期位（wudao 工具接口有 isReadOnly 等标注，可加同类字段）。 |
| **deepseek-harness (dsh)** | Phase 状态机 `idle|maintenance|running`：`kick()` 只能从 idle 起跑；运行中到达的 wake **锁存为 `wakeRequested`，在回合收敛点重放**（isBusy 复检的持久化形态）；`runMaintenance()` 非 idle 直接 throw（显式 one-at-a-time 守卫）。**持久化双列表 Inbox** `{next-turn, next-step}`：`claim()` 每步原子 drain 全部 next-step + 一条 next-turn —— steer/followUp 分类落在数据结构上；API 四分：`steer()`/`followup()`/`inject()`（不唤醒）/`send()`（abort 后唤醒输入自动改道 next-turn）。cron 触发经 `runMaintenance` busy-拒绝后 **park 到 `whenIdle()` promise 再重试** —— 程序化触发与用户输入走同一队列，从不抢占。 | `packages/core/agent-loop/src/agent.ts:38-46`（Phase）、`:142-143`（throw-if-busy）、`:172-193`（wake 锁存）、`:210-223`（kick）、`:187-203`（whenIdle）、`:113-132`（send/steer/followup/inject）；`packages/core/agent/src/inbox.ts:26,71-78`（双列表 claim）；`packages/schedule/schedule/src/runtime.ts:254-311`（cron busy-park-retry） | **高（架构最近亲）**。wakeRequested 锁存 = wudao 缺口 ② 的正解（重放而非丢弃/盲发）；whenIdle() promise-park = R1 链的持久化表亲；双列表 inbox 是 R3 想要的 steer/followUp 分类的最小数据形状。wudao 已把 dsh 列为一级参考，此处补齐它的并发面。 |
| **open-harness** | **没有**回合准入：`Runner` 纯函数组合（`pipe`），middleware（如 `withTurnTracking`）只是观察计数，不串行化；example REPL 的串行**纯粹是** `while { await send() }` 的副作用 —— 与 wudao REPL 主循环同形；唯一的 mutex 是 approvalQueue（串行化权限弹窗，不是回合）。两个并发 `send()` 会赛跑且 history 最后写入者胜。 | `packages/core/src/runner.ts:8-38`；`middleware/turn-tracking.ts:9-38`；`examples/cli/cli.ts:301-312`（await 串行）、`:97-114`（approval mutex） | **反例对照**。它证明了 wudao 缺口 ① 的前提：一旦出现第二个（程序化）触发者，"靠 await 串行"立即失效 —— open-harness 没有程序化触发所以没炸；wudao 有 cronPoll/monitor//loop，所以炸法已具名。负面教训直接支撑 R1 的必要性论证。 |
| **hermes-agent (Py)** | 核心循环同步 while + 无自身守卫；线程安全收缩到三把小锁（steer/redirect/persist buffer）；steer 文本在 tool-result 尾部搭车注入（step 边界 drain）；`redirect()` = 只取消当前模型请求、保留已完成消息、追加纠正重试（活跃回合转向）；**回合准入只存在于 ACP server 层**：`runtime_lock` 下 `is_running` → 先试 redirect、失败入 `queued_prompts` 并告知 "(N queued)"。 | `acp_adapter/server.py:1877-1904`（is_running + redirect/queue）；`run_agent.py:3459-3493`（steer）、`:3495-3567`（redirect）；`agent/conversation_loop.py:1959-1973`（循环顶部 drain redirect/interrupt）；`agent/agent_init.py:888,895`（buffer 锁） | **中**。"准入在 server 层不在 loop 层"与 wudao 的分层（REPL/driver 各自守卫、core 无守卫）一致，验证 wudao 把守卫放前端的选型；queued_prompts + "(N queued)" 通知是 R3 的 UI 先例。redirect（保消息的转向）是远期位。 |

---

## §3 设计建议（最小改动集，按风险从低到高）

### R1 — REPL 回合串行化：promise-chain 准入（闭合缺口 ①②，一处新代码 + 机械替换）

**落点**：`packages/cli/src/repl.ts`，紧跟现有 `runTurn` 定义（`:1051-1294`）之后。

**形状**（~10 行，纯加法）：
```ts
// 回合准入：单一串行链（真 CC "reserve 先于第一个 await" 纪律的 REPL 形态）。
// 任何来源（交互 await / 门 fire-and-forget / settle drain）都排进同一条链 ——
// 一次只跑一个 runTurn，按提交顺序；展开窗口里迟到的提交排队而非并发。
let turnChain: Promise<void> = Promise.resolve();
let turnInFlight = false;
const submitTurn = (text: string, plan: boolean, branchLink?: { readonly uuid: string; readonly parentUuid?: string }): Promise<void> => {
  if (turnInFlight) stdout.write(`⏸ queued (a turn is in flight): ${truncate(text.split("\n")[0] ?? "", 80)}\n`);
  turnInFlight = true;                       // 同步置位：入链即占坑（CC reserve() 的对应物）
  const run = turnChain.then(() => runTurn(text, plan, branchLink));
  turnChain = run.then(() => {}, () => {});
  void turnChain.then(() => { turnInFlight = false; });
  return run;
};
```
然后把 8 个交互点 `await runTurn(...)` → `await submitTurn(...)`（`:1489/:1909/:1950/:2063/:2186/:2204/:2208/:2244`），门的 run 回调 `void runTurn(text,false)` → `void submitTurn(text,false)`（`:1302`）。门的 park 语义保留（通知 UX 与单测不变）；门与链不冲突 —— 门在"回合已起跑"时 park，链在"回合即将起跑/在跑"时排队，两者覆盖的窗口互补，settle drain 经链后门内 FIFO 顺序不变。
关键性质：`submitTurn` 的"入链+置位"全同步（无 await）→ 展开窗口里迟到的任何提交都**排队**而非并发；plan/branchLink 参数原样保留（不像 park 丢 flag）；SIGINT 单回合假设恢复成立；`turnInFlight` 标志同时给了 R3 一个准确的"回合进行中"判定源。

**测试钉法**：
1. 单元：导出 `createTurnSerializer`（把链提取成纯函数，仿 `createProgrammaticSubmitGate` 的可测形状），钉"并发调用 → runTurn 严格串行、按序、无重叠"（用受控 deferred 计数 runTurn，断言 max 并发 = 1）。
2. 集成：扩 `tests/repl.test.ts` 的 PassThrough stdin 桩 —— 慢模型首轮进行中注入第二行 + 一个 monitor 唤醒，断言 model 调用计数不重叠、两条 user 消息按序落 history。
3. 既有门测试（repl.test.ts:170-204）不动仍绿（门语义未删）。

**为什么最小**：不引入 React 式 guard/状态机；driver 已经用"同步准入复检"达到同样效果，REPL 只是把准入点从"调用方各自检查"收敛到"唯一入口"；diff 是 1 个新函数 + 9 处单 token 替换。

### R2 — settleDrain / driver drain 的 isBusy 复检（钉死缺口 ② 的习语位置）

**落点 1**：`repl.ts:466-469`。`settleDrain()` 改为：
```ts
settleDrain() {
  const next = queue.shift();
  if (next === undefined) return;
  if (isBusy()) { queue.unshift(next); return; } // 复检：非当前唯一调用点场景的保险
  run(next);
}
```
**落点 2**：`agent-driver.ts:2372-2375` drain 同形：shift 后 `if (!busy) startRun(next) else queueRef.current = [next, ...queueRef.current]`（busy 在 `:2368-2370` 的 await 后可能已被 poller/submitCore 翻回 true）。
**测试**：门单测加一例"drain 时 busy=true → 保持 parked，下次 drain 再跑"；driver 侧用现有 m6x driver 测试桩模拟 settle 窗口置 busy。
**为什么最小**：各 3-4 行；R1 落地后 REPL 侧变为 belt-and-braces，driver 侧是唯一真实窗口的闭合。

> **2026-08-24 落地注记（R2 已合入 6da7680）**：driver 真实竞态下，放回队首的 payload 会被竞态 run 的 mid-run steering drain 取走（折为 steer 注入而非独立下次跑）——本节字面"下次 drain 再跑"不可达；这是 steering 队列既有语义的自然延伸（不丢/不双跑/送达，FIFO 与竞态 submit 翻转），**不是 bug，勿"修"**。复检位置在 emit 之后（唯一实入口 = emit 同步重入）。另：else 分支 takeInjection 的同形窗口未闭合——更廉闭合是取前加 `!busy` 守卫（免重插 API），留后续。

### R3 — 回合中输入入队（闭合缺口 ③，可独立延后）

**落点**：`repl.ts` 主循环外注册 `rl.on("line", …)` 缓冲（question 不 pending 时的行入 `pendingLines` FIFO），`await runTurn` 返回后优先 replay 缓冲行；或最小版：回合进行中把行写一行 `⏸ input parked (turn in flight)` 并入 `submitTurn` 链。
**形状参考**：真 CC `handlePromptSubmit.ts:313-349`（active 时 `enqueue({mode:'prompt', priority:'next'})`）+ `useQueueProcessor`（idle 时 dequeue）；pi 的 steer/followUp 双队列。
**测试**：集成桩 —— 首轮进行中写入一行，断言回合 settle 后该行按序成为下一回合输入、不丢失。
**为什么排最后**：UX 改进而非损坏修复；R1 的链已经让它"只是加一个缓冲数组 + 回放循环"。

> **2026-08-24 落地注记（R3 已合入 1764b87）**：三 seam——`rl.on("line")` 单 FIFO park（question 挂起时行只进 question，不 park 不双消费）；主循环 `shift()` 回放走与手输同一段解析并经 `submitTurn` 入 R1 链（不直接 runTurn，展开窗口不重开）；SIGINT abort 前同步清空（`⏹ N parked input(s) cleared`，清完又回放结构性不可能）。R1 测试的中途行走挂起 question 车道、R3 park 覆盖主循环被 await 阻塞窗口——两车道互补。附带收益：cron/peer `rl.write` 在 settle 空窗从"丢"变"park 回放"（安全严格变优）。空行 park 回放为 noop（同路径不变量，不过滤）。**至此 R1+R2+takeinj+R3 全部落地，报告 95 三个缺口全闭合。**

---

## §4 先例 / 原创标注

| 建议 | 直接抄自 | 改编自 | 原创 |
| --- | --- | --- | --- |
| **R1 回合串行链** | **不变量**：真 CC/CCB `QueryGuard` 的纪律"准入（reserve）必须在提交链第一个真实 await 之前同步完成"（CCB 把 reserve() 钉在 executeUserInput 顶部，`handlePromptSubmit.ts:449`；`useQueueProcessor.ts:53-59` 注释原文）。 | **机制**：promise-chain 串行 —— CC 因 React `useSyncExternalStore` 需要可订阅的三态机；wudao REPL 无响应式需求，链是同一不变量的最小实现。表亲先例：pi `activeRun.promise`（`agent.ts:486-509`）、dsh `whenIdle()`（`agent.ts:187-203`）都是 promise 形态但都非链式队列。 | 链式 FIFO + `turnInFlight` 同步置位的**组合**形态未在某一个参考里整段出现（CC=guard+queue 两件套，pi=mutex+双队列两件套，CodeWhale=actor mailbox）—— 是对同一不变量的最小融合，非新思想。 |
| **R2 settleDrain/driver drain 复检** | dsh `wakeRequested` 锁存-重放（`agent.ts:178-181,220`：运行中到达的 wake 不丢不盲发，收敛点重放）。 | CCB `end(generation)` 代际检查（stale settle 不得清理/派发，`QueryGuard.ts:74`）是更强形态 —— 若未来 REPL 回合需要代际（如 forceEnd 语义），按 CCB 升级。 | "shift → busy 则 unshift 回队首"的具体写法为原创（trivial）。 |
| **R3 回合中输入入队** | 真 CC `handlePromptSubmit.ts:313-349`（active → `enqueue({mode:'prompt'})` + 清输入框）；hermes ACP `queued_prompts` + "(N queued)" 通知（`server.py:1877-1904`）。 | dsh 双列表 inbox（`inbox.ts:26,71-78`）与 pi steer/followUp 双队列是分类的完整形态 —— wudao REPL 起步用单 FIFO（无 'now' 优先级抢占需求），需要 steer（注入在跑回合）时再升级为 dsh 形状（wudao 驱动器已有 steering lane，REPL 侧暂缺消费端）。 | 单 FIFO + settle 后回放的最小版为常规改编，无原创主张。 |
| **（本文档定位）** | wudao 驱动器 `submitCore` 同步复检（`agent-driver.ts:2443-2475`）已是正确形态 —— R1 本质是把 REPL 提升到 driver 已达到的标准，不是引入新架构。 | | |

**一句话总结**：三条建议全部有生产级先例背书；唯一"新"的是 R1 的链式最小实现（针对无 React 的 plain REPL），且其不变量逐字来自真 CC 的 reserve-before-first-await 纪律。open-harness 作为反例（无任何准入）恰好论证了为什么"await 串行"在出现程序化触发者后不够用。

---

*验证记录：wudao 侧行号基于工作树当前 HEAD（83497ad）；参考项目行号按各目录现状读取。本报告为只读研究，未修改任何代码。*

---
