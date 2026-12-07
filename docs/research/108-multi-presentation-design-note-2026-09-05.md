# 108 · 多 presentation 单 worker 设计 note（pi C11 映射裁决）

> ω99-89 · 2026-09-05 · base main @0b3870e6 · queue 105 row 14（pi C11，P2/L）
> 定位：**设计预研，零代码**。回答「wudao 若要同一 session 多前端（desktop+web+TUI）同看同驱，单 worker 怎么设计」，给未来立弧留宪法线。本文不推翻 queue 105 §4 已裁（实验轨道整体不移植），只做三件盯守物的精化与映射。

---

## 1. 产品形态

### 1.1 是什么

一个 session 同一时刻仍只有**一个活驱动进程**（worker），但允许多个**表现层**（presentation：desktop 窗口、浏览器 tab、TUI、未来的 Slack 面）同时附着到它：各自拿到「快照 + 增量事件」，任意一个都能提交/打断。**不是放开双写**——所有写仍经 worker 一条路。pi 的表述：每个 presentation 是无状态副本，lane/harness/registry 留在 worker 侧（`pi/packages/coding-agent/src/experimental/mini/worker/lane-service.ts:4-6` 头注释原文）。

### 1.2 wudao 现状（亲读，@0b3870e6）

wudao 是**每前端一 driver**，没有 attach 语义：

- **桌面**：Tauri shell 每个 app 会话 spawn 一个 sidecar（独立编译的 wudao-server，Node SEA），window 导航到 sidecar 宣告的 URL，窗口退出即 SIGTERM→SIGKILL sidecar（`apps/desktop/src/sidecar-protocol.ts:1-17`）。一个桌面窗口 = 一个 driver 进程。
- **web lane**：`startUiSession` 组合 engine + WS server，「the WS server relays the driver to the browser」（`packages/cli/src/ui.ts:3-7, 15`）。driver 注入 server 为 `UiDriverPort`，server transport-only 不持有 agent 逻辑（`packages/server/src/index.ts:1-8, 25`）。
- **单客户端硬门**：第二个 WS 连接直接 `CLOSE_SINGLE_CLIENT=4000` "another client is already connected"（`packages/server/src/index.ts:21, 444-447`）——**连同一 server 的第二个 tab 都进不来**，这是 attach 目录要替换的准确缝。
- **跨进程**：第二个驱动进程对同 session 的 run 被 `.leases/<id>.json` 拒绝，回执携带有者身份 `{pid, at}`（`packages/core/src/session/lease.ts:24-47`）；driver 的 run gate 在每次 run 起点 acquire（`packages/cli/src/driver/agent-driver.ts:2220-2231`）。
- 会话共享只经 JSONL：append-only store + torn-tail heal（`packages/core/src/session/store.ts:125-164, 210-221`）+ resume 链（`packages/core/src/session/branch.ts:375-382`）+ 孤儿 tool call 修复（`packages/core/src/session/validate.ts:90-122`）。**没有**第二个前端「看同一活 run」的任何通道。

### 1.3 谁需要它

产品范围的长线需求（CLAUDE.md §2.1「多 agent、可观测、部署」）：在 desktop 上启动长 run，从 web/手机同看进度并偶发 steer；或运维面旁观。**当前无真实用户病例**（见 §5），这是架构储备不是缺口。

---

## 2. pi 范式（源码实形状）

### 2.1 拓扑与 attach 目录（SessionRouter）

pi 实验轨道的会话面分三层：presentation（client 连接）→ server 进程（`SessionRouter`）→ 每会话一个 worker 子进程。核心数据结构即「lease→attach 目录」：

- `HostedSession { id, handle, attachments: Set<ClientAttachment> }` ——**一个 session 的宿主条目挂着 N 个客户端附着**（`pi/packages/server/src/session-router.ts:20-24`）。
- `ClientAttachment { id, client, session, operations, acquiring?, lease?, releasing? }` ——每个附着持有一份从 worker 拿到的 **lease**（`session-router.ts:10-18`，`lease?: RoutedSessionAttachment` 在 :16）。
- 附着流程 `attachClientNow`（:160-197）：acquire HostedSession（`openingSessions` 去重防并发开双 worker，:262-274）→ 造 attachment → `hosted.handle.attachClient(context)` 拿 lease → `publishAttachment(client, {serverId, sessionId, attachmentId})` 告知客户端其附着 id。
- **配对校验**：此后该客户端的每个服务调用必须带匹配的 `{sessionId, attachmentId}`，否则 `SessionNotAttachedError`（`requireAttachment`，:224-232）；调用经 `attachment.lease!.invokeService(...)` 走（:207）。
- 释放 `releaseAttachment`（:234-252）：先 `Promise.allSettled(attachment.operations)` 排干在飞操作，再 release lease，再清目录+publish `undefined`。worker 意外终止时 `invalidate` 把该 session 的全部附着逐个释放（:302-311）。
- 一客户端至多一附着：换 session 先释放旧附着（:162-166），`attachmentsByClient` 是单值 Map（:38）。

### 2.2 worker 侧：一进程一会话 + 需求目录 + 退休再谐

- **单写者是文件锁**：worker 启动即 `lockfile.lock(metadata.path, { stale: 2_000, update: 1_000, ... })`，拿不到就重试至 8s 上限（`pi/packages/coding-agent/src/experimental/session-worker.ts:533-538`）；`releaseOwnership` 在资源关闭序列的最后一步（:511）。manager 侧另有 `#workersBySession: Map<path, WorkerRecord>` 保证一个 session 路径只起一个 worker（`session-worker-manager.ts:106`，`openSession` 复用 existing/pending，:178-190）。
- **需求目录**：worker 侧的 `WorkerLifecycle.#demands` 以 `serverConnectionId\0attachmentId` 为键记活附着（`session-worker.ts:464-465, 195`）。每个操作入队前 `beginRequest` 校验其 scope 命中活需求，否则拒（:244-254）——**写路径的门是需求目录，不是锁**：锁保进程独占，目录保「这个 server 世代还有人在乎我」。
- **退休再谐**（`#reconcile`，:302-314）：仅当「需求已初始化 ∧ 退休_hold=0 ∧ 无活 run/compaction/navigation ∧ 需求目录空」才退出。grace 双计时：启动后 10s 无任何 demand 即退（`DEFAULT_INITIAL_DEMAND_GRACE_MS`，:317），server 断连后每个 demand 30s 孤儿宽限再删（`DEFAULT_ORPHAN_DEMAND_GRACE_MS`，:318）。run/compaction/navigation 的起止由 harness 事件直接驱动（:609-625），fault 即退（:625）。

### 2.3 两阶段配对第一义：attach 的两阶段握手

attach 不是「连上就算」，是**乐观记账 + 确认 + 补偿**的握手：

1. **阶段一（乐观）**：manager 先 `attachmentId = randomUUID()` 并加入 `worker.attachmentIds`，再发 `session_demand {requestId, attachmentId, attached}`（`session-worker-manager.ts:212-313`；超时 `WORKER_DEMAND_TIMEOUT_MS=5s`，:37）。
2. **阶段二（确认）**：worker 应用 `setDemand` 后回 `demand_applied`（带 attachmentId+attached），manager 用 **requestId+attachmentId+attached+token+sessionKey 五元组**匹配确认（`session-worker-manager.ts:555-571`）；对不上即丢弃。worker 侧拒绝路径回 `demand_rejected`（`session-worker.ts:705-712`）。
3. **补偿**：ack 超时 → manager 反向发 detach demand 收回乐观记账（`#reconcileDemandTimeout`，`session-worker-manager.ts:757-786`）；补偿也失败 → 杀 worker（同函数 :769）。attach 失败时 `attachmentIds.delete` 回滚（:216-218）。router 侧同理：`acquiring` 与 `lease` 分离，`releaseAttachment` 里 `lease ?? (await acquiring)` 兜底在途附着（`session-router.ts:240`）。

**为什么必须两阶段**：attach 消息可能丢/延迟/乱序（coordinator 是 unix socket 中继），而 worker 的生死由「需求目录是否为空」决定——若把「发出 attach」当「已附着」，一条丢失的 detach 就会让 worker 永活或永死。握手让两侧目录**最终一致**，且以 worker 的 `demand_applied` 为准。

### 2.4 两阶段配对第二义：快照/事件配对（无缺口无重复）

多端一致的正确性核心。pi 把它做在 harness 的 watch 原语里，presentation 侧零成本：

- `BufferedEventWatcher` 三态 `buffering → started → unsubscribed`（`pi/packages/agent/src/harness/events.ts:182`）：订阅后事件先入 `buffer`（:262-264），`start(listener)` 一次性排干缓冲再转直通（:198-207，且仅允许 start 一次，:199）——**快照与事件流之间无缺口、无重复**，因为快照捕获与缓冲开启同构。
- 消费面：mini 的 `LaneService.watch(presentationId)` 拍快照（session 三元组+lane 快照+models 状态）返回 `{subscriptionId, snapshot}`，`start(subscriptionId)` 才开始投递「排干快照后缓冲的事件」（`pi/packages/coding-agent/src/experimental/mini/worker/lane-service.ts:39-66`）；watch 了不 start 会无界缓冲，注释明示（:55）。
- **resnapshot**：客户端要新快照时不是「重放全量」而是 epoch 化——事件按 epoch 过滤，`dropping`（旧 epoch 事件丢）→ `markResnapshotBoundary` → `holding`（新事件攒着）→ 新快照落地后把 held 按序补投（`events.ts:209-244`）。这是「换世代不换订阅」的细粒度恢复。

### 2.5 盯守物三件在 pi 的实形状（与 §4 对齐用）

- **operation 级原子性**：`parseTransaction(line)` 一行 = 一组写（单写裸对象、多写数组，`pi/packages/agent/src/harness/session/jsonl/storage.ts:69-77`；序列化 :79-81）；回放 `replayCommitted(parseTransaction(line))`（:204）。
- **deferred provider redemption**：`DeferredHandle {provider, modelId, api, id, expiresAt?, pollAfterMs?, data?}`（`pi/packages/ai/src/types.ts:410-420`）持久在 assistant 消息上（`stopReason: "deferred"`，:406/:441）；恢复侧 `recoverDeferredPoll`「在新鲜 id 下替换一个孤儿未知结局的 poll」（`pi/packages/agent/src/harness/runtime/drive/deferred.ts:269-275`）+ `recoverCancelledAssistantEffect`「在保留 id 下合成结算被取消的孤儿 assistant/deferred 效应」（`pi/packages/agent/src/harness/runtime/drive/recovery.ts:86` 起）。
- **两阶段配对**：如上 §2.3（attach 握手）与 §2.4（快照/事件配对）两义——queue §4 说的「两阶段配对」指后者（findings C11 原文「快照/事件两阶段配对」），前者是 attach 目录自身的正确性件。

---

## 3. wudao 映射（落到 SessionStore / lease / driver）

### 3.1 单写者 lease 不让位——「拒绝变指路」

pi 的解法不是放松单写者，而是**把「谁在写」从拒绝理由变成路由地址**。wudao 的对应物现成度出奇地高：

- wudao lease 文件已携 `{pid, at, gen}`（`packages/core/src/session/lease.ts:133`），拒绝回执已带 `{pid, at}`（:43-47, :57-59）——**pid 就是持有进程的地址**。第二表现层被拒时，回执即可指路「连到持有进程」。
- **但有一处真实缺口（T0 亲读发现）**：`readLock` 只解析/校验 `pid/at/gen` 三字段、丢弃其余（lease.ts:95-97），而持有进程的 WS 地址是 `<port> + <token>`（sidecar 协议，`apps/desktop/src/sidecar-protocol.ts:6-10`）——**pid 不是可连地址**。若要指路，lease 文件需增补可选 `attach` 字段（port/token），且 `readLock` 需透传之。这是纯增量（旧锁文件无此字段=无指路能力，行为不变），但意味着 lease 写路径与读取面都要动——**不是零成本**，记为未来弧的必改点而非本文臆改。
- 死持有者照旧被 steal（rename + read-back verify，lease.ts:147-158），attach 地址随锁文件换代——无需独立的心跳协议。

### 3.2 attach 目录的 wudao 对应物：server 从单客户端到目录

wudao 的 server 已经是 transport-only 的 UiDriverPort 中继（`packages/server/src/index.ts:1-8`），attach 目录的第一步**不需要动 driver**：

- **同进程多 tab（第一档）**：把 `:444-447` 的单客户端门改为客户端目录——每个连接一个 `clientId`，鉴权后各自走「全量 history replay（reset:true，现状 :472）+ 增量 onHistory 扇出 + status 快照」。UiDriverPort 的 `subscribe/getStatus/getHistory/onHistory` 本就是广播形（index.ts:26-30），扇出是 server 侧 N 份中继，driver 无感。提交/打断是幂等 op，多客户端天然共享（谁先答 permission 谁生效——**多客户端并发答 permission 的仲裁是这一档要设计的点**，pi 用 `answerPermission` 单值没有此问题因为它只有一个 presentation 类型）。
- **跨进程多前端（第二档）**：desktop（持有 lease 的 sidecar）+ 另一进程的 web/TUI。两种拓扑取舍：
  - **(a) 副本进程只读尾随**：非持有者不开 loop，直接 tail JSONL（store 的 append-only + torn-tail heal 恰好使 tail 安全，`packages/core/src/session/store.ts:210-221`）渲染历史——但**活 run 的 status/流式进度不在 JSONL 里**（run 中间态在 driver 内存），只读尾随看得到历史看不到「正在发生」。
  - **(b) 副本连持有者的 server**：需 §3.1 的指路字段 + 持有者 server 升级为多客户端（第一档的目录）。steer/提交经持有者的单 loop 单 serializer。
  - **(c) pi 形（server 常驻，worker 按需起停）**：wudao 无常驻 server 惯例（sidecar 生命周期=窗口生命周期，sidecar-protocol.ts:11-12），引入常驻层与「懒启动优于常驻」的 findings 裁决相反——**不取**。
- **配对校验的对应物**：pi 的 `{sessionId, attachmentId}` 双令牌（session-router.ts:224-232）在 wudao 形里 = 首帧 auth 之后再无绑定（单客户端时不需要）；多客户端档需要给每个 op 帧带上 `clientId`/`attachmentId` 令牌防串线——protocol 面（PROTOCOL.md + `packages/web`）有对应改动面，纯增量。

### 3.3 两阶段配对的 wudao 对应物与差距

wudao 现状的「快照+事件」形是 **auth → 全量 replay → 增量**（index.ts:472 + onHistory）。它与 pi 配对的差距恰是**两阶段**：

- 现状没有「快照捕获与事件订阅的原子性」：`getHistory()` 快照与 `onHistory` 增量之间若有 append 发生，客户端要么丢一条要么重复一条（单进程内事件循环串行性掩盖了这一点——replay 与订阅都在同一 tick 链上时无害；跨进程/重连时就是缺口）。
- pi 的答案是 `BufferedEventWatcher`（§2.4）：订阅即缓冲、start 才排干、epoch 防 resnapshot 撕裂。wudao 若做第一档（同进程多 tab），驱动面已有串行队列（store 的 promise-tail），**在 driver 的 history 通知缝上做「先订阅后快照、缓冲到快照发出」** 是同构小改——这是「两阶段配对是唯一必携件」（findings C11）的落点。
- **重连恢复**：pi 有细粒度 resnapshot（epoch + boundary + held 补投）；wudao 的粗粒度等价物是「重连=重新 auth=全量 replay」——正确性成立（幂等），带宽代价高。**粗粒度即可满足 wudao 的产品形态**（会话历史 MB 级，非 pi 的远程多端场景），细粒度 resnapshot 判为不携。

### 3.4 配对恢复与 resume 链的交互

持有者死亡（崩溃/被杀）时：lease 因 `kill(pid,0)` ESRCH 判死被 steal（lease.ts:74-82, 147-158）→ 新驱动者 `load()`（healQuietly 顺带修 torn tail，store.ts:210-221）→ `repairOrphanedToolCalls` 补合成 tool result（validate.ts:90-122）→ `resumeChain` 取活跃链（branch.ts:375-382）。**表现层恢复与此正交**：附着者只感知「连接断了」，重连时要么指路到新持有者（§3.1 字段），要么全量 replay。append-only + 单写者保证「重连后看到的历史前缀 == 断开时看到的前缀」——这是无需 pi 式配对恢复协议的根本原因，也是 M5 模型的红利。

### 3.5 与 M24 / append-only / 前缀缓存的交互

- 表现层**不在模型路径上**：多 tab 扇出的是 history/status 通知，ModelInput 序列化与 cache 前缀完全不经表现层，M24 不变量零触碰。
- 第二表现层的 steer/提交进的是**同一个 worker 的 loop**（单 serializer、单一 canonical 序列化），对前缀缓存是普通用户轮——无冷轮代价。
- 反面即红线：若未来任何人想「让第二驱动者并发写」，将同时破坏 lease（run gate）、M24（append-only 单序）与 repair（孤儿 tool call 语义）三层——**attach ≠ dual-drive 是本 note 的第一条宪法线**。

---

## 4. 三件盯守物对齐（queue 105 §4 :150-154 精化，不重复立项、不推翻已裁）

### 4.1 operation 级原子性（parseTransaction）——盯守继续，wudao 已有半解

pi：一行 = 一组写（storage.ts:69-77），torn tail 愈合时**整组丢弃或整组保留**，多 entry 落盘是文件天然原子单元。wudao：`writeLines` 批量 = **一次读+一次 gate+一次 verdict+一次写**（ω99-80，store.ts:264-286），单 entry 的 `writeEntry` 是其 N=1 形——但 N 行是 N 个物理行，torn tail 愈合到「最后一个完整行」（store.ts:125-139 注释：crash mid-append 只能损坏最后一行）——**行间断尾 = 批内前半已落、后半丢失**，不是组级原子。若未来真需要「compact 边界 + 首条消息」一组原子落地，pi 形（一行数组）是现成范式但改行格式；wudao 形（批内行粘联成单行 append 或 verdict 扩展）也可。**弧尺寸 S**，触发判据与 §5 独立（compaction 崩溃一致性病例）。

### 4.2 deferred provider redemption（b37834b69）——无对应面，纯储备

pi 的完整链：provider 层 `DeferredHandle` 持久在 assistant 消息（types.ts:410-420, 441）→ drive 层 poll 语义（deferred.ts:103 `at === "deferred.suspended" ? poll+1 : poll`）→ 恢复层孤儿 poll 替换 + 取消效果合成结算（recovery.ts:86 起）。「模型不可用=放弃而非死等」的姿态对 wudao 后台任务族（标题、refine）抗崩溃恢复有参考价值，但 wudao 的 provider 面（OpenAI 兼容/悟道/DeepSeek/GLM/Qwen）**没有任何 deferred 语义端点**，且 wudao 后台任务族尚未有「跨进程崩溃恢复」的需求病例。**弧尺寸 M（若做），现不立。**

### 4.3 两阶段配对——多 presentation 弧的唯一必携件

如 §3.3：wudao 粗粒度版（重连全量 replay）已正确，细粒度缺口只在「快照/订阅原子性」。若立多 presentation 弧，**快照先订阅、缓冲后排干**是必携正确性件（pi `BufferedEventWatcher` events.ts:165-207 为范式）；resnapshot/epoch 判不携（wudao 非远程多端场景）。**弧尺寸：随多 presentation 主弧 S 增量，不独立成弧。**

---

## 5. 触发判据（何时才立弧）

**立的信号**（出现任一真实病例再立项，非架构推演）：

1. **desktop + web/TUI 同 session 并发看+驱动的用户病例**（「desktop 起长 run，web 同看并 steer」）——最直接的第二档需求。
2. **同进程多 tab 需求**：用户报告「想在两个浏览器 tab 开同一会话」被 `CLOSE_SINGLE_CLIENT` 拒（index.ts:444-447）——第一档（纯 server 目录化）即可满足，弧尺寸 M。
3. **运维/旁观面**：需要「只读旁观活 run」的角色出现——先走 §3.2(a) 只读尾随的廉价路（连 JSONL tail + status 快照缝），不值得全 attach 目录。

**现判不建的理由**：wudao 三前端（desktop/web lane/CLI TUI）各自独立 driver 的现状覆盖了全部已观察用法；无第二表现层并发驱动的报告；sidecar 生命周期=窗口生命周期意味着「desktop 双窗口同 session」今天就被 lease 诚实拒绝且无人抱怨；引入 attach 目录要动 server protocol + lease 读面 + PROTOCOL.md，是 L 尺寸换零已证需求。

**若立弧的既定路线**（本文宪法线）：第一档（同进程 tab 目录 + 快照/订阅原子化）先行验证 UiDriverPort 扇出无损；第二档（跨进程指路）依赖 lease 增补 attach 字段；pi 的常驻 server 拓扑与 resnapshot 细粒度恢复**明确不取**；§4.1 组级原子性独立判据独立弧。

---

## 6. 结论

**note 级裁决**：多 presentation 单 worker = 「lease 拒绝变指路 + server 单客户端门变 attach 目录 + 快照/订阅两阶段配对」三件套，全部可增量落在 wudao 现有 SessionStore/lease/UiDriverPort 骨架上，单写者与 M24 不变量全程不动；**现无触发信号，不建弧**，本 note 即 queue 105 row 14 的收口。
