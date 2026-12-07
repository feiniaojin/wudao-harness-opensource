# 01 · Agent Harness 设计空间

> 本文是 wudao-harness 调研文档的第一篇：回答"什么是 agent harness"，并给出 harness 工程的完整设计空间（12 个维度）。
> 素材来源：`awesome-agent-harness`、`awesome-harness-engineering` 两个精选清单，以及若干篇基础性文章。
> 配套文档：`02-reference-projects.md`（参考项目逐一剖析）、`03-design-dna-and-recommendations.md`（设计范式与给 wudao-harness 的建议）。

---

## 1.1 什么是 Agent Harness

**一句话定义：** Harness 是围绕 LLM 的**运行时脚手架（runtime scaffolding）**——模型之外的一切。模型负责推理，harness 负责把模型"装进"一个能可靠完成真实任务的环境里。

> "The model is the engine, the harness is the car."（模型是引擎，harness 是车。）—— VS Code Copilot 团队

**核心公式（来自 `ai-agent-book`，与本书主题高度吻合）：**

```
Agent = LLM + 上下文（Context）+ 工具（Tools）
```

harness 就是"上下文 + 工具"这一侧的全部工程：怎么组织上下文、怎么暴露工具、怎么让模型在循环里反复调用工具直到完成任务。

**构成性定义（necessary & sufficient conditions，来自 arXiv:2606.10106）：** 一个 agent harness 是一个**运行时层**，有且仅有四个必要且充分的要素：

| 要素 | 职责 |
| --- | --- |
| **Agent Loop（智能体循环）** | observe → plan → act → verify 的反复迭代，驱动模型前进。 |
| **Tool Interface（工具接口）** | 让模型能调用外部能力（文件、shell、搜索…）的契约。 |
| **Context Management（上下文管理）** | 管理进入上下文窗口的内容——装入、压缩、持久化、按需检索。 |
| **Control Mechanisms（控制机制）** | 权限、hooks、人在环中（HITL）等，约束与观测 agent 的行为。 |

这篇调研里几乎所有的参考项目（Claude Code、Codex、Pi、mini-pi、deepseek-harness、OpenHarness…）都可以用这四个要素去拆解和比较。**只要你把这四件事做对了，你就做出了一个 harness。**

---

## 1.2 为什么需要 Harness Engineering

Harness engineering（harness 工程）已经是一门独立学科。几个关键认知：

1. **harness 是性能杠杆，不只是"包装"。** LangChain、deepset 等的实证表明：**只改 harness、不换模型**，就能让 agent 在 benchmark 上提升 5~20+ 个排名位次。OpenAI 的 Codex、Anthropic 的 Claude Code 都把 harness 当作一等公民的代码来维护与评审。
2. **每个组件都假设"模型做不到某事"，而这些假设会过期。** Anthropic 的核心建议：**随着模型变强，要主动移除脚手架**（"remove harness assumptions as capabilities improve"）。今天必须做的补丁（比如手动分步规划），明天可能就是噪音。
3. **失败是可分类的，且每类失败映射到一个 harness 组件。** deepset 的失败分类法：
   - **Context failure**（上下文不足/过期）→ 上下文管理
   - **Constraint failure**（约束没守住）→ 控制机制 / 权限
   - **Verification failure**（没验证就以为做完了）→ 验证回路
   - **Planning failure**（任务分解/编排出错）→ 规划与编排
4. **harness 决策有长期后果。** 模型会在特定 harness 上被训练/对齐，可能"过拟合"于某种 harness 设计（co-evolution 警告）。所以早期把 loop、tool、context 的边界划清楚很重要。

> **给 wudao-harness 的启示：** 不要把目标定为"复刻某个产品的全部功能"，而是**把这四个要素做对、做干净**，让模型的能力最大化地传递到任务上。功能可以少，边界必须清。

---

## 1.3 设计空间：12 个维度

下面是 harness 工程的完整设计空间。每个维度都是一个"可独立设计、可独立替换"的子系统。**wudao-harness 不需要一次做完所有维度**，但应该知道每个维度的位置，按需引入（详见 doc 03 的构建顺序）。

### ① Agent Loop（智能体循环）
- **本质：** ReAct 论文确立的 Thought / Action / Observation 循环；Codex 把一轮迭代拆成 **observe → plan → act → verify**。
- **关键抽象：** 把循环写成一个**对状态的纯函数**（`runAgentLoop(state, model, options)`），与"持有状态的包装器（Agent 类）"分开。这样流式、重试、取消、队列不会污染循环本身。
- **嵌套生命周期：** `Session → Run → Turn → Call`。命名这些边界，能让失败归因精确（一次失败属于某次模型调用 / 某个工具副作用 / 某轮 / 还是整个 run）。
- **停止条件：** 模型不再发起工具调用 = 给出最终回答；或达到 `maxTurns` / token budget。

### ② Planning & 任务分解（Planning & Task Decomposition）
- **Plan-then-Execute：** 一个 planner 先出步骤清单，executor 逐步执行、必要时重规划。Plan.md / Implement.md 是**跨上下文窗口的持久化规划状态**。
- **Subagent 隔离：** 把子任务交给一个"全新上下文"的子 agent，子 agent 只把最终文本作为一条 tool result 返回——**上下文隔离**是省 token、防爆的关键手段。
- **何时上多 agent：** 任务超过单上下文窗口、或需要不同模型/工具/推理预算时。**不要默认"加更多 agent"**——多 agent 系统行为像分布式系统，每个交接（handoff）都需要类型化 schema 与边界校验。

### ③ Context 交付与压缩（Context Delivery & Compaction）
- **核心心智：** *"运行时知道的 ≠ 模型看到的"*。中间应有一层 **context projection（上下文投影）**，它**只改变模型看到什么，永不改写持久化历史**。
- **多层 context（mini-pi 的四层模型，强烈推荐）：**
  ```
  Session（持久化轨迹） → AgentState（运行时可变状态） → AgentContext（执行快照） → ModelInput（发给模型的内容）
  ```
- **Compaction（压缩）：** 接近窗口上限时触发。Claude Code 的多阶段渐进压缩（budget reduction → snip → microcompact → context collapse → auto-compact）是生产级参考。两段式常用：先 **prune**（裁剪旧的 tool result）→ 再 **summarize**（LLM 摘要）。
- **关键规则：** *绝不要把关键规则放进会被压缩的消息里*——放进 system prompt / `CLAUDE.md`，它在压缩中幸存。
- **Prompt Caching：** 把 system prompt、tool 定义、长文档用 `cache_control` 标记，跨请求复用——是**最有效的成本杠杆**。对推理模型（如 DeepSeek / 悟道），**system prompt 前缀必须字节稳定**，否则前缀缓存失效。

### ④ Tool 设计（Tool Design）
- **Tool design is agent UX.** 工具的命名、schema、错误信息、返回值，直接决定 agent 调得好不好。
- **契约：** JSON Schema（OpenAI function calling 的事实标准）。工具 = `{ name, description, parameters(schema), execute(args) → result }`。
- **参数校验在副作用之前：** `validateToolArguments` 在调用 hook 和执行工具前跑，非法参数直接返回错误结果。
- **工具风险标注（MCP 的四个 hint）：** `readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`——作为权限决策的**输入**，而非强制契约。
- **"致命三件套"（lethal trifecta）：** 私有数据访问 + 不可信内容暴露 + 外部通信。**单个工具可能都安全，组合起来才危险**——所以权限要看组合。

### ⑤ Skills & MCP
- **Skills：** 打包好的"指令 + 可能的工具"，**按需懒加载**（只在相关时注入上下文），避免工具 schema 膨胀。
- **MCP（Model Context Protocol）：** 标准化的工具/资源/prompt 协议。支持 deferred tool discovery（延迟发现工具），让 agent 按需发现而非一次性塞满。
- **取舍：** Pi 的哲学是"core 不内置 MCP / skills / 子 agent"，全部交给扩展 seam。是否把 MCP 放进 core 是一个明确的架构选择。

### ⑥ 权限与授权（Permissions & Authorization）
- **Capability vs Policy：** 工具暴露**能力（capability）**，policy（通常以 hook 形式）决定**是否允许（allowability）**。同一个工具可在不同 policy 下复用。
- **Claude Code 的 5 层评估顺序（生产级参考）：** `hooks → deny rules → permission mode → allow rules → canUseTool`。
- **Permission modes：** default / plan（只读）/ full-auto / bypassPermissions 等；headless 场景用 deny-by-default。
- **Intent-level enforcement（意图级而非命令名级）：** 同一个二进制（如 `rm`）可能无害也可能有害，取决于参数。按意图分类（`filesystem_delete` / `network_outbound`…）才可复现。
- **policy 不是沙箱：** 任意 shell 本质是逃逸口。强边界要靠**沙箱**（容器 / microVM / Seatbelt），权限只是第一道。

### ⑦ 记忆与状态（Memory & State）
- **三种记忆：** in-context（上下文内）/ external（向量库等外部存储）/ procedural（编码进 prompt/skill 的程序性知识）。
- **Session vs Run 状态分离（mini-pi 的第一教训）：** `AgentState`（运行时可变）与 `Session`（持久化轨迹）分开，由一个 `SessionRuntime` 协调。耦合它们 = 持久化失败会腐蚀执行。
- **Append-only log：** 会话以**只追加**的日志持久化（JSONL，每条带 `id` + `parentId`）。今天是一条链，明天可长成树（分支 = 导航，不是复制文件）。压缩是"加一条摘要条目"，**不是删除**，完整历史始终保留。
- **跨会话记忆的陷阱：** 过期记忆比没有记忆更危险。记忆质量主要是**新鲜度与失效**问题。

### ⑧ 任务运行器与编排（Task Runners & Orchestration）
- **单 agent vs 多 agent 的拓扑谱系：** subagents（上下文隔离）/ skills（同上下文加能力）/ handoffs（交接）/ router（路由）/ swarm（自组织）/ graph（图）。
- **关键判据：** 是否需要**并行**、**多跳**、**跨域**、**分布式开发**。子 agent 在多域场景比 skills 省 ~67% token（上下文隔离防膨胀）。
- **"plan 放在可执行代码里，而不是模型上下文里"** —— Claude Code 的 dynamic workflow：模型生成 JS 编排脚本，fan-out 到几十上百个并行子 agent，支持单上下文装不下的工作量。
- **生产编排三态分离（Anthropic managed-agents）：** brain（模型 + harness）/ hands（沙箱/工具）/ session（只追加事件日志），各自独立失败与替换。

### ⑨ 验证与 CI（Verification & CI Integration）
- **确定性优先：** 能用 lint / test / 编译器做确定性反馈的，绝不依赖 LLM-as-judge。"模型说做完了"≠ 系统验证完成（mini-pi 的 fix-bug demo 在 run 结束后**独立再跑一次测试**）。
- **Evals 是 harness 工作的"训练数据"：** 评估驱动迭代。能力 eval（低通过率，改进目标）与回归 eval（接近 100%，保护目标）**必须分开**，混在一起会错误排优先级。
- **非确定性的回归测试：** 二值 pass/fail 对非确定性工作流无用；**行为指纹（behavioral fingerprinting）** 能检出 ~86% 回归（二值测试检出 0%）。
- **反馈回路要干净：** 冗长的测试输出会污染 agent 上下文——反馈回路只发几行摘要，详情落盘。

### ⑩ 可观测性与 Tracing（Observability & Tracing）
- **OpenTelemetry 是基线：** 给每次模型调用、每个工具调用加 span。OTel GenAI 语义约定让 trace 可移植。
- **事件总线：** 把 loop 的每个阶段（run/turn/model_call/tool_call 的 start/finish）发成事件。事件是**观察**通道。
- **Telemetry 设计（Pi 的做法）：** 显式传播的 callback-scoped context，**不用 `AsyncLocalStorage`、不用全局 current-span**——可跨运行时（Node/Bun/浏览器）、可测试。
- **Trace replay：** 能离线重放每一次推理步骤与工具调用，是多轮失败调试的前提。

### ⑾ 调试与 DX（Debugging & Developer Experience）
- **默认 UI 会折叠工具/思考细节**，调试需要还原可见性：per-turn 的 token 归因、子 agent 执行树、每次工具调用的 diff。
- **Interactive debugging：** 对轨迹做断点、单步、中间检查，能把理解多轮 agent 的认知负荷显著降低。
- **把 harness 配置漂移当作调试目标：** `/doctor` 这类技能审计的是 CLAUDE.md 重复、未用的 skill/MCP、慢 hook——**问题常在 harness 配置，而非模型输出**。

### ⑿ 人在环中（Human-in-the-Loop, HITL）
- **不只是审批门：** `canUseTool` 回调可返回 allow / deny / **approve-with-changes（修改工具入参后再执行）** / suggest-alternative。
- **自适应权限：** 数据显示，有经验用户从"逐动作审批"（新用户 ~20% 自动批准）转向"只在异常时干预"（750+ session 用户 ~40% 自动批准）。权限模型应随信任增长。
- **"人在环上（on the loop）"而非"人在环内（in the loop）"：** 维护 harness、而非逐条审查输出，才跟得上 agent 的吞吐。

---

## 1.4 贯穿全局的心智模型（6 对张力）

无论选什么语言/框架，下面这 6 个"分离"几乎在所有高质量 harness 里都成立。**它们就是 wudao-harness 要继承的设计 DNA。**

| 张力 | 含义 | 体现 |
| --- | --- | --- |
| **Loop ≠ Harness** | 执行算法（纯函数 over state）vs 生命周期包装器（Agent 类） | 流式/重试/取消不污染循环 |
| **运行时状态 ≠ 持久化状态** | `AgentState`（可变）vs `Session`（持久轨迹） | 持久化失败不腐蚀执行 |
| **Capability ≠ Policy** | 工具暴露能力 vs hook 决定允许性 | 同工具多 policy 复用 |
| **Events ≠ Hooks** | 事件=观察（失败被隔离）vs Hooks=拦截（可阻断/改写） | 观察者不耦合进控制依赖 |
| **Core ≠ Provider** | 核心只依赖一个 `StreamFn`/`ModelClient` 端口 vs 适配器在 HTTP 边界翻译 | 换 provider 零语义改动 |
| **模型可见 ≠ 运行时已知** | context projection 只改模型所见，不改写历史 | 压缩不改持久化 |

---

## 1.5 从 0 到 1 的构建顺序（预告）

`learn-claude-code` 与 `mini-pi` 都验证了同一条**增量构建路径**，这也是给 wudao-harness 的默认路线（详细建议见 doc 03）：

```
1. Agent Loop      —— messages[] + while True + 一个工具（最小可运行内核）
2. Tool dispatch   —— 注册/校验/派发/结果关联
3. Permission/Hook —— beforeToolCall/afterToolCall 拦截
4. Context         —— 快照 + 投影（不改写历史）
5. Session         —— append-only JSONL 持久化 + 恢复
6. Provider 端口   —— ModelClient 接口 + OpenAI 兼容适配器
7. Compaction      —— prune → summarize
8. Subagent / 多agent / skills / MCP / 验证 / 可观测 ……（按需）
```

> **下一步：** 看 `02-reference-projects.md` 里这些维度在真实项目里是怎么落地的，再看 `03-design-dna-and-recommendations.md` 里给 wudao-harness 的具体架构建议。
