# 41 — oh-my-pi (Omp) + kimi-code 深读（round 6 增量）

> 目标：`oh-my-pi`（41k★ Pi fork，Rust 内核 + TS agent 层）与 `kimi-code`（Moonshot 8.4k★，agent-core-v2 内核）。
> 方法同 round 1-5：file:line → wudao 现状（已 grep 确认）→ 如何改造后超越 → 成本 → 判定。
> 本文所有"我们已有"结论均经 grep 验证；标注 adopt-now 的进入常设采纳队列。

---

## A. oh-my-pi（Omp）

### A1. Rust 编辑引擎：五模式 + 流式参数预览（adopt-now 纪律 / later 机制）
`crates/edit/src/lib.rs:1-60`、`session.rs`(716L)、`modes/{replace,patch,apply_patch,hashline,sloppy}`。
- `ArgStream` 在工具调用参数**还在流式到达时**就增量解析（stream_json.rs），TUI 逐字节长出编辑预览，最终经 host 持有的 writer 原子落盘。
- 五个模式共用一套纯引擎（`FileSource` 读缓存 + `EditStore` 快照/剪贴板/no-op 守卫）；hashline = 内容哈希行锚（对上下文漂移免疫）；sloppy = 宽容语法。
- 关键纪律：**错误串与被替换的 TS 实现字节相同——"models are trained on them"**（lib.rs:23-24）。
- wudao 现状：`packages/core/src/tools/edit.ts:13-35` 已有 quote-normalized → whitespace-tolerant → dmp fuzzy 的阶梯（不缺模糊匹配）；缺 hashline 内容哈希锚、流式预览。
- 超越：① 立即采纳"编辑错误串字节稳定"纪律——错误文案进 evals 快照，改一个词都算 breaking；② hashline 模式以后作为 edit 的兜底 rung（哈希锚定行区间，fuzzy 全 miss 时启用）。
- 成本：纪律=0（写进 spec）；hashline≈2-3 天。判定：**纪律 adopt-now；hashline later**。

### A2. fuzzy 匹配的分级阈值 + 歧义报告（tune）
`crates/edit/src/fuzzy.rs:19-45`：DEFAULT 0.95 / SEQUENCE 0.92 / FALLBACK+CONTEXT 0.8，dominant-hit（≥0.97 且领先 0.08 可独占），occurrence previews 上限 5 条、行长 80。
- wudao 现状：edit.ts 有阶梯但阈值与"多命中时给出周边预览让模型自己消歧"的报告面未标定。
- 超越：把多命中从 error 变成 numbered occurrences + 5 行预览，让模型下一轮自己选。成本 0.5 天。判定：**later（随 A1 一起）**。

### A3. vfs：URL-scheme 虚拟文件系统（later）
`crates/vfs/src/lib.rs:1-40`：可注入异步 FS 门面，`scheme://authority/...` 路径端到端保真，provider 自持 File 句柄——虚拟文件**永不落到宿主磁盘**；ChangeCollector/Touch 上报。
- 用途：LSP/DAP 挂远程、档案包、ovnfs overlay（xfs 在 checkout 下先问 daemon，省 NFS 往返）。
- wudao 现状：工具直接打宿主 FS + workspace 边界。判定：**later（M11 按需扩展面，先在 Tool 接口预留 `fs` 注入位即可）**。

### A4. xfs：一个搜索栈服务所有工具（later）
`crates/xfs/src/lib.rs:1-45`：walk/glob/grep/watch 单栈同时供 agent 工具、ast-grep 发现、fuzzy find、内嵌 shell 的 rg/fd/find；平台原生变更通知。
- wudao 现状：glob/grep 各自 TS 实现。超越：统一 `SearchEngine` 端口（一个 ignore 链 + 一个 walker），工具与未来内嵌 shell 共用。判定：**later（性能弧）**。

### A5. append-only-context：StablePrefix 的 O(1) 快路径（adopt-now）
`packages/agent/src/append-only-context.ts:40-160`：冻结 system prompt + tool specs；每工具构造 wire-identity key（name/description/strict/customWireName/intent + **对象 id**（WeakMap 发号）代替重复 stringify）；prompt 段级 `!==`（字符串即字节比较）免整串拼接；失配才全量快照。注释点破关键陷阱：ReadTool 的 `parameters` 是活在设置上的 getter，工具引用稳定但 schema 可换——所以必须比对**解析后的参数对象**。
- wudao 现状：M24 已有 canonical serializer + 前缀断言，但前缀指纹每轮重算（无对象 id 快路径）。
- 超越：给前缀指纹加同一技巧——per-tool key + 段引用比对，热路径零 stringify。成本 0.5 天。判定：**adopt-now**。

### A6. provider 级 live steering（later，移植"转录保真"模式）
`packages/agent/src/live-steering.ts:1-89`：支持 OpenAI Responses `response.steer` 的 provider 可把用户输入**注入正在流式生成的响应**；`accepted` 在响应结束后回写转录（转录 == 模型所见）；非纯用户消息或 provider 拒绝则 `deferred`，保证用户消息不乱序。
- wudao 现状：steering 为轮界队列（`packages/cli/src/repl.ts:1288` 自注"no 'now'-priority preemption"）。
- 超越：在 ModelClient 端口加可选 `liveSteer?` 能力位（core≠provider 不破坏）；悟道/DeepSeek 无此 API 时自动回落轮界。真正要学的是**转录保真协议**：live 交付的内容必须在响应后显式入账。判定：**later（M10 steering 弧）**。

### A7. pruning 的暖前缀守卫（adopt-now）
`packages/agent/src/compaction/pruning.ts:62-88`：`cacheWarmSuffixTokens`——某工具结果之后的全消息后缀已超过阈值 ⇒ 它在**已发送的暖缓存前缀**里，改写它 = 强迫 provider 重写整个后缀（cacheWrite 溢价）；此类结果（含 superseded/useless）留给 shake/compaction 这类反正要重建缓存的操作去回收。`cacheLookbackPositions`（Anthropic 20 块）界定回看窗。`keepBoundaryId` 跳过已被摘要吞掉的历史段（改了也省不了 prompt）。
- wudao 现状：cache-clock（`compaction/cache-clock.ts`）在**触发侧**耦合时钟，B1 信任门管用量；但 snip/microcompact 选受害者时**没有每结果的暖后缀守卫**。
- 超越：victim 选择加 `suffixTokens(result) > cacheWarmSuffixTokens ⇒ 跳过`，并预留 lookback 位。成本 1 天。判定：**adopt-now**。

### A8. shake：相关性排序的四级手术式压缩（thinking 整块省略 adopt-now）
`packages/agent/src/compaction/shake.ts:1-75`：① 死重省略（useless/superseded）→ ② 结构压缩（锚 + 恢复指针，保骨架）→ ③ 低相关整段省略 + 预算吃紧时 `(toolCall, toolResult)` **成对塌缩**（无关轮的骨架不再挤占高相关轮预算）→ ④ 深修剪（长非尾部 prose、protect-tail 软边界），永远保最新用户消息与最后 assistant 回复。**thinking 只整块省略、绝不改写**（签名推理不可原地重写）；`thinkingSavings` 由看得见 wire 的调用方测量后才成为候选。
- wudao 现状：cheapest-first 管线齐全，但受害者按档位/新近度选，无相关性序，无成对塌缩；**压缩档中无 thinking 候选**（grep compaction-tiers 无 thinking/reasoning 命中）——我们是 reasoning-model first，这恰是最该有的档。
- 超越：① microcompact 档加"旧轮 thinking 整块剔除（桩 + 字节数）"——与"reasoning 只在 tool-call 轮回放"互补（那是回放策略，这是压缩策略）；② 成对塌缩作为 context-collapse 的前置 rung。成本 ①0.5 天 ②1-2 天。判定：**① adopt-now；② later**。

### A9. output-budget：把 max_tokens 装进窗口（adopt-now，最高性价比）
`packages/agent/src/output-budget.ts:1-80`：CC 型 API（DeepSeek/OpenAI/vLLM）拒绝 prompt+max_tokens>窗口的请求；默认每请求都要满额输出（DeepSeek V4 输出上限 ~384k/窗口 ~1M），于是 prompt 一过"窗口-输出上限"就 400，远早于压缩触发。解法：输出上限 = provider 报告用量锚（最近可信 assistant 轮）+ 锚后本地计数（×1.1 tokenizer 误差 + 每消息 16 tok chat-template 框架费 + 64 tok 无条件余量），floor 1024。
- wudao 现状：grep 无 outputBudget/maxOutputTokens 命中——**缺口**。
- 超越：providers 层按模型目录实现 `fitMaxOutputTokens(usageAnchor, tailEstimate)`；锚复用 B1 前缀指纹信任门（报告用量只在锚仍是前缀时可信）。成本 1 天。判定：**adopt-now**。

### A10. 其余（skip/later 一笔带过）
- `crates/predict`（ngram/SmolLM2-135M/NSSpellChecker 本地 ghost text，学习已提交 prompt）：TUI composer 特性，**skip**（M10 后再议）。
- `speculative-execution.ts`（流式中投机执行工具，canonicalJson 比对计划/最终参数 + SpeculativeAuthorization）：需要严格只读门 + 权限预授权，**later**。
- `message-cache.ts`（settle gate + symbol 键版本标签跨包失效 memo）：我们 estimation 层可借鉴的微优化，随 A5 顺带。

---

## B. kimi-code（agent-core-v2）

### B1. usage-anchored 每消息 token 校准（adopt-now）
`fullCompaction/fullCompactionService.ts:992-1080`（`buildHistoryTokenProfile`）：以 assistant 消息的**真实 usage** 为锚，把本地估算与实测的差额按 span 内估算权重**成比例摊回**每条消息；锚先做后向单调钳制（旧锚不低于新锚）。`usageAnchoredRequestTokens`(L284) = 最后一个 usage 总量 + 其后消息估算，取 max(纯估算, 锚定)。
- wudao 现状：`compaction/compaction-usage.ts` 的 B1 只有**触发侧**信任门（前缀指纹 + reportedTokens），无每消息校准剖面。
- 超越：校准剖面喂给 snip/microcompact 的受害者排序与压缩预算——国产模型 tokenizer 与我们的估算偏差正是最大噪声源。成本 1 天。判定：**adopt-now**。

### B2. 观察窗自适应 + 溢出收缩阶梯（adopt-now）
`fullCompactionService.ts:336-347`：413 时记 `observed = est×0.85` 进 per-modelAlias 表；有效窗口 = min(配置, 观察到)（L250-259）。压缩请求自身溢出时按 `[0.7, 0.5, 0.35]` 收缩待摘要历史（≤3 次，L78-79,1149-1162），`dropLeadingToolResults` 保证不产生孤儿 tool 消息（L1181）；`consecutiveOverflowCompactions` 超限抛错防死亡螺旋（L506-516）；每轮压缩次数槽位（L393-400）。
- wudao 现状：reactive 档（emergencyDrop/clearTier）有，但**模型真实窗口无自适应**（配置写死）、summarizer 请求自身 413 无收缩阶梯。悟道/DeepSeek 窗口文档化程度低，这是刚需。
- 超越：观察窗表挂在 session（跨 resume 存活）+ 收缩阶梯进 compaction-summarizer 重试环。成本 1 天。判定：**adopt-now**。

### B3. wire 日志 + 恢复指针（已有，取窗户清单细化）
`fullCompactionService.ts:931-951`：压缩时记录 journal 行区间（`lastContextClearLine` 起），摘要文本尾部附 journal 路径 + 历次窗户清单——模型可按指针重读被压缩的原始历史。
- wudao 现状：`compaction/compaction-tiers.ts:91,141` 已有"canonical recovery pointer"骑在桩/clear 上。判定：**已有；仅借鉴 windows 列表 + clear-line 起点**（later，半天）。

### B4. historySafeToCompact 并发守卫（核对后补）
`fullCompactionService.ts:1137-1147`：应用压缩前校验原历史前缀逐条同一（`===`），且新增尾巴只允许真实用户输入/injection——否则**丢弃压缩结果**（`discardForChangedHistory`），配合 loop 的 `replaceHistory(reason, onAccepted)` 事务面。
- wudao 现状：loop-safety 有历史守卫族；核对是否覆盖"压缩进行中用户插话 ⇒ 丢弃重做"这条。判定：**核对项（不新增队列）**。

### B5. head-tail-v1 保留策略 + 省略诚实标记（adopt-now）
`contextMemory/compactionRetention.ts:20-24,119-189,419-469`：用户消息保留 = 首条 + 头 2000 tok + 尾 18000 tok（MAX 20000/HEAD 2000）；插入**带类型 origin 的 elision 注入消息**，文案明确区分"被省略内容**在**摘要覆盖内"与"窗口挤掉、**不在**摘要覆盖内"（L435-446 vs L450-469 的 suffix 变体）——模型不会把没摘到的当成摘到了。后缀保留以原子单元分组（assistant+其 tool 调用不可拆，L383-405），最新的真实用户单元可超预算但就地头尾截断 + 截断声明（保 hook/skill parts，media→占位符，L471-511）。
- wudao 现状：read-file elision + text-truncate 有；**用户消息头尾保留策略与诚实标记无**。判定：**adopt-now**（重设计进 tier2-static：标记文案进 compaction-markers 常量）。

### B6. loop 服务面：错误处理器注册 + 静默 hold + 脱离式工具（later，取两件）
`agent/loop/loop.ts:133-143,255-276,349,367`：`registerLoopErrorHandler({match,handle})` 让模块（如压缩）把恢复策略插进 loop 错误路径（413→自动压缩→`context.retry()`，fullCompactionService L190-196）；`tryAcquireHold('quiescence')` 手动压缩须先拿到静默权；`detachTool` + `ToolCompletionFactory` 让工具任务**活过 turn 结束**再回填；`notify`（bypassMaxSteps、onConsume/onDrop）+ `remind()` 队列在下一次请求组装前消费。
- wudao 现状：`loop/detach.ts` 已有（借鉴弧 δ）；错误恢复是 loop 内生的 `classifyTurnRetryError`，无注册 API；remind 队列无。
- 判定：**later**——注册 API 是形态差异不是能力差异；`remind()`（提醒在请求边界免打扰注入）值得进 M10 steering 弧。

### B7. permissionMode 受管策略层（later）
`permissionMode/permissionModeService.ts:89-155`：组织受管策略可钉死模式或白名单；违规→回落 + 警告事件；session 级 coordinator 从主 agent 广播到成员 agent；`PermissionModeInjection` 周期性把当前模式注入 reminder。
- wudao 现状：5 层管线 + bypass 免疫硬步骤（更强的不变量面）；缺 org/managed 层与多 agent 模式广播。判定：**later（平台弧 M11）**。

### B8. actorService / blob / 其余（skip 为主）
- `actorService/agentActorService.ts`：vendored xstate2 actor + `AgentActorDurable{events,undoable,transition,read,commit}` 桥进事件溯源 dispatcher（VS Code 式 DI 全家桶）。**skip**——与我们"核心极小 + 从零 loop"冲突；只取一个想法：**undoable 参与者**（哪些事件可撤销由参与方声明，配合他们的 undo/ 模块）。
- `blob/`：`blobref:` 协议脱水体（hash 引用 + byteLruCache 再水化）。我们 `core/src/attachments/` 已覆盖等价面。**skip**。
- `fullCompactionService.ts:740` `promptCacheProbe:'compaction'` 首次探测标记：缓存归因小件，随 M24 断裂归因顺带。

---

## C. 汇总判定表

| # | 机制 | 源 | wudao 现状 | 判定 |
|---|---|---|---|---|
| A1 | 编辑错误串字节稳定纪律 | omp edit | 无显式纪律 | **adopt-now** |
| A5 | StablePrefix O(1) 快路径键 | omp append-only-context | 指纹每轮重算 | **adopt-now** |
| A7 | snip 档暖前缀守卫 | omp pruning | 触发侧有、受害者侧无 | **adopt-now** |
| A8① | 旧轮 thinking 整块省略档 | omp shake | 无 | **adopt-now** |
| A9 | max_tokens 装窗（output-budget） | omp | 无 | **adopt-now** |
| B1 | usage-anchored 每消息校准 | kimi | 仅触发侧信任门 | **adopt-now** |
| B2 | 观察窗自适应 + 收缩阶梯 | kimi | 无 | **adopt-now** |
| B5 | head-tail 保留 + 省略诚实标记 | kimi | 部分（read elision） | **adopt-now** |
| A1b | hashline 内容哈希锚编辑模式 | omp | fuzzy 阶梯已有 | later |
| A6 | provider live steer + 转录保真 | omp | 轮界 steering | later |
| A8② | (call,result) 成对塌缩 | omp shake | 无 | later |
| B6 | remind() 边界注入 / 错误处理器注册 | kimi | 部分 | later |
| B7 | 受管权限策略层 | kimi | 无 | later |
| A3/A4 | 虚拟 FS / 统一搜索栈 | omp | 无 | later |
| A5b | 投机执行 | omp | 无 | later |
| B8 | xstate actor 事件溯源 / blobref | kimi | JSONL/attachments 已覆盖 | **skip** |
| A5c | 本地 ghost text 预测 | omp predict | 无 | skip |

---

## D. adopt-now 进常设队列（8 项）

1. **output-budget**：`fitMaxOutputTokens(usageAnchor, tailEst)`，框架费 16/条 + 余量 64 + floor 1024；providers 层按模型目录。（A9，1 天）
2. **观察窗自适应**：413 → `0.85×est` 记入 per-model 会话表，有效窗 = min(配置, 观察)；配套压缩请求收缩阶梯 [0.7,0.5,0.35]×3 + 无孤儿 tool 结果 + 连续溢出守卫。（B2，1 天）
3. **usage-anchored 校准剖面**：assistant usage 为锚、差额按 span 权重摊回每消息；喂 snip/microcompact 受害者排序。（B1，1 天）
4. **thinking 整块省略档**：microcompact 增加"旧轮 reasoning 整块剔除→桩+字节数"，只在 tool-call 回放策略之外作为压缩候选；不改写、不截断。（A8①，0.5 天）
5. **snip/microcompact 暖前缀守卫**：`suffixTokens(result) > cacheWarmSuffixTokens ⇒ 不选为受害者`，留给重建缓存的档回收；预留 lookback 位。（A7，1 天）
6. **head-tail 用户消息保留 + 省略诚实标记**：首条+2000/18000 头尾；elision 注入文案区分"摘要覆盖内/外"；assistant+tool 原子单元分组。（B5，1-2 天）
7. **StablePrefix 快路径**：per-tool 对象 id wire-identity key + prompt 段引用比对，热路径零 stringify；parameters 是 getter 的陷阱写进注释与测试。（A5，0.5 天）
8. **编辑错误串字节稳定纪律**：edit/write 错误文案冻结进 evals 快照，变更视为模型契约破坏。（A1，0 天，写进 spec）

核对项（不入队列）：B4 压缩应用前的前缀同一性守卫是否已覆盖"压缩中插话⇒丢弃重做"。
