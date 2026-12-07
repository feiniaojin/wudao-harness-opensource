# 117 — 借鉴弧 ε：事件订阅触发（file 盯梢 + webhook 回环）

来源 digest：`.superpowers/sdd/2026-09-15-perpetual-v7/digest-c.md` 候选 C3
（Cursor Projects beta 09-10 的事件订阅——monitor 信号源、检测到信号即自主行动；
订阅机制发布于 08-19，Projects 是产品化载体。比较裁决制——问题定义/优缺点/
超越点齐备才立项，纯 parity 不收。）本文档是对垒裁决记录与落地形状。

## 比较裁决表

| 件 | wudao 在位者 | 借鉴方方案 | 谁赢 | 引进决定 |
| --- | --- | --- | --- | --- |
| 触发源维度 | 定时任务（cron/at/every/weekly，M61 §4 + ω99-313/317/321/5a 成熟面：熔断、绑定会话续跑、busy 跳过落账、漏火补跑、缺火补跑、暂停/试跑/管理面板）——**触发源只有时间**。file-change.ts（M63-B）会盯文件但只投喂 hook 命令与 steering，不启动任务 | Cursor 事件订阅：盯 Slack 频道/PR 状态/计划，信号到达即委派行动 | 借鉴方（事件流维度确缺失：群里来了 bug 报告、文件更新了，用户只能自己盯着再手动起会话） | **触发源泛化，运行面零新造**：事件任务复用定时任务全部成熟面（同 spawn/continue 车道、同熔断、同 busy 跳过落账）；v1 收两个最常用源——file（fs.watch 工作区相对路径+防抖）与 webhook（回环 POST+token） |
| 防风暴 | cron 的 30s tick 天然限频；缺火补跑每 gap 一次 | Cursor 订阅未公开防抖细节 | 我们收窄得更严（自定纪律） | **同信号防抖窗 2s**（file-change.ts 的 cooldown 范式）：编辑器一次保存的 rename+change 事件串、webhook 发送方重试，窗口内首到即收其余吸收 |
| 安全面 | ui server 的回环纪律（v1-A：只绑 127.0.0.1、Host 白名单防 DNS rebinding、token 从不进 URL） | Cursor 走云（Slack/PR 集成在云端） | 不可比（形态不同） | **回环纪律原样移植**：webhook 监听只绑 127.0.0.1、Host 白名单 403、Bearer token（sha256+timingSafeEqual 恒时比较）、**默认关是结构性的**（没有生效的 webhook 任务就没有 socket）、token 必填（add 时铸造、随任务落库、rm 即吊销） |

## 落地形状

### 数据面（第 4 类触发）

- **`DurableSchedule` 加 `event` 家族**（schedules-model.ts）：`{type:"event",
  source:{kind:"file", path:"工作区相对路径"} | {kind:"webhook", token}}`。
  add 面收 token-less 输入形（`AddableSchedule`——token 在守护 add() 里铸造，
  唯一出生点，从不出现在调用方参数）；`validDurable` 加载侧：file 路径过
  `validWatchPath` 逃逸门（拒绝对路径/盘符/`..`/空），webhook 少 token 或
  短 token 的行按畸形丢弃（discardedAtLoad 说话，不静默留尸）。
- **纯层关门**（schedules-logic.ts）：`nextFireOf`/`durableNextFire` 对 event
  恒 undefined（没有「下次」概念）；`armMissRetry` 拒绝 event（事件无「火」
  ——漏火补跑语义不适用，调用侧 cron-only 门 + 纯层双保险）；`applyMissedFire`
  天然不触及（event 行永不物化 nextRunAt）；`describeScheduleHuman` 事件人话
  形（「当「docs/x.md」变化时」/「当收到 webhook 信号时」——收益语）。
- **行面加性**：`ScheduleListRow` 增 `triggerKind: "calendar"|"event"` 与
  `eventSource: "file"|"webhook"`（缺省 = calendar，老 server 行零崩）；web
  镜像（protocol-core.ts）同步；SchedulesPanel 的「下次」格对 event 行显示
  「等信号到达」且**不带「下次」前缀**（两种触发大类的词汇分野）；/schedule
  列表对 event 行说「下次：等信号」。

### 触发源基座（`schedules-events.ts` 新，275 行）

- `createEventSources({fire, notify, …缝})`：`reconcile(tasks)` 按现行表武装/
  退场——enabled 且未暂停的 file 任务各拿一个 `fs.watch`（锚任务自己的
  workspace；路径不存在/中途消失 → 一次 notify + 退场，fail-isolated 绝不
  拖垮守护，file-change.ts 纪律同源）；webhook 监听**当且仅当**存在生效的
  webhook 任务（rm/暂停最后一条即关 socket——默认关是结构性的，不是开关
  量）。防抖窗（`SCHEDULE_EVENT_DEBOUNCE_MS`=2s，测试缝可调）在基座层吸收
  原始信号；每个守护生命对端口占用只 notify 一次（不重试风暴）。
- webhook 监听（node:http，回环）：`POST /trigger/<8位任务id>` +
  `Authorization: Bearer <token>`（sha256 摘要后 timingSafeEqual——恒时且
  长度无关）；Host 白名单（127.0.0.1/localhost/[::1]——server 的 DNS
  rebinding 守卫同律）；非 POST 405、未知任务 404、错 token 401、对 token
  202（「信号已收」——跑不跑是守护的账）；body 只排空不消费（1MB 上限，
  超限断连）——**v1 预设任务原样跑**，body 变 prompt 载荷是后续弧。
- 端口：`WUDAO_SCHEDULE_WEBHOOK_PORT` 可覆写，默认 47610；绑定失败（占用）
  → notify 一次 + 监听保持关闭（fail-closed，地址回执如实说「收不到信号」）。
- token：add 时 `randomBytes(24).base64url` 铸造，随任务落库（重启不变——
  发送方配置不漂移），rm 即吊销；地址回执两处可取：add 回执一次 +
  `/schedule webhook <id>` 随时重取（token 常驻任务上）。

### 守护接线（schedules.ts）

- `persist()` 后 `sources.reconcile(tasks)`（add 新盯、rm/pause/熔断即时
  退场）；boot 时武装现行表并等绑定落定；`stop()` 关 watcher 关 socket
  （`closeAllConnections`——keep-alive 不留给宿主）。
- `launchRun` 的 `triggeredBy` 增 `"event"`（+`eventSource` 台账字段）：
  **不推进表**（事件是事实不是日程）、**照喂熔断**（对每次信号都失败的
  任务就是卡死循环，熔断必须管）、busy 跳过车道适用（信号落在绑定会话
  的运行中 → 通知 + 落账跳过，与 cron 同语义）；运行中任务收到新信号 =
  「⏳ 事件任务 X 收到信号，但上一次运行还没结束——本次跳过」+ 台账
  `mode:"skipped"`（ω99-321 复用——信号消耗、不排队）；暂停/熔断任务对
  信号静默丢弃（停用期间不欠新账）。
- `/schedule add watch <相对路径> <prompt>`、`/schedule add webhook <prompt>`
  两形；工具面 `schedule_add` 的 trigger schema 增 `event` 型（模型可自主
  建事件任务，回执即地址）。

## 与借鉴方的三点差异（超越/收窄声明）

1. **运行面零新造**：Cursor 的订阅带着自己的行动编排（coordinator 委派）；
   我们的事件触发只换「什么时候跑」，跑法完全走定时任务的成熟车道
   （spawn/continue/熔断/busy 跳过/台账/面板）——digest C3 说的「复用现有
   mission DAG 作为行动侧」在 v1 的对应物是复用调度运行面。
2. **默认关是结构性的，不是配置项**：没有生效的 webhook 任务时 socket 根本
   不存在（绑都不绑）——比「开关默认 false」更强（没有可忘记打开的开关，
   也没有可忘记关掉的端口）；Cursor 云形态无此对应物。
3. **收窄声明**：v1 不做 Slack/PR 集成（集成面大、鉴权复杂——digest 的
   缺点栏如实），只落 file + webhook 两个本地源；webhook body 不进 prompt
   （防注入面先关死，载荷化是后续弧的显式决策）。

## 工程纪律附记

- 新文件 `schedules-events.ts` 275 行（≤1000 目标 ~500 内）；测试
  `schedules-events.test.ts` 374 行；`agent-driver.ts` 仅 +4 行（6456 < 帽
  6470，无需改帽）；全部触碰文件 ≤1000 行（schedules.ts 865）。
- 六地雷照防：夹具全 tmpdir（mkdtemp）；未删任何用户文件；未碰
  file-size-discipline.test.ts（全绿实测）；未动 main、未 push（worktree
  隔离）；聚焦测试（全量用户门控）；207 ⚠️ 计数随源演进 473→485（事件
  触发的中文警语族 +12——全部带 CJK，英文族归零钉不受影响，计数注记随迁）。
- 测试台账：`schedules-events.test.ts` 16 件（纯逻辑 6：关门/人话/逃逸门/
  往返/解析/行面；file 车道 5：防抖+退场/暂停恢复/运行中跳过落账/熔断/
  路径不存在；webhook 车道 5：token 401/202+默认关结构性（先证没人听再证
  有任务才听）/busy 跳过落账/禁用域/落库 token）+ web 面板 2 件（模型
  等信号 + DOM 前缀分野）；调度族回归 14 文件 141 件全绿；web 调度族 3
  文件 26 件全绿。
- 已知环境事实（非本弧引入）：worktree 里 `pnpm tsc` 于 evals 包对
  det-47（slack 套件）报双路径类型冲突——pristine 树同样红（亲核：
  stash 后复跑同错），系 worktree 内 `wudao-harness` 包名解析逃逸到主
  checkout dist 的产物；det-48（调度套件）零错。
