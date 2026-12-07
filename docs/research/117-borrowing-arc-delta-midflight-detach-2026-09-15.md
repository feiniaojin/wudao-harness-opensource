# 117 — 借鉴弧 δ：运行中工具调用转后台（mid-flight detach，penguin 367ab084 思想）

来源 digest：`.superpowers/sdd/2026-09-15-perpetual-v7/digest-b.md` 候选 C3（比较裁决制
——问题定义/优缺点/超越点齐备才立项，纯 parity 不收）。本文档是该件的对垒裁决记录与落地形状。

## 对垒裁决表

| 维度 | wudao 在位者 | penguin 方案（367ab084） | 裁决 |
| --- | --- | --- | --- |
| 慢调用进行中用户的选择 | 只有两态：**发起时后台**（M30 task 工具的 background spawn——形态在发起那一刻定死；ω-4a monitor 是旁观的看护不是转后台）与 **abort 杀**（abortRace 输掉 → ABORTED_UNKNOWN 合成、承诺被弃、结果丢弃）。前台长调用=干等 turn 卡死 | 每调用第二个 AbortController（detachSignal 与 stop signal 分离——abort 语义是打断，detach 不是）；收集窗 `collectUntil(signal, detachSignal)` 并集；kill 监听只挂 stop signal（detach 绝不杀活）；窗口结束进程仍活 → 晋升后台句柄；被 detach 的子 agent 继承审批 sink | **借鉴方胜**（第三态确实不存在：「不杀活的转后台」语义可证优于「等或杀」二选一——digest C3 的裁决原样成立） |
| 请求车道 | 无（UI 无法表达「这个调用别等了但别杀」） | HTTP `POST .../tool-calls/:id/background`，409 not_detachable | wudao 形态：driver 方法 `detachToolCall(callId?)` + WS op `detachToolCall`（vaulted，α2/α1 家族律）+ TUI `/bg [n]` + web busy 行按钮——四入口一漏斗 |
| 结果并入 | 无此面（M30 后台子 agent 的报告在其自身侧链） | 已有晋升分支返回句柄 | wudao 形态：**复用 ω-4a monitor 的并入车道**（steering 低优先 drain 轮尾并入 + 空闲 poll 开新轮）——零新并入机制 |
| 停止语义 | abort 只弃承诺（进程由工具自身 timeout 收割） | kill 监听挂 stop signal | wudao 形态：per-call AbortController 线进 execute 可选第三参（只有 detach 出去的控制器会被 abort）；shell 族接进程组 TERM→KILL（execWithGroupKill 既有机器复用）+ 专属 `[stopped by user]` 标签（绝不穿 timeout 标签） |

## 落地形状

### core（loop 的三腿赛跑）

- **`packages/core/src/detach.ts`（新，~95 行）**：`BACKGROUNDED_TOOL_RESULT`（模型面合成——
  「仍在后台执行，本轮不再等待，结果完成后并入；不要盲目重发」）、`DetachedCall`
  （call + controller + 仍活的 result 承诺）、`ToolDetachHub`（极小事件盒：request/onRequest）、
  `formatDetachedResultInjection`（并入注入格式化，纯函数）。
- **`loop.ts`**：`LoopOptions.toolDetach` + `onDetachedCall`。批内机器与 abortRace 同生命周期
  （批 finally 里拆）：listener 解析武装中的同 callId 赛腿，其余 park 进 pending（**门期到达的
  请求在赛跑武装的瞬间即胜**——penguin 的 already-detached 检查，createAbortRace 的
  signal.aborted 快路径同姿势）。两条执行路径（fan-out/sequential）都改为**三腿赛跑**：
  执行 / abortRace / detachLeg——penguin 的 collectUntil 并集收集窗。detach 赢：
  - 执行承诺**原样活着**交给 onDetachedCall（永不因 detach 被取消，永不 unhandled——
    executeToolCall 把一切失败归一为 error result）；
  - 该调用以 BACKGROUNDED 合成配对入史（tool_use/tool_result 配对不破，M70/#41 教义），
    `tool_call_finished` 带加性 `backgrounded:true`；
  - 批内其余调用照常落定（顺序路径 continue 到下一个调用——每个仍可各自转）；
  - 批末（PostToolBatch 钩子位之后）**run 以 `{reason:"completed", backgrounded:true}` 收口**——
    postToolBatchStop 同形：批结果成立、模型不再被调用、stop 门/onRunStop 跳过（用户已经
    决定了：对话现在拿回来）。
- **`tool.ts`**：`execute(args, onUpdate?, signal?)` 可选第三参（加性，旧工具零破坏）。
- **`tools/shell.ts`**：host 支线把 abort 接到进程组 TERM→2s→KILL（timeout 同机器复用、
  独立 `stoppedBySignal` 旗——停止绝不穿 timeout 标签）；docker 支线 best-effort SIGTERM
  docker CLI + 同标签（弧内诚实边界：容器死不死是 Docker 的决定）。
- **诚实边界（typed）**：`interruptBehavior:"block"` 族不武装 detach 腿（其 settle 契约高于
  后台化——与 abort 赛跑的豁免同律）；未知/已落定调用的请求被丢弃（批 finally 清场）；
  **被转后台的调用保留自己的 deadline 语义**（timeoutMs 原样 ticking——后台不是永生，
  超时结果照实并入）。注意主战线 shell 的 timeoutMs 缺省 30s——本弧的主受益者是
  无 deadline 的执行（task 子 agent 循环、run_script 子进程）与 deadline 内的等待，
  不是绕过 30s 上限（那是工具配置面，不是本弧）。

### cli（车道）

- **`packages/cli/src/driver/detach-lane.ts`（新，~185 行）**：会话级车道（后台任务的寿命
  比 run 长）。`detach()` 在请求口 typed 裁决（penguin 409 的对应件）：block 族
  not_detachable（带工具名）/ 无在飞 not_in_flight / 裸调用挑第一个可转行（跳过 block 行）；
  裁决材料=驱动面 busyTools + 工具表。`register()` 收集落定承诺→格式化注入排队
  （2000 字截断+诚实截断标记）；`stopAll()` abort 全部在飞控制器（已停任务落定只回执
  ⏹ 一行、绝不注入）。裁决的诚实窗口：帧到点击之间调用可能自然落定——loop 忽略请求，
  下一帧即真相（verdict 的 ok 是乐观的，行为不撒谎）。
- **`agent-driver.ts`** 接线：runAgentLoop 挂 `toolDetach` + `onDetachedCall`（summary 取
  本 run 的 toolMeta）；`take()` 在 monitor 之后 drain 并入注入（轮尾安全点）；空闲 seam
  `pollDetach`（pollMonitor 姊妹缝：🔄 notice + 以注入开新轮）；`interrupt()` 与 `dispose()`
  都 stopAll（**用户显式停止/前端卸载时后台任务一并停——用户意图优先**）；`finished(backgrounded)`
  事件=busy 行转 🔄 已转入后台回执（真相点的历史回执——detachToolCall 本身只返回裁决给
  交互面，不预写历史）。
- **TUI**：`/bg [n]`（`tui/bg-core.ts`，/recall 的 TUI 自有命令先例：parseReplCommand 之前
  拦截、菜单条目入列、REPL 不做臂）；裸命令=第一个可转的在飞行。
- **web**：busy 行上的「转入后台」钮（BusyToolRow 加性 `onDetach`——有 callId 且面接了
  handler 才渲染，老服务器/老行字节不变；.act-row 尾位、accent 色（导航动作非破坏——
  红纪律枚举零动）；advanced 面与简洁面同款穿层；typed 拒绝即时 notice，绝不静默）。

### 协议

- op `detachToolCall {callId?}`（vaulted：重放对已转/已落定调用收敛答 not_in_flight——
  α2/α1 家族律，mid-flap 重放对 MOVED busy 行的错杀面同防）；裁决联合
  `{kind:"ok"|"refused",...}` 原样中继。PROTOCOL.md 两处入档（vaulted 清单 + op 表行）。
- M24 声明：合成收口是批内原生位置的一条 tool_result（配对其 tool_use，纯追加）；后台
  结果并入走 steering 车道的 user 消息（轮尾追加）——与 ω-4a monitor 完全同律，**零历史
  改写、零 system prompt 变更、前缀字节不动**。下一次模型调用的冷转预期=前缀暖+新尾
  （monitor 教义原样）。

## 与借鉴方的三点差异（超越/收窄声明）

1. **收口在轮界而非句柄**：penguin 窗口结束后把 process_id/subagent_id 句柄还给模型，
   模型自己决定下一步；wudao 的 detach 语义是**run 收口**（模型不再被调用）——用户的
   意图是「拿回对话」，不是「再烧一轮生成」。结果的后续处理全部走既有后台并入车道，
   下一个看到它的模型（用户新 run 或并入注入开的 run）在完整历史里读到
   「已转后台+后台完成」的闭环。
2. **typed 裁决在车道口而非事后 409**：penguin 的 not_detachable 是 HTTP 错；wudao 的
   裁决联合（not_detachable/not_in_flight + 工具名）让 UI 能在按钮点即时说清为什么
   不能转（block 族=不可中断族的中文人话），且驱动面与 loop 面双重防御（loop 干脆不给
   block 工具武装腿）。
3. **真停止路径是线程化的 per-call signal**：penguin 的 kill 只挂 stop signal（进程面）；
   wudao 把停止做进 `execute` 的可选第三参——每个带 detach 端口的调用自带控制器，
   shell 族把它接到既有的进程组 TERM→KILL 机器并给专属 `[stopped by user]` 标签。
   不吃 signal 的执行（docker 沙箱 best-effort、无协作纯 JS 承诺）在弧内声明为诚实边界。

## 已知边界（弧内声明，防重提）

- 主战线 shell 的 timeoutMs（缺省 30s）原样约束后台任务——本弧不开「后台=免死」的口子；
  长构建的既有出路（monitor 派生、run_script）不受影响。若产品要「真长后台命令」，
  那是工具配置/monitor 的一步，不是 detach 的。
- 转后台后的执行**不跨进程存活**：后台任务活在会话进程里（monitor 子进程同教义——
  崩溃/退出即消，resume 不复活谎言；dispose 时 stopAll 一并收割）。
- detach 出去的调用不进 PostToolBatch/turnBatch（executed-only 教义：它没 settle）；
  其 loop-safety 计数照记（调用确实发生了）。

## 工程纪律附记

- 顺带拆分六件（file-size 棘轮「把压力推向拆分」，file-size-discipline.test.ts 未动
  全绿——五个白名单文件全部回到收录帽内，零改帽）：`core/loop-synthetics.ts`
  （loop.ts 纯合成层/赛跑机器/溢出终态外提 ~200 行，re-export 维持公共面）、
  `cli/driver/idle-seam.ts`（五条同形空闲轮询缝 cron/peer/monitor/childMail/detach
  外提为一家 + M30 bg 状态轮询的 status-poll 姊妹件）、`server/pet-turns.ts`
  （petTurnsFromHistory 纯函数外提）、`cli/driver/test-response.ts`
  （classifyTestResponse 纯分类器外提）、`web/detach-op.ts`（busy 行按钮的 op 处理器
  模块级化）、`cli/driver/detach-lane.ts` 内的 backgroundedNotice 纯函数。全部逐字节
  搬家/参数化，行为零变化。
- 测试台账：core `detach.test.ts` 10 件（顺序/fan-out 双路径、门期 park、批续跑、block
  豁免、abort 后收集器存活、信号线程化）+ shell 停止路径 1 件（进程组死+标签钉）+
  barrel 面额 387→394（7 个新导出，fixture 重生成+PINNED_COUNT 同步）；cli
  `detach-lane.test.ts` 9 件（车道 typed 裁决/注入/停止回执 + 驱动面全链路三件 + 纯层）；
  server `arc-delta-ops.test.ts` 3 件（三段门+vaulted 镜像钉）；web arc-alpha-surfaces
  +2 件（busy 行钮双面，老面字节不变钉）；web protocol 面额 67→68（mutation 表 +1）。
- 六地雷照防：未删任何用户文件（夹具全内存/tmpdir——shell 停止测试的 pidFile 在
  mkdtemp 工作区）；未碰 file-size-discipline 测试（含其 fixture 表——全部走外提不
  走改帽正门）；新文件全部 ≤1000 行（detach.ts 95 / detach-lane.ts ~180 /
  idle-seam.ts 100 / bg-core.ts 27 / pet-turns.ts 30 / test-response.ts 18 /
  detach-op.ts 19）；未动 main（worktree 隔离，未 push）。
- core 改动后链式重建下游（providers→browser→server→web→cli 主包）全绿。
