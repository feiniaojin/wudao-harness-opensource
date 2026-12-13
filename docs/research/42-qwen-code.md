# 42 — Qwen Code 深读（Google Gemini CLI fork，31k★）

> 目标：`external/qwen-code`，重点 `packages/core/src/core|services|agents|permissions|followup/`。
> 方法同 round 1-7：file:line → wudao 现状（已 grep 验证）→ 如何改造后超越 → 成本 → 判定。
> 该仓库 2026 年活跃度极高（docs/design/ 每周数篇双语文档），是"生产级国产推理模型 harness"最近的同类实现。

---

## A. Loop 内核

### A1. 统一 agent loop：Host 钩子面 + 可替换 executor + 双实现（adopt 架构纪律）
`packages/core/src/core/agent-loop.ts:335-387`（`runAgentLoop`，999 行）。
- `while` 型 for 循环：`runModelRound` → `runToolBatch` → 续轮；11 值类型化 `AgentLoopStopReason`（`core/agent-loop.ts:46-70`：completed/next_round/cancelled/loop_detected/duplicate_provider_call/tool_ended_turn/hook_stopped/surface_ended/max_session_turns/session_token_limit/user_prompt_blocked）。
- **surface 决策全部收敛进 `AgentLoopHost`**（:183-247，全可选钩子：onRoundStart/onModelEvent/onRoundEnd/nextRound/selectCalls/beforeToolLaunch/onToolResult/skippedOutput）；工具执行收敛进 `AgentLoopToolExecutor` 接缝（:254-268，默认包一个 `CoreToolScheduler`）；模型轮收敛进 `ModelRoundSource`（:134-139）——loop 与 `LlmClient` 解耦，子 agent 用 `turnModelRound` 自带 LlmChat 发轮。
- **同循环两实现**：程序式 + 事件总线内核（`useEventBus` opt-in，`event-bus/adapter.ts`），行为等价由 parity harness 守住。设计文档 `docs/design/2026-11-11-event-bus-agent-loop.md`：10 个类型化总线事件、per-(subscriber,query) 串行按序投递、监听器异常变 `handler.failed` 事件而非未处理 rejection、`roundId` 作用域让迟到事件被构造性丢弃、取消/关闭在 10s cap 内有界 settle。
- wudao 现状：`packages/core/src/loop/loop.ts` 已是 while + 类型化 transition + 可变 State（符合我们 DNA）；缺 Host 钩子面的显式化与 stop reason 的完备分类（我们 stop 树在 `stop-tree.ts`，语义相近）。
- 超越：不搬事件总线；**采纳"stop reason 枚举含 duplicate_provider_call/tool_ended_turn/hook_stopped 等成因分类"** + 把 surface 决策从参数堆改为可选 Host 接口（cli/engine 各自实现）。
- 成本：纪律级 0.5 天。判定：**纪律 adopt-now；事件总线 later（M11 观测面需要时再评估）**。

### A2. Provider 重放 tool call 检测（adopt-now，正确性）
`core/agent-loop.ts:389-399,613-705` + `core/toolCallIdUtils.ts:1-90`。
- 真实故障：Gemini/Qwen 端会把**已应答过的 tool call 原样再发一次**。指纹 = 规范化 `(name, args)` 键（`getToolCallFingerprint`，WeakMap 按稳定载体对象缓存，args 只哈希一次）；`AgentLoopDuplicateState {handled: Map<key,fingerprint>, responded: Set}`；同一 provider 在单 response 内重发 → 直接 `duplicate_provider_call` 停轮；跨轮重发 → 回一条罐头响应标 `origin:'replayed'`，**不重复执行副作用**。
- provider 原始 id 走不可枚举 Symbol 挂在 FunctionCall 上（`PROVIDER_TOOL_CALL_ID`），历史落盘走 `partMetadata.providerToolCallId` 别名——**compaction 删掉原调用后别名仍可用于重放检查**（toolCallIdUtils.ts:69-75）。
- wudao 现状：`packages/providers/src/tool-call-ids.ts`（ω-1a）只处理 name-as-id 并行同名调用的 id 去重（`#n` 后缀）；**没有"provider 重发已应答调用"的检测**。grep `providerCallId|duplicateProvider` 全仓零命中。
- 超越：指纹直接用我们的 canonical serializer（单一序列化器已是 M24 不变量）；handled 表从 session JSONL 播种（对应他们的 `getHistoryToolCallFingerprints`）；罐头响应文案字节稳定。
- 成本：1 天 + 确定性验收（伪造重放流）。判定：**adopt-now**。

### A3. 流式工具派发（later）
`docs/design/2026-11-11-streaming-tool-dispatch.md`（2026-12-10 实装，`experimental.streamingToolDispatch` 默认关）。
- 模型流还在吐时就把 `tool_use` 块派给执行器。设计诚实：**收窄到"只读 + 无需审批"调用**，并列出全部 parity 破坏点（审批时机、Retry/ModelFallback 丢弃契约失效、plan-mode 兄弟跳过、批级 hook 计数）——批次级决策（finalize/hook/预算/记录）仍留在轮 settle 时统一做。
- 配套 `core/streaming-tool-call-boundary.ts`：来自权威逐块完成边界（如 Responses API `output_item.done`）的调用挂不可枚举 `STREAMING_TOOL_CALL_READY` Symbol，clone 时显式携带。
- wudao 现状：无。判定：**later（等 OpenAI 兼容流式逐块边界稳定后，先只放行 isReadOnly 且零审批调用）**。

## B. 推理模型适配（他们最深的积累）

### B1. Reasoning profile 注册表：10 种 wire 方言按 (model, host) 解析（adopt-now 改造）
`core/reasoning-overrides.ts:33-76` + `deepseek-reasoning.ts`（253 行）+ gemini/kimi/anthropic-reasoning.ts。
- `REASONING_PROFILES = ['openai-effort','openai-reasoning','deepseek-openai','dashscope-effort','dashscope-thinking','qwen-chat-template','anthropic-manual','anthropic-adaptive','deepseek-anthropic','gemini']`；每 profile 声明 `efforts/defaultEffort/disableField/canDisable/toggleOnly`。
- 关键深度：**同一模型不同 host 语义不同**——deepseek `xhigh` 在官方端映射 `high`、在 MaaS 老模型映射 `max`（deepseek-reasoning.ts:141-163）；disable 字段官方是 `thinking`、MaaS 是 `enable_thinking`（:136）；第三方 OpenAI 兼容网关上 model id 即识别 MaaS 线约（:108-113）。**"established host"概念**：内置规范化器只在内置历史组合上强硬，用户新声明的新组合上让位（:82-99）——内置规则不吞用户显式声明。
- wudao 现状：`packages/providers/src/effort-catalog.ts` 已有 effort 目录，但无 (model,host) 双键解析与"内置让位于显式声明"的优先级律。
- 超越：把 effort-catalog 升级为 profile × host 矩阵；声明优先律写进 spec。成本 1-2 天。判定：**adopt-now**。

### B2. 未终止 tool-call 参数标记与写守卫分离（adopt-now，正确性纪律）
`core/incomplete-tool-call-args.ts:1-70`。
- 把"参数确实未终止"与"finishReason===MAX_TOKENS 的截断诊断"两个事实**分开携带**：修复 #12970（usage 远低于上限的被误判截断）曾顺带解除 `wasOutputTruncated` 守卫，导致半写的 `write_file` 照常执行。解法 = 不可枚举 Symbol `INCOMPLETE_TOOL_CALL_ARGS` + 任何重建调用的层必须显式 `carryIncompleteArgumentsMarker`（spread 不带不可枚举属性）。
- wudao 现状：grep `incompleteArgs|truncatedArgs` 零命中；我们的写工具有 verify（`write-verify.ts`）但没有"流式解析器修复过参数"这一独立信号。
- 超越：在我们的流式 tool-call 解析器里加同样的 marker；write/edit 守卫 keyed on marker 而非 finishReason。成本 0.5 天。判定：**adopt-now**。

### B3. XML tool-call 兜底解析（later）
`core/xml-tool-call-fallback.ts:10-77`：模型以 `<invoke name=..><parameter ..>` 文本吐工具调用时解析执行；XML 实体解码（否则 edit old_string 永不匹配、write_file 写入字面 `&lt;`）；marked lexer 对未闭合强调的二次复杂度设 64KB 上限（实测 16KB 停 11.7s）。wudao 现状：无。判定：**later（目标模型出现该故障模式时再上，先记录）**。

## C. Context / 压缩

### C1. 注入上下文重排到用户文本之前（adopt-now，缓存安全的投影纪律）
`core/prompt-context-order.ts:46-80`。
- 用户条目里**排在用户自己文本之后的注入块**（system-reminder、UserPromptSubmit/Mod 块、异步 hook 上下文、memory 目录快照）移到用户文本之前——用户指令是模型读到的最后一件事（修 #16259：多段长指令夹中间，模型答"没收到任务"）。
- **缓存纪律**：对**所有**历史条目统一变形（不只 pending——否则下次重发早期条目时前缀被切断，注入块全价重计费）；只改 wire 副本**永不改存储历史**（resume 回执与 transcript 投影读尾部 hook 块）；两个不动区：条目开头的 `functionResponse`（tool_result 必须紧跟 tool_use）与 reattach 易变尾（provider 缓存断点要求）。
- wudao 现状：`packages/core/src/context/` 有 defer/frame-tag/session-budget，**无注入块与用户文本的顺序纪律**。我们恰好有 M24 canonical serializer，可做字节级前缀断言验收。
- 成本：1 天 + 前缀断言测试。判定：**adopt-now**。

### C2. 压缩服务细节（对标，多数已有）
`services/chatCompressionService.ts:84-208,621-780`：cheap-gate 在任何策展历史克隆**之前**（省 deep clone——长会话恰在压缩时最缺堆余量）；失败断路器 `MAX_CONSECUTIVE_FAILURES=3`；**截图溢出触发器**（嵌套工具图片数超阈值，token 线下也压，triggerReason='image_overflow'）；触发因分类 manual/token_limit/image_overflow/payload_overflow（413 不冒充 token 溢出，#10380）；PreCompact/PostCompact hook；`compactionInputSlimming.ts`：摘要侧查询剥离内联媒体为 `[image: mime]` 占位（mime 清洗防占位封套注入）；`microcompaction/microcompact.ts:38-63`：COMPACTABLE_TOOLS 集合 + FILE_PATH_TOOLS 同步纪律（新文件工具不同步加会静默空输出不报驱逐，#4239）；memory 结果带 (ref, mtime, range) 版本片可重取。
- wudao 现状：compaction-tiers/economics/cache-clock/summarizer 已覆盖主管线。**值得补**：失败断路器计数（若有则 skip）、触发因分类落 telemetry。判定：**细节 later，逐项核对后补缺**。

## D. Session / 缓存共享

### D1. Fork 缓存参数快照（adopt 改造）
`agents/forkedAgent.ts:135-220,222-260`：每轮成功后 `saveCacheSafeParams`（structuredClone generationConfig + 浅克隆历史容器）；systemInstruction 或 tools 变化才 `version++`；读取必须带 sessionId（跨会话 mismatch 拒绝）；fork 关 thinking（不影响缓存前缀）、默认剥 tools 防函数调用，但 `preserveTools:true` 可保留以共享 Anthropic prompt-cache 前缀；历史窗口 40 条。
- wudao 现状：子代理冻结父 prompt 字节共享缓存在 DNA 里，但**没有"快照 + 版本 + 会话所有权"的显式机制**。成本 1 天。判定：**adopt-now（轻量版：canonical serializer 输出 + version 计数 + sessionId 校验）**。

### D2. Session transcript 前缀增量哈希（later）
`services/session-transcript-prefix-hash.ts:22-62`：append-only JSONL 的 O(delta) 验证——JS midstate 续算钳 2MiB、delta/base ≥ 1/16 才回读全量、大文件走 Rust helper、256KB/1MB 分块；索引缓存有准入控制（budget_dropped/stale/snapshot_changed 归因）。wudao 现状：session store 无此验证。判定：**later（多会话扫描/搜索服务出现时再上）**。

## E. 权限 / 投机 / 预算

### E1. 两段式 AUTO 分类器（对标，暂 skip）
`permissions/classifier.ts:1-36`：AUTO 模式 LLM 门——stage1 快判 shouldBlock-only（max_tokens=256、thinking 关、~300ms 放行路）；stage2 全量评审只复核 stage1 的 block（降误杀）；超时/失败 → `shouldBlock:true + unavailable:true` 落人工（fail-closed）。wudao 现状：`engine/services/ask-reviewer.ts`（design 70）是**管线后、人工提示前的咨询性标注**（不加规则不可覆盖），定位不同且更符合我们 Capability≠Policy。判定：**skip（已有对等且更克制的设计）**。

### E2. 投机执行引擎（later，亮点）
`followup/speculation.ts:1-24` + `overlayFs.ts`：建议展示即后台起 forked-chat 循环（只读工具 + OverlayFs 写隔离）；Tab/Enter 接受 → overlay 拷回真实 FS；用户继续打字 → abort 清理。上限 20 轮/100 消息。wudao 现状：无。判定：**later（M10 CLI 成熟后的延迟优化面）**。

### E3. Turn budget 指令（已有）
`core/turn-budget.ts:33-141`：`+500k`/`use 2m tokens` 只从**用户自己的话**解析（剥 system-reminder、@文件块、MCP 资源块、代码围栏）；1k-100M 钳制；主循环 + workflow 全体 agent 共池；TurnBudgetSnapshot 会话作用域。wudao 现状：`core/src/context/turn-budget.ts` + `task-wall-budget.ts` 已有（且更细）。判定：**skip**。

## F. 多 agent
`agents/team/TeamManager.ts` + mailbox/board-tasks/board-lock/leaderPermissionBridge/ghost-member；`agents/worktree-pin.ts`（并行 agent 各钉一个 worktree）；`agents/workflow-checkpoint|snapshot|resume-call.ts`（确定性 workflow 可恢复）；`agents/background-agent-resume.ts`。wudao 现状：engine/teams + 子代理 sidechain 已覆盖主线。判定：**对标 later——worktree-pin（并行子代理的 worktree 钉定 + 脏携带）是 M9 后值得细读的一项**。

---

## Adopt-now 清单（本轮新增）
1. **A2 provider 重放检测**：canonical 指纹 + handled/responded 双表 + compaction 后仍有效的 metadata 别名 + 罐头响应。验收：伪造重放流的确定性测试（重放→不执行副作用→罐头响应字节稳定）。
2. **C1 注入上下文重排**：wire-only 投影、全条目统一变形、两不动区（leading functionResponse / 易变尾）、canonical serializer 前缀断言钉住。
3. **B2 未终止参数标记**：流式解析器 Symbol marker + write/edit 守卫 keyed on marker；clone 层显式携带。
4. **B1 reasoning profile × host 矩阵**：effort-catalog 升级 + "内置让位显式声明"优先级律。
5. **D1 fork 缓存快照**：每轮成功后 capture（version 只在 system/tools 变时 bump）+ sessionId 所有权。
6. **A1 纪律**：stop reason 成因分类完备化 + Host 钩子面显式化（不改架构）。
