# 研究代理终报：恢复协调/验证准入/退出码语义

> 提取自 09-19 三路调研代理会话（任务 ada9e2df3b4b74a68），永续迭代基准冲刺期间防丢底稿。

研究完成。以下为给控制器的产出。

# 弧 A 研究报告：CC 2.1.88 / CCB / pi 最新状态 vs wudao-harness

前置结论：wudao 已极为成熟（defer 加载 M35、sidecar 分类器 M45、子代理收据、分支摘要 M53、cron M61、/loop 自步、六桶延迟取证、缓存经济学、恢复协调器均已落地）。以下先列**已有等价物**，再列**候选引进项**。

## 已有等价物，不引进
- **ToolSearch/deferred tools**（CC `utils/toolSearch.ts`，auto 10% 阈值）：wudao `core/src/defer.ts` 已有且缓存姿态更严（单次窗口、二次调用 no-op）。CC 的 `deferred_tools_delta` 附件（MCP 中途连接的增量公告）是小增量，仅在 MCP 热接入场景有价值。
- **auto-mode LLM 权限分类器**（CC `permissions/yoloClassifier.ts` 1495 行）：wudao `cli/src/sidecar.ts` M45 已有且更优——ADR-009 红线只喂 `{tool,args}`，CC 喂 transcript+CLAUDE.md 存在审计层注入面。CC 的 bash 分类器做“用户 allow 规则语义匹配”可作 sidecar 校准句小增量，不单列。
- **swarm 权限同步**（worker→leader mailbox 转批）：wudao `agents/child-approvals.ts` 内容寻址收据 + ask seam 更优（跨重启续用）。
- **proactive tick 模式**（CCB `proactive/`）：wudao `/loop` 动态自步 + `schedule_wakeup` + 回落纪律更优。
- **agent 记忆快照 / 分支摘要 / coordinator 模式 / cron / VCR / 子代理 resume+fork / hooks 事件面 / pi per-model 压缩预算 / pi branch-summarization**：均有等价或更优实现（agent-memory 三层 tier、session/branch.ts M53、mission+roster、scheduler M61、fork-session 字节拷贝、事件种类更多）。

## 候选引进项（按价值排序）

**1. TTL 感知的“免费改写窗口”压缩触发（CC `compact/timeBasedMCConfig.ts`）**
- 问题：wudao 的冷缓存信号（`cold-cache.ts`、`cache-report.ts` idle 归因）只产生**警告**，从不动作；距上次 assistant 超 TTL 后本轮前缀必然全量重写，但旧 tool 结果仍原样重发——白白多写。
- 优缺点：CC 在 gap>60min 时于**请求前**清旧 tool 结果（keepRecent=5，仅主循环），把“缓存必冷”变成零边际成本的压缩时机；代价是硬编码 60min、无记账。M24 代价：重写本来就要发生，无额外缓存损失，但须按冷转预期收据。
- 超越点：与 `compaction-economics.ts` 融合——TTL 到期=盈亏平衡归零（debt-free window），走 per-provider 政策表（复用 `COLD_CACHE_POLICIES`，不硬编码分钟数），并入 cheapest-first 梯作为新触发器并记账。

**2. 原生 OS 沙箱端口：seatbelt/bubblewrap 适配层（CC `utils/sandbox/sandbox-adapter.ts` 985 行）**
- 问题：wudao shell 沙箱仅 Docker（不可用即 fail-closed 拒绝）——重（daemon/镜像）、macOS 无原生路径；网络只有代理政策，无文件系统级隔离。
- 优缺点：CC 把权限规则翻译成 sandbox-runtime 策略（deny 规则→FS 限制、network host pattern、settings.json 写永拒、violation 事件、ask 回调），零 Docker 依赖；代价是平台相关实现面（macOS sandbox-exec / Linux bubblewrap）。
- 超越点：定义 `SandboxPort`，策略**直接从 5 层权限管线输出生成**（deny→profile 语句，单一事实源），违规事件回流 ask seam 与 authz-evidence；降级梯 native→docker→deny 全程 fail-closed，violation 台账进 evals。

**3. 会话稳定闩锁类型化 + 字节段级断裂归因（CC `services/api/claude.ts` latch + `promptCacheBreakDetection.ts` 727 行）**
- 问题：wudao 有 canonical serializer 字节断言（dev 期）与 token 级浪费归因，但意外 miss 时**说不出哪一段字节断了**；且任何影响请求的运行时开关（effort/persona/extra-body 变体）无“会话内钉死”纪律。
- 优缺点：CC 逐工具 schema hash、betas、cache_control TTL 翻转、extraBody 全追踪，意外 miss 时落 diff 文件；fastMode/AFK/cache-editing beta 等一律 sticky-on 闩锁（首启即钉，翻转不断缓存）。代价是请求侧状态机复杂度。
- 超越点：把闩锁做成**类型**（`CacheStable<T>`：session-stable | per-turn | breaking-with-receipt 三态声明，serializer 断言套件强制）；归因输出结构化段 diff（system/tools/betas/messages）而非文本 patch，直接接 `cache-report` 的 cause 谱系。

**4. SessionMemory 式零摘要压缩档（CC `compact/sessionMemoryCompact.ts`）**
- 问题：wudao 压缩仍靠摘要调用（`compaction-summarizer.ts`，暖前缀重放 24k 截断）——压缩时刻付一次模型调用+延迟；memory/dream 体系产出的结构化记忆从未反哺压缩。
- 优缺点：CC 持续抽取 session memory，压缩=装配记忆文件+保留近期消息（min 10k/max 40k token），压缩时**零模型调用**；代价是抽取持续开销、实验性质、记忆质量决定压缩质量。
- 超越点：作为 cheapest-first 新档插在摘要档**之前**（记忆新鲜则装配、否则回落摘要）；复用 wudao 记忆的 assess/pending 审查门（CC 无此质量门），compact 边界照常收据。

**5. 实现背书的文档评估（pi `9211da172` docs evals）**
- 问题：wudao 的权威设计活在代码注释+docs+CLAUDE.md 里，无任何机制防“文档与实现漂移”；evals 全是行为/快照，不覆盖文档真伪。
- 优缺点：pi 对目录化文档页逐页跑模型审计（对照实现）+ 目录确定性校验，一次成本可进 CI 周期任务；代价是 LLM 审计的抖动需确定性目录校验兜底。
- 超越点：wudao 的里程碑验收测试体系是现成锚——审计问题可生成自 `evals/src/suites` 的确定性断言（“CLAUDE.md 声称 X，det-NN 是否仍测 X”），比 pi 的自由审计更可复现。

**6. CCB daemon 监督梯（`src/daemon/`：backoff 2s→120s、5 次快速崩溃 park、exit 78=永久失败不重启）**
- 问题：wudao server 恢复协调器管“会话级续跑”，但挂起的 worker/后台会话**进程**无崩溃重启纪律——快崩溃循环会空转。
- 优缺点：小而实用的操作件（退出码分类永久/可重试、指数退避、park 需人工）；代价低，纯 server 包内改动。
- 超越点：park/restart 事件写入 `recovery.jsonl` 与恢复协调器共账（重启的 worker 必须走 verify-first admission，不裸拉起），退出码语义表进 providers 的 model-failure 分类体系。

## 次要观察（不足以立项）
CC `apiMicrocompact.ts`（服务端 context-editing beta 对接）、`crossProjectResume`/`teleport`（跨项目会话迁移）、CCB `jobs/classifier.ts`（任务状态从 assistant 消息分类落 state.json）——均为小增量或依赖Anthropic专有 beta，wudao 目标国产模型无直接对应面。