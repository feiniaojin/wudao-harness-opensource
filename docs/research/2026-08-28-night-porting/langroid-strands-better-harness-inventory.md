# langroid + harness-sdk(Strands) + better-harness inventory（夜移波次 4）

> 来源：read-only agent 调研，父会话原样提取。langroid：纯 Python LLM 多 agent 框架（CMU/UW），
> actor 风味（Agent 消息应答器 + Task 运行环/子任务树，全系统走统一 ChatDocument 消息）。
> harness-sdk：双 SDK（strands-py + strands-ts 刻意概念/命名对齐），hook-registry 事件环 + 中间件管线。
> better-harness：非运行时 —— 证据/评估工具箱（方法论文档 + ~25 个能力 CLI + Langium "harness-as-code"
> DSL 子项目 + A/B 实验跑器）。

## langroid

### 1. 类型化 ToolMessage：use/handle 正交 + 双宿主 handler
工具 = Pydantic 模型，`request` 字段 = handler 名，JSON schema 自动推导；`enable_message(Tool,
use=, handle=)` 独立开关"LLM 可生成"与"agent 可处理"——**handle-only 工具是编排原语防伪造的关键**
（LLM 生成了也不派发）。handler 可在工具类上（stateless）或 agent 方法上，签名内省选 sync/async ×
with/without-chat_doc（tool_message.py:84-409、chat_agent.py:937-1033、base.py:264-492）。
**wudao 对照**：单一 Tool 接口；use/handle 正交无（FORK_REFUSED_TOOLS 是子代理硬拒，语义不同）。

### 2. done_sequences —— 任务终局 = 类型化事件文法
EventType 枚举（TOOL/SPECIFIC_TOOL/LLM_RESPONSE/AGENT_RESPONSE/USER_RESPONSE/CONTENT_MATCH
regex/NO_RESPONSE/CUSTOM）；DoneSequence = 有序事件列；配置串 "T,A,L"、"T[MyToolClass],A" 可解析，
对消息父链匹配；任一序列命中即任务结束——终局声明式而非散落 done() 回调
（task.py:77-174,2405-2442）。

### 3. 跨 agent 消息 DAG + RewindTool 级联剪枝
每条消息带 parent_id/child_id/agent_id/msg_idx 入全局 ObjectRegistry；LLM 可调 rewind_tool(n)
回退到第 n 条 assistant 消息——`prune_messages()` 沿 child 链清**每个依赖 agent** 的历史到记录的
msg_idx，再拼接替换消息重链父节点（chat_document.py:54-109、rewind_tool.py:22-148）。
**wudao 对照**：M53 会话树（分支/切换）+ M37 文件快照 rewind 是单会话内；跨 agent 因果失效无。

### 4. taint/trust 标记（防工具调用注入洗白）
`tools_from_agent` 只增标记（LLM 出生消息，使 handle-only 工具可跨交接转发）；`tainted` 永不清除的
不信任位，deepcopy 传播，**USER 重贴标签也否决 handle-only 派发**——封 prompt-injection 的内容洗白
（GHSA-gjgq-w2m6-wr5q；rewind 替换文档也带 taint）（chat_document.py:60-109、rewind_tool.py:127-135）。
**wudao 对照**：M49 §4 taint probe（参数含用户文件/MCP 内容标 [untrusted] 给 sidecar 分类器）——
用途相同思想，落点是分类器非派发否决。

### 5. 频率优势死循环检测器
统计消息频次；找频次跌落因子 F（默认 1.5）与绝对宽 W（5）的 m 条"优势消息"；若末 W*m 条消息集合
等于优势集 → 无限环击杀（inf_loop_cycle_len=10）。抓交替 NO_ANSWER 与精确环
（task.py:1963-2043）。**wudao 对照**：loop-safety 四检测（identical_calls 等）抓相同调用；
频率-优势集合抓"多态环"，是补充。

### 6. 重试：4xx 快失败 + 代理错误串守卫
指数退避（base 1.3、jitter、max 5）但对 400/401/403/404/422 立即上抛；LiteLLM/代理异常类型不映射时
按错误串识别（utils.py:18-181）。

### 7. 上下文适配梯：先缩输出 → 每工具保留预算 → truncate/drop_turns
_prep_llm_messages 先降请求输出 token（留 CHAT_HISTORY_BUFFER 边际）**再动历史**；每个 ToolMessage
可声明 `_max_retained_tokens`，超限 tool result 替换为 "result truncated to N tokens — re-use the
tool"（chat_agent.py:1597-1990）。**wudao 对照**：长工具结果预算/spill 有（全局）；per-tool 声明式
预算 + 输出先行是细化。

### 8. 严格工具错误恢复 + 纠偏 no-tool 兜底
坏 JSON 工具调用（strict_recovery=True）→ 以严格 any-tool JSON schema + **瞬态**恢复指令重问，然后
**还原原始 user 消息**——恢复 prompt 不污染历史；`handle_llm_no_tool` 在 LLM 忘用工具时返回纠偏
response（chat_agent.py:1674-1712）。

### 9. Redis 会话击杀开关 + 编排即工具
kill_session 写 `{session_id}:kill=1`，每个运行中任务轮询 _is_kill()——长跑的带外控制面；编排原语
本身是工具（Done/Pass/Forward/Send/Result/FinalResult）；@ 寻址已弃用（代码型 prompt 里误报）
（task.py:207-555、orchestration.py、task.py:124-139）。

## harness-sdk (AWS Strands)

### 10. 重试 = 改类型化事件的 hook
ModelRetryStrategy(HookProvider) 挂 AfterModelCallEvent；可重试异常 → 睡退避（4s→…帽 240s，max 6）
并置 `event.retry = True`；事件环见任意 hook 置位即重调模型。TS 侧 RetryStrategy 与可插拔
BackoffStrategy（Constant/Linear/Exponential）分离（_retry.py:21-172、event_loop.py:451-639）。

### 11. 冻结 hook 事件（声明式可写字段）+ 反序 After 回调
BaseHookEvent `__setattr__` 对未白名单字段抛错（_can_write，如 retry）；teardown 事件
should_reverse_callbacks=True 使 After* 按注册反序跑（registry.py:49-92）。**wudao 对照**：
events=观察（不可变精神已有）vs hooks=拦截；显式可写白名单是可借鉴的严格化。

### 12. agentic 上下文管理 —— 压缩即模型可调用工具 + `<context-status>` 注入
`summarize_context`/`truncate_context`/`pin_context` 是真 @tool（模型自己调）；**pin_context
(select="last_turn"|N|[indices], filter=user|assistant|tools, action=pin|unpin)** 保护消息不被逐出，
pin 存 metadata.custom.pinned，**被 pin 消息的 tool-pair 伙伴按 toolUseId 自动连带保护**；中间件向
最后一条消息追加实时 `<context-status>` used/remaining 块并 bump dynamic_trailing_blocks 保
prompt-cache 断点在易变块之前；消息带持久 UUID tracking_id 使 pin 跨压缩存活
（agentic_context.py:81-337、pin_message.py:21-57、types/content.py:255-274）。
**wudao 对照**：ctx_inspect（M52）= 只读状态；**模型可调 pin/压缩 + 跨压缩存活无** —— 候选。

### 13. provider 驱动的流中脱敏 + 会话脱敏 hook
Bedrock guardrails 流出 redact 指令时，agent 就地改写自己最后的 user 消息（toolResult 内容换成脱敏
文本、块保留）并调 session_manager.redact_latest_message 使**持久层同步脱敏**
（agent.py:1491-1816、session_manager.py:31-102）。

### 14. 中断状态机：版本计数 + 防站立批准持久化
_InterruptState 逐中断响应、has_pending_tool_execution（悬空 tool_use）、tool-cycle 级与 invocation
级中断不同生命周期；_version 每次 mutation 自增（廉价脏检测）；**to_dict 刻意丢未答的 invocation
级响应**——恢复的会话不能继承陈旧批准；工具是 async generator 可流中 raise/return 中断且不 unwind
事件流；子代理中断经 agent-as-tool 传播（interrupt.py:44-191、_executor.py:228-269）。

### 15. max_tokens 停机原因的消息修复
截断时，部分 assistant 消息里**每个 toolUse 块（无论是否有效）替换为解释截断的文本块**，非工具内容
保留——损坏消息安全入史，绝不执行半吐的 tool calls
（_recover_message_on_max_tokens_reached.py:14-60）。**wudao 对照**：M70 §1 finish reason 上消息
+ loop 的截断 tool-call 守卫（key on "length"）——行为细节需核对（修复 vs 报错）。

### 16. 工具注册表：文件系统发现 + 热重载 + 每消息会话文件
@tool 从 docstring+类型注解推导 spec，特殊参数（ToolContext/agent）注入且**不出现在 schema**；
ToolWatcher 共享一个 watchdog 跨注册表 live-reload 编辑过的 .py 工具；会话 = 每消息一个 JSON 文件
+ 读写双向 symlink 拒绝（防会话篡改）（registry.py、watcher.py、file_session_manager.py:100-143）。

### 17. Graph/Swarm 多 agent（护栏式 builder）
GraphBuilder.build() 校验入口/连通性；max_node_executions、图/节点超时、reset_on_revisit（重入重置
节点执行器状态）；Swarm SharedContext 命名空间 JSON-only 写；ConcurrentToolExecutor create_task 扇出
并行 toolUse（graph.py:195-502、swarm.py:75-266）。

### 18. LLM 分类的 HITL 门 + Cedar 授权
HumanInTheLoopClassifier 逐 BeforeToolCallEvent 判定是否需人批（默认 LLM 分类器返回结构化
_RiskDecision）；叠在（非替代）Cedar 策略执行之上（classifier.py:46-107）。
**wudao 对照**：M45 sidecar 分类器层已同思想（auto 模式分类 + 熔断升级 ask）。

## better-harness

### 19. 五评估维（Agent Work Loop）—— 精确枚举
评审单元 = 一个 **Task Episode**（一个目标、一个验收边界、可跨会话）。五维各恰好 3 个稳定检查点
（共 15）：任务理解（goal-understanding/relevant-context/scope-boundary）；受控执行
（instruction-led-start/supported-operation/permission-boundary）；变更验证
（relevant-check/failure-repair/**validate-again**）；可靠交付（acceptance-evidence/high-risk-
approval/rollback-recovery）；学习捕获（lifecycle-repeat-detection/loop-engineering/
later-validation，独立于前四维计分）。被评的环：理解上下文→有界变更→选对验证→解读失败→修复→
重跑验证→陈述残余风险（models/agent-work-loop.md:78-134、docs/concepts.md:22-56）。

### 20. 证据态梯封顶分数
七态 Present/Wired/Exercised/Outcome-supported/Missing/Unobserved/N-A；封顶表：Missing|Unobserved|
N-A→59、Present→74、Wired→84、Exercised→94、Outcome-supported→100；"配置了的能力不算使用过"
是核心诚实规则；发现必须= 检视过的缺口 + 有界影响 + 属主对齐修复 + 验证路径
（agent-work-loop.md:91-134）。

### 21. harness DSL（Langium 文法 v0.3）
声明式装配 harness/workflow/agent（outcomes + use skill X | require tool Y | connect mcp Z）、
workflow 三形态（session/program/state-machine with `on agent.outcome -> to` / `stop when`）、
runtime/deployment；动词是满足契约：skill 必须**交付**、工具**按确切契约 id 暴露**、MCP **连接**；
编译到 canonical IR + revisions，对 adapter 注册表解析带 source locks
（harness.langium:1-138、compile.ts、resolver/）。

### 22. 检查点完备性契约（公平 A/B 泳道）
git 检查点钉 commit+tree 但**不钉** untracked/未暂存改动/依赖；物化记录 clean-tree / dirty-state-patch
（patch sha256 + 变更路径，全泳道同贴）/ unverified；reproducesObservedStart() 门控"新泳道可否声称
与观测轨迹同起点"——unverified 回执不能把历史静默晋升为匹配基线（checkpoint.ts:10-43、axis.ts:91-160）。

### 23. 对照归因纪律
处理轴：harness | runtime-profile | model；**恰好 2 泳道且恰一轴动才算 attributable**，否则
descriptive（no-axis-moved=测运行间噪声/multi-axis/lane-count/observed-lane-not-matched）；
观测（历史）泳道必须出示 8 项身份事实否则排除——缺失全报而非首错即停；prompt-hash 不匹配点名
（"历史会话在自己的先前上下文里答了自己的 prompt"）（axis.ts:25-160、contract.ts:99-154）。

### 24. 具体试验跑器：沙箱回执 + 有界权限 + 补丁捕获
每试验每泳道 fixture 沙箱里全新 git repo；untracked 用 `git add --intent-to-add` + `git diff
--binary` 捕获使脏态可复现；逐变体写 sandbox-receipt.json + materialization-receipt.json；运行中
工具权限走有界回调；**判定文件读取时重校验**（聚合与配对重算并断言持久值）（runner.ts:273-520、
verdict.ts:71-107）。

### 25. 机器评分器契约
gradeReadmePackage 按声明契约查：必需标题、链接有效性（本地锚点/可选禁远程链）、必需代码 token/
any-of 组、声明的公共 API vs **实际加载的模块导出**（受限 export 探针）、quick-start 代码块安全
校验后作为 .mjs 在沙箱执行——评分器是逐实验 JSON 契约而非模型裁判（grader.ts:9-160）。

### 26. 跨 9 个 agent host 的会话证据归一
Qoder/Codex/Claude/Cursor/Qwen/Copilot/Pi/Kimi Code/WorkBoy 会话日志归一为共享语义 facet；隐私规则：
**绝不**把 prompt/命令/私有路径/稳定会话 id/秘密拷进读取器输出（session-analysis/analyzer.mjs）。

## 方法论备忘
- use/handle 正交：LLM 可见的工具集 ≠ 可派发的工具集——编排原语防伪造的结构解。
- 文本前缀寻址（@name）在代码型 prompt 里误报，应做成显式工具——langroid 的弃用教训直接可迁移。
- 冻结事件 + 白名单可写字段：事件总线严格化的具体形态。
- 错误分类是硬边界：厂商限流/溢出错误必须在 provider 边缘翻译为类型化异常（AGENTS.md 纪律）。
- 评估诚实性三件套：证据态封顶 / 检查点完备性门 / 恰一轴对照——evals 包方法论的骨架。
- "同窗口验证证明修复态，不证明后期有效性"——later-validation 独立计分的原因。
