# 03 · 设计 DNA 与给 wudao-harness 的建议

> 本文是调研的收尾：把所有参考项目的**共性**提炼成 wudao-harness 应继承的"设计 DNA"（Part A，高置信度），给出**增量构建顺序**（Part B，两个教学项目都验证过），并列出**需要你拍板的决策点**（Part C，这些会直接决定 `CLAUDE.md` 怎么写）。
> 配套：`01-harness-design-space.md`（概念）、`02-reference-projects.md`（项目盘点）。

---

## Part A · 设计 DNA（所有高质量 harness 的共性，强烈建议继承）

无论你最后选什么语言、用不用框架，下面这些"分离"在 mini-pi / pi / 真实 CC / open-harness / HarnessX 里**反复出现**。它们就是 wudao-harness 的骨架。**这部分不需要你拍板——直接继承即可。**

### A1. 六对核心张力（边界划分）
来自 `01` 文档的总结，这里是落地含义：

| 张力 | 怎么落地 |
| --- | --- |
| **Loop ≠ Harness** | `runLoop(state, model, options)` 写成对 state 的纯函数/异步生成器；`Agent` 类只管生命周期（取消/重试/流式）。真实 CC 用 `while(true)` 异步生成器 + 可变 `State` + 每轮类型化 `transition` reason（**非递归**）。 |
| **运行时状态 ≠ 持久化状态** | `AgentState`（可变）与 `Session`（持久轨迹）分离，由 `SessionRuntime` 协调。耦合 = 持久化失败腐蚀执行。 |
| **Capability ≠ Policy** | 工具只暴露能力；是否允许交给 hook/policy。同一个工具在不同 policy 下复用。 |
| **Events ≠ Hooks** | 事件=观察（监听器失败被隔离、绝不影响执行）；Hooks=拦截（在副作用边界阻断/改写）。两条独立通道。 |
| **Core ≠ Provider** | 核心只依赖一个端口（`StreamFn` / `ModelClient` / `Model`）；适配器在 HTTP 边界翻译。换 provider 零语义改动。 |
| **模型可见 ≠ 运行时已知** | context projection 只改模型所见，**永不改写持久化历史**。压缩是"加一条摘要"，不是删除。 |

### A2. 四层 Context（mini-pi 的精华，TS 必照搬）
```
Session（持久轨迹）→ AgentState（运行时可变）→ AgentContext（执行快照）→ ModelInput（发给模型）
```
每次模型调用前对 state 做快照（`Object.freeze`），让 compiler/hooks 拿到稳定视图。

### A3. 单一 Tool 接口 + fail-closed 工厂（真实 CC 的精华）
- 一个 `Tool` 接口 + 一个 `buildTool(def)` 工厂，工厂把**安全默认值**（`isReadOnly:false`、`isConcurrencySafe:false`、`checkPermissions→allow`）铺到调用方 def 之下——**一个占位工具绝不会意外跑成不安全操作**。
- Tool 带风险标注：`isReadOnly` / `isDestructive` / `isOpenWorld` / `isConcurrencySafe` / `requiresUserInteraction`（bypass 免疫）/ `shouldDefer`（懒加载）。
- 参数校验在副作用之前（`validateToolArguments`）。

### A4. Loop 的退出信号 = "收到一个 tool_use 块"
真实 CC 的注释原话：`stop_reason === 'tool_use'` 不可靠。**用"有没有 tool_use 块"判断要不要续轮**，比看 stop_reason 稳。

### A5. 分层权限 + bypass 免疫的"硬"步骤（真实 CC）
顺序：`deny rule → ask rule → tool.checkPermissions → 安全检查(.git/.claude/shell rc)` 这些**在 mode/allow/hook 之前**跑，且**survive bypassPermissions**。再后才到 permission mode / always-allow / hook。headless 场景 deny-by-default。

### A6. Prompt-cache 是一等公民（尤其推理模型）
- system prompt 拆成 memoized section；需要每轮重算的必须走 `DANGEROUS_uncached`（要求写理由）。
- 工具列表保持**前缀稳定**（排序、MCP 工具不插进内置工具中间）。
- 子 agent **冻结父 agent 已渲染的 prompt 字节**来共享缓存。
- **推理模型（悟道/DeepSeek）：system prompt 前缀必须字节稳定**，否则前缀缓存失效——这是 dsh 和 Reasonix 的硬不变式。

### A7. 压缩是一条 cheapest-first 管线
`tool-result-budget → snip → microcompact（只删内容留桩）→ context-collapse → autocompact（LLM 摘要）→ reactive-compact（遇真 413 才触发）`。每个策略可 no-op；单次守卫（`hasAttemptedReactiveCompact`）防死亡螺旋。

### A8. Session = append-only JSONL（UUID + parentUuid 链）
- 追加、按 UUID 去重；`parentUuid` 串成链（今天链表，明天可长成树，分支=导航不是复制文件）。
- resume = 重放到最后一条 compact 边界。
- 子 agent 有独立 sidechain（`agent-{id}.jsonl`）。

### A9. 子 agent 用 child context 隔离（不是新进程）
`createSubagentContext()`：no-op 掉所有可变 setter、克隆读缓存、给子 agent 自己的 abort controller + sidechain JSONL。父子共享一个按 `agentId` 寻址的进程内命令队列。（真实 CC `utils/forkedAgent.ts`）

### A10. Hooks 是带工作区信任门的事件总线（4 后端）
command（shell）/ prompt（LLM）/ http（webhook）/ agent（agentic verifier）。所有 hook 过一个 `executeHooks()` 分发器；matcher 的 `if` 条件复用权限规则的 matcher。交互模式下**所有 hook 都要先接受工作区信任**（防 RCE）。

### A11. 工具结果有预算（maxResultSizeChars）
超限自动落盘，模型拿到"路径 + 预览"。但 `Read` 不限（落盘会形成 Read→文件→Read 死循环）。

### A12. 核心极小 + 一个强扩展缝（Pi 哲学）
核心只做 loop/tool/context/permission/session；subagent/plan mode/MCP/skills/自定义压缩都走**一个**统一扩展点（Pi 的 ~40 事件钩子 / 真实 CC 的 hooks+plugins+skills）。先小后扩。

---

## Part B · 增量构建顺序（高置信度，直接照做）

`learn-claude-code`（17 章 Python）和 `mini-pi`（milestone 列表 TS）**独立验证了同一条路径**。wudao-harness 的 v0.1 应该就是这条路径的前 6 步：

```
里程碑 0  脚手架     选定语言/构建/测试；建目录骨架；一个能跑的 hello。
里程碑 1  Agent Loop messages[] + while + 一个工具（read_file）→ 模型调用→工具→结果→再模型→最终回答。
                     ★ 验收：用确定性 model 跑通"读文件→回答"。
里程碑 2  Tool 体系  Tool 接口 + buildTool 工厂（fail-closed）+ 参数校验 + 注册/派发/结果关联(toolCallId)。
                     加 write_file / run_command（工作区受限，路径逃逸防护）。
里程碑 3  Hooks      beforeToolCall / afterToolCall；一个 DenyCommand policy（demo，非沙箱）。
                     Events 总线（run/turn/model_call/tool_call 的 start/finish），监听器失败隔离。
里程碑 4  Context    四层模型；每次模型调用前快照；ContextCompiler 端口 + Default 投影。
里程碑 5  Session    append-only JSONL（id/parentId）+ 恢复；SessionRuntime 协调 run 边界与持久化。
里程碑 6  Provider   ModelClient 端口 + OpenAI 兼容适配器（raw fetch，无 SDK 强依赖）。
                     ★ 验收：换真实 provider 跑通 fix-bug（先测试失败→修→再独立测试通过）。
─────────── 以上 = "最小可执行 harness"（≈ mini-pi v0.1 / learn-claude-code s01–s06）───────────
里程碑 7  压缩       tool-result-budget → microcompact → autocompact（reactive 先留接口）。
里程碑 8  权限       分层管线 + permission mode + deny/allow 规则 + bypass 免疫的安全检查。
里程碑 9  子 agent   child ToolUseContext 隔离 + Task 工具 + sidechain JSONL。
里程碑 10 CLI/TUI    交互循环；流式渲染；steering/follow-up 队列。
里程碑 11+ 按需      skills / MCP / 多 agent 编排 / 验证回路 / 可观测(OTel) / 后训练闭环 ……
```

> **原则：每个里程碑都要能独立验收（最好是确定性测试），别堆功能。** 这正是 mini-pi 和 learn-claude-code 的方法论。

---

## Part C · 需要你拍板的决策点（直接决定 CLAUDE.md）

下面这些**没有唯一正确答案**，取决于你的目标。我会在下一步用问题逐一跟你确认。这里先列出选项与权衡，供你预判。

### C1. 语言 / 运行时
| 选项 | 优势 | 代价 |
| --- | --- | --- |
| **TypeScript (Node/Bun)** | 参考最多（真实CC/CCB/mini-pi/pi/open-harness/dsh 都是 TS）；类型安全；生态好 | — |
| **Python** | `learn-claude-code`/OpenHarness/HarnessX/langroid；AI/ML 生态；上手快 | TS 参考更多 |
| **Rust / Go** | 单二进制、强类型、性能（CodeWhale/Reasonix） | 参考少、开发慢 |

### C2. 自己造 loop，还是站在 SDK 上？
| 选项 | 说明 |
| --- | --- |
| **从零造（像 mini-pi）** | 完全掌控、最易懂、最契合"学习/掌控"目标。**推荐**——你的诉求是"搞懂怎么开发 harness"。 |
| **用 SDK（Vercel AI SDK / Strands / langroid）** | 省事，但 loop 不再是你的，学不到内核。 |

### C3. 目标 LLM provider（"wudao/悟道"是关键线索）
| 选项 | 影响 |
| --- | --- |
| **国产推理模型（悟道/DeepSeek/GLM/Qwen）** | 必须做：**system prompt 前缀字节稳定**保前缀缓存、`reasoning_content` 流式、`reasoning_effort`、reasoning 只在 tool-call 轮回放（学 dsh/Reasonix）。 |
| **Anthropic / OpenAI 兼容** | 标准 Messages/Chat Completions；thinking 块要保留。 |
| **多 provider（fleet/角色）** | 学 CodeWhale：不同角色 pin 不同模型。 |

### C4. 范围 / 成熟度目标
| 选项 | 终点 |
| --- | --- |
| **学习型（≈ mini-pi）** | 到里程碑 6/7，做出"最小可执行 harness + fix-bug demo"，搞懂原理。 |
| **可用工具型** | 到里程碑 10，一个能在终端里干活的 coding agent。 |
| **产品/平台型** | 里程碑 11+，多 agent/编排/可观测/部署。 |

### C5. 多 agent 野心（现在要不要）
| 选项 | 何时 |
| --- | --- |
| **先单 agent** | 强烈建议 v0.1 只做单 agent。多 agent 是后期加层。 |
| **后期多 agent** | 备选范式：子 agent 隔离（真实CC）/ 克隆扇出（hive）/ 确定性脚本（CCB workflow）/ 模型即编排器（coordinator）。 |

### C6. 文档/产物放哪、CLAUDE.md 放哪
- 研究文档当前在 `wudao-harness/docs/research/`。
- `CLAUDE.md` 你说放"项目根目录"——需确认是 `wudao-harness/`（开发中的仓库）还是外层 `wudao-harness-project/`（参考集容器）。

---

## 收尾：这份调研的结论

1. **wudao-harness = 一个 runtime harness**（不是"仓库工程"——那是 `learn-harness-engineering` 讲的另一回事）。
2. **设计 DNA（Part A）直接继承**，不需要选——这是行业共识。
3. **构建顺序（Part B）照做**，v0.1 = 里程碑 0–6。
4. **剩下的就是 Part C 的几个决策**——确认后我就把 `CLAUDE.md` 写出来（它会编码：项目目标、技术栈、目录骨架、设计原则、构建里程碑、参考项目索引）。
