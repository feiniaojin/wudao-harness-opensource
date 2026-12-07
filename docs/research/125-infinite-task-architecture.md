# 125 — 无限/超长任务执行的架构模式：五维度调研（2026-09-26）

> 问题定义：「任务可以无限大、无限期地执行下去」需要哪些架构件。输入：11 个参考仓
> （codex / pi / OpenHands / goose / deepseek-harness / prime-agent / openwork / deepagents /
> CodeWhale / reef / SoL-Pi）的源码与 2026-05-01 起的提交史，按五个维度找**具体实现 + 代码锚点**。
> 与 121 号（changelog 挖掘，按优化类型归档）互补：本文按**架构维度**重组，深挖机制而非提交，
> 并对每个维度给 wudao 已有面的 gap 分析与终局设计。
>
> 防误报基线（121 §8 全部继承）：cheapest-first 压缩 + 轮界时机 / compact 边界 resume /
> session_result 回取 + search_history（121 TOP5 #1 已落，`packages/cli/src/history-search.ts`）/
> GoalState+budget 从 mission 台账派生（`goal-runtime.ts`，反双真值）/ mission 台账（DAG+尝试预算+
> notes）/ memory dream-consolidation + 有界 recall / teams 共享板（跨进程 mkdir 锁）+ agent_await
> 四 mode fan-in + child-mail lane / 调度 daemon + 睡眠守卫 + LaunchAgent 探针（122）。

---

## 0. 一句话总览

| 维度 | 业界收敛点 | wudao 裁决 |
| --- | --- | --- |
| 1 会话链/上下文轮转 | codex：**不开新会话，session 内开编号窗口链**——窗口 UUID 链（first/prev/current 对模型可见）+ 服务端 history 回取 + 跨窗口 notes + WorldState 差分注入替代摘要 | 部分缺口：有压缩边界 resume 与回取面，**无窗口身份链、无模型侧轮转工具、无差分连续性工件** |
| 2 层次 goal 树 | **没有一家做出超过两层的 goal 树**（deepagents todo 中间件默认关闭是反向证据）；真实原语是「mission→task 两级 + DAG」加两种**上卷**：子树活动上卷（openwork）+ 用量并入根预算（codex） | **wudao 领先或平级**：mission 台账+派生 GoalState 已是两级的更强形态；缺子树活动上卷与子代理用量并入根预算 |
| 3 过程性记忆 | codex 双系统（会话内 notes 工具 + 启动期 rollout 提取→全局 consolidation agent，用量排序、10KB 摘要上限）；CodeWhale 记忆库带**生命周期**（candidate→active→stale→superseded）与父子/关系边；dsh 13 行 agent-experience skill 是最小 playbook | 部分缺口：dream 有 consolidation 但**输入只有本会话写入**，无「从历史会话冷提取」；无用量排序；notes（mission）与 memory 两系统无 promotion 桥 |
| 4 主动上下文健康 | 四件收敛：**水位线广播给模型**（codex "You have N tokens left" + get_context_remaining 工具 + 模型主动 new_context）；**压力门扣输出预留**（dsh：window−reserve−headroom，真事故驱动）；**迟滞余量**（CodeWhale 修到预算 4/5）；**压缩后复验**（deepagents） | 真缺口：wudao 触发阈值是平的 0.8×window（reserveTokens 已 DEPRECATED，`loop.ts:375`）；无 tokens-left 水位线；无模型可查余量工具 |
| 5 多会话协调 | pi server/mini：**每会话一 worker 进程** + presentation 挂载路由；dsh continuable 子代理=**持久子会话+激活序列+从自己 transcript 冷恢复**；codex SQLite 消息板跨重启跨 agent 树 | 部分缺口：teams 板+registry+child-mail 已有，但**队友不跨 resume、子代不冷恢复、消息不走持久板**（三件都是会话内层） |

**总论**：业界对「无限执行」的回答不是任何一个单点机制，而是一个**分层合同**——生命周期层保证进程活着（supervisor/wake）、连续性层保证记忆不灭（轮转+回取+差分）、分解层保证工作有界（两级+上卷+预算）、协调层保证并行不乱（持久 worker+持久板）、记忆层保证经验复利（提取→晋升）。五层缺任何一层，长任务都会在某个时间尺度上死掉：缺生命周期死于一夜（睡眠/关机）、缺连续性死于一个窗口、缺分解死于一次发散、缺协调死于一次扇出、缺记忆死于重复劳动。

---

## 1. 会话链 / 上下文轮转（session chaining / context rotation）

### 1.1 codex：窗口链（rotation-within-session）——本维度最强实现

codex 没有 "marathon 模式" 这个名字；对应物是 **token-budget 会话 + auto-compact 窗口链**。核心立场：上下文满了**不换会话**，在同一个 session 内旋转到下一个编号窗口，身份与检索面全部跟着窗口走。

**机制四件**：

1. **窗口身份链**（`codex-rs/core/src/state/auto_compact_window.rs`）：`AutoCompactWindowIds { first_window_id, previous_window_id, window_id }`，全部 UUIDv7；`advance()` 窗口号 +1、旧 window_id 变 previous、发新 UUID（:77-85）。链**跨 resume 持久**（`restore(window_number, ids)`，session.rs:313-316；resume 元数据随压缩检查点持久化，commit e7bbc79f48）。
2. **窗口身份对模型可见**（`codex-rs/core/src/context/token_budget_context.rs:60-75`）：每个新窗口注入 developer 消息「Agent name / First context window id / Current / Previous」+ `thread_hint`（服务端 `alpha/notes/v2/thread_hint` 生成的 ≤4000B 定向提示，`ext/history-notes/src/extension.rs:122-153`）。模型知道自己在第几个窗口、从哪来。
3. **轮转 ≠ 摘要**（`codex-rs/core/src/compact_token_budget.rs:19-23`）：token-budget 压缩「**skips model/server summarization and installs a fresh context window instead**」——连续性靠 WorldState 投影重建（见 §1.2），仍走完整 compact hook 生命周期（pre/post hooks、ContextCompaction turn item），对观测面与普通压缩同形。
4. **模型主动轮转**：`new_context` 工具（`core/src/tools/handlers/new_context_window_spec.rs:6-16`，"Start a new context window. Does not clear, reset, or otherwise affect environment state."）——模型判断上下文已污染/过载时自己开新窗口，无需等水位线。

**WorldState = 差分连续性工件**（`core/src/context/world_state/mod.rs:226-260,283-294`）：类型化 section（每段有稳定 ID + typed Snapshot），`render_diff(previous)` 只在快照变化时产出模型可见片段；快照持久进 rollout，跨窗口/跨 resume 用 merge-patch 对账。连续性不是「摘要说了什么」而是「世界状态变了什么」——摘要会被压丢，差分不会。

**history/notes 工具族**（`ext/history-notes/src/tools.rs:32-54`）：`history.ListWindows/ListItems/ReadItem/SearchContents`（回读任意旧窗口原文 + 全文搜索）+ `notes.List/Read/Search/Append/Write`（**"survive context-window transitions within this rollout"** 的持久便签；虚拟路径 `<agent_name>/notes/...`，**可跨 agent 读写**；单文件 ≤1MB；「模型私有状态、静默使用、永不向用户透露」的提示词契约，tools.rs:28）。

### 1.2 dsh：持久会话 + 可续航子代理

- 会话生命周期：durable session（`packages/session/`）+ 跨进程写所有权 lease（c58097a826）；V4 corpus 迁移保持 append-only 世代。
- **continuable background subagents**（99a778d63f）：「a durable child session with a series of Task-backed activations, each disposing its run before the Task settles」——子会话是**持久对象**，一次激活=一次 Task；**冷恢复从子代自己的 transcript 续跑**（subagent-inprocess/-spawn/-fork 三后端同语义）。委派治理参数面：每 root 活跃激活 ≤16、默认 8 活子代、深度 1（16620a3a70 系）。
- 压力门（见 §4）是它会话长寿的另一半。

### 1.3 CodeWhale：不轮转，用「有界修剪 + 证据保留 + 善终」活过长会话

- 紧急恢复修剪带**迟滞回差**：本地 trim 目标=输入预算的 4/5，一次恢复买数步余量（81a935a1f，防每步 351→348 抖动吃掉转录前端）。
- purge 前完整消息进不可变 artifact store，`retrieve_tool_result` 按句柄回取（86d6bd9d6）。
- 崩溃幸存会话对模型可见：`SessionManager::interrupted_workspace_session`（`crates/tui/src/session_manager.rs:1213-1222` 一带）找仍持有 crash-recovery checkpoint 的最新工作区会话，渲染成一行 `## Prior Session` 进前缀；干净会话字节不变（eefdcb42f）——「上次没跑完的现场在哪」成为模型可见事实。
- 预算死亡协议（salvage 提交+digest+诚实死因，74d835389/c5f4fe5b7）：不无限续，死得有交付。

### 1.4 其余仓

- **prime-agent**：daemon supervisor + session worker（关 TUI 不停、重启 rehydrate，`packages/coding-agent/docs/long-running-agents.md`）；`semantic-edges.ts` 是持久会话谱系账本（continuation/subagent_call/subagent_return/compaction 四类边、commit-gated、崩溃不产半边）——会话**血缘**的观测面而非轮转机制。
- **pi**：durable session 全家（事务化 entries/checkpoints/fork，121 §3 已裁）；mini 三进程形态见 §5。
- **OpenHands / goose / reef / SoL-Pi / openwork**：本窗无 rotation/chaining 命中（OpenHands 本 checkout 为前端仓；goose 压缩走工具边界触发；openwork 走渐进恢复准入）。

### 1.5 wudao gap 分析

已有：compact 边界 resume（M24 DNA）、session_result 回取、search_history（对话跨度+reasoning 全文检索）、压缩经济学门。缺三件：

1. **窗口身份链**：wudao 压缩后模型不知道「这是第几窗、上一窗是谁」；compact 边界只有 marker 没有身份。codex 证明这是纯增益件（一条 developer 消息），且与 M24 缓存不变量兼容（`token_budget.context_window` 是 `WorldStateSection`，**只在 agent_path 变化时渲染**——干净窗口字节不变）。
2. **模型侧轮转**：wudao 压缩决策全在 harness；模型无 `new_context` 等价物（「上下文已污染，我要干净窗口」是模型才知道的信息）。
3. **差分连续性工件**：wudao 连续性=摘要 riders（LLM 产物）；codex WorldState=类型化差分（确定性产物）。两者互补：riders 保留叙事，差分保留**事实**（goal 状态、权限、环境、窗口身份——这些本来就不该交给摘要模型转述）。

---

## 2. 层次 goal 树（hierarchical goal decomposition）

### 2.1 业界实况：两层的天下，没有真树

逐仓核对结论：**没有任何一家实现超过两层的 goal/task 树**；「树」在实践里塌缩成「objective → task DAG」两级 + 两种上卷。深层树的反向证据：deepagents 把 todo 规划中间件从默认改 **opt-in**（9340518a2：「长任务中默认 todo 判定为噪音与 token 负担」）。

| 仓 | 形态 | 锚点 |
| --- | --- | --- |
| prime-agent | **单 goal 状态机**（idle→active→paused/budget_limited/complete/error + token/time/continuations 记账）；无父子 | `packages/coding-agent/src/core/goals.ts:10-58` |
| codex | 用户 goal 单目标（≤700B，`context/user_goal.rs:11`）；层级出现在 **agent 树**而非 goal 树：spawn 边 Open/Closed（`agent-graph-store/src/types.rs:5-10`）+ 子代理用量**滚入根 goal 预算**（`ext/goal/src/extension.rs:121-141` 沿 parent_thread_id 取 accounting_state） | 索引 |
| dsh | 每 session 单 goal：CAS revision + `maxGoalRounds` + phase（active/paused/blocked/complete）+ 折叠式事件回放（`foldGoal`） | `packages/goal/goal/src/types.ts:27-60`、`fold.ts:339` |
| openwork | 任务后代活动**上卷**：父会话聚合整个子树 busy/waiting/unknown 计数 + `inventoryComplete`（引用后代不可读则 false） | e1cf5e74f |
| deepagents | fork 模式≠分解——是子代理**继承**父对话（`graph.py:428-432`「continues the parent's conversation and rebuilds its system prompt instead of starting isolated」）；分解面只有 task 工具平铺 | `libs/deepagents/deepagents/graph.py:677-790` |
| goose | summon 的 SourceType 有 **Subrecipe**（配方套配方）——最接近「层级分解」的形态，但每个 delegate 仍是一次性子代理运行 | `crates/goose/src/agents/platform_extensions/summon.rs:82-86` |
| reef | 声明式 loop graph + branch/compact 阶段（7216aa08）——训练域的图式分解 | 参考 |

### 2.2 真正的树管理原语：两种上卷

「父子关系怎么管理」的业界答案不是树结构而是**上卷（rollup）**：

1. **活动上卷**（openwork）：父看子树 busy/waiting 计数——不读子 transcript，只读聚合。这决定「master 只看摘要」的信息形状（§5 同族）。
2. **预算上卷**（codex 4761851ff3）：后代（含嵌套）usage 滚入根 goal 记账，active/idle 两相都计——扇出时根预算视野完整。

加上 wudao 已有的第三种：**状态派生**（goal-runtime：goal 状态是任务生命周期的确定性投影，模型自报面结构性不存在）——比自报（prime）和单纯记账（codex）都强。

### 2.3 wudao gap 分析

wudao 已有：mission 台账（campaign→tasks，`dependsOn` DAG、每任务尝试预算 3、notes 四类、append-only 归档）+ GoalState 从台账派生 + team 板跨进程 dependsOn 解锁。**裁决：本维度 wudao 平级或领先，不引入第三层**（业界零证据+todo 反向证据）。真缺口仅两件：

1. **子代理用量并入根预算**：ω99-8b 分区把 subagent/evaluator 用量排除在 loop usage 外（对预算穿透是对的），但 codex 证明可以**归账但不计入触发**——根 goal 的报告应含扇出后代的真实成本，否则「无限扇出烧钱、根预算显示健康」。
2. **子树活动上卷**：agent_status 是单点快照；「这批后台子代整体 busy/waiting/failed 几个」的聚合面（openwork 形态）没有。agent_await 等的是终态，不是活动画像。

---

## 3. 过程性记忆（procedural memory / experience accumulation）

### 3.1 codex：双系统（会话内便签 + 跨会话流水线）——本维度最强实现

**系统 A：notes 工具**（§1.1 已锚）——rollout 内跨窗口存活的工作便签，模型私有、静默使用、跨 agent 可读。这是「工作集记忆」（working set）。

**系统 B：memories 流水线**（`codex-rs/memories/README.md`，运行时编排 in `core/src/memories/`）——跨会话的语义记忆，两阶段：

- **Phase 1 启动期 rollout 提取**：root session 启动触发（非 ephemeral、非子代理）；从状态 DB 按启动 claim 规则认领近期 rollouts（年龄窗 + 空闲足够久 + **lease 防并发双跑** + 启动扫描上限）；并行（并发帽）送模型提取结构化 `{raw_memory, rollout_summary, rollout_slug}`；密钥脱敏；失败带退避重试。产出 DB 化 stage-1 记录。
- **Phase 2 全局 consolidation**：单全局锁；按 `usage_count` 优先、`last_usage` 其次排序选 top-N（`max_unused_days` 窗口淘汰闲置；从未用过的按 `generated_at` 兜底）；同步本地工件（`raw_memories.md` 稳定线程序 + `rollout_summaries/` 每会话一文件）到 **git-baseline 记忆工作区**（`~/.codex/memories/.git`）；有变更则 spawn 内部 consolidation 子代理（无审批、无网、仅本地写、禁递归委托），喂 `phase2_workspace_diff.md`；心跳续 lease；成功后重置 git 基线。完成**水位线**（claim watermark + 最新输入时间戳）持久。
- **v2 增强**（2cbbf0c9b5/553df1c691/74d3a5bf10）：双写（v1 继续供上下文、v2 后台攒）；readiness 门槛（`minConsolidatedThreads` 默认 20 才切 v2）；摘要-only 提取；**人类证据优先**；`memory_summary.md` <10,000 UTF-8 字节硬顶 + 必需段校验；引用（citation）回记用量。

### 3.2 CodeWhale：带生命周期的记忆库

`crates/memory/src/`（lib.rs 头注即立场：「a local library, not a second agent loop」）：

- 记录类型化：`Kind`、`Status { Candidate→Active→Stale→Superseded|Rejected }`、`SourceKind { User/Repository/Tool/Import/Agent }`、`Relation { Related/Supports/Contradicts/DecisionOutcome }`、`Freshness { Current/Unknown/Changed/Expired/Inactive }`（model.rs:17-25）。
- **捕获是候选，只有可信 reviewer 能晋升**；`parent_ids` 父子（InvalidParent 拒绝）；幂等键防重放；** Forgotten 终态阻止自动重导入**（「被显式遗忘的记忆不许悄悄回来」）；晋升需内容绑定的验证回执（ValidationRequired）；疑似密钥不落盘（SecretDetected）。
- 检索：scope/status/expiry/仓库新鲜度过滤后排序（lens.rs），`compile_context` 带 ContextBudget 的打包（context.rs）。

### 3.3 dsh：最小 playbook + 决策笔记

- `agent-experience` skill（`.agents/skills/agent-experience/SKILL.md`，13 行）：从实践中蒸馏的**工具定义写作守则**（最小上下文/显式发现/约束前置/有界输出/局部性/总量核算）——用户级与仓内**字节一致**（bada62b50b）。这是「经验→结构化文档」的最小可行形态。
- `.agents/notes/`（implemented/proposed/rejected/archived + 冻结规则）：决策理由的持久积累，归档不可变——组织级过程性记忆。

### 3.4 wudao gap 分析

已有：memory 系统（store/dream 两段式——review fork 产条目、dream 周期合并去重，**cursor 单调 + diff-grounded 审计 + 零缓存代价**）/ 有界 recall（≤4 条 ≤2400 字符、相对分地板）/ mission notes（decision/convention/pitfall/checklist 四类、supersede-over-pile 封顶）/ mission bundles（经验固化为技能包——playbook 形态已有）。

真缺口两件：

1. **跨会话冷提取**：dream 的输入只有**本会话内** memory_write 写入的条目（cursor 走 `.wudao/memory.jsonl`）；codex Phase 1 的本质是「启动时把**过去的会话**变成记忆」——wudao 记忆增长依赖用户/模型显式写，没有人从历史 transcript 里挖。wudao 有全部原料（append-only JSONL + search_history 的语料构建器 + registry 子代理基建），缺的只是启动期提取 lane + claim/lease。
2. **用量排序与晋升生命周期**：memory 条目无 usage_count/last_usage 记账（recall 有命中但未回写排序权重）；无 candidate→active→superseded 状态机（dream 合并是事实上的 supersede，但无 Freshness/关系边）。CodeWhale 的「Forgotten 阻止重导入」与 dsh 的「.agents/notes 归档冻结」是 wudao memory del 之外缺的治理件。

---

## 4. 主动上下文健康管理（proactive context health）

### 4.1 四件收敛

1. **水位线广播给模型 + 模型能动性**（codex）：
   - 常驻水位线：`TokenBudgetRemainingContext`——「You have {N} tokens left in this context window.」（token_budget_context.rs:167-174）；
   - 阈值一次性提醒：`reminder_threshold_tokens` 触发 `TokenBudgetReminder`（模板 `{n_remaining}`），**每窗口恰一次**（claim 语义，token_budget.rs:178-199）；
   - 模型主动查询：`get_context_remaining` 工具（tools/handlers/get_context_remaining.rs:31）；
   - 归零兜底：`base_window_tokens_remaining == 0` 时注入 `AutoCompactFallbackPrompt`（token_budget.rs:201-224）。
   模型是上下文健康的**参与者**（能看、能问、能开新窗），不是乘客。
2. **压力门扣输出预留**（dsh，0fadb08fbd + `packages/compaction/compaction-basic/src/config.ts:141-217`）：`messageBudget = contextWindow − reservedCompletionTokens`；`pressureBudget = messageBudget − headroomTokens`；`threshold = min(window × thresholdRatio, pressureBudget)`；retain < threshold 强校验；预算非正**fail-loud**（配置错误当场报，不是运行时死）。背景是真事故：1M 窗 + 256K 请求上限 → 门在 800K 而 provider 拒 >792,576，**三次真实死亡**（792,850/797,639/793,352），压力压缩从未触发、溢出恢复又无法把 800K 历史塞进 8192 摘要帽。触发类型显式分 `'pressure' | 'context-overflow'`（proactive/reactive 双轨并存，`compaction/src/index.ts:32`）。
3. **迟滞余量**（CodeWhale 81a935a1f）：修剪目标=预算的 4/5——一次恢复买数步余量，防逐次贴线抖动。
4. **压缩后复验**（deepagents bb6d4316e）：预算=max_input×95%−输出预留；压缩后**重算完整请求**（含 system 文本+工具 schema）；仅一次严格变小重试，再超限终态 ContextOverflowError——管线末端安全阀。

### 4.2 wudao gap 分析

已有：压缩水位线（CJK 感知，`compaction.ts:399`）、经济学门（breakeven≤剩余期距、窗口保护、压力 fail-open——SoL-Pi C1/C2 已引进）、单次守卫、输出上限梯、reactive clip-retry（`model-client.ts:195` 是 `window − occupancy − reserve` 形）。真缺口三件：

1. **触发阈值不扣预留**：`loop.ts:375-381` 明示 `reserveTokens` **DEPRECATED**、触发=0.8×contextWindow 平比。dsh 的事故证明 provider 请求帽必须进同一本账：wudao 请求侧 clip-retry 是**事后救**，触发侧不扣预留意味着大 maxTokens 配置下压力压缩会系统性迟到（dsh 同款形态：clip-retry 每轮都在救=从未 proactive）。修法不是复活旧字段，而是触发预算改为 `min(ratio×window, window−maxOutputTokens−summaryHeadroom)` 的 dsh 形（summaryHeadroom：压缩产物重放也要放得下，dsh 555b664b08 的 64K 可配先例）。
2. **无 tokens-left 水位线与查询工具**：goal_context 有预算余量（近 20% 才报），但**窗口余量**模型不可见不可查。codex 的 claim-once 语义（每窗一次、不唠叨）+ MetaNote 尾缀通道（零前缀字节）是 wudao 现有基建上的纯叠加。
3. **压缩后复验缺显式件**：120-delta-a 有同族回归钉（假 emergency 夹具），但「压缩后重算完整请求（含 system+工具 schema）才算完成」的末端安全阀未成文为管线级不变量。

**dsh 压力门是不是这个方向？是——而且它是本维度唯一有生产事故尸检背书的实现**（commit body 就是事故报告）。它与 codex 水位线是同一枚硬币的两面：门在 harness 侧拦请求，水位线在模型侧改行为；两边都做才能既不撞墙又不浪费。

---

## 5. 多会话协调（multi-session orchestration）

### 5.1 形态谱系（从轻到重）

| 形态 | 仓 | 机制 | 锚点 |
| --- | --- | --- | --- |
| 进程内子代理（短暂） | 全部 | task 工具 spawn→settle | — |
| 后台子代理（半持久） | deepagents | `AsyncSubAgentState`：task ids 持久在 agent state（`async_subagents.py:81-132,840-858`），launch/check/update/cancel/list 工具；graph_id 可指**远程**子代理 | 索引 |
| 可续航子会话（持久） | dsh | durable child session + Task-backed 激活序列 + **从子代自己 transcript 冷恢复**（99a778d63f）；治理参数（≤16 激活/8 活子代/深度 1） | §1.2 |
| 每会话一 worker 进程 + 挂载路由 | pi | server（ex-orchestrator，87ad8243c→8495f9d0d）+ mini（353c990f4）：server spawn 每 session 一个 worker 进程，presentation 经 unix socket attach/detach；**worker 拥有一切活对象**（storage/harness/lane/model runtime），presentation 只持复制 LaneSnapshot；请求带 `{serverId, sessionId, attachmentId}`，陈旧路由拒绝；零 presentation 需求 + worker 局部静默 → worker 退休 | `packages/server/README.md`、`coding-agent/src/experimental/mini/` |
| daemon + session workers | prime-agent | supervisor 常驻；session worker 直接传输（173d845a5）；孤儿 worker GC（64a3d5205）；kernel 侧 `rlm.collect` 类型化 fan-in（9150cc28a）；消息优先级类（人类>机器流量，dca77ecfe） | 101 号已裁 |
| 无头会话驱动 | openwork | `headless-threads`：同一 session（UI 可后开）的类型化编程驱动客户端；`session.send` 按 id 发消息不动 pane（561feb742） | `packages/headless-threads/README.md` |
| 持久消息板 | codex | SQLite 板跨 agent 树与 **resume** 共享；**ID-only 通知 + 取件工具**（收件人自取，不推送不排队）；不活跃收件人跳过（6149914a0e、dda227891d） | 索引 |
| summon 委派 | goose | delegate 工具（sync/async）、每任务独立 sink 缓冲、durable turn 计数、peek | `crates/goose/src/agents/platform_extensions/summon.rs` |
| 共享任务板 | wudao | teams：`.wudao/teams/<team>/tasks.json` + mkdir 原子锁 claim + dependsOn 自动解锁 | `packages/cli/src/teams/board.ts:1-45` |

**「master 只看摘要」的实况**：没有一家让 master 读 worker transcript；信息形状是三种聚合——openwork 子树活动上卷（busy/waiting 计数）、dsh/codex 的类型化结果（RLMChildResult/报告 JSON）、pi 的 LaneSnapshot 复制（presentation 级）。与子代理的区别在**持久性与独立上下文**两轴：dsh continuable 子会话两者皆有（跨激活存活+自己 transcript），wudao bg 子代理有独立上下文但不跨父会话（一次性 run）。

### 5.2 wudao gap 分析

已有：teams 板（跨进程锁+依赖解锁，真持久面）/ registry fan-out+agent_await 四 mode / child-mail lane（低优先级、fire-on-idle 唤醒）/ peer lane UDS / 自适应子代预算（anti-ratchet）。真缺口三件（teams/runtime.ts 头注自己承认的边界 + 业界对照）：

1. **队友不跨 resume**（「resume does not restore teammates」）：team 是会话内层。dsh continuable 证明 worker 的持久单位应是**子会话（有自己的 transcript）**而非进程/注册表项——冷恢复从子代自己的账本续跑，父重启不孤儿。
2. **消息不走持久板**：child-mail/peer 都是进程内队列；codex 的持久板（ID-only 通知+取件+跨 resume+不活跃跳过）是「跨重启协调」的最低成本形态——通知永不丢也永不推给不在的人。
3. **master 的活动画像**：agent_status 单点、agent_await 只等终态；缺 openwork 形的后代活动上卷（「3 busy/1 waiting/1 unknown」一行画）。

**明确不搬**：pi 的三进程/挂载路由（产品形态是桌面单用户，wudao sidecar 已是宿主形态，引入 per-session 进程树是部署复杂度无对价收益）；goose lead/worker 双模型（上游已移除，博客自标 Outdated）；deepagents fork 模式（121 §2 已裁：与 sidechain 隔离是设计取舍，且 talon 分支自己拒绝支持 fork——"fork mode is unsupported"，`libs/talon/deepagents_talon/subagents.py:245-246`）。

---

## 6. 终局方案：「无限任务执行架构」设计图（纯文字）

### 6.1 设计公理（从证据直接推出）

1. **轮转优于重启**：上下文压力永不通过换会话解决；session 是持久主体，窗口是可抛弃视图（codex）。
2. **差分优于转述**：连续性工件分两类——事实走确定性差分（WorldState 形），叙事走摘要 riders；永不把「goal 状态/权限/窗口身份」交给摘要模型转述。
3. **检索优于保留**：滚出窗口的一切以稳定句柄可回取（窗口原文/对话跨度/证据），桩=指针不是终点。
4. **模型是上下文的参与者**：水位线可见、余量可查、新窗可开——harness 拦请求（压力门），模型改行为（水位线），两面都要。
5. **两级之上靠上卷不靠深树**：mission→task DAG + 活动上卷 + 预算归账；第三层零业界证据。
6. **worker 的持久单位是子会话**：有自己的 transcript、可冷恢复、可被持久板协调；进程/注册表只是它的宿主。
7. **记忆复利靠流水线不靠自觉**：启动期从历史会话提取→用量排序→有界 consolidation→带生命周期的晋升。

### 6.2 组件清单（五层合同；〔✅〕已有 〔◐〕部分 〔✗〕缺口）

**A. 生命周期层——保证进程活着（时间尺度：天）**
- A1 ✅ 持久 session + compact 边界 resume（M24）
- A2 ✅ 调度 daemon：claim-before-deliver、错过合并、一次性补跑 + 睡眠守卫 + LaunchAgent 离线唤起探针（M61/122）
- A3 ◐ 会话 supervisor：桌面 sidecar 常驻已有；「worker 子会话冷恢复」（dsh continuable 形）缺

**B. 连续性层——保证记忆不灭（时间尺度：单窗口）**
- B1 ✅ cheapest-first 压缩管线 + 经济学门 + 单次守卫 + 输出上限梯
- B2 ✗ **窗口身份链**：compact 边界升格为编号窗口（first/prev/current UUID 链，随会话持久，对模型可见；WorldStateSection 形保证干净窗口字节不变）——codex `auto_compact_window.rs` 形
- B3 ✗ **模型侧轮转**：`new_context` 等价工具（模型自判上下文污染时开新窗；环境状态零影响）
- B4 ✗ **差分连续性工件**：类型化 WorldState 段（goal/权限/环境/窗口身份各一段，typed snapshot + render_diff + rollout 持久 + merge-patch 对账）——与 riders 互补
- B5 ✅ 回取面：session_result（工具结果）+ search_history（对话跨度+reasoning）；◐ 补窗口原文按 id 回读（history.ReadItem 形，语料构建器已可复用）
- B6 ✗ **notes 工具**：rollout 内跨窗口存活、模型私有、mission 域挂靠（mission notes 已有四类语义，缺模型直写工具面）

**C. 主动健康层——保证不撞墙（时间尺度：每请求）**
- C1 ✗ **预留感知触发**：`threshold = min(ratio×window, window − maxOutputTokens − summaryHeadroom)`，fail-loud 校验（dsh `resolveCompactSpec` 形；替换已 DEPRECATED 的平比触发）
- C2 ✅ reactive clip-retry（`window − occupancy − reserve`）与经济学门
- C3 ✗ **水位线广播**：tokens-left 尾缀行（MetaNote 通道、每窗 claim-once 不唠叨）+ `context_remaining` 查询工具
- C4 ✗ **压缩后复验**：重算完整请求（含 system+工具 schema）才许出管线；一次严格变小重试；否则诚实终态

**D. 分解与协调层——保证工作有界且并行不乱（时间尺度：任务）**
- D1 ✅ mission 台账（两级 DAG+尝试预算+notes+append-only 归档）+ GoalState 派生（反双真值）+ 确定性门探针（101 裁决 ω99-13）
- D2 ✗ **预算上卷**：扇出后代 usage 归账进根 goal 报告（计入报告、不计入触发——保 ω99-8b 穿透语义）
- D3 ✗ **活动上卷**：后代 busy/waiting/failed 一行画（agent_status 聚合面）
- D4 ✅ teams 共享板（跨进程锁+依赖解锁）+ agent_await fan-in + child-mail + 自适应子代预算
- D5 ✗ **持久子会话 worker**：task 工具的 bg 形升级为「durable 子会话+激活序列」，冷恢复从子代 transcript（dsh 形）；治理参数（激活帽/活子代帽/深度 1）
- D6 ✗ **持久消息板**：跨重启、ID-only 通知+取件、不活跃跳过（codex 形；child-mail/peer 之上加持久层，不替换进程内快道）

**E. 记忆层——保证经验复利（时间尺度：跨会话）**
- E1 ✅ memory store + dream consolidation（cursor+审计+零缓存代价）+ 有界 recall + mission bundles（playbook 形已有）
- E2 ✗ **启动期冷提取**：从历史会话 JSONL 提取记忆条目（复用 search_history 语料构建器 + registry 子代理；claim/lease 防双跑；codex Phase 1 形）——dream 的输入从「本会话写入」扩到「全部历史」
- E3 ✗ **用量排序**：recall 命中回写 usage_count/last_usage，consolidation 选材按用量（codex Phase 2 排序形）
- E4 ◐ **晋升生命周期**：dream 合并=事实 supersede 已有；补 Freshness（仓库变更→stale）与「遗忘阻止重导入」（CodeWhale 形）两件治理件

### 6.3 落地顺序建议（依赖序，非排期）

1. **C1 预留感知触发**（半天级，dsh 尸检背书，纯阈值改）→ 立即消灭「clip-retry 每轮都在救」的迟到形态。
2. **B2 窗口身份链 + C3 水位线**（各半天级，都骑现有通道：compact 边界 marker 升格 + MetaNote 尾缀）——连续性与健康的最小可见件。
3. **C4 压缩后复验**（回归钉已有，成文为管线不变量）。
4. **D2/D3 两种上卷**（各半天级，纯聚合面）。
5. **B3 new_context + B6 notes 工具**（各一天内；B3 走压缩管线现成路径；B6 复用 mission notes 存储）。
6. **B4 WorldState 差分**（最大件，2-3 天：段类型化+快照持久+差分渲染；goal/权限两段先行）。
7. **E2/E3 冷提取+用量排序**（1-2 天，复用 dream 基建）。
8. **D5 持久子会话 + D6 持久板**（最大面，产品范围决策先行：这是「会话内的 bg 子代」升格为「跨重启的合作者」，影响恢复协调器与 lease 语义——单独立项论证，不在本弧搭车）。

### 6.4 红线（不做什么）

- 不做第三层 goal 树（业界零证据 + deepagents 反向证据）。
- 不做 per-session 进程树/pi 挂载路由（产品形态不合，部署复杂度无对价）。
- 不做 fork 式「子代理继承父对话」（121 已裁 + talon 自己拒绝；隔离语义是 wudao 立场）。
- 不让摘要模型转述事实类状态（goal/权限/窗口身份走差分，不走 riders）。
- 唤醒链不设默认上限（dsh b6775f6d4f 死锁教训，121 §7 警戒继承）。

---

## 7. 收尾结论（五维度各两句）

1. **会话链/上下文轮转**：codex 的答案是 session 内编号窗口链——UUID 身份链对模型可见、轮转不做摘要而注入 WorldState 差分、history 工具回读旧窗口、notes 跨窗口存活，且模型可用 new_context 工具自开新窗。wudao 有压缩边界 resume 和回取面，缺窗口身份链、模型侧轮转与差分连续性工件三件，全部可骑现有通道叠加。
2. **层次 goal 树**：没有任何参考仓做出超过两层的树（deepagents 把默认 todo 规划改成 opt-in 是反向证据），实践收敛为「objective→task DAG 两级 + 活动上卷（openwork）+ 预算归账（codex）」。wudao 的 mission 台账+派生 GoalState 已平级或领先，真缺口只有子代理用量并入根预算与子树活动上卷两个聚合面。
3. **过程性记忆**：codex 双系统最强——会话内 notes 工具（跨窗口、模型私有、跨 agent 可读）加启动期两阶段流水线（rollout 提取带 claim/lease → 全局 consolidation agent 在 git 基线工作区用量排序地合并，摘要 10KB 硬顶）；CodeWhale 补了带生命周期的记忆库（candidate→active→superseded、Forgotten 阻止重导入）。wudao 的 dream+recall+mission bundles 已有大半，缺「从历史会话冷提取」「用量排序回写」「晋升生命周期治理」三件。
4. **主动上下文健康**：四件收敛——codex 把水位线广播给模型且给查询与主动开窗工具、dsh 压力门扣输出预留（1M 窗三次真实死亡的事故尸检背书）、CodeWhale 修剪迟滞到预算 4/5、deepagents 压缩后复验完整请求。wudao 的触发阈值是 0.8×window 平比（reserveTokens 已 DEPRECATED）且无 tokens-left 水位线，预留感知触发是最应先修的半天级件。
5. **多会话协调**：业界谱系从后台子代理（deepagents task ids 持久）到可续航子会话（dsh durable child session+激活序列+从自己 transcript 冷恢复）到每会话一 worker 进程（pi server/mini）再到跨重启 SQLite 消息板（codex ID-only 通知+取件）；master 一律只看聚合（活动计数/类型化结果/snapshot 复制）不读 worker transcript。wudao 的 teams 板+agent_await+child-mail 已是会话内强形态，缺 worker 以子会话为持久单位跨父重启、消息持久板、后代活动上卷三件——最后一件与 D5/D6 一起属产品范围决策，应单独立项。
