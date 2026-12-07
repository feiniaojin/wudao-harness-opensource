# 126 — 持久子会话（durable child session）设计文档（2026-09-26）

> 输入：125 报告 §5（多会话协调）的裁决——D5「持久子会话 worker」与 D6「持久消息板」
> 是五层合同里最大的缺口面，且**属产品范围决策，应单独立项论证，不在实现弧搭车**
> （125 §6.3 落地序第 8 条）。本文即那份论证：需求场景、三仓对比、wudao 设计建议、
> 工作量与依赖、以及不做的红线。**纯设计，不含代码。**
>
> 结论先行：**该做，但分两期**。一期（durable sidechain + 父重启 re-attach）是
> 现有基建的收口，不是新架构；二期（持久消息板 + 活动上卷进 goal report）骑
> teams 板与 goal-runtime 的现成面。两期都不引入 per-session 进程树（125 红线）。

---

## 0. 一句话总览

| 维度 | 现状 | 目标 |
| --- | --- | --- |
| 子代理的持久单位 | sidechain JSONL 已持久（M30 §C），但**身份只活在父进程的 registry 里**——父重启即孤儿 | 子会话 = **durable session**（独立 id + descriptor + 自己的 JSONL），父重启后按台账 re-attach，从子代自己的 transcript 冷恢复 |
| 父↔子消息 | child-mail / steer / peer 全是**进程内队列**，重启即丢 | 持久通知（ID-only + 取件）：消息落 `.wudao` 下的持久面，通知永不丢也永不推给不在的人 |
| 父对子代的可见性 | agent_status 单点快照；agent_await 只等终态 | 活动上卷：后代 busy/waiting/failed 一行画，聚合进 goal report（125 D3） |

---

## 1. 需求场景：什么任务真正需要持久子会话

判据先行：**只有「子代的工作时间尺度超过父会话的存活时间尺度」的任务才需要持久子会话**。现有 sidechain（随父进程存活、一次性 run、报告回父）覆盖的是分钟级的并行扇出——那是大多数场景，不需要本设计。真正超出的是三类：

1. **过夜批次（小时级）**。用户晚间发起「把这 30 个模块逐一迁移」，lead 分派出 6 个 worker。用户中途合盖/关机/重启桌面端。次日恢复父会话：现状是 6 个 `bg-N` 全部蒸发——sidechain JSONL 还在磁盘上（`side-*.jsonl` 从 `list()` 隐藏但文件不删），但没有任何面把它们接回来。dsh 的 continuable 子代理正是为这个形态造的（99a778d63f："a durable child session with a series of Task-backed activations, each disposing its run before the Task settles"）。
2. **多天战役（天级）**。mission 台账已是 campaign→task DAG（125 §2 裁决：wudao 领先），但每个 task 的执行者是一次性子代理——一个 task 跨三次开机会重开三个互不相识的子代。持久子会话让「一个 worker 认领一摊任务」跨重启成立：worker 是持久对象，一次激活=一次 run，激活序列累进在同一 transcript 上。
3. **父会话自身长存时的协作面**。桌面 sidecar 常驻（A3 ◐），但「父在跑、子已完、父还没来得及消费报告」的窗口里父被重启，报告就悬空。持久通知 + 取件把窗口闭上。

**反向判据（不需要本设计的场景，防止过度设计）**：
- 单次问答内的并行查询扇出（现有 task 工具 + registry fan-in 完全覆盖）；
- 子代工作 < 父进程寿命的任何场景（现状已够）；
- 「让 master 看 worker 想了什么」——不是需求，是红线（见 §6）。

与 124 号 fan-in 设计的关系：124 裁决「v1 不引入新进程管理面」，本设计**不推翻它**——持久子会话的运行时仍是进程内 `runSubagent` 激活（dsh 同款：一次激活=一次 run），不是常驻进程。变化只在**身份与账本的持久层**。

---

## 2. 三仓对比（持久子会话形态谱系）

| 仓 | 持久单位 | 激活模型 | 冷恢复 | 治理 | 锚点 |
| --- | --- | --- | --- | --- | --- |
| **dsh** | **durable child session**（一个子代=一个持久 Session）；descriptor 是版本化的 `subagent/descriptor` session 事件（model-hidden、turn-enclosed、survives compaction），快照「重建组合所需的显式字段」而非整个可扩展 options 对象 | 一次激活 = 一次 Task；**进程内 ActivationPool 管驻留名额**（`reserve(capacity)` 满则 `ACTIVATION_LIMIT_REACHED`）；ContinuableActivationRegistry 独占 admission/residency/settlement/disposal | **从子代自己的 transcript 冷恢复**；descriptor 重建 child options，不继承父当前值（per-activation 的 maxTokens/outputSchema 刻意不入 descriptor——它们属于一次激活，不属于 durable child） | 每 root 活跃激活 ≤16、默认 8 活子代、深度 1；`delegationDepth` 持久头做单调地板 | `deepseek-harness/packages/subagent/subagent/src/{continuation,continuation-activation,descriptor,depth}.ts` |
| **codex** | 子代理是 agent 树上的 spawn 边（Open/Closed）；**协调面是 SQLite 消息板**（`ext/agent-message-board`，local.rs：SQLite-backed、tree ID 定界读写、immediate 事务串行化跨句柄变更、「Accepted posts survive runtime unload and process restart」） | 进程内（agent 树）；板是跨重启共享面 | 板跨 resume/跨 agent 树共享；**ID-only 通知 + 取件工具**（收件人自取，不推送不排队），不活跃收件人跳过 | 树 ID 定界；订阅态（SubscriptionState）与投递解耦 | `codex-rs/ext/agent-message-board/src/{lib,local,tools}.rs` |
| **pi** | **每会话一 worker 进程**（server/mini）：worker 拥有一切活对象（storage/harness/lane/model runtime），presentation 只持复制的 LaneSnapshot；请求带 `{serverId, sessionId, attachmentId}`，陈旧路由拒绝；**零 presentation 需求 + worker 局部静默 → worker 退休** | 进程级驻留（生命周期由路由需求驱动） | presentation 重新 attach 即接上（路由层验证 attachmentId） | attachment 管理面；服务端不知业务载荷 | `pi/packages/server/README.md` |

**谱系读法**：持久性有两个正交轴——**账本持久**（transcript/身份跨重启：dsh）与**协调持久**（消息/板跨重启：codex）。进程持久（pi）是第三条路但被 125 红线排除（产品形态是桌面单用户，per-session 进程树是部署复杂度无对价收益）。**wudao 应取 dsh 的账本持久 + codex 的协调持久，都不取 pi 的进程模型。**

「master 只看摘要」的实况（125 §5.1 已锚）：没有一家让 master 读 worker transcript；信息形状是三种聚合——openwork 子树活动上卷、dsh/codex 的类型化结果（RLMChildResult/报告 JSON）、pi 的 snapshot 复制。

---

## 3. wudao 现状与差距

### 3.1 已有面（比 125 报告写作时更好——core 层的 durable 面已存在）

- **sidechain transcript 持久 + resume/fork**（M30 §C，`packages/core/src/subagent.ts` 的 `ChildSessionOptions`）：`mode: "new" | "resume" | "fork"`——"resume" 已实现「byte-identical rebuild + 一条 steering 消息」的冷恢复，"fork" 复制转录不污染源。`side-<id>.jsonl` 与父会话同根存储（`SessionStore.loadSidechain/appendSidechain/loadSidechainEntries/appendSidechainEntry`）。
- **registry fan-out + fan-in**（M30 §B，`packages/core/src/agents/registry.ts`）：并发槽、硬帽、父 abort 联动、预算熔断的 grace 轮、结构化报告收据（`SubagentRunInfo`）；CLI 层 agent_await 四 mode / agent_status / agent_cancel。
- **teams 共享板**（M64-C §C，`packages/cli/src/teams/board.ts`）：`.wudao/teams/<team>/tasks.json` + mkdir 原子锁 claim + dependsOn 自动解锁——**真持久面**（跨进程），任务粒度。
- **child-mail / steer / peer**：进程内消息车道（ω99-57/ω99-60/M64-A）。
- **调度 daemon**（M61/122）：claim-before-deliver、错过合并、一次性补跑、睡眠守卫、LaunchAgent 离线唤起——**跨重启的唤醒基建已就位**。
- **goal-runtime / mission 台账**：GoalState 从台账派生（反双真值），预算行已含子代理 tokens（124b）。

### 3.2 真缺口（三件，与 125 §5.2 一致）

1. **registry 不跨 resume**（teams/runtime.ts 头注自认："resume does not restore teammates"）：子代身份（`bg-N`、sidechain id、角色、报告 schema、预算）只活在父进程内存。父重启后：磁盘上有 side-*.jsonl、有 teams/tasks.json，但没有「哪些子会话属于我、各自进行到哪」的持久台账，也没有 re-attach 路径。
2. **消息不走持久板**：child-mail（子→父，进程内 lane）、steer（父→子 FIFO mailbox）、peer（UDS）全在内存。跨重启的窗口（父重启时子在飞、或反过来）里通知丢失。
3. **无活动上卷**：`agent_status` 是 registry 的单点快照；「这批后台子代整体 busy/waiting/failed 几个」的聚合面（openwork 形态）不存在，goal report 里也看不到子树活动画像。

---

## 4. wudao 设计建议（两期）

### 4.0 核心立场（从三仓证据直接推出）

1. **worker 的持久单位是子会话，不是进程/注册表项**（125 公理 6）：身份、转录、组合声明全部落 durable 面；进程内对象（registry/ActivationPool）只是它的**驻留纪元**（dsh Activation 的诚实命名）。
2. **激活 = 一次 runSubagent**：不引入常驻子进程。一个 durable child 可以被多次激活，每次激活从自己 transcript 的尾部续跑（复用 M30 §C 的 resume 机制）。
3. **账本持久（dsh 形）先于协调持久（codex 形）**：没有 durable 身份，持久板没有稳定的收件人；反之协调可以先落后账本。
4. **描述符快照显式字段，不快照整个 options 对象**（dsh descriptor 的教训）：无关扩展值不能让冷恢复失败；每次组合面变化需要**显式 bump 版本号**。

### 4.1 一期：durable sidechain（子会话升格 + 父重启 re-attach）

**4.1.1 子会话 descriptor**——sidechain 头部追加一条 M35 §2 generic entry（`{type: "child_descriptor", data}`，append-only，`loadSidechainEntries` 已可读）：

```ts
interface ChildDescriptorData {
  version: 1;
  childId: string;            // = sidechain id（durable 身份）
  parentId: string;           // 父会话 id（re-attach 的检索键）
  role: string;               // roster 角色（重建 SubagentType 用）
  durable: boolean;           // one-shot sidechain（现状）vs durable child（本设计）
  toolNames: readonly string[];      // 角色工具面（显式快照）
  effort?: string;            // 建档时的推理档（激活时可被覆盖）
  budgetTurns: number;        // 每次激活的轮预算（per-activation 政策，非持久状态）
  createdAt: string;
}
```
刻意**不含**（dsh 教训）：maxTokens/reportSchema 等单激活参数；canUseTool/hooks 等运行时闭包（由 re-attach 时的 LIVE 父提供——「cold resume requires the exact live parent for authorization」同款纪律）。

**4.1.2 children 台账**——父会话 JSONL 追加 `{type: "children_ledger", data: {childId, role, status: "active"|"settled"|"orphaned", lastActivationAt}}` 行（append-only；resume 时 `loadSessionEntries` 重放得到「我的子代」清单）。这是 re-attach 的单一事实源——**不新建全局注册表文件**（反双真值：磁盘上的 side-*.jsonl + 父账本的指向行，没有第三份状态）。

**4.1.3 re-attach 流程**（父会话 resume 时）：
1. 重放 children 台账 → 得到 durable 子代清单；
2. 每个子代：读 `side-<id>.jsonl` 尾部 → 推导状态（上次激活已 settle → 报告待取；未 settle → 崩溃现场）；
3. 未 settle 的：按 ω99-43 孤儿工具调用修复语义（repairOrphanedToolCalls 已有），标记 `interrupted`，等待父的下一次调度激活（不自动重启——重启是**父模型的决策**，harness 只把现场摆出来）；
4. 已 settle 的：报告挂入「待取」面（见 4.2 持久通知），`agent_await` 语义扩展为「等一个可能在上个进程生命期里就完成的承诺」。

**4.1.4 激活循环**——task 工具的 bg 形升级：`durable: true` 时 spawn 写 descriptor+台账行，激活走 `mode:"resume"`；每次激活 settle 后更新台账行。驻留名额沿用 registry 的 maxConcurrent/hardCap（等价 dsh 的 ActivationPool；「16 激活/8 活子代」的 dsh 缺省映射到 kernel-policy 的单值源纪律，不硬编码）。

### 4.2 二期：持久通知板 + 活动上卷

**4.2.1 持久通知（codex 形的最小面，不搬全套 SQLite）**：`.wudao/teams/<team>/inbox/` 下每收件人一个 append-only JSONL（`<childId>.jsonl`，行=`{from, kind, text, at, id}`）。语义三律照抄 codex：
- **ID-only 通知**：进程内车道（child-mail/steer）保持快道，只在**跨进程/跨重启**时落板——落的是通知 id，不是正文推送；
- **收件人自取**：子代激活的 steering drain 与父的 agent_await 轮询从板上取件；
- **不活跃跳过**：没有活跃激活的子代不取件不积压焦虑（板在那里，下次激活取）。
teams 板的 mkdir 锁纪律复用（同一写并发模型），**不引入 SQLite**（JSONL + mkdir 已满足单用户桌面形态；codex 需要它是因为多 agent 树并发共享）。

**4.2.2 活动上卷（125 D3）**：registry 增加一个纯聚合面 `subtreeActivity(): {busy, waiting, failed, unknown}`——数据源是 registry 槽位现状 + 台账行；渲染为一行画（「3 busy / 1 waiting / 1 unknown」）注入 agent_status 与 goal report（goalStatusLine 的进度区旁）。**读台账不读子代 transcript**（聚合面从不触碰转录内容——master 只看摘要的红线的机械执行）。

### 4.3 明确不做（引用 125 §6.4 红线 + 本设计新增）

- **不做 per-session 进程树 / pi 挂载路由**（125 已裁）；
- **不做 fork 式子代理继承父对话**（121 已裁 + talon 自拒）；
- **不搬 codex 全套 SQLite 板**（单用户桌面无多树并发面）；
- **不做自动重启崩溃的子代**（重启决策归父模型；harness 摆现场）——dsh 的善终协议（121 §4）已给预算死亡的诚实收尾，不叠加自动复活；
- **不把 worker transcript 喂给 master 上下文**——上卷只给计数，报告只给类型化收据；转录回取走子代自己或 search_history 的既有缝。

---

## 5. 工作量估算与依赖关系

| 件 | 估 | 依赖 |
| --- | --- | --- |
| **一期** | | |
| child_descriptor + children 台账（core：entry 类型 + 重放 + task 工具 bg 形写面） | 1 天 | M30 §C 的 session/resume 机制（已有）；M35 §2 generic lane（已有） |
| re-attach 流程（cli：resume 路径挂接 + 孤儿状态推导 + agent_await 语义扩展） | 1-1.5 天 | 上行；repairOrphanedToolCalls（已有）；调度 daemon 的补跑纪律（122，参照） |
| 激活循环升级（registry：durable 分支 + 台账行更新 + 驻留名额复用） | 1 天 | 上两行；kernel-policy 单值源（已有） |
| **二期** | | |
| 持久通知板（inbox JSONL + 取件 + 不活跃跳过；child-mail/steer 跨进程桥） | 1 天 | 一期（稳定收件人身份）；teams mkdir 锁纪律（已有） |
| 活动上卷（subtreeActivity 聚合 + agent_status/goal report 注入） | 半天 | 一期台账（数据源） |
| **合计** | **一期 3-3.5 天，二期 1.5 天** | 与 125 §6.3 第 8 条「最大面」的预判一致 |

依赖序注意：
- **B3 new_context（125 项 1，已落）先于本设计**——持久子会话自己也需要轮转（子代 transcript 也会满），窗口编号（marker 计）与子会话冷恢复正交共存；
- **E2 冷提取（125 记忆层）可选先行**——durable 子代的 transcript 是「历史会话挖记忆」的高价值语料，但互不阻塞；
- **C1 预留感知触发（125 主动健康 #1）无依赖关系**，可并行。

### 5.1 验收口径（实现弧的确定性测试锚）

1. durable 子代 spawn → descriptor + 台账行落盘（字节断言）；
2. 父进程重启（新进程重放 resume）→ 子代清单恢复、状态推导正确（settle/interrupted 两分支）；
3. 子代二次激活 → transcript 续接（resume 语义的字节级断言，复用 M30 §C 测试形）；
4. 跨重启通知：父写板 → 新进程的子代激活取到（ID-only + 自取 + 不活跃跳过三律各有钉）；
5. 上卷行：3 busy/1 waiting 的注入字节断言；
6. 红线钉：master 上下文里 grep 不到子代 transcript 正文。

---

## 6. 收尾

持久子会话是 125 五层合同里「协调层」（D 层）的最后一块大件：一期的本质是**把已有的 durable 转录升格为 durable 身份**（core 的 resume 机制早已就位，缺的只是台账与 re-attach），二期的本质是**把已有的 teams 持久纪律延伸到通知面**。两期合计约 5 天，均不引入新进程模型、不违反任何 125 红线。产品决策点只有一个：**durable 子代是否进 v1 桌面版**——本设计的建议是「一期随 125 弧落地，二期随后」，理由是 overnight 批次是桌面端的真实场景（LaunchAgent 唤起探针已经为它备好了唤醒面）。
