# DeepSeek-Reasonix inventory（夜移波次 4）

> 来源：read-only agent 调研，父会话原样提取。Go 1.25 monorepo，MIT，"single binary coding agent"
> （CLI/TUI + Wails desktop + HTTP/SSE + ACP + bot 前端，全部走一个 transport-agnostic
> `control.Controller`）。`internal/` ~90 包、2200 Go 文件、~287k 非测试 LOC——生产级。
> `REASONIX.md` 开篇纪律："Cache-first: the system-prompt prefix (base prompt + tools + memory)
> must stay byte-stable across turns so DeepSeek's automatic prefix cache stays warm. Never
> mutate it mid-session — ride the turn tail instead"（REASONIX.md:23-25）。

## 特性

### 1. reasoning_content 回放契约 = 类型化 provider 策略
Per-provider 回放规则在 client 构造时解析为窄接口：`AssistantReasoningReplayPolicy`（逐消息）、
`EmptyReasoningFallbackPolicy`（wire 接受空 reasoning 的 tool turn）、`MissingReasoningFallbackPolicy`
（request-local 恢复模式）。DeepSeek：每个 tool_calls turn 必须带 reasoning_content KEY（空串可），
否则 API 400 —— 且统一发字段保住 thinking-on→off 混合会话的前缀缓存
（`internal/provider/openai/openai.go:707-734`、`reasoning_replay_policy.go:13-24` GLM 收窄/Kimi K3 放宽）。
**wudao 对照**：M47 per-provider `reasoningReplay`（never/toolCallTurns/always）已有；DeepSeek
"tool_calls turn 必带 reasoning_content KEY（空串可）" 的 wire 细节需核对 wudao 适配器。

### 2. 字节上限 + Missing-vs-Overflow 分类
`Options.ReasoningByteLimit`（默认 8MiB）限**存储**。超限 → reset builder 保留 rune 边界对齐的
前缀、标记 incomplete，**不取消 provider 流**（DeepSeek 照计费、须吐正文/tool calls）。
Incomplete → `ReasoningReplayOverflow`，严格劣于 `Missing`：overflow 永不许回退空字段（preserved-
thinking 协议要求原文完整），带 tool 的 overflow turn 连同 client-tool-rejected 一起丢弃
（agent.go:1912-1993、reasoning_replay.go:105-146）。
**wudao 对照**：ω-2a 2M-char 累加器 cap + in-band 截断标记 + capped 单次冻结重放已有；
overflow≠missing 的下游分类差异需核对。

### 3. missing-reasoning 事故断路器（跨进程 lease/probe）
thinking-mode tool turn 缺 reasoning = **兼容性事故**而非永久 provider 属性：先一次静默 byte-identical
冻结重放；复发 → 会话切到 provider 声明的 request-local fallback 模式（中途重开 reasoning 会使已提交
历史失效）。事故状态跨进程持久化：file-locked JSON，key = provider-config 指纹，24h 冷却，
probe 退避梯 10m→30m→2h→6h→24h，5min half-open lease，连续 3 轮健康即解除；锁竞争 200ms 后 fail-open
（missing_reasoning_watch.go:43-128、reasoning_warn_state.go:1-56）。
**wudao 对照**：单次冻结重放有（M48 §2）；跨进程事故状态 + fallback 模式切换无。

### 4. 回放安全的历史投影（copy-on-write）
历史含不可回放 turn 时构建 provider 视图：assistant 可见文本保留为普通消息，provider 绑定活动元数据
与其连续 client-tool 结果省略；**健康历史零拷贝保留 backing slice**（wire 字节与前缀缓存不变），
canonical session 永不改写（reasoning_replay.go:85-137）。

### 5. in-band `<think>` 切分器（content 内联 CoT）
流式状态机把 turn 起始的 `<think>…</think>` 从 **content 流**剥进 reasoning（MiniMax-M3 风格）。
仅当 `<think>` 在 turn 最开头才武装（正文提及标签绝不劫持）；跨 delta 边界 holdback 最长 marker 后缀
（`</thi`+`nk>` 拆开也能正确闭合）；flush 时未闭合块按 reasoning 处理
（`internal/provider/openai/think.go:18-98`）。
**wudao 对照**：无 —— Qwen3/MiniMax 走 chat-completions 时会把 CoT 内联进 content，这是目标模型真实场景。

### 6. reasoning 语言强制（保守 auto 推断）
`agent.reasoning_language`（auto|zh|en）以**瞬态 user-turn XML 块**注入（绝不动 system prompt，
换语言不搅缓存前缀）。auto 只从剥掉注入包装与 @file 引用载荷后的**原始 user prompt** 推断中文：
汉字 ≥4、或 ≥2 且带 CJK 标点/提示词才注入；英文/歧义不注入。zh 块刻意用祈使句（文档记录软性
"偏好…请使用" 措辞会在嵌英文日志的中文 prompt 上丢第一段 reasoning）。auto 模式在缓存稳定前缀放
一句稳定英文 LanguagePolicy；DeepSeek-V4-Pro 用首行 persona 钉英文思考 + auto→en
（reasoning_language.go:53-235、deepseek_v4_pro_persona.go:8-53）。
**wudao 对照**：无；但 wudao 有 MetaNote 投影通道（夜移 003 time-reminder 同款），可设计得更干净。

### 7. reasoning governor（自适应逐轮降档）— env 门控实验
探索期（无验证债、无本地执行、上轮 reasoning_tokens ≥ 阈值）→ 后续请求 EffortOverride="low"；
一旦 mutation 开债/本地执行/判别性观察落地即撤。每臂（含 baseline）盖 eligibility 戳保 A/B 可比
（governor.go:1-72）。实验级，暂不移植。

### 8. effort 词表归一（per-request override 纪律）
每个端点在构造时解析其**可接受的档位词表**（DeepSeek: high/max + V4 Flash/Pro 的 low；Kimi K3:
low/high/max；GLM/LongCat: 二元 thinking.type 不带 effort；MiniMax: adaptive|disabled）。per-request
EffortOverride **仅当在词表内才生效，否则静默沿用配置值**（绝不报错）；`depthOnly` 剥掉二元开关
（override 调深度、不调 thinking 开关）；别名（medium→high、xhigh→high）+ /effort UI 就近合法值映射
（effort.go:26-95、config/effort.go:35-259）。
**wudao 对照**：M58 §C 有 per-input effort 校验 + rider 有无的门（bigmodel 不带 rider）；
per-vendor 词表门 + 就近映射需核对。

### 9. 缓存稳定 = 流程级 + wire 级不变量
请求副本剥 `CreatedAt` 与尾部 `<execution-policy>` 块；`freezeProviderRequest` 深拷贝保重试
byte-identical；compaction 在 byte-stable 前缀后追加一条指令（复用普通请求 KV 缓存）；会话累计
cacheHit/Miss 跨 compaction 存活；**CI 门**：cache-sensitive 面 的 PR 必须带 `Cache-impact:`/`Cache-guard:`
元字段 + `System-prompt-review:` 人审；vendor cache-TTL 表（DeepSeek 24h 磁盘缓存 / DashScope、
Anthropic 5m，保守取小理由 "too small burns a live cache… ~4x miss cost"）
（sampling_request.go:11-229、scripts/check-cache-impact.sh、cache_policy.go:21-45）。

### 10. 循环安全：storm breaker / 进度梯 / 证据回执 / 延迟 sink
- storm breaker：fixation 签名键 = (tool, host-error/blocker)，**刻意不含 args**（"卡住的模型会给
  参数做化妆式改写"）；3 次相同签名或 3 连全阻塞 turn → 改写模型侧结果为 change-approach 指令；
  另有 3 次相同写成功拒止（storm_breaker.go:11-163）。
- 进度梯 2/4/6 零证据轮 → nudge/pivot/stop；stop 档撤 final-readiness 让模型报告 blocker；
  任何真实写/命令回执即撤销（progress_guard.go:15-195）。
- 证据回执：每轮分解 Exploration/Verification/Objective/Regression/Churn；mutation 在"判别性观察"
  （验证命令或任何执行了被改文件的命令）vouch 前算 churn；cat/grep 被改文件**不算**判别
  （evidence/outcome.go:139-207）；DebtAge/BlindMutations 喂 governor 与 EBM 策略。
- deferredStreamSink：健康 DeepSeek turn reasoning 先到 → 解锁实时工具卡；投机的部分工具卡缓冲到
  reasoning 证明 turn 可回放为止，废弃重试绝不闪双卡（run_loop.go:49-119）。

## 方法论备忘
- 协议事实在 client 构造时解析为类型化能力集；per-request 旋钮对着词表**校验**而非透传——端点不认的
  override 静默降级，绝不报错。
- 协议故障恢复梯：byte-identical 冻结重放（无合成 prompt、无前缀漂移）→ provider 声明的 request-local
  fallback → 有界结构投影；全程 ProtocolRecoveryAudit 事件。
- copy-on-write 投影：canonical 永不改；健康路径零拷贝，修复机器闲置时零成本。
- 事故即断路器：指纹键持久化 + 冷却 + 退避梯 + half-open lease + 健康连胜解除——把经典断路器用在
  wire 协议兼容性上。
- 缓存代价不对称写成设计原则并编码进缺省（TTL 过短烧活缓存 ~4x miss 代价；过长只是放弃修剪）。
- 瞬态一律走 user-turn 尾部 XML 块 + 注入器/剥离器共享同一 `TransientUserBlockTags` 规范标签表——
  幂等性 bug 从结构上防。
