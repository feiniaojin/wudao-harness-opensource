# 131 — defer_task 闲时车道设计（zcode off-peak 引进）

> 2026-09-29。来源：123 号调研裁决表第 1 项（zcode Off-Peak ★★★★★）。用户长程任务
> 方向的最后一公里产品面：「这件事不急，闲时帮我干了」——模型可托付、用户可不管。

## 1. 问题定义

现在的解法二选一：当场跑（占交互）或用户配 cron（心智负担）。缺一条**模型一句话
就能托付**的闲时执行车道：空闲时自动继续本会话跑完，无人值守语义（不问问题、
权限受限、防递归），配额停泊时自动改期。

## 2. 与 zcode 的对照（已验证的代码事实）

| zcode 语义 | 我们的对位 | 状态 |
|---|---|---|
| OffPeakCreate 继续本会话 | schedules origin 车道（`--resume <id>`，schedules.ts:262） | **已有** |
| 无人值守权限 | spawn 车道 WUDAO_SCHEDULE_RUN=1 deny-every-ask（schedules.ts:185 注） | **已有**（spawn 线） |
| 默认 yolo/最高档 | runtime tier（--provider/--model/--reasoning-effort/WUDAO_PERSONA） | **已有** |
| 配额类型化失败 | quota-park + missRetryAt 有界重排 | **已有** |
| ask_user 无人值守 | ask-user.ts 错误路径「decide yourself」+ 超时（:92/:101） | **已有** |
| **idle 触发**（队列+空闲判定） | 无（只有 at/every/weekly/事件） | **缺** |
| **模型工具面** OffPeakCreate/List | 无（schedule_add 是 cron 语汇） | **缺** |
| **offPeakTurn 工具 denylist** | 无（无人值守轮里模型仍可 schedule_add/continue_task） | **缺** |
| **UI 队列面**（queuePosition/idle 色） | 无 | **缺** |

## 3. 设计

### 3.1 触发模型（schedules-model.ts）

`AddableSchedule` 加第三族触发：`{ idle: { idleMinutes: number } }`（默认 15，钳
5–120）。一次性：fire 后任务进入 done（非 cron 前滚）；失败走既有 missRetryAt
有界重试。durableNextFire 对 idle 族返回「下一个 tick」（判定权在 daemon 的
资格检查，不在日历数学）。

### 3.2 空闲判定（schedules.ts daemon）

新 seam：`ScheduleDaemonOptions.lastActivityAt?: () => number`（宿主晚绑；缺席=
降级为只查 busy）。资格 = `!busy && now - lastActivityAt() >= idleMinutes`。
一次只跑一个 idle 任务（取出队首），跑完重新评估（可能连续跑空队列——但每火
之间 lastActivityAt 被火本身刷新，天然间隔）。

宿主接线：
- web/desktop（session-engine）：最后 submit/权限应答/run settle 的时间戳。
- headless：最后 run 结束时间。

### 3.3 工具面（tools.ts）

`defer_task(title, prompt, idle_minutes?, budget_tokens?, mode?)`：
- title/prompt 语义抄 zcode 的 schema describe（契约即文档）：「run 无人值守，
  显式说清交付物，别问问题」；「不得再排闲时/定时/交棒任务」。
- mode 缺省=托付（auto）；显式 "confirm"=ask 档（用户要求的确认门）。
- 自动盖 origin 章（121 范式：fire 即 resume 本会话）。
- 回执：「已排入闲时队列——空闲 ≥N 分钟后自动继续本会话」+ 队列位。
- `defer_list` 只读面（队首/状态）。

### 3.4 无人值守轮的工具纪律（offPeakTurn 对位）

fire 旗标（env `WUDAO_DEFER_RUN=1`，与 WUDAO_SCHEDULE_RUN 并列）贯穿两车道：
- spawn 线：已有 deny-every-ask 照旧。
- origin/continue 线（活 driver）：本轮 canUseTool 之上叠 deny 名单
  {schedule_add, defer_task, continue_task}（诚实拒绝文案：闲时轮不可再排程，
  防递归）；ask_user 注入短超时（60s）→ 既有「decide yourself」路径自然接管。
- 拒绝文案给可恢复出路（zcode 律）：「等用户在场时再排」。

### 3.5 UI 面（web）

- SchedulesPanel 加「闲时」段（idle 任务：🌙 标记+状态 queued/running/done+
  队列位+立即试跑）。idle 色走 text-3 安静档（zcode 用独立色区分于定时绿——
  我们用图标区分即可，不加色）。
- 状态帧/idle 队列有任务时 statusline 一枚 🌙 N。

### 3.6 边界（诚实）

- 系统级 idle（合盖/锁屏）不测——会话级空闲即 v1 语义；LaunchAgent 线不变。
- 并发：idle 火与用户同时动手——busy 检查在火前，火后用户 submit 走正常
  steering（同车道既有语义）。
- 不做跨会话闲时池（v1：任务属于创建它的会话，origin 绑定）。

## 4. 弧切分

- 弧 A：模型+daemon+工具面（schedules-model/schedules.ts/tools.ts + 测试）。
- 弧 B：web UI 面（SchedulesPanel 闲时段+statusline 徽标+协议镜像）。
- 弧 C：硬化（offPeakTurn deny 名单+ask_user 超时注入+防递归钉）。

## 5. 验收

- 集成：defer_task 排入 → 模拟空闲（lastActivityAt 注入）→ 火自动起 → resume
  本会话续跑 → done 落台账；忙/未到时不火。
- 纪律：闲时轮里 defer_task/schedule_add/continue_task 拒绝+文案；ask_user 超时
  自决。
- 回归：schedule 三件族+origin/continue 族既有测试零漂移。
