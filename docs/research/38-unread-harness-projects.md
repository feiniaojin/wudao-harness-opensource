# 38 · 未读 harness 项目池深读（第三批：codex/opencode/aider/penguin/prime-agent/reef/HarnessX/Reasonix）

> 范围：此前调研文档（34/36/37 各轮）从未深读的参考池。方法：逐项目 git log + LOC 三角定位 → 只读 harness 内核（loop/tool/context/permission/session）→ 对照我们的设计不变量（append-only、前缀字节稳定、core≠provider、Events≠Hooks、模型可见≠持久化、推理模型优先、cheapest-first 压缩、五层权限）。所有采纳均为"分析后重设计"，非直接移植。参考库全程只读。

## 0. 筛选与淘汰（一句话档案）

| 项目 | 处置 | 理由 |
| --- | --- | --- |
| codex (Rust, OpenAI) | **深读** | 日均数十 commit；压缩三实现/WorldState/execpolicy 全是内核 |
| opencode (TS, SST) | **深读** | 活跃；provider 变换层是国产推理模型适配的现成怪癖目录 |
| aider (Python) | **深读** | 经典；repo-map 与缓存保温是两个独立可取机制 |
| penguin-harness (TS) | **深读** | OmniMessage/Trace 一体化设计有架构启发 |
| prime-agent (TS, PrimeIntellect) | **深读** | semantic-edges 请求级因果账本是全池独一份 |
| reef (Python, HAS) | **浅读** | 持续学习基建：多 harness 适配器 + episode→数据集→优化回路 |
| HarnessX (Python, Darwin) | **浅读** | meta_harness 跨轮假设日志有纪律价值 |
| DeepSeek-Reasonix (Go) | **深读** | 全池最深的国产推理模型生产 harness；cache_shape/fold_ladder/capsule |
| OpenHands | **淘汰** | 本 checkout 是 Agent Canvas 前端；Python 内核在独立 repo software-agent-sdk，不在库内（planning condenser 仅在适配器里露头）。要读内核需补 clone |
| MiMo-Code | 淘汰 | opencode fork（packages/opencode），价值并入 opencode 条目 |
| ZCode / qm / Octop / DeepCode | 淘汰 | 产品层工作台/多人 Slack/多用户助手，内核薄或为壳 |
| openwork / openworker | 淘汰 | opencode 之上的桌面产品封装 |
| Agent-S / EvoCUA / OpenCUA / Open-Interface / autoMate / computer_use_ootb / pi-computer-use / Reasonix-computer-use | 淘汰 | CUA 产品层，不触碰本批核心论题 |
| connectome-raw | 淘汰 | 0 源码 |

## 1. codex（Rust，~2M LOC，日均活跃）

**M1.1 中途压缩 + 初始上下文注入点**（`codex-rs/core/src/compact.rs:66-105`）。压缩分两型：轮前/手动压缩 `DoNotInject`（历史替换为摘要，下次常规轮再全量重注入）；**轮中压缩**必须 `BeforeLastUserMessage`——模型被训练成期望摘要是历史最后一条，因此把 WorldState 初始上下文注入到"最后一条真实用户消息之前"。三套压缩实现（本地摘要 / 远端 v2 / token-budget 直开新窗）统一走同一生命周期（`compact_token_budget.rs`：即使零摘要的"换窗"也发 ContextCompaction turn item + pre/post compact hooks）。我们：窗口链已引入 codex 式 WorldState/窗口身份链（`core/src/compaction/window-chain.ts`，125 项），但压缩只发生在轮边界，无轮中路径。重设计：轮中压缩挂在 turn-slicing 的分片间隙，prefix-ledger 的 DeclaredPrefixCause 增加 `midturn_compaction`；摘要注入点沿用"最后用户消息之前"的训练期望。成本：M（loop+compaction 双包）；爆炸半径：轮边界不变量、流抢占交互。**裁决：later**（先做 37 号队列 now 档）。
**M1.2 execpolicy 规则语言 + 规则增生**（`codex-rs/execpolicy/src/`：前缀模式/网络规则/`RequirementsExecPolicy`；`amend.rs:blocking_append_allow_prefix_rule`）。用户批准一条命令后可**持久化为允许前缀规则**，且批准过的前缀集合作为上下文注入（`core/src/context/approved_command_prefix_saved.rs`）——模型看得见自己已有哪些长期许可。交叉洞察：这个注入块必须进前缀字节稳定区（否则每次批准都打断缓存），codex 正是这么做的。我们：五层权限 + engine 的 permission-ledger 有会话内记忆，无"跨会话习得许可 + 模型可见"。重设计：许可习得落盘为 settings 层规则；模型可见面走压缩边界换版的冻结注入块（同 37 号队列 #2 的窗口冻结纪律）。**裁决：later**。
**M1.3 rollout 持久化**（`codex-rs/rollout/src/`：JSONL + SQLite state_db 索引 + writer_lock + 断点续读 seekable_reader）。我们：JSONL+UUID+parentUuid+lease（`core/src/session/lease.ts` 跨进程租约）已对齐甚至更强（进程级并发防线）。**裁决：skip**。

## 2. opencode（TS，68 万行）

**M2.1 provider 变换层的国产推理怪癖目录**（`packages/opencode/src/provider/transform.ts`，1922 行，纯函数）。逐 provider 的线上字节适配：(a) **DeepSeek 要求所有 assistant 消息都带 reasoning 部件**——缺的补空 reasoning（:303-315）；(b) 某网关要求把 reasoning 部件合并回消息级 `reasoning_content`/`reasoning_details` 字段（:329-345）；(c) OpenAI 无状态 Responses 的加密 reasoning include（:20-23）；(d) reasoning_effort 档位按模型发布日期门控（:586-627，`none`/`xhigh` 档晚于某日的模型才有）。我们：reasoning 归一化已有（`providers/src/reasoning-blank.ts` 空白归一、`split-inband-thinking.ts`），effort 有 effort-catalog；**"DeepSeek 全 assistant 消息必须带 reasoning"的 wire 怪癖未确认覆盖**。重设计：进 providers 的 openai-compatible 装配层，按 model 元数据开关，加契约测试（对 DeepSeek 真实网关录制形状）。成本：S（40-80 LOC + 测试）；半径：仅 provider 装配字节，不影响 core。**裁决：adopt-now（本批 Top1）**。
**M2.2 压缩保留尾 + 重排序**（`session/message-v2.ts:525-577` filterCompacted）：摘要后不丢全部历史，保留 `tail_start_id` 起的近期尾段，模型输入重排为 [压缩用户消息, 摘要, …保留尾, …后续]。我们：`compaction-tier2-static.ts:41` 已有 retainedTail。**裁决：already-has**。
**M2.3 权限通配双模式 + ask 合批**（`permission/index.ts:28`，`arity.ts`）。双维通配（permission×pattern，末条胜）+ 一次 ask 合并多个 pattern。我们五层管线语义更富。**裁决：skip**（ask 合批的小 UX 可抄思路，不抄实现）。

## 3. aider（Python，经典）

**M3.1 repo-map：tree-sitter 标签 + 个性化 PageRank + 预算化树渲染**（`aider/repomap.py:365-470` get_ranked_tags，:576-710 get_ranked_tags_map）。def/ref 构造标识符引用图，chat 内文件与被提及标识符做 personalization，PageRank 排序文件，再 tree-sitter 按"关注行"(lois) 渲染剪枝树，全部塞进 max_map_tokens 预算；tags 缓存 SQLite 按 mtime 键控，损坏自愈（:177-213 tags_cache_error 降级链）。我们：grep/glob 工具齐备但**无冷启动上下文选择引擎**（全仓 grep 无 repomap/pagerank）。重设计：(a) 纯函数 + mtime 键控 memo（我们的 session-budget 出预算）；(b) 渲染产物进**轮尾**不进前缀（保前缀字节稳定，比 aider 把 repo-map 放 system 尾更彻底）；(c) 作为 `repo_map` 工具而非隐式注入——模型按需拉，避免每轮重付。成本：M-L（1.5-2k）；半径：新工具+缓存目录。**裁决：later（冷启动质量的下一档，排在 37 号 now 档之后）**。
**M3.2 缓存保温 ping**（`aider/coders/base_coder.py:1340-1395` warm_cache）。后台线程每 TTL-5s 用 `max_tokens=1` 重发 cacheable messages，显式读回 `prompt_cache_hit_tokens` 计数；仅 cache_control 头开启且用户 opt-in 时跑。我们：`compaction/cache-clock.ts` 有冷缓存**决策点**（三分冷因/置信二分/估价无价不报），但**无再暖动作臂**——37 号队列 #4 的"冷缓存预发警告"也只是预测半边。重设计：三段闭环 = cache-clock 分类（已有）→ 预发警告（37 号 #4）→ **保温动作**（新）：仅对有文档化 TTL 且 保温成本<冷读成本 的 provider 开（价格目录已有），保温请求零前缀变更（prefix-ledger 无新 cause），失败静默降级。成本：S-M；半径：cli 驱动层。**裁决：adopt-now（并入 37 号 #4 成 4b，本批 Top2）**。

## 4. penguin-harness（TS，Prism-Shadow，40 万行）

**M4.1 OmniMessage：流式分片与持久事件同型**（`packages/core/src/omnimessage/`）。partial_text/partial_thinking/partial_tool_call/partial_tool_call_output 与 complete/event/session_meta 是同一消息类型的变体；`PartialAggregator`（aggregate.ts）按 `类型::toolCallId` 键累积，stop 收口成完整消息落 Trace；**Trace（append-only JSONL，一上下文一文件，压缩开新 Trace）就是会话日志**——重放=读流。我们：四层 context + 类型化 entries 已达标，但流事件与持久 entries 是两套形状。价值在纪律不在结构：**"聚合纪律"**（分片只在与 stop 收口后才进持久层）可写进 loop 的不变量测试。**裁决：later（下次动流协议时吸收纪律，不引入其类型系）**。
**M4.2 并发工具执行：审批串行、执行并行、完成序回传**（`engine/context-engine.ts` 文件头注释 #24：单次 run 跑完整 ReAct；tool_call 流一完成即审批即执行，执行不阻塞后续流消费，输出按完成序 yield，全齐后进下一轮输入）。我们：与 37 号 pi 轮队列 #8（每工具串行覆盖+源序结果）同族——penguin 补充"审批一次一个"的交互约束。**裁决：并入既有队列 #8，不新增**。
**M4.3 kernel 插件内核（manifest/boot/sig/upgrade）**：DI 式模块系统，语义上被我们的单一扩展缝设计（CLAUDE.md §3.3）有意拒绝。**裁决：skip**。

## 5. prime-agent（TS，pi 派生 + RL 训练面）

**M5.1 semantic-edges：模型请求级因果账本**（`packages/coding-agent/src/core/semantic-edges.ts`）。每个模型请求带 `X-ACP-Model-Request-ID` + `Idempotency-Key` 头；本地 JSONL 账本先写事件再生效应，纯 fold 派生稀疏语义边（continuation / subagent_call / subagent_return / compaction），**commit 门控**（目标请求完成才物化边；流撕裂/硬崩溃留在 in-flight 不产边）；compaction 边的挂起边让位规则（摘要切片竞速时 pending 顺延到 COMMITTED 的那条）写成了显式不变量。我们：parentUuid 消息链 + sidechain 有会话级因果，**无请求级 DAG**（哪次请求产生了哪条 sidechain/压缩边界，只能事后猜）。重设计：**派生而非埋点**——我们的 JSONL 已含全部事件，加一个纯 fold（请求 id = entries 里的 request 边界）生成请求 DAG，供 evals 归因与 /ctx-diff 的"这条边是谁付的"。成本：S-M（纯函数+测试）；半径：零（只读派生层）。**裁决：later（evals 收口期做，本批 Top4）**。
其余（rlm-runtime、orphan-process-journal、session-lease）：与我们既有件同构或弱于我们。

## 6. reef（Python，持续学习基建）

机制：**多 harness 统一适配器 + episode 回路**。`reef/harness/adapters/`（claude/codex/dsh/hermes/opencode/pi/terminus/native）把各 harness 归一为统一 episode trajectory；`record2dataset/` 把交互记录转训练集；`recipes/`（gepa/sao/sdft…）做提示/规则/技能优化并版本化发布，live 更新。对我们的价值不在内核而在**契约**：当我们想让 evals 对比"同一任务在 wudao vs 参考 Harness 上的轨迹"时，reef 的适配器轨迹契约是现成的归一化 schema。**裁决：skip-now，记档**（evals 跨 harness 对比期再取其 schema）。

## 7. HarnessX（Python，Darwin-Agent）

**M7.1 meta_harness 跨轮假设日志**（`harnessx/meta_harness/journal.py`）。每轮自我改进写一条结构化日志：frontmatter 必填 `hypothesis_id / levers / predicted_affected（预测会翻转哪些失败任务）/ gating_outcome / gating_attribution`，评估后回填真实归因（flipped/still_F/regressed/still_T）；`build_context` 为下一轮组装"已试过什么"。**预测先于评估、归因回填**是自我改进的诚实纪律（改了但预测错=学到了边界）。我们：engine 已有 improve/ 模块（部分同构）。重设计：给 improve 轮次加 prediction frontmatter + 归因回填，纯文档层纪律 + 一个 fold 校验器。成本：S。**裁决：later**（improve 面下一次迭代时并入）。
其余（processor 管线/trajectory/沙箱三态）：与我们的 hooks/events/权限管线同构，skip。

## 8. DeepSeek-Reasonix（Go，134 万行，国产推理模型生产 harness）

**M8.1 PrefixShape 缓存诊断**（`internal/agent/cache_shape.go`）。对影响前缀缓存复用的请求面做 sha256 快照（SystemHash/ToolsHash/PrefixHash/LogRewriteVersion/**ToolSchemaTokens**），跨轮 CompareShape 解释"这次 miss 为什么"；配合 Session.DrainContentRewriteReasons 把 provider 可见的改写原因（compact_auto/snip/rewind_truncate）排干参与归因。我们：**prefix-ledger 已更强**（声明式+字节验证：改写面主动声明、比较器只验证，未声明分歧=bug 信号）。可抄一件小东西：**ToolSchemaTokens 量纲**——工具 schema 的 token 占用进账本回执（估算工具列表变更的缓存代价时直接可读）。成本：~20 LOC。**裁决：adopt-now（trivial，并入账本回执）**。
**M8.2 fold ladder：压缩摘要的溢出梯子**（`internal/agent/fold_ladder.go`）。一次维护事务内：重放形摘要优先（**摘要输入即缓存前缀形状**——摘要请求本身蹭缓存）→ provider 溢出后降档到转录形（slim，有界转写）→ 仍溢出走分片路径；maxSummaryReplans=2 防死循环。我们：压缩梯子齐全，但**"摘要请求自身吃缓存"这个对齐目标**未显式化（compaction-summarizer 的输入形状是否按缓存前缀构造需核对）。重设计：summarizer 输入声明其缓存对齐形状，prefix-ledger 回执标注摘要请求的命中。成本：S（核对+标注）。**裁决：later（先核对，核对结果决定是否立项）**。
**M8.3 ContextCapsule：子上下文胶囊**（`internal/agent/context_capsule.go`）。每次子 run 落一个不可变清单：system prompt 来源+哈希、工具 scope+schema 哈希、model/effort、parent session+toolCallId、**InheritedContext 全 false 的显式记录**（"孩子被隔离是决策不是事故"）——"为什么这个 reviewer 没看到那条约束"从记录回答而非猜。我们：sidechain + child ToolUseContext 有隔离事实，**无胶囊清单**。重设计：spawn 时往 sidechain JSONL 追一条 capsule entry（digest 复用 canonicalJson 哈希链），/ctx-inspect 可查。成本：S；半径：sidechain 写路径。**裁决：later（多 agent 加固期，本批 Top5）**。
配套：profile/TaskSpec/CapabilityGrant/ContextRequest/SchedulerPolicy 五轴子代理契约（REASONIX.md 成文），与 capsule 同族，一并记档。

## 9. 裁决汇总

| # | 机制 | 来源 | 我们的现状 | 裁决 |
| --- | --- | --- | --- | --- |
| 1 | DeepSeek 全 assistant 带 reasoning 的 wire 怪癖 + effort 档日期门控 | opencode transform.ts:303 | 未覆盖 | **adopt-now** |
| 2 | 缓存保温动作臂（TTL 表+估价门控） | aider base_coder.py:1340 | 只有决策点无动作 | **adopt-now（并入 37#4）** |
| 3 | ToolSchemaTokens 进前缀账本回执 | Reasonix cache_shape.go | 账本无此量纲 | **adopt-now（trivial）** |
| 4 | 语义边请求 DAG（纯 fold 派生） | prime-agent semantic-edges.ts | 无请求级因果 | later（evals 期） |
| 5 | ContextCapsule 子上下文胶囊 | Reasonix context_capsule.go | 隔离无清单 | later（多 agent 加固） |
| 6 | repo-map（PageRank+预算树+轮尾注入） | aider repomap.py | 无冷启动选择引擎 | later（大件） |
| 7 | 轮中压缩 + BeforeLastUserMessage 注入 | codex compact.rs:66 | 仅轮边界 | later |
| 8 | 摘要请求缓存对齐 + 溢出降档梯子 | Reasonix fold_ladder.go | 梯子有、对齐未显式 | later（先核对） |
| 9 | 习得许可前缀规则 + 模型可见注入块 | codex execpolicy+context | 会话内记忆无跨会话 | later |
| 10 | OmniMessage 聚合纪律（分片收口才持久） | penguin aggregate.ts | 两套形状 | later（纪律吸收） |
| 11 | 并发工具：审批串行/执行并行/完成序 | penguin context-engine.ts | — | 并入 37 号 pi 队列 #8 |
| 12 | improve 轮预测 frontmatter+归因回填 | HarnessX journal.py | improve/ 半同构 | later |
| 13 | 跨 harness 轨迹适配契约 | reef adapters/ | — | skip-now 记档 |

## 10. 合并采纳队列（now 档；37 号 MiniMax 队列 + 本批新增）

1. 字节级前缀差异器（/ctx-diff）——37r2 Top1（已落地为 prefix-ledger 则收口消费面）
2. 窗口冻结提醒（注入块窗口内字节恒定）——37r3
3. memory delivered-delta 注入——37r2
4. 冷缓存**闭环**：预发警告（37r3 #4）+ **保温动作臂**（本批 #2，aider 式 TTL 门控 ping）——合并为一项
5. JSON 结构化缩短阶梯——37r3
6. Turn 能力租约契约化——37r2
7. typed headless stream-json 契约——37r3
8. steering 出口边界规则——37r3
9. **DeepSeek reasoning 全 assistant 怪癖 + effort 日期门控**（本批 Top1，providers 层 S 件）
10. **ToolSchemaTokens 进账本回执**（本批，trivial）
11. 托管 bash soft-yield promote——37r3（soon）
12. 执行请求闭集合校验——37r3（纪律）
13. context-usage PromptRange 归属——37r3（later 起步）
14. later 池：Turn-yield 让位 / 浏览器程序车道 / 多生产者+fork manifest / ACP server / **语义边 DAG / ContextCapsule / repo-map / 轮中压缩 / 摘要缓存对齐 / 习得许可规则**（本批 4-9 项全入 later 池，语义边 DAG 与 ContextCapsule 排前）

**结论**：本批真正 now 档只有三件小事——两件推理模型 DNA 侧（DeepSeek wire 怪癖、保温臂），一件账本量纲。大件（repo-map、轮中压缩、请求 DAG、capsule）全部 later 且各自先有核对/依赖动作。全池对照后，我们在前缀账本（声明式>事后 diff）、压缩梯子（tier 化+经济核算）、权限（五层）、会话代数（分支树+租约）四线保持领先；差距集中在：冷启动上下文选择（aider）、请求级因果可见性（prime-agent）、子上下文可审计性（Reasonix）。
