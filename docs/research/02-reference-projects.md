# 02 · 参考项目全景图（调研文档）

> 本文把 `wudao-harness-project/` 下约 33 个参考项目做了一次完整盘点：分类、逐个点评、横向对比、并给出"想学 X 就去看 Y"的查阅地图。
> 配套：`01-harness-design-space.md`（概念）、`03-design-dna-and-recommendations.md`（设计范式与建议）。
>
> **一句话结论：** 这些项目里，真正能当"从零造 harness"蓝本的只有少数几个——**`claude-code-sourcemap`（真·官方源码，权威）**、**`mini-pi`（最小干净内核）**、**`learn-claude-code`（增量教学）**、**`pi`（生产级分层）**、**`ai-agent-book`（中文理论）**。其余要么是产品复刻、要么是 SDK/框架、要么是非运行时。重复项可直接忽略。

---

## 2.0 分类总览

| 分类 | 项目 | 角色 |
| --- | --- | --- |
| **A. 权威生产级源码** | `claude-code-sourcemap`、`claude-code`(CCB) | 真·Claude Code 内核 / 社区复刻+扩展 |
| **B. 教学型最小内核** | `mini-pi`、`learn-claude-code` | 从零造 harness 的最佳入门蓝本 |
| **C. 生产级运行时 (TS)** | `pi`、`open-harness`、`deepseek-harness` | 可借鉴架构的成熟实现 |
| **C. 生产级运行时 (Py)** | `OpenHarness`、`HarnessX`、`hive`、`hermes-agent` | Python 侧的架构参考 |
| **C. 生产级运行时 (Go/Rust)** | `DeepSeek-Reasonix`、`CodeWhale` | 单二进制、强类型、推理优先 |
| **D. SDK / 框架** | `harness-sdk`(=AWS Strands)、`langroid` | 别人做好的 SDK，决定要不要用 |
| **E. 非运行时 / 方法论** | `better-harness`、`harness`(bare)、`learn-harness-engineering` | 评估方法 / 元工厂 / 仓库即harness |
| **F. 理论参考** | `ai-agent-book`、`harness-books`、`awesome-agent-harness`、`awesome-harness-engineering` | 书 + 精选清单（建概念） |
| **G. 重复项（忽略）** | `learn-harness-engineering2`、`harness-sdk2`、`hermes-desktop2`、`awesome-harness-engineering-main` | 与上文某项字节相同/仅差 1 commit |

---

## 2.1 A · 权威生产级源码

### 🏆 `claude-code-sourcemap` —— 真·官方 Claude Code v2.1.88 源码（还原）
- **是什么：** 从 npm 包 `@anthropic-ai/claude-code` 的 source map 还原出的官方 TS 源码（4756 文件）。**整个调研里最权威的参考**——所有其他 harness 都在模仿它。
- **栈：** TypeScript + React/Ink TUI；Commander CLI。
- **必看：**
  - `restored-src/src/query.ts`（1729 行）—— **agent loop**。`while(true)` 异步生成器，携带可变 `State` + 每轮一个类型化 `transition` reason（**非递归**）。5 种 continue 原因（next_turn / stop_hook_blocking / token_budget_continuation / max_output_tokens_recovery / reactive_compact_retry）。**循环退出信号 = "收到一个 tool_use 块"**。
  - `restored-src/src/Tool.ts` —— **Tool 接口** + `buildTool()` 工厂，fail-closed 默认值。带风险标注：`isReadOnly`/`isDestructive`/`isOpenWorld`/`isConcurrencySafe`、`requiresUserInteraction`（bypass 免疫）、`shouldDefer`（懒加载）、`checkPermissions`（工具级门）。
  - `utils/permissions/permissions.ts:1158` —— **5 层权限管线**，含 bypass 免疫的"硬"步骤。
  - `services/compact/` —— **压缩管线**（cheapest-first：budget→snip→microcompact→collapse→autocompact→reactive）。
  - `constants/systemPromptSections.ts` —— **prompt-cache 纪律**（memoized section vs 需写理由的 `DANGEROUS_uncachedSystemPromptSection`）。
  - `utils/forkedAgent.ts:307` —— **子 agent 隔离**（child `ToolUseContext`，不是新进程）。
- **核心范式（12 条，详见 03）：** 单 Tool 接口+fail-closed 工厂；异步生成器 loop+类型化 transition；分层权限+bypass 免疫；prompt-cache 一等公民；`feature()` 编译期裁剪；压缩即管线；流式工具执行；子 agent 用 child context；hooks 是 4 后端事件总线；append-only JSONL（UUID+parentUuid）；工具结果预算（超限落盘）；5 种续跑都走同一个 State。
- **给 wudao-harness：** 这是"正确答案"。loop、tool、权限、压缩怎么写，照着它的边界划。但**不要照抄它的体量**（4000+ 文件）——只取范式。

### `claude-code` (CCB V5) —— 社区复刻 + 企业扩展
- **是什么：** `claude-code-best/claude-code`，TypeScript + Bun。完整复刻官方 CC，并加了企业/社区扩展（Goal、Artifacts、Ultracode、Pipe IPC 群控、ACP、Remote Control、Langfuse、Channels）。
- **最大亮点 —— `packages/workflow-engine/`（确定性 JS 编排引擎，零核心依赖）：**
  - **Ports-and-adapters**：引擎是纯库，唯一耦合是一个 `Symbol`-keyed 的 `HostHandle`（`ports.ts`）。
  - **确定性沙箱**：把 `Date.now()`/`Math.random()` 垫成 throw，强制 LLM 写的编排脚本可复现 → **journal**（sha256 key）可按调用重放，resume 时命中缓存即跳过。
  - 6 个注入钩子：`agent`/`parallel`/`pipeline`/`phase`/`log`/`workflow`。带 budget、信号量（abort-aware 直接转让许可）、one-retry-then-degrade-to-dead。
- **Goal loop：** `useGoalContinuation` —— **事件驱动（挂在 turn 完成信号上），无 timer**；用户输入永远优先（`/goal pause` 不会被饿死）；3-strike blocked / 150-turn cap / 网络错误自动 pause。
- **Provider 抽象：** stream-adapter 模式（把第三方 SSE 流一次性归一化成内部事件，下游全程 provider 无关）。
- **两种多 agent 范式共存：** model-as-orchestrator（`coordinator/`，LLM 用 Agent 工具决定 fan-out）vs 确定性脚本（`workflow-engine`）。
- **坑（可借鉴）：** Bun 单大包会让 JSC 全量 parse → RSS 1GB；必须 code-split 到 35MB。
- **给 wudao-harness：** `workflow-engine` 的 ports/journal/确定性沙箱设计**值得整体借鉴**——它是"把多 agent 编排做成可复现工程"的范本。

---

## 2.2 B · 教学型最小内核（从零造 harness 的最佳入门）

### 🎓 `mini-pi` —— 受 Pi 启发的最小 harness（TS，零依赖）
- **是什么：** 刻意做小，用来验证 harness 核心抽象：State/Loop/Context/Tool/Session/Hook/Event。v0.1 = "最小可执行内核：Agent + Model + Tool + Loop"。
- **栈：** TypeScript / 纯 ESM / **零运行时依赖**（仅 vitest）。`pnpm`。
- **核心抽象（极干净）：**
  - **四层 context（强烈推荐）：** `Session（持久轨迹）→ AgentState（运行时可变）→ AgentContext（执行快照）→ ModelInput（发给模型）`。核心心法：**"运行时知道的 ≠ 模型看到的"**，投影只改模型所见、永不改写历史。
  - **Loop ≠ Harness**：`runAgentLoop` 是对 state 的纯函数；`Agent` 类是生命周期包装。
  - **Events 观察 / Hooks 拦截**：两条通道，事件监听器失败被隔离、绝不影响执行；hooks 在副作用边界阻断/改写。
  - **Provider 端口归 Core**：`ModelClient` 接口；OpenAI 兼容适配器在 HTTP 边界翻译。换确定性 model→真实 provider **零语义改动**。
  - **嵌套生命周期**：Session → Run → Turn → Call。
  - **append-only JSONL**（id/parentId，今天链表、明天树）。
  - demo：fix-bug（先跑测试失败→agent 修→再独立跑测试通过，验证"模型说做完了≠系统验证"）。
- **给 wudao-harness：** **如果你用 TS，这是最该模仿的起点**。抽象边界划得最清楚、代码最少最好读。直接拿它的目录结构当模板。

### 🎓 `learn-claude-code` —— 17 章增量教学（Python）
- **是什么：** `shareAI-lab/learn-claude-code`，"0 到 1 自己造 harness"课程，每章一个可运行的 Python 脚本、一个机制。
- **栈：** Python + `anthropic` SDK（唯一依赖）。
- **学习路径（机制→机制，正好是构建顺序）：**
  s01 Agent Loop（137 行，`messages[]`+`while True`+一个 bash 工具）→ s02 Tool Use → s03 Permission → s04 Hooks → s05 TodoWrite → s06 Subagent（上下文隔离）→ s07 Skill → s08 Context Compact → s09 Memory → s10 Task System → s11 Background → s12 Cron → s13 Agent Teams（worktree+mailbox）→ s14 MCP → s15 Integrated Harness（3061 行总成）→ s16 Workflow Runtime → s17 Goal Loop。
- **给 wudao-harness：** **如果你用 Python，这是最该模仿的起点**。每个机制一章、可单独 lift 进自己的 harness。s01 的 137 行循环 + s15 的总成，是"从零到集成"的最佳脚本化范本。

---

## 2.3 C · 生产级运行时（TS 家族）

### `pi` —— 多包生产级 harness（TS）
- **是什么：** `earendil-works/pi`，Pi 官方。coding-agent CLI + agent-core 运行时 + 多 provider LLM 层。
- **分层：** `telemetry → ai → agent-core → coding-agent`（+tui/protocol/session-backends/evals）。每层可独立发布。
- **范式：** `StreamFn` 是 agent-core 对 provider 的**唯一**耦合（核心不 import 任何 provider）；`AgentMessage → transformContext → convertToLlm → Message` 边界管线；`FileSystem`/`Shell`/`ExecutionEnv` 能力接口（**永不 throw、返回 Result**——这是沙箱化的缝）；sessions 为 append-only JSONL 树（id/parentId，分支=导航）；**核心刻意不做** 权限/MCP/subagent/plan mode/todo——全交给一个强大 extension seam（~40 事件钩子）。
- **给 wudao-harness：** 学它的**分层与"能力接口返回 Result"**，以及"核心极小 + 一个强扩展缝"的取舍哲学。

### `open-harness` —— 基于 Vercel AI SDK 的 harness（TS）
- **是什么：** `MaxGfeller/open-harness`，`@openharness/core`。建立在 Vercel AI SDK v6 上，灵感来自 Claude Code/Codex。
- **范式：** `Runner = (history, input, opts) → AsyncGenerator<Event>`；`Middleware = Runner → Runner`（`pipe(...)` 组合）。内置 middleware：`withTurnTracking`/`withCompaction`/`withRetry`/`withPersistence`/`withHooks`。loop 委托给 SDK 的 `streamText`。权限=单个 async `approve(toolCall)` 回调。两段压缩（prune→summarize）。可恢复/后台 subagent。
- **给 wudao-harness：** 学它的 **Runner/Middleware 管线**（最干净的中间件组合设计）。**但要决定：愿不愿意绑定 Vercel AI SDK**（绑了省事，但 loop 不再是你自己的）。

### `deepseek-harness` (dsh) —— DeepSeek 官方 harness（TS）
- **是什么：** `@deepseek-ai/dsh`，开发者预览。"一切皆插件"（基于 vendored 的 Cordis 框架）。
- **范式：** `ReactLoopAgent`；turn/step 事件驱动 + waterfall listeners（必须 `next()`）。**会话日志是唯一事实源**（"model-visible means logged"），`deriveMessages()` 从日志投影模型历史。
- **DeepSeek 专属（对 wudao 关键）：** `reasoning_effort: high|max`，流式 `reasoning_content`，追踪 `reasoning_tokens`；**system prompt 前缀必须字节稳定**以保住前缀缓存；只在 tool-call 轮回放 reasoning。
- **给 wudao-harness：** 若目标含推理模型（悟道/DeepSeek），它的**"前缀缓存字节稳定"+reasoning 流式处理**是必学。

---

## 2.4 C · 生产级运行时（Python 家族）

### `OpenHarness` —— Python 版"Claude Code 移植"
- **是什么：** `HKUDS/OpenHarness`（`openharness-ai`）。raw anthropic+openai SDK（无框架），手写 `while turn<max_turns` loop，多工具 `asyncio.gather` 并发。
- **最强项（功能面）：** 43 个工具；**最完整的权限模型**（3 mode：default/plan/full_auto + glob 路径规则 + 硬编码敏感路径黑名单 `.ssh/.aws/.kube` + `is_read_only` + 确认提示 + PreToolUse hook）；tool-output 落盘（超限写文件、给模型预览+指针）；微压缩+LLM 摘要；durable memory + autodream；`ohmo` 多渠道个人 agent（飞书/Slack/Telegram/Discord）。
- **给 wudao-harness：** 若用 Python 且要"功能最全"，学它的**权限模型 + tool-output 处理**。loop 较命令式、组合性弱。

### `HarnessX` —— "harness foundry"（Python，最干净的架构）
- **是什么：** `Darwin-Agent/HarnessX`。可组合行为管线 + RL 轨迹采集。
- **最强项（架构面）：** `agent = model.agentic(harness)` —— **模型与行为最严格的分离**。9 维 processor 用 `|` 操作符组合。8 阶段 processor-piped loop。first-class RL trajectory（带 reward 标注）。`wake(session_id)` 恢复。契约校验（`ContractViolationError`）。
- **给 wudao-harness：** 若追求**架构极致干净 / 要收集训练轨迹**，这是范本。否则偏重。

### `hive` —— 生产级多 agent 编排（Python）
- **是什么：** `aden-hive`（YC）。Queen + N worker **克隆**（"一个 loop 控制多个 loop"）。无图、无边、无共享 buffer。
- **范式：** 唯一执行原语 `AgentLoop`；worker 是 Queen spec 的 copy（同工具/prompt/model，更紧预算 + 注入一个任务）。靠 4 个 substrate 协调：`run_worker` 扇出 + 共享 SQLite tracker 账本 + 持久 task plan + reminder hub。crash-safe park/resume；Sentinel 带外人介入。
- **给 wudao-harness：** 若做多 agent，**克隆式扇出**比图编排简单得多，值得借鉴。

### `hermes-agent` —— 自我进化的个人 agent（Python）
- **是什么：** Nous Research。闭环学习（自动造 skill、使用中自我改进、搜历史会话、跨会话用户建模）+ 消息网关（Telegram/Discord/Slack/...）+ 7 种终端后端。轨迹压缩可训练。
- **给 wudao-harness：** 学**自我进化闭环 + 消息网关**的思路。**别学它的平铺巨型模块**（`cli.py` 880KB）——包/目录拆分（CodeWhale/dsh/Reasonix）更可扩展。

---

## 2.5 C · 生产级运行时（Go / Rust）

### `DeepSeek-Reasonix` —— 推理优先的 Go agent
- **是什么：** 单 Go 二进制，四前端（TUI/Wails 桌面/浏览器/编辑器 ACP）。provider-agnostic（DeepSeek 只是预设）。
- **亮点：** reasoning byte-limit、reasoning-language（auto/zh/en）、per-turn checkpoint 可 rewind、executor+planner 双模型、**cache-first 前缀不变式**、子 agent 把 5 个概念分开（profile/TaskSpec/CapabilityGrant/ContextRequest/SchedulerPolicy，`profile_boundary_test` 强制）。`repolint` 强制分层。
- **给 wudao-harness：** 若做推理模型 harness + 要"挂着一直跑"，学它的**checkpoint/rewind + 强制分层**。

### `CodeWhale` —— Rust 多模型舰队（fleet + constitution）
- **是什么：** `codewhale`，21-crate workspace。"bring your own model"。从 DeepSeek-native 起家，现已 provider-neutral。
- **亮点：** **fleet + 角色**——每个角色（scout/builder/reviewer/verifier/manager）pin 不同 provider+model+reasoning 档位，**可以不匹配**（便宜快速模型指挥贵推理模型）。constitution（base prompt 字节稳定保缓存）；Plan/Work/Operate 模式 + Ask/Auto/Full 权限姿态；OS 沙箱（macOS Seatbelt / Linux bubblewrap）；repo `constitution.json` 编译成 write-holds（连 Full Access 都不能绕）。
- **给 wudao-harness：** 学**多模型按角色混搭 + 强权限/沙箱姿态**。Rust 类型安全最适合"契约即代码"。

---

## 2.6 D · SDK / 框架（要不要直接用别人做好的）

### `harness-sdk` = AWS Strands Agents（Python + TS 双 SDK）
- **是什么：** `strands-agents/harness-sdk`。"造一个 harness，端到端掌控它"。**是一个 SDK，不是运行时**——给你 loop+provider+tool+扩展钩子，你嵌进自己的应用。
- **范式：** 巨型可组合 `Agent` 构造器（model/tools/system_prompt/conversation_manager/hooks/interventions/plugins/session/sandbox 作为正交可选轴）；async-first loop + sync 门面；Before/After 配对 hooks；**"interventions 最便宜优先，deny 短路"**；Swarm/GraphBuilder/A2A 多 agent；OpenTelemetry 内置。
- **给 wudao-harness：** 若"不想从零造 loop，想站在成熟 SDK 上"，直接用 Strands。它的**构造器正交分解**也是自己造 harness 时组织 config 的范本。

### `langroid` —— 多 agent 框架（Python，Actor 模型）
- **是什么：** CMU/UW。**框架而非 harness**。Actor 模型消息传递；`Task` 包 `Agent` 跑多 responder 循环；`done_sequences` 终止 DSL；层次子任务。内置 RAG/SQL/Table 领域 agent。
- **给 wudao-harness：** 学**多 agent 编排语义**（responder 模型 + 终止 DSL）。它解决"多 agent 怎么协作"，单 harness 用不上。

---

## 2.7 E · 非运行时 / 方法论（别误当成运行时）

### `better-harness` —— harness 评估方法论（不是运行时）
- **是什么：** `QoderAI/better-harness`。一个 skill + CLI，**审查你 agent 外圈的 loop**，产出 5 维发现（任务理解/受控执行/变更验证/可靠交付/学习捕获）。跑在 Claude Code/Codex/Cursor 等宿主里。
- **价值：** 当**评估方法论**用——它的 5 维 Agent Work Loop + 前馈（spec/skill）/反馈（lint/test/hook）模型，是审视你自己 harness 健康度的检查表。

### `harness` (bare) —— 元工厂（不是运行时）
- **是什么：** `revfactory/harness`，Claude Code 插件/元技能。说"给这项目造个 harness"，它按 **6 种团队模式**（Pipeline/Fan-out-Fan-in/Expert Pool/Producer-Reviewer/Supervisor/Hierarchical）生成 `.claude/agents/` + `.claude/skills/`。
- **价值：** 当**多 agent 团队模式目录**用。

### `learn-harness-engineering` —— 仓库即 harness（不是运行时）
- **是什么：** `walkinglabs/learn-harness-engineering`。教你**给一个现成 agent（CC/Codex）配仓库**（AGENTS.md/feature_list.json/init.sh/progress.md/session-handoff），让它在跨会话里可靠。5 子系统：Instructions/State/Verification/Scope/Lifecycle。+ L13 Loop Engineering、L14 Graph Engineering。
- **价值：** 这是"harness"的另一层含义——**仓库工程**。wudao-harness **本身**就该有这些文件（尤其本调研要产出的 `CLAUDE.md`）。

---

## 2.8 F · 理论参考（书 + 清单）

### 📘 `ai-agent-book` —— 深入理解 AI Agent（中文，最契合的理论）
- **是什么：** bojieli 著，Apache-2.0。核心公式 **`Agent = LLM + 上下文 + 工具`**（脑+眼+手；RL：Policy+Observation+Action）。10 章 + 95 实验 + 13 语言。
- **Harness 模型（与本书几乎完全对齐）：** `Agent = Model + Harness`；**`Harness = 上下文管理 + 工具接口 + 约束(Constrain) + 验证(Verify) + 纠正(Correct)`**；明确 **Agent↔Environment 边界**。范式演进弧：Prompt → Context → Harness → Loop → Graph engineering。
- **章节地图：** Ch1 入门（基石，公式/边界/5 功能/编排）· **Ch2 上下文工程（作者称"最重要一章"，KV Cache 是一等约束）** · Ch3 记忆/RAG · Ch4 工具/MCP/异步 · Ch5 Coding Agent（OpenClaw，最完整的单案例）· **Ch6 评估（"无评估无进步"）** · Ch7 后训练 · Ch8 持续进化（4 个更新载体：知识/指令/程序/参数）· Ch9 多模态 · Ch10 多 agent（失败模式目录）。
- **最短高价值路径：** Ch1 → Ch2 → Ch4 → Ch6。
- **给 wudao-harness：** 这是**中文、最对齐、最该通读的理论**。它讲"为什么这样设计"，代码仓库讲"怎么实现"，互补。

### `harness-books` —— 两本英文源码溯源书
- **是什么：** AgentWay 出品。Book1《Harness Engineering: Claude Code 设计指南》、Book2《Claude Code vs Codex harness 哲学对比》。每条论断都引到 CC 源码行号。prompt 即控制面、query loop 即心跳、纠错即主路径、十原则。
- **给 wudao-harness：** 想要**判断力与设计权衡**时读它（英文）。

### `awesome-agent-harness` / `awesome-harness-engineering`
- 两个精选清单（350 / ~150 条目）。`01-harness-design-space.md` 的 12 维设计空间就是从这两个清单提炼的。当你需要某个维度的更多资料时回去翻。

---

## 2.9 横向对比表

### 运行时对比（按语言）

| 项目 | 语言 | 框架依赖 | Loop 风格 | 多 agent | 权限模型 | 持久化 | 一句话 verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **claude-code-sourcemap** | TS | 自研 | 异步生成器+State+transition | subagent/coordinator | 5 层+bypass 免疫 | JSONL(UUID+parent) | 🏆 权威答案，取范式不抄体量 |
| **claude-code (CCB)** | TS/Bun | 自研 | 同上 + workflow 引擎 | coordinator + 确定性脚本 | 同官方 | JSONL | workflow-engine/journal 值得整体借鉴 |
| **mini-pi** | TS | 零依赖 | 纯函数 loop | 无 | hook 策略（demo） | JSONL(id/parentId) | 🎯 TS 起点最佳模板 |
| **pi** | TS | 自研多包 | StreamFn + 边界管线 | extension seam | 无（委托容器/扩展） | JSONL 树 | 学分层 + 能力接口 Result |
| **open-harness** | TS | Vercel AI SDK v6 | Runner/Middleware（委托 SDK） | 后台/可恢复 subagent | async approve() | SessionStore | 学中间件管线；要决定是否绑 SDK |
| **deepseek-harness** | TS | Cordis（vendored） | 事件驱动 turn/step | 委派 | interaction/guard 包 | 会话日志=事实源 | 学"前缀缓存字节稳定"+reasoning |
| **OpenHarness** | Py | raw SDK | 手写 while+asyncio.gather | coordinator | 3 mode+路径规则+敏感黑名单 | JSON 文件+tool_metadata | 学权限模型 + tool-output 处理 |
| **HarnessX** | Py | litellm/hydra/OTel | processor-piped 8 阶段 | spawn_subagent | interrupt_on + before_tool | Journal+wake() | 架构最干净；RL 轨迹范本 |
| **hive** | Py | litellm/SQLite | AgentLoop + judge | 🟢 Queen+克隆（核心） | 成本执行/budget | tracker 账本+park/resume | 多 agent 克隆扇出范本 |
| **hermes-agent** | Py | 自研平铺 | 流式 conv loop | delegation | approval.py | FTS5 会话搜 | 学自我进化闭环；别学平铺 |
| **DeepSeek-Reasonix** | Go | 自研单二进制 | control.Controller + checkpoint | 5 概念 delegation | plan/逐轮批准/worktree | checkpoint rewind | 推理优先 + 强制分层 |
| **CodeWhale** | Rust | 21-crate/tokio | constitution turn loop | 🟢 fleet/角色（pin 模型/角色） | Plan/Work/Operate + 沙箱 | append-only ledger | 多模型混搭 + 强沙箱 |
| **harness-sdk (Strands)** | Py+TS | SDK | async-first loop | Swarm/Graph/A2A | interventions/hooks | session/memory | 不想从零造就直接用它 |

### 非运行时 / 理论对比

| 项目 | 类型 | 用途 |
| --- | --- | --- |
| **better-harness** | 评估方法论 | 5 维检查表审视你的 harness |
| **harness (bare)** | 元工厂 | 6 种多 agent 团队模式目录 |
| **learn-harness-engineering** | 仓库工程 | 教你给现成 agent 配仓库（5 子系统） |
| **ai-agent-book** | 中文理论 | 📘 最该通读；讲"为什么" |
| **harness-books** | 英文理论 | 源码行号溯源；讲判断力 |
| **awesome-\*** | 精选清单 | 12 维设计空间的原始来源 |

---

## 2.10 重复项（直接忽略，别浪费时间 diff）

| 重复项 | 等同于 | 证据 |
| --- | --- | --- |
| `learn-harness-engineering2` | `learn-harness-engineering` | 同 remote、同 HEAD commit、README 字节相同 |
| `harness-sdk2` | `harness-sdk` | 同仓库 +2 commit，仅多一个 agent-as-tool delegation 特性 |
| `hermes-desktop2` | `hermes-desktop` | 同 HEAD commit、`diff -rq src/` 无差异 |
| `awesome-harness-engineering-main` | `awesome-harness-engineering` | 压缩包解压版 |

---

## 2.11 给 wudao-harness 的"按需查阅地图"

| 我想搞清楚… | 去看 |
| --- | --- |
| agent loop 到底怎么写 | `claude-code-sourcemap/query.ts`、`mini-pi/src/agent/loop.ts` |
| Tool 接口怎么设计 | `claude-code-sourcemap/Tool.ts`（fail-closed 工厂 + 风险标注） |
| 权限系统怎么做 | `claude-code-sourcemap/utils/permissions/`（5 层）、`OpenHarness/permissions/`（mode+路径规则） |
| 上下文/压缩怎么做 | `claude-code-sourcemap/services/compact/`（管线）、CCB `services/compact`、`ai-agent-book` Ch2 |
| session 怎么持久化/恢复 | `claude-code-sourcemap/utils/sessionStorage.ts`（JSONL+UUID+parent）、`mini-pi/src/session/` |
| provider 怎么抽象（多模型） | `pi/packages/ai`（StreamFn）、CCB `@ant/model-provider`（stream-adapter）、CodeWhale（fleet/角色） |
| 子 agent / 多 agent 怎么做 | `claude-code-sourcemap/utils/forkedAgent.ts`（child context）、hive（克隆扇出）、CCB `workflow-engine`（确定性脚本）、`ai-agent-book` Ch10 |
| 推理模型（悟道/DeepSeek）怎么适配 | `deepseek-harness`（前缀缓存字节稳定 + reasoning 流式）、`DeepSeek-Reasonix`（reasoning byte-limit/language） |
| 从零起步的最小内核 | `mini-pi`（TS）/ `learn-claude-code` s01（Python） |
| 增量构建到集成 | `learn-claude-code` s01→s15（Python）、`mini-pi` milestone 列表（TS） |
| 为什么要这么设计（理论） | `ai-agent-book` Ch1→Ch2→Ch4→Ch6、`harness-books` Book1 |
| 怎么评估 harness 好不好 | `better-harness`（5 维）、`ai-agent-book` Ch6、`awesome-agent-harness` 的 Evaluation 类 |

> **下一步：** 看 `03-design-dna-and-recommendations.md`，那里把这些项目的共性提炼成 wudao-harness 该继承的"设计 DNA"，并列出需要你拍板的决策点。
