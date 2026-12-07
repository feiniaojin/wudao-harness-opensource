# M-Pulse — 脉搏：从"被动应答"到"无指令时也在承担"

日期：2026-11-16 ｜ 状态：设计评审中（待用户定夺）｜ 前置调研：本仓 M61 scheduler、ω-4a monitor、ω99-249 GoalState、夜移036 预算、M35 §2 通用道 ｜ **受 M-Companion 两态边界约束**（`2026-11-16-companion-boundary-design.md`）

## 问题定义

现在 wudao-harness 的每一轮思考都由用户指令种子化：用户不发话，agent 完全静止。用户要的是"活的"——没有指令时它也在想、也在承担。

**「活的」的诚实定义（红线）**：不是随机说话、不是闲聊刷存在感，而是**无指令时也在承担**——每一步主动行为必须可归因到（a）一个确定性信号，或（b）模型在先前轮次申报的 wakeup。没有信号就开口 = 噪音 + 烧 token，禁。

## 现状盘点：主动性器官已有 70%

盘完 core/cli 后的结论：**管道大部分已存在，缺的是"沉默种子"和主动形态/面政策**。

| 器官 | 状态 | 缺口 |
| --- | --- | --- |
| 调度器（M61 §1，vixie-cron + at + interval） | ✅ | 需要先有任务；任务只能在轮内创建（模型工具/`/loop`） |
| `schedule_wakeup`（M61 §2，origin:"loop"，动态自调度） | ✅ | 同上——级联需要轮作种子 |
| monitor（ω-4a，命令/文件尾随 → 低优先唤醒） | ✅ | 需要先武装 watch |
| steering 低优先通道 + 空闲自启 run | ✅ | 这是唤醒的现成入口（cron/monitor/detach 三族共用） |
| GoalState（ω99-249，跨轮预算目标） | ✅ | 目标必须派生自用户 mission——agent 不能自发持有目标（诚实设计，保留） |
| mission DAG + 台账 + 验收棘轮（ω99-15） | ✅ | objective 由人申报 |
| 树级预算（夜移036，MetaNote 余量投影） | ✅ | 无"主动行为"独立预算——主动烧的是主预算 |
| 通知面（`NotificationKind: "permission" \| "idle"`） | ✅ | 无"主动说话"的种类 |
| **沉默种子（空闲心跳 + 信号门）** | ❌ | **本弧核心** |
| **思考形态（只读 think-turn + 脉搏预算 + 落点政策）** | ❌ | **本弧核心** |
| **主动面（怎么呈现、怎么关）** | ❌ | **本弧核心** |

关键洞察：用户想要的多数"主动性"（定时回顾、每日摘要）其实是 **cron sugar**（已有机制换个说法）；真正的新机制只有一个——**信号驱动的安静心跳**。

## 方案对比（三选一）

- **A 纯事件唤醒**：只加外部事件 turn-source（文件/git/webhook）。最省，但事件不来它还是死的——不满足"活的"。**弃**。
- **B 心跳反思（推荐）**：空闲心跳 + 确定性信号门 + 受约束 think-turn。最小"活"内核，每一步可归因、可预算、可关。**推荐**。
- **C 自主目标闭环**：agent 自发持有目标 backlog、持续自排程。最"活"但违背诚实设计（goal 必须派生自用户 mission，反双真理），成本失控风险大。**缓**——B 的内核（信号→think→落点）正是 C 未来的地基。

## 架构（三个子弧，增量可验收）

### P1 脉搏内核

沿用 scheduler 教义逐字：**core 无定时器**。

- `packages/companion/src/pulse.ts`（纯库；活体系统独立包，core 永不 import 它——两态边界的物理表达）：信号目录评估器、心跳决策代数（beat/no-beat/skip）、注入格式化。
- `cli/src/pulse.ts`（runtime）：拥有 tick、信号源适配（mission 台账/GoalState 通用道/后台结果积压），经 steering 低优先通道注入 + 空闲自启——**cron 路径逐字复用，零新 loop 概念**。
- 信号目录 v1（可扩展缝；每条信号自带确定性判定）：
  - `mission-stall`：active mission 存在 todo/blocked 任务超过 stallAfterMs 且无 run 在途。
  - `goal-stall`：GoalState active、剩余预算 > 0、lastSettlement 距今超过阈值。
  - `backlog`：后台结果/monitor 事件积压未清（现有 idle poll 已处理，pulse 只在溢出时兜底——v1 可不含）。
- 心跳决策代数：`无信号 → no-beat（零模型调用，纯判定）`；`有信号 + 预算/时段/频控全过 → beat（注入 think-turn）`；`任一 gate 拒 → skip（记审计行，不报错）`。

### P2 思考形态（think-turn 的约束）

- **工具面 = 只读族 + schedule_wakeup**（read/grep/glob/memory_search/goal/mission 读 + `schedule_wakeup`）；写/执行照常走既有 5 层权限管线，但 think-turn 内**默认不装载**写族——想行动必须先出结论、由后续轮（或更高授权档）执行。
- **脉搏预算 ledger**：主动行为独立记账（与夜移036 树预算并列的兄弟账本，共享记账单位），daily 硬顶，**fail-closed：无预算额度 → 心跳静默跳过**（不报错、不刷屏）。
- **安静时段 + 频控**（拍板默认）：quiet hours 23:00–08:00 本地时（纯判定）；max beats/day=12；min beat 间隔=30min；run 收口后冷却=10min；away-digest ≤1/日。频控独立于 token 预算——模板卡零 token 也占注意力。
- **wander beat（神游，主动思考的自由联想面）**：约 1/8 的 beat 不带实时信号——上下文元组改为**记忆采样**（召回特征随机取样，与当前亏欠/信号无关）。beam 仍有因（记忆行+时间特征），反表演红线不破；产出多为 silent（自言自语入 `pulse_thought`），偶发值得说的（arm/speak 走常轨门）。
- **三种落点**（think-turn 的产出三态）：
  1. **silent**（默认）：思考写通用道 `pulse_thought` 行（M35 §2 范式，append-only、load() 过滤出模型可见史——M24 前缀稳定 by construction）；**仅陪伴轮**作后缀投影供模型自省（MetaNote 投影范式；两态边界：任务轮永不携带 `pulse_thought` 后缀）。
  2. **speak**：带 `[脉搏]` 归因标注的通知 + 车道消息卡——诚实标注"这是它自己想的"，绝不伪装成用户轮。
  3. **arm**：申报 `schedule_wakeup` / cron（既有缝，think-turn 工具面里就有）——级联从此自续。

### P3 主动面

- 桌面宠物："思考中"可见状态（有信号→beat 时宠物进入 ponder 态；用户可点开看它在想什么——`pulse_thought` 行的面）。
- 车道：脉搏消息卡（[脉搏] 标注 + 信号来源 + "忽略/采纳"手势）。
- 设置：`mode: off（默认） / signal（信号驱动，默认档） / always`（每个空闲节拍都反思——贵，显式开）、quiet hours、daily budget。
- CLI：`/pulse [status|on|off|mode|quiet]`。

## 不变量（DNA 逐条继承，无新例外）

1. **Loop 纯度**：heartbeat = 又一种 steering 注入 + 空闲自启（cron 路径逐字复用），loop/state/transition 零改动。
2. **缓存法则**：注入 = 轮尾追加（det-48 前例）；`pulse_thought` 走通用道 + load() 过滤 + 后缀投影，前缀字节不动。
3. **诚实归因**：主动产出必带 `[脉搏]` 标注 + 信号来源；不伪装用户轮。
4. **预算 fail-closed**：脉搏账本独立、日顶、耗尽静默跳过；记账单位与夜移036 同源（缓存命中输入免费——奖励前缀缓存架构不变量）。
5. **权限不动**：think-turn 只装载只读工具面；任何写/执行仍过 5 层管线，且 think-turn 内的写请求 typed 拒（形态约束优先于权限放行）。
6. **默认关**：`mode: off` 是出厂态；"活"是用户显式给予的授权，不是默认。

## 确定性验收

- P1：信号目录各条目的判定表驱动测试（构造台账/通用道行 → 断言 beat/skip）；空闲自启走 steering 注入的路径测试（复用 det-48 断言：注入前后请求前缀字节相等）。
- P2：think-turn 工具面快照断言（写族不在数组内）；脉搏预算 fail-closed（耗尽 → 注入不发生 + 审计行）；quiet hours/频控判定表；三落点各一条端到端（silent 行入通用道且不出现在模型史；speak 带 [脉搏] 前缀；arm 建 wakeup 行）。
- P3：/pulse 命令族测试；桌面设置面 + ponder 态的 DOM/几何契约钉（0.3.78 教训：插结构层必带满格几何断言）。

## 决策点（已拍板的默认，用户可翻）

| 决策 | 拍板 | 可翻方向 |
| --- | --- | --- |
| 出厂默认 | `off` | 若产品定位（桌面 buddy）要求出厂即活，可默认 `signal` |
| 信号目录 v1 | mission-stall + goal-stall 两条 | 先只做 daily-review sugar（纯 cron，零新机制） |
| think-turn 能否 speak | 能（带标注+通知面） | v1 先 silent-only，speak 放 P3 后 |
| 外部事件源（git/webhook） | 不在 v1（monitor 已盖工作区内主场景） | 后续弧扩信号目录 |
| 方案 C（自发目标） | 缓，不做 | B 跑稳后另立弧 |
