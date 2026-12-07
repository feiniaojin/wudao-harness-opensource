# 116 — 借鉴弧 α：交互域三件（澄清 chips / steering 未读撤回 / 漏火有界重跑）

来源 digest：`.superpowers/sdd/2026-09-15-perpetual-v7/digest-c.md` 候选 C1/C2 +
`digest-b.md` 候选 C1（比较裁决制——问题定义/优缺点/超越点齐备才立项，纯 parity 不收）。
本文档是三件的对垒裁决记录与落地形状。

## 比较裁决表

| 件 | wudao 在位者 | 借鉴方方案 | 谁赢 | 引进决定 |
| --- | --- | --- | --- | --- |
| α1 agent 中途澄清 | `ask_user` 工具（M34 §1）已有阻塞问答+选项+120s 超时+fail-closed，但 **`wudao ui`（桌面主面）从未接线**——AskUserCards 组件自诞生即「tested and ready for the v1.1 seam」而无触发器；审批面 chips 只管权限；/btw 是用户→agent 方向 | Codex 0.154 中途内联问答（建议选项或自定义文本，不丢主草稿） | 借鉴方（触发器维度确缺失；但等待机制/工具契约/Fail-closed 族都是我们的更强） | **接线不造第三套**：复用 ask_user 的等待机制（工具自己的 Promise race + 120s）与历史契约（tool_use+tool_result），只补「停泊园→状态帧→WS op→卡」一截 |
| α2 steering 未读撤回 | 排队消息屏上只显一次（0.3.81 收口）+ take()/结算 drain 只消费不回退；**简单面的 parked chips 有放弃钮但那是客户端本地离线队列**（App state，flush 一次一条），从未覆盖服务端 steering 队列 | CC 2.1.269 Web 端撤回未被读取的排队消息 | 借鉴方（服务端队列的撤回面确定没有） | **CAS 撤回**：`recallSteer(index, text)` 同帧对相符才删（advanced-mode 弧的 CAS 短路先例），已消费/错帧 → false；撤回在 flush 前=零 token 零历史字节 |
| α3 漏火有界重跑 | fire-once/no-catch-up + boot 缺火补跑（ω99-313 applyMissedFire——「没 fire 过」的补，每 gap 一次）+ turn-retry 阶梯（只管瞬态错）；**「fire 已消耗但从未到达模型」的持续宕机窗口无任何机制** | hermes ec58e08a35：瞬态错 AND `session_api_calls==0` 双条件、梯子 5/15/30min≤3 次、不晚于 next_run_at、仅 recurring | 借鉴方（可靠性洞可证：夜里 3 点的 cron 撞上 VPN 断连=丢一整天） | **收窄引进**：最多 1 次、单一 5min 延迟；判据比 hermes 更严——不数 API 调用，子进程自己盖 `WUDAO_MODEL_UNREACHED` 类型化章（瞬态 provider 死 AND 零 reasoning/assistant 字节=零工具副作用），daemon 只信章绝不解析输出猜 |

## 落地形状

### α1 Agent 中途澄清 chips（Codex 0.154 思想）

- **`packages/cli/src/driver/ask-user-park.ts`（新，136 行）**：
  - `createAskUserPark`——停泊园状态机。`askUser(question, options)` 停泊成
    `PendingAskUser`（问题+选项 chips+自由输入面），`answer(text?)` 带 文
    =resolve、空/缺=reject「自行决定并继续」（不丢任务状态——run 从未中断，
    工具收到 error 结果按既有契约自己决策）；自清计时器镜像工具自己的
    ASK_USER_TIMEOUT_MS（迟到回答 resolve 已 settle 的 promise，无害）；双停泊
    fail-closed（ask_user 本就 isConcurrencySafe:false）；`rejectPending` 是中断道。
  - `createAskUserLane().mount(port, driver)`——端口挂载：getStatus 合并
    `pendingAskUser`、`answerAskUser` op、α2 的 `recallSteer` 直通、interrupt 先
    解散停泊（denyPendingAsk 同姿态）；停泊/清空触发自己的订阅者（server 的
    pushState 骑 subscribe，驱动本身无状态变化不会自发 emit）。
- **接线（ui.ts）**：主会话 `topLevelTools: [createAskUserTool({ askUser:
  askLane.park.askUser })]`（M34 §1 的顶层尾位——Slack refusal ask_user 与 one-shot
  交互 ask_user 同缝同纪律；精灵车道不挂=诚实降配，fail-closed error 结果）；
  `driver: askLane.mount(withSettingsOps(...), driver)`。
- **协议**：状态帧 `pendingAskUser?`（OPTIONAL——老 server 无字段→无卡零变化）；
  op `answerAskUser(answer?)`（vaulted——重放对 moved 队列的错杀面与 α2 同律）。
  PROTOCOL.md 两行入档。
- **web**：AskUserCards 增 `inline` 形（`.ask-card`——permission-card 的槽位姊妹，
  accent 调而非 warn：提问不是风险，AgentRootCard 信息卡先例；无 scrim、对话可
  见、composer 存活——settings-trial r7 的内联律）；高级面在 PermissionModal 槽
  位下渲染（权限卡同时停泊时权限优先——副作用先门控）；简单面在聊天流内渲染。
  老服务器缺字段=静默无卡。
- **M24 声明**：澄清问答进历史沿用 ask_user 既有契约（tool_use + tool_result，
  轮界追加、纯后缀）；零新历史形状、零 system prompt 变更、零前缀代价。选项文案
  永不进 prompt 前缀（digest C2 的纪律）。

### α2 steering 未读撤回（CC 2.1.269 思想）

- **驱动面（agent-driver.ts）**：`recallSteer(index, text): boolean`——CAS：同帧
  的 `queued[index] === text` 才删（帧到按钮点之间队列被动过的错杀面：drain 消费、
  settle 开跑、park-back 回头都不误伤）；只动 USER 队列（systemSteerQueue 与
  cron/peer/childMail/monitor 低优先车道不是用户的话，永不可撤——它们也不在
  queued 数组里）；撤回即 `↩ 已撤回排队消息:…` 历史 notice（晨证纪律）+ emit。
  contract.ts 类型入档。
- **TUI 面**：`/recall [n]`（recall-core.ts——/find 的 TUI 自有命令先例：拦截在
  parseReplCommand 之前，不进驱动路由并集）；裸命令=撤最后一条（最可能是误发），
  `/recall <n>`=第 n 条；菜单条目入列。REPL 无用户 steering 队列（直驱 loop），
  不做臂、从不广播此名。
- **web 面**：LiveArea/SimpleTurnStatus 的 ⏳ 行各带 `↩ 撤回` 钮（parked-chip
  drop 的视觉家族）；点击带 `(index, text)` 上抛（CAS 对的原料）。无 onRecall
  prop 时字节不变（老面零扰动）。
- **协议**：op `recallSteer`（vaulted+retriable 双面镜像钉）；撤回发生在 flush
  之前——零 token 零历史字节（digest C1 的「连 token 都不花」兑现）。

### α3 定时任务漏火有界重跑（hermes 思想）

- **子进程章（one-shot）**：`oneShotRunFacts.reachedModel`——runReal 事件循环把
  任何 reasoning/assistant 增量的到达记盒（reasoning 也算：模型被接触过即不盖
  章——重复计费面诚实排除）；`main().catch` 里死亡时若盒空且
  `classifyTurnRetryError(err) ∈ {429, 5xx, network}`（瞬态词汇表；4xx 认证错不
  盖——配置问题补跑只会重复失败），stderr 盖 `WUDAO_MODEL_UNREACHED=1`。章与
  调度无关（任何 -p 运行都盖）——「本次运行零模型接触、零工具副作用」的诚实
  回执。hermes `session_api_calls==0` 的 wudao 对应判据。
- **武装（schedules-logic.ts 纯层）**：`armMissRetry(task, fireAt, now)` 四门——
  仅 recurring（`at` 一次性失败即失败，没有下一周期可期待）；无在途补跑（不叠
  堆）；任务活着（未暂停未熔断）；补跑时刻严格早于下一自然 fire（hermes「不晚于
  next_run_at」——自然周期都到了补跑只添乱）。
- **守护（schedules.ts）**：spawn 车道失败且输出含章 → 武装 `missRetryAt`（存
  储字段，**durable**——宕机窗口吃不掉它：daemon 重启后 tick 照发）；通知抑制
  （hermes「重跑期间不发失败通知」的对应件）：此刻说「模型不可达，约 N 分钟后
  自动补跑」而非失败行；台账 `missRetryArmed: true`。tick 到点以
  `triggeredBy: "miss-retry"` 发射——与 manual 同为不推进表（它重试的 fire 已被
  消耗并前进过）、照喂熔断器、**其自身失败永远不再武装**（有界性靠车道身份不靠
  计数器）。暂停/停用视为弃权（弃补不欠新账）；/schedule 列表带「补跑」行。
- **对齐缝**：ω99-313 的 applyMissedFire（boot 缺火补跑）管「没 fire 过」，本件
  管「fire 过但没到达模型」——判据互斥（后者必须见过 advanceAfterFire 的前进），
  不打架。

## 与借鉴方的三点差异（超越/收窄声明）

1. **α1 没有第三套等待**：Codex 的 inline QA 是它自己的机制；我们把现役 ask_user
   的等待（工具 race + 超时 + fail-closed 族）原样复用，只补传输层一截——工具
   契约（M24 形状）零变化。
2. **α2 的 CAS 语义是 CC 没有的**：CC 的撤回是单一前端状态；我们的队列横跨
   TUI/web/断线重连/多帧刷新，index+text 同帧对相符才删是分布式竞态下的正确面。
3. **α3 判据比 hermes 严**：不数 API 调用（wudao 的 spawn 子进程是黑盒），让子
   进程自己盖类型化章——零模型字节=零工具副作用的可证判据；且收窄为最多 1 次
   单一延迟（hermes 3 次梯子对 30s tick 的守护是重炮）。

## 工程纪律附记

- 顺带拆分四件（文件行数棘轮「把压力推向拆分」，file-size-discipline.test.ts
  未动全绿）：memory-signature.ts（agent-driver 闭包外提，6381 帽腾位）、
  commands/perms.ts（perms 子命令模块化，plugins-command 家族位）、
  server/placeholder.ts（占位页静态串）、web protocol-commands.ts（模型/语言
  chip 命令构造族）。全部纯搬家，行为逐字节一致。
- 六地雷照防：未删任何用户文件（夹具全 tmpdir/内存）；未碰 file-size-discipline
  测试；新文件全部 ≤1000 行（最大 ask-user-park.ts ~160）；未动 main（worktree
  隔离，未 push）。
- 测试台账：α3 10 件（schedules-miss-retry）+ 调度族 97 件全绿；α2 4+3 件
  （steering-recall / arc-alpha-ops）+ 协议钉（protocol.test 67 面额、
  flow-visual 红纪律枚举 +`.recall:hover`）+ web 邻面 239 件全绿；α1 7+7 件
  （ask-user-lane / arc-alpha-surfaces）。
