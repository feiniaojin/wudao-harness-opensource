# MiniMax Code vs wudao-harness — 机制级对照（v0.8.5 → 我们的弧）

> Date: 2026-12-11。只读分析。对方仓库 `minimax-code/`（MIT，基于 `third_party/pi-mono`），我方 worktree `packages/{core,engine,providers,server,cli,evals}`。
> 方法：每条他们的 headline 先落到 file:line；能找到我方对应面就对照，找不到明确写 LACK。营销数字（57% fewer tokens / 230 tasks）**未被代码支撑**，本文只谈机制，不谈该数字。

---

## 1. 架构总览对比

| 维度 | MiniMax Code | wudao-harness |
| --- | --- | --- |
| 包结构 | `agent-core`(25k LOC) `agent-tools`(51k) `harness`(82k) `local-runtime-v2`(338k) `tui`(127k) `agent-modules`(48k) `protocol/config/shared` | `core`(32k) `engine`(95k) `providers`(28k) `server/cli/evals` |
| Loop 在哪 | `third_party/pi-mono/packages/agent/src/agent-loop.ts`（1111 行，vendor 进来的 pi）；`agent-core/pi-turn-runner/*`（17k LOC）在其上做单 Turn 编排 | `packages/core/src/loop/loop.ts`（4152 行，从零手写 async generator + 可变 State） |
| 服务在哪 | 大多在 `local-runtime-v2/src/service/*`（bunny/assignment/space/cron/plugin/miniapp…）——**产品面与运行时同包** | 服务在 `engine/src/services/*`；`core` 只依赖 `ModelClient` 端口（CLAUDE.md §3.1 Core≠Provider） |
| 持久化 | `canonical-history-provider.ts` 的 `append`(messageDelta) / `replace`(replaceMessages，写前归档 pre-image) | `core/session/store.ts` append-only JSONL（UUID + parentUuid），压缩落 `compact_boundary` 条目（`engine/src/services/session-entry.ts:181`） |
| 子 agent | `assignment` 服务（Bunny 派单）+ `agent_create` 工具，child 是**独立 Session + 独立模型档** | `engine/src/agents/task-tool.ts`，child = 克隆 ToolUseContext + sidechain JSONL |
| 构建基础 | 默认建在 pi-mono 上（`packages/agent-core/src/pi-turn-runner/pi-turn-runner.ts:36` import `createPtcToolExecutor`，`turn.ts` 直接 `new Agent(...)` 跑 pi 的 `runAgent`） | 从零；`loop.ts` 自己拥有 while(true)/transition/compaction 全部决策 |

**结构性差异（5 句）**：他们用 pi-mono 的 `agentLoop` 当内核，把「一个 Turn 如何跑」外提成 `pi-turn-runner`，再把所有产品能力（Bunny 协调器、派单、Space、Mini App、插件）堆进 `local-runtime-v2`——所以 `local-runtime-v2` 有 33.8 万行，是 `agent-core` 的 13 倍，运行时内核反而小。我们把 loop、compaction、tool 接口、权限都收在 `core`（4k 行的 loop 单体），`engine` 只做 CLI 侧编排与 services。他们赢在「上下文压缩与 PTC 的工程细节密度」（`harness/src/compaction` 有 958 行的 `compact-context.ts` + 559 行 `history-reduction.ts`，比我们 `compaction.ts` 528 行 + `compaction-tiers.ts` 343 行更深）；我们赢在「边界清晰、cache 纪律写成不变量、loop 自持」。两边的压缩哲学不同：他们**允许 replace 历史并归档 pre-image**，我们**坚持 append-only + 只改模型可见投影**（CLAUDE.md §3.1「模型可见≠运行时已知」）——这是后面所有「能不能引入」的总闸。

---

## 2. 逐特性机制剖析

### 2.1 PTC / `run_code`（Token Efficiency 主张 a）

**他们的机制**：
- 工具契约：`agent-core/src/tools/ptc.ts:195` `PTC_DEFAULT_WALL_CLOCK_MS = 120_000`，`:197` `PTC_MAX_WALL_CLOCK_MS = 3_600_000`；一次 assistant batch 共享一个 deadline（`ptc-tool-executor.ts:82-118` 的 `BatchClock`，raise-never-restart，admission pause 不计时 `:788-806`）。
- 预算：`harness/src/agent-host/execution/ptc/contracts.ts:79-116` `PTC_LIMITS`——`maxToolCalls: 100`、`maxConcurrentToolCalls: 16`、`maxHeapBytes: 64 MiB`、`maxComputeMs: 1000`、`maxBridgeMessageBytes: 16 MiB`、`maxOuterResultBytes: 64 KiB`。**超限只失败那一次子调用**（`PTC_TOOL_CALL_LIMIT_EXCEEDED`），程序继续。
- 关键设计——**child 调用不吃模型可见截断**：`agent-tools/src/shared/ptc-child-call.ts:1-13` + `desktop/output-limit.ts:31` `PTC_CHILD_FULL_OUTPUT_MAX_BYTES = 8 MiB`。注释直说：直接调用时 read/grep 被切到 24/16 KiB，同一工具在 run_code 内返回全文给程序，**只有 `run_code` 返回值（≤64 KiB）进模型上下文**。这是「消除二次上下文重读」的真实机制：模型不再为翻页付出 N 轮往返。
- 沙箱：QuickJS WASM worker（`local-runtime-v2/package.json:116` `quickjs-emscripten`）。
- 默认：桌面/exec 面 `ptcSurfaceDefault: true`（`tui/src/runtime/lifecycle.ts:191`、`config/src/effective-ptc.ts:32`）；文档 `docs/tui-capabilities.md:362` 写的是「新 Session 与下次压缩后生效，绝不改运行中的 Turn」。

**我们的对应面**：`core/src/tools/run-script.ts`（480 行）——**已经是 PTC**：模型写 JS/Python，file-RPC 把每个 `call(tool,args)` 路由回同一权限门（`:1-16`），**只有 stdout ≤ 50 KiB 进上下文**（`:53` `RUN_SCRIPT_MAX_STDOUT_BYTES`）。差距清单：
1. **我们的沙箱只覆盖 JS lane**（`node --permission`，`:298 isReadOnly:false`），Python lane 无沙箱（`:27`）。
2. **我们的 `call()` 返回的是模型可见的截断结果**（`content: string`，走同一 tool 管线）；他们没有这条——child 拿全文（8 MiB），所以「批量读大文件、程序内过滤」在我们这里会被 24 KiB 截断逼回翻页。
3. **没有 child 并发/预算模型**：我们 `call()` 串行、无 per-call 计数预算、无 `PTC_RESULT_TOO_LARGE` 类型化失败。
4. **它是「并存」而非「模式」**：`engine/src/services/tools.ts:854` 无条件注册 `runScriptTool`（`:976` 进 tool pool），与直接工具**并存**，模型未被迫走程序化路径。他们 `config/src/ptc-turn.ts:9-16` 明确要求「工具表与 prompt 一致」：PTC-on-Turn 把普通工具隐藏到 run_code 之后，模型只能走程序化路径。默认值上他们桌面面开（`tui/src/runtime/lifecycle.ts:191`）、我们无开关（`engine/src/services/misc-config.ts:222` 注释「工具本体零门控常挂」）。

**判定**：机制同构、工程深度差 1 档。最高价值的一条是「**child 全文 vs 模型可见截断的分层**」——见 §4 R2。

**Claim 支持度**：README `:45` 的「eliminating quadratic context re-reading」在代码里对应的是 (a) PTC child 不吃截断 + (c) 压缩 ladder，**没有**任何代码实现「检测并消除重复读同一文件」的机制（grep `elided/already read` 在 `agent-tools` 只在 browser 的 write-retry 警告里出现）。也就是说：他们靠 PTC 让模型**没有必要**重读，而非检测重读。我们的 `core/src/tools/read-file.ts:150` 有 `[elided] ... unchanged` 去重（sha256），这一点我们**反而更强**。

### 2.2 checkpoint 压缩共享前缀（主张 b）

**他们的机制**：
- `harness/src/compaction/execution/checkpoint-shared-prefix.ts:28-56`：`resolveCheckpointSharedPrefix` 只在 `checkpointRequestShape === 'shared_prefix'` 时返回 `{sessionId, systemPrompt, tools, projectRequestMessages}`；`:62-72` `buildSharedPrefixCheckpointContext` 把「主请求的 system+tools+projected messages」+ **一条 control message** 发出。
- 效果：摘要求复用主请求已写入的 provider prompt cache（`:10-13` 注释）。`checkpoint-provider.ts:158-171` `generateCheckpoint`：先发 shared-prefix，若 tool_call 或 input_overflow → **同一候选重发 isolated 形态**（`:199-206`、`shared-prefix.ts:78-84`）。
- session 亲和：`checkpoint-provider.ts:374-377` 只在 shared-prefix 请求上带 `sessionId`，providers 用它做 cache key 与 session affinity（pi-mono `third_party/pi-mono/packages/ai/src/providers/openai-responses.ts:243` `prompt_cache_key`）。
- 默认开：`host-compaction-model-wiring.ts:38-41`，仅 `requestShape === 'isolated'` 或远端 kill switch `checkpointSharedPrefix === false` 时关。

**我们的对应面**：`core/src/compaction/compaction-summarizer.ts:137-200` `summarizeSpan` —— **已经是 warm replay**：同一 systemPrompt + tools + span 消息 + 一条尾部指令；`:45-48` `SUMMARY_SPAN_CAP_CHARS = 24000` 在**尾部**截（保前缀）。这是同一个思想（M24）。**差距**：
1. 我们 replay 的是「span 的头部切片」（`compactableSpan` 的 span，`compaction-tier2-static.ts:61-101`），**不是**主请求的最近投影——如果 span 之后还有 `rest`（保留尾巴），摘要前缀与「上一次真实请求」的前缀可能不同。他们显式复用**主请求自己的 projection**（`request-projection.ts` 的 `mainRequest`），前缀字节更可能命中。
2. 我们**没有 `sessionId` 传递到 provider 的 cache key**：`core/src/ports/model-client.ts:74-109` `ModelInput` 无 session 字段；providers grep `prompt_cache_key|cache_control` 为 0。对国产模型这无所谓（DeepSeek/GLM 自动前缀缓存），但对 Anthropic/OpenAI 面就少一个亲和钩子。
3. 我们没有「shared-prefix 失败 → isolated 重发同一候选」的**显式降级路径**——`summarizeSpan` 失败直接抛，由 `loop.ts:1407-1426` 落 `staticTier2Compact`（零 LLM），粒度更粗。

**判定**：思想同源，他们的 shared-prefix 是「**复用主请求 projection**」的更强版本。我们若要做，见 §4 R3（成本低、不触 loop，只触 engine 的 summarizer 调用点）。

### 2.3 历史压缩 ladder（主张 c）——他们最强的一块

**他们的机制**（`harness/src/compaction/algorithm/`）：
- **候选阶梯**（`compact-context.ts:389-404`）：`h0`(原历史) → `hall`(全部 tool result 清空，`history-reduction.ts:44-92`) → 溢出时进入 `recoverAfterHall`（`:529-620`）：`hvideo`(去媒体，`:169-200`) → `hmid`(中段删除，`:211-246`) → `hmin`(只留最新真实用户问题，`:203-208`)。媒体被拒另有 `recoverAfterMediaRejection`（`:415-470`）。
- **中段删除的算法**（`:211-246`）：按**闭包**（assistant tool_call + 其 results 为一个不可分单元，`buildHistoryClosures` `:429`）删除；保护闭包 = 含 user 消息的 + 闭包 0；删除顺序是 **middle-out**（`:469`）；**关键优化**——因为 `fits()` 对每个候选估全量，逐条删在几千闭包上会把 event loop 卡几分钟，所以改成「测一次受保护骨架 + **二分查找**最短可容纳删除前缀」（`:226-244`）。
- **保护骨架**（`:267-278`）：中间删除的不可约剩余。
- **tool round 收口**（`:300-380` `settleToolRoundHistory`）：只保留能配对的 call/result，丢弃孤儿。
- **触发线**：`agent-modules/context-manager/src/provider-budget.ts:5` `AUTOMATIC_TRIGGER_PERCENT = 95`，`:37-44` `PROVIDER_INPUT_RATIO = 0.95`，`:49-57` trigger = min(inputlimit, (window−outputReserve)×95%)。
- **footprint 真值**：`algorithm/context-footprint.ts:9-13` 区分 `provider_anchor` vs `local_estimate`；`execution/local-context-footprint.ts:33` 明确 `measurePair` 永远是 `local_estimate`（before/after 成对报告）。

**我们的对应面**：`core/src/compaction/` 的 cheapest-first ladder（CLAUDE.md §3.3）**更便宜、更早**：
- tier-0 `clearTier`（`compaction-tiers.ts:66-107`）：>30k 字符的旧 tool result → 冻结 marker（`:41`，`markers.ts:137` `CLEAR_TIER_MIN_CHARS = 30_000`）；预算达标即停。
- tier-1 `microcompact`（`:114-160`）：>1k 字符 → stub；带头部冻结 `headKeep`（`:119-124`）。
- tier-2 LLM 摘要（`compaction.ts` `tier2Compact` `:137`）+ `staticTier2Compact` 兜底（`compaction-tier2-static.ts:268`）+ `dualTier2Compact`（超大一 Turn）；`planCompaction`（`compaction-plan.ts:69`）做 headKeep + 「撑未来 6 轮」深度（`HORIZON_TURNS = 6` `:28`）。
- 应急 `emergencyDrop`（`compaction-tiers.ts:258`）只在 reactive 梯子的终点。
- 触发：0.8×window（`loop.ts:1040-1066`，`effectiveThreshold` `:1131`）+ 预留感知。
- **我们没有的**：中间删除（hall/hvideo/hmid/hmin 这条「大历史切成能塞进摘要模型」的阶梯）。我们的 tier-2 摘要若 span 本身超窗，`summarySpan` 截到 24k 字符尾部——**会丢中段而不保证留下一个可摘要的、配对完整的候选**；他们在摘要请求本身也过窗时有 5 级降级，最终 hmin 保证「至少能摘」。
- **我们更强的地方**：(i) 前缀缓存纪律写成不变量（headKeep + 尾部截断 + 确定性 marker，`compaction-plan.ts:1-24` 的「保前段」论证）；(ii) 字节稳定估算（CJK 加权 `compaction-estimation.ts:15`）；(iii) `degradePendingReads`（`compaction-usage.ts:249`）在 413 前对未读大结果降级——他们是「摘要请求放不下才降级」，我们是「压缩前先降级」；(iv) cache-clock 经济学（`cache-clock.ts`）——他们无对应物。

**判定**：**互补**。他们的 `hmid` 二分中段删除 + `hmin` 保底，是「摘要请求本身放不下」这一角的成熟解；我们这条角目前靠 24k 尾部截断 + static fallback 硬扛，质量会掉。见 §4 R1。

### 2.4 skill catalog 预算（主张 d）与 skill-catalog-window（主张 f）

**他们的机制**：
- `agent-modules/context-manager/src/skill-catalog.ts:4-12`：**名字永远全列**；预算 `B = min(2% ctx, 5000 tok)` **只约束描述**（`:13`、`resolveSkillCatalogBudgetTokens` `:90-99`）；描述上限 1024 code point（`:15`、`:108-120`）。
- 排序：protected 优先（`:17`），其余按 **decayed usage score**（半衰期 30 天 `:24`、`:279-285`）、新 skill 保护 7 天（`:25`、`:287`）；`:160-186` 贪心填充 + 「BPE 不可加 → 回退最后加的直到整体达标」。
- 一致性：`skill-catalog-window`（`agent-tools/src/skill-catalog-window/plan.ts:114-186`）：窗口 = Session 开始或一次压缩；窗口内 catalog **冻结字节**，后续变化走 `<skill-availability-update>` 用户消息（`notice.ts`），状态机 `state.ts:36-95`（`FrozenSkillCatalog` + `told/everTold/newestNotice`），hooks 在 `hooks.ts:19-62`。
- 同款窗口也用于 MCP 工具披露（`agent-tools/src/mcp-disclosure/window.ts:15-40`），并明确「inline 工具定义变了 → 结束窗口（一次 cache miss），deferred 变了 → 只更新 catalog 行 + notice」。

**我们的对应面**：
- `engine/src/services/skills.ts:716-731` `skillsPromptSection`：**全量名字 + 全量描述**，无预算、无 usage 排序、无 1024 cap、无 2%/5000 预算。工具一多（skills + plugins + office），`<available_skills>` 会无界膨胀。
- 增量通知 **已有**：`skills.ts:694-713` `skillsDeltaNote`（`<skills_changed>` 增量 note）——思想与他们的 availability-update 一致，但粒度是「整条 note 重建」，不是「窗口冻结 + 只发偏差」。
- 名字优先预算 **已有在另一处**：`core/src/context/defer-catalog.ts` 的 `renderDeferredCatalog`（4 KiB 预算、names-first、超预算整行省略 + omission notice）——这是**延迟工具**目录，不是 skills。
- `skillsDeltaNote` 已接线（`engine/src/driver/session.ts:1183`、`cli/src/repl.ts:965`）。

**判定**：他们那一套（名字永久 + 描述预算 + decayed 排序 + 冻结窗口 + 偏差 update）比我们成熟 1 档；我们有两块零件（`skillsDeltaNote`、`defer-catalog` 的 names-first），缺「把两者接到 skills catalog 上」。见 §4 R4。

### 2.5 Attention Efficiency：Bunny 协调器 / Spaces / Assignments / side conversations（主张 2）

**他们的机制**：
- **非对称模型协调**：`local-runtime-v2/src/application/session/bunny-model-defaults.ts:36-39` —— 主对话 `effort = lowest`，派出去的任务 `effort = highest`；`:365-394` preset 里 coordinator/task 两个模型。即「协调者用便宜档维持全局理解，任务用贵档干活」。
- **Bunny = 协调 agent**（不是 task 执行者）：`assets/bunny/template/system-prompt.md`（`prompt-snapshots/bunny-main-conversation.md` 是其字节快照）——负责理解目标、派单、跟踪、验证、形成判断；「delegate time-consuming execution to tasks while you maintain an understanding of the whole effort」。
- **Assignments** = 任务系统：`service/assignment/contracts.ts:36-60` 状态机 `queued/running/waiting_approval/waiting_answer/failed/review_failed`；`ASSIGNMENT_STATES` 区分「占并发槽」与「等用户」；`assignment_create/send/summary/claim_verdict` 是协调者工具（`desktop/local-assignment-tools.ts`）。
- **round budget**：`service/bunny/round-budget.ts:72-74`（3 轮提醒、6 轮阻断），`:98` 明确「`run_code` 的依赖子步计入 round」，使模型感知的「轮」与预算一致。
- **side conversation**：`application/session/conversation-fork-service.ts:26-40`，镜像 codex 的 side-conversation；主对话边界后独立答问。
- Spaces（`/space`）/ Library：`agent-tools/src/space/*`、`service/session-system/files/library/space-context.ts`——用户可见的「事项库」。

**我们的对应面**：`engine/src/services/btw.ts`（`/btw` 侧问 fork：**共享主会话前缀字节**，工具表同表冻结、execute 返回冻结错误以保前缀缓存——`btw.ts:1-25`、`side-question.ts:1-20`）+ `engine/src/agents/task-tool.ts`（roster roles：general-purpose/coder/fork/manager/adversarial-reviewer/consultant；`model` override；fork 共享对话 warm-cache `task-tool.ts:122`）+ `engine/src/services/mission.ts`（任务战役 + 知识资产）。**我们没有的**：一个「协调者用低 effort 维持全局、任务用高 effort」的**默认档位策略**——我们有 per-role model，但没有「Bunny 式主对话最低档」的产品化默认；没有 assignment 状态机 + 用户可见任务卡；没有 Space/Library 的产品面。

**判定**：他们的 Attention 层是**产品能力**，不是 harness 内核；我们已经有所有零件（side lane、roster、mission），缺的是「协调者/执行者分层 + 任务状态机 + 用户面」。这是**产品决策**，不是 harness 机制差距。见 §4 R6（列为 later/skip 并说明）。

### 2.6 Leverage Efficiency：skills/plugins/Mini Apps（主张 3）

**他们的机制**：`agent-modules/skills`、`service/plugin-system`、`service/miniapp`（`miniapp/contracts.ts:1-95` 进程级 Mini App + host connector 会话）、`desktop/saved-ptc-scripts.ts`（**可复用的 run_code 脚本**——`save_run_code_script` 后，任务结束时以 `<saved-run-code-scripts>` 回报给父 agent，`:1-38`，cap 20 条/描述 120 字符）。这是真正的「技能沉淀」：脚本级复用 + 技能级复用 + 插件级复用 + Mini App 级复用。

**我们的对应面**：`engine/src/services/skills.ts`（skills）、`plugins.ts`/`plugin-loaders.ts`、`mission.ts` 的 **mission-bundles**（`mission-model.ts:22-42`：`.wudao/mission-bundles/<name>/skills/`）。**我们没有**：(i) run_script 脚本的**保存/复用/目录**（我们的 run_script 每次现写现跑，无 `save_script`）；(ii) Mini App 等价物（我们有 `web`/`browser`，但没有「进程级、可复用、可分享」的 app 形态）。第 (i) 条是低成本高杠杆，见 §4 R5。

---

## 3. 差异与优缺点（谁更好、为什么）

| 机制 | 谁更好 | 为什么 | 与我们不变量的关系 |
| --- | --- | --- | --- |
| PTC child 全文分层 | **他们** | 程序内拿全文（8 MiB）只在程序内，模型只见 ≤64 KiB 返回值；我们的 `call()` 直接吐模型可见截断，批量读会被 24 KiB 逼回翻页 | **兼容**：运行时不改持久历史，只是 tool result 的**投影**不同；但我们的 tool 结果就是持久历史（append-only），所以引入需要「程序内视图 ≠ 持久历史」的显式分离 |
| 压缩候选阶梯 (hall/hmid/hmin) | **他们** | 摘要请求也过窗时有 5 级降级且每级配对完整；我们只有 24k 尾部截断 + static fallback | **可兼容**：这是**请求投影**层的降级，不碰持久历史；但「中段删除」若落盘就破坏 append-only，必须限定为 request-only 投影（我们已有 `messagesProjection` 缝 `loop.ts:2311`） |
| 压缩触发 + footprint 真值 | **平手** | 他们 95%+provider_anchor/local_estimate 分离；我们 0.8×+CJK 估算+cache-clock 经济学。他们多一个「真值来源标注」，我们多一个「缓存时钟决策点」 | 兼容 |
| 共享前缀摘要 | **他们略强** | 复用主请求 projection + sessionId affinity + isolated 降级；我们 replay span 而非主投影 | 兼容（纯请求字节） |
| skill catalog 预算 | **他们** | names 永久 + 描述预算 + usage decay + 冻结窗口 + 偏差 update；我们全量膨胀、只有整条 delta note | 兼容（catalog 是前缀字节，冻结窗口正是缓存纪律） |
| read 去重 | **我们** | `read-file.ts:150` sha256 elided stub；他们无 | 兼容 |
| 历史持久化 | **我们（按我们的不变量）** | 我们 append-only + compact_boundary；他们 `replaceMessages` 覆盖 + 归档 pre-image | **冲突**：他们的「历史可替换」与 CLAUDE.md §3.1「永不改写持久化历史」直接冲突；可借鉴机制，不可借鉴持久化模型 |
| 协调者/任务分层 | **他们（产品面）** | 默认档位策略 + 任务状态机 + 用户可见任务卡；我们零件齐但未产品化 | 兼容（engine 层扩展） |
| run_script 脚本复用 | **他们** | 保存 + 目录 + 跨任务回报；我们无 | 兼容（新工具 + 目录） |

---

## 4. 引入建议（含现状基线与量化收益）

**测量口径**：manifest/kb→tok 按 3.5 bytes/token 保守换算（中英混合）；「基线」为本仓当前实测，不是对方文档。

### R1 压缩 ladder 的「摘要请求放不下」降级（request-only）

**我们现状（实测）**
- tier-2 摘要的 replay 输入硬截断 `SUMMARY_SPAN_CAP_CHARS = 24000` 字符，**从尾部丢**（`compaction-summarizer.ts:48,155-160`），只保证「不以 assistant tool_call 结尾」（配对半对齐）。
- span 超过 24k 时：**把中后段整段丢掉**，只摘头段。丢掉的恰恰是最近的进展（中段删除他们的顺序是 middle-out，我们是从尾砍）。
- 摘要调用失败才落 `staticTier2Compact`（零 LLM，确定性摘要）——失败兜底有，但「摘要请求本身太大」不是失败，是**静默降质**。
- 估算：24k 字符 ≈ 6.8k tok；一次 50 轮的会话可达 200k+ 字符，意味着**最多 ~88% 的中后段永远不进摘要**。

**引入后**
- 摘要前先做「候选阶梯」：hall（清空工具结果，保留 call/result 结构）→ hmid（中段删除，按闭包 + middle-out + **二分查找**最短可删前缀）→ hmin（只留最新真实用户问题）。每一级都用**同一套配对完整**的候选再发摘要。
- 摘要输入从「头 24k + 丢尾巴」变成「**压缩到能塞进 24k 的完整进展**」。

**量化收益（估算）**
- 200k 字符历史：现状摘要覆盖 24k/200k = **12%**；阶梯后 ≲24k 摘要输入仍覆盖 **全部闭包结构**（工具调用语义保留、进展保留），信息密度约 **4-8×**。
- 首轮摘要成功率：现状遇超大 span 不会「失败」但会「摘了个零头」；阶梯后摘要请求体 ≤ 24k 必定 fit，摘要质量与触发点解耦。
- 确定性可验证：构造 200 条消息的历史，断言（a）摘要请求 ≤ 24k、（b）配对完整（call 都有 result）、（c）**持久 JSONL 字节不变**（只有 request 投影变）。

**代价**
- 新文件 `compaction-candidates.ts` ~300 行 + `compactableSpan` 选候选处接线 ~30 行。
- 不触 loop 状态机、不触 provider 协议、不触持久化（候选只作用于 request 投影）。

**结论：做。收益最大、风险边界清（append-only 不受影响）。**

### R2 PTC child 结果的「程序内全文 / 模型可见截断」分层

**我们现状（实测）**
- `run_script` 的 `call(tool,args)` 返回**模型可见的截断结果**：`read_file` 50 KiB / 2000 行封顶（`read-file.ts:12,40`，超了给分页提示）。脚本内想「读大文件 → 过滤 → 只打印 1KB」时，脚本拿到的**本身就是被截的前 50 KiB**，过滤的前提已经丢了。
- `run_script` 的 stdout 进上下文封顶 50 KiB（`run-script.ts:53`）——这一层没问题。
- 后果：批量读大文件仍被逼回**多次 read_file 翻页**，每页都进模型上下文——这正是「二次重读」的真实来源（PTC 本是解药，但我们的 child 被截，药效只剩一半）。

**引入后**
- child 调用在**程序内**拿到全文（上限如 8 MiB），程序过滤后只返回小结果；进入模型上下文/持久历史的仍是 `run_script` 的 ≤50 KiB 返回。
- 持久化规则必须写明：**程序内全文不落盘**，落盘的是 run_script 的结果行（需要时给 spill 指针）。

**量化收益（估算）**
- 典型「审查 300KB 日志找 20 行」任务：现状 = 6 次翻页 × ~50 KiB ≈ **300 KiB ≈ 85k tok 进上下文**；引入后 = 程序读 300KB、只回 1-2 KiB ≈ **3.5k tok**。**上下文成本 ~25× 下降**，模型轮数从 ~6 降到 ~2。
- 对 200KB 源码「搜 10 处调用」同构：现状 ~4 页 ≈ 57k tok → 引入后 ≈ 2k tok。

**代价**
- 改 `run-script.ts` 的 call 返回协议（`{ok, full, isError}`）+ 结果投影层「程序视图/持久视图」分离，~2 文件 ~150 行。触 tool 执行边界，不触 loop。
- 需一条 Agent Note 记录「程序视图 ≠ 持久历史」边界（我们已有的纪律写法）。

**结论：做。这是 PTC 真正兑现价值的一块，且与我们 append-only 相容（分层的是结果投影）。**

### R4 skill catalog 名字恒列 + 描述预算

**我们现状（实测）**
- `skillsPromptSection`（`skills.ts:716-731`）**全量名字 + 全量描述 + when-to-use**，无预算、无上限、无排序。
- 实测膨胀：15 技能 ≈ 5.7 KiB（1.7k tok）；50 技能@1k 描述 ≈ 58 KiB（**17k tok**）；100 技能@1k ≈ 116 KiB（**34k tok**）；200 技能@1k ≈ 232 KiB（**68k tok**）。
- 真实场景已可预见：superpowers 14 技能 ≈ 4 KB；装 10 个插件市场后 ≈ 140 技能 ≈ **15-20k tok 常驻系统提示**——每次请求都为它付费，而 99% 的描述与该轮无关。
- 已有零件：`skillsDeltaNote` 增量通知（已接线）；`defer-catalog.ts` 的 names-first 预算渲染器（4 KiB，用于**延迟工具**，未用于 skills）。

**引入后**
- 名字**永远全列**（存在性信息不被挤掉）；描述占预算 `min(2% ctx, 5000 tok)`；单描述上限 1024 字符；超出预算的描述降为**纯名字**并加一行 notice（教模型用 load 工具取全文）。
- 可选进阶（后置）：按 decayed usage 排序（常用技能保留描述）、7 天新技能保护、冻结窗口 + 偏差 update（而不是整条 note 重建）。

**量化收益（估算）**
- 140 技能场景：现状 ~15-20k tok → 引入后**名字全列 ~2.8k tok + 描述预算 5k**，约 **3-5× 常驻字节下降**（≈ 12-15k tok/请求节省）；且名字完整性不丢（可检索、可 load）。
- 15 技能小库：几乎无变化（现状 1.7k tok 已在预算内）——**无退化**。

**代价**
- 改 `skillsPromptSection` 一处 ~120 行；复用 `defer-catalog` 的预算分配（须保持**确定性字节**：同输入同输出，否则前缀缓存失效）。
- 不触 loop。usage 台账（decay 排序）可后置。

**结论：做。最便宜，且插件化规模下是必治项。**

### R3 摘要共享前缀升级（复用主请求投影 + sessionId 亲和）

**我们现状（实测）**
- `summarizeSpan` 已是 warm replay：同 systemPrompt + tools + span + 尾部指令（`compaction.ts:195-206`）。但 replay 的是 **span**，不是**主请求的最近投影**——span 后的 `rest`（保留尾巴）不在摘要请求里，前缀字节与「上一次真实请求」不完全一致。
- providers 层 grep `prompt_cache_key`/`cache_control` = **0**：我们没有把 sessionId 传给 provider 做缓存亲和。
- 对国产模型（DeepSeek/GLM/悟道自动前缀缓存）：影响小。对 Anthropic/OpenAI 面：少一个亲和钩子。

**引入后**：摘要请求 = 主请求 projection + 一条 control message；失败降级为 isolated 重发（他们 `checkpoint-provider.ts:158-206` 的做法）。

**量化收益（估算）**
- Anthropic 面：摘要前缀若命中缓存，输入按 **0.1× 计费**——一次 24k tok 的摘要输入，命中则省 ~90% 的输入成本；假设每会话 3-5 次摘要，约 **数万 tok/会话**的节省。
- 国产模型面：自动前缀缓存已覆盖，收益趋近 0（主要收益是「摘要前缀与主请求一致」带来的**字节稳定性**，而非省钱）。

**代价**：~60 行（`summarizeSpan` 加 `projectRequestMessages` 参数 + 调用点传入）。无冲突。

**结论：做，但排 R1/R2/R4 之后（对国产模型收益小；若将来主推 Anthropic 面，优先级上升）。**

### R5 run_script 脚本保存与复用

**我们现状**：run_script 每次现写现跑，无 `save_script`、无脚本目录、无跨任务回报。
**引入后**：`save_run_script` + `.wudao/scripts/` 目录 + 任务结束以 `<saved-run-code-scripts>` 回报（cap 20 条/描述 120 字符）。
**量化收益（估算）**：单个反复出现的批处理任务（如「扫描所有 SKILL.md 的 frontmatter 是否合法」）从每次 ~1-2k tok 重写脚本 → ~0（直接复用），跨 10 次任务 ≈ 省 10-20k tok + 模型试错轮数。
**代价**：~3 文件 ~250 行 + 脚本目录信任门（防 symlink 逃逸，复用 workspace 边界 + 权限门）。
**结论：后置（等 R2 落地，脚本有全文结果才真正值钱）。**

### R6 协调者/任务分层的「默认档位」

**我们现状**：per-role model override 有（`task-tool.ts` roster），但没有「主对话用低 effort 维持全局、派任务用高 effort」的**默认策略**；assignment 状态机 + 用户任务卡 + Space/Library 产品面没有。
**引入后（仅档位部分）**：主会话默认 reasoning effort 取最低档、task 默认最高档；~30 行配置默认值。
**量化收益（估算）**：主对话每轮 reasoning 从 high→low，单轮推理 token 可能降 40-70%（视模型）；任务侧保持 high 不损质量。**难以确定性验证**（需真实模型评测），只能靠行为指纹/费用台账观测。
**代价（档位）**：小；**代价（完整 assignment 状态机 + 产品面）**：2.8k+ LOC，触 engine+server+web。
**结论：档位默认可做（小），状态机/产品面 skip 到产品优先级确定。**

---


## 5. 明确不建议引入的

1. **`replaceMessages` 持久化模型（压缩覆盖历史 + 归档 pre-image）**——`canonical-history-provider.ts:350-356`。与 CLAUDE.md §3.1「模型可见≠运行时已知」「append-only JSONL」直接冲突；我们的 `compact_boundary` + `retainedTail` 已经用「加摘要不删原文」达到同等效果，且保留可审计性。**skip**。
2. **把 `local-runtime-v2` 式「产品服务与运行时同包」**——33.8 万行的 `local-runtime-v2` 是他们 13 倍于 `agent-core` 的根源；我们 `core` 0 依赖 provider、`engine` 只做 CLI 编排的边界是对的。**skip**。
3. **Bunny 协调器 prompt 本身**（`assets/bunny/template/system-prompt.md`）——它是产品人格（`<red_lines>`/`<ask_user>`/`send_to_user` 语义），不是 harness 机制；照搬会引入一套与我们 `ask-user`/`todo`/`critic` 冲突的交互契约。**skip**（可参考 red-line 的「外部/不可逆动作先取同意」写法）。
4. **QuickJS WASM 沙箱替换我们的 `node --permission`**——我们的 JS lane 已有权限模型；换 QuickJS 只是把「Python lane 无沙箱」的问题换成「QuickJS 不跑 Node API」的新问题。**skip**（R2 不依赖沙箱更换）。
5. **95% 触发线**——我们 0.8× 是**故意更早**（CLAUDE.md §3.2 的 cache 经济学：更早压 = 更少冷轮）；他们 95% 是「尽量不压」，前提是 prompt cache 便宜。对国产模型前缀缓存 + 我们的 cache-clock 经济学，0.8× 更合理。**skip**。
6. **「57% fewer tokens」作为目标**——README `:45` 的 230-task 基准没有在本仓库内可复现的 harness（`docs/performance-ci.md` 是另一个 perf benchmark）。**不作为引入依据**。

---

## 附：核对面（本窗口实际 read/grep 过）

- 他们：`agent-core/src/tools/ptc.ts:195-221`、`pi-turn-runner/ptc-tool-executor.ts:82-118,786-830`、`harness/src/agent-host/execution/ptc/contracts.ts:79-116`、`compaction/execution/checkpoint-shared-prefix.ts:28-84`、`checkpoint-provider.ts:100-270,355-395`、`compaction/algorithm/{history-reduction.ts:44-278,300-380,429-476; compact-context.ts:285-720}`、`agent-modules/context-manager/src/{skill-catalog.ts:1-300; provider-budget.ts:5-60; settings.ts:18-37}`、`agent-tools/src/skill-catalog-window/{plan.ts,state.ts,hooks.ts,notice.ts,deviation.ts}`、`mcp-disclosure/window.ts:15-40`、`local-runtime-v2/src/{application/session/bunny-model-defaults.ts:30-40;service/bunny/round-budget.ts:60-98;service/assignment/contracts.ts:35-60}`、`third_party/pi-mono/packages/agent/src/agent-loop.ts:1-60`。
- 我们：`packages/core/src/{loop/loop.ts:1040-1470,2830-2850;compaction/compaction.ts:118-300;compaction-tiers.ts:66-300;compaction-plan.ts:28-130;compaction-summarizer.ts:45-200;compaction-usage.ts:187-300;cache-clock.ts;context/defer-catalog.ts;tools/run-script.ts:1-60,171-181,353-475;tools/read-file.ts:8-156;tools/tool.ts;ports/model-client.ts:74-109}`、`packages/engine/src/{services/skills.ts:694-731;agents/task-tool.ts:122-480;services/mission-model.ts:22-42;services/btw.ts;services/side-question.ts}`、`packages/providers/src/{anthropic.ts:218-228;model-fallback.ts:11-15}`、`packages/evals/src/{index.ts;suites/deterministic.ts}`。
- **老实说**：他们的 `local-runtime-v2` 33.8 万行只读了 `service/{bunny,assignment,miniapp,skill-*}` 的入口与契约；`service/plugin-system`、`service/computer-use`、`browser-use` 未深读——本文对 Leverage/Attention 的结论只覆盖已读面。
