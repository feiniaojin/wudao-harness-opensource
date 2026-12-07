# 研究代理终报：CC 上游增量（claude-code 8-9月）

> 提取自 09-19 三路调研代理会话（任务 a019f43dbb4d71dd6），永续迭代基准冲刺期间防丢底稿。

调研完成，材料齐了。整理最终报告。

---

# 弧 C 调研报告：2026 年 8-9 月 coding agent harness 前沿动态与候选引进项

## 一、行业动态扫描（信源摘要）

**Claude Code 2.1.274-278（2026.8-9，官方 changelog）**：auto mode 默认化并升级为**服务端权限分类器**；子代理结果加**信封标记**防注入；skills 支持 `context: fork` 隔离执行；AGENTS.md fallback 支持；移除 TaskOutput 工具（后台输出落盘用 Read 读）；**一批修复全部围绕“prompt-cache miss 当 bug 类”**（memory age note 变化、子代理重渲染 MCP 定义、附件重渲染均致全量缓存脱靶）；损坏 transcript 自愈终结 400 死循环；`__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__` 全局缓存上界；远程会话可分叉为后台本地会话。来源：[官方 CHANGELOG](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)、[auto-mode 计费文档](https://code.claude.com/docs/en/auto-mode-classifier-billing)、[prompt caching 文档](https://code.claude.com/docs/en/prompt-caching)

**Codex CLI**：进入 ChatGPT 桌面体内；沙箱 macOS `sandbox-exec` deny-first 可组合策略、`codex exec policy` 命令级策略测试、profile 化沙箱/审批模式；AGENTS.md 原生。来源：[openai/codex releases](https://github.com/openai/codex/releases)、[Codex CLI Deep Dive](https://www.digitalapplied.com/blog/codex-cli-deep-dive-config-profiles-sandbox-2026)

**Gemini CLI → Antigravity CLI**（2026.6.18 起更名，preview v0.61）。**Crush (Charm)**：LSP daemon 集成注入符号级上下文，v2.x 活跃迭代。**Aider**：v0.86.2 维持稳定维护节奏，主打 watch mode + architect/editor 分离。来源：[geminicli.com](https://geminicli.com)、[charmbracelet/crush](https://github.com/charmbracelet/crush)

**范式层面**：“harness engineering” 术语化成学科；有论文验证三层 context 基础设施（283 会话/108K 行代码库）；"Compaction is where coding agents go to die" 成为共识级警句。来源：[InterSystems: 3rd Generation of Agents](https://community.intersystems.com)、[Arize: Context Management in Agent Harnesses](https://arize.com)

## 二、8 个候选引进项

（已对照 `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/packages/core/src` 实际代码确认缺口，grep 证实 LSP/OTel 零命中；后台任务、detach、steering、会话分支、unicode 清理、agent 邮件面 **我们已有**，不在列）

### 1. LSP 诊断/符号作为结构化上下文源
- **问题定义**：上下文源只有文件读取+grep/glob，无语言服务器通道；错误定位靠模型读整个文件猜。
- **优缺点**：Crush/CC 均已接入——符号级定位省 token、编译错误直驱动修复；代价是 LSP daemon 生命周期管理重，且诊断文本随编辑变化，若进 system 前缀必破缓存（M24 红线）。
- **超越点**：诊断只走工具结果车道（纯后缀追加）；作为压缩管线“第 0 层”——用诊断定位替代整文件重读；诊断 diff 去抖后才入 ModelInput。
- 来源：https://github.com/charmbracelet/crush 、CC changelog 2.1.274（LSP 诊断慢修复条目）

### 2. 子代理输出信封（provenance framing）
- **问题定义**：子代理/monitor 结果回注主对话时无“这是子代理输出”的结构化边界，文本可伪装成会话自身指令（CC 2.1.277 明确为此加固）。
- **优缺点**：防 prompt injection 成本极低；但纯文本 header+缩进仍可能被模型混淆，且增加每条结果的固定字节。
- **超越点**：信封做进 canonical serializer（M24 前缀断言自动覆盖新格式），携带 provenance 元数据（agentId/预算/时间戳），模型与 UI 双通道渲染。
- 来源：https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md（2.1.277）

### 3. Skill `context: fork` 隔离执行模式
- **问题定义**：skills（如 deslop）在主上下文执行，重输出污染主对话、挤占预算。
- **优缺点**：fork 到隔离子代理+独立 token 预算，主对话干净；代价是 fork 子代理若不继承前缀则缓存全冷，CC 文档承认 fork 设模型即弃缓存。
- **超越点**：fork 时**字节冻结父前缀共享缓存**（我们 DNA 的子代理前缀冻结直接扩展到 skill 缝，CC 做不到），结果以单条摘要+落盘指针回注。
- 来源：https://code.claude.com/docs/en/skills 、https://code.claude.com/docs/en/prompt-caching

### 4. 分级 auto 权限模式（分类器驱动）
- **问题定义**：权限是 ask/bypass 两极（5 层管线全规则驱动），缺“低风险自动放行、高风险必问”的中间档，headless/远程场景无法值守。
- **优缺点**：CC 已把 auto mode 设为默认并服务端化分类器（零分类开销但有 billed fallback 警告）；代价是分类器调用成本+误判风险。
- **超越点**：本地规则+authz-evidence 证据链先行，仅灰色地带才调小模型分类；每次 auto 决策 append 进 session JSONL 可审计回放。
- 来源：https://code.claude.com/docs/en/auto-mode-classifier-billing

### 5. 损坏会话自愈 + 明确终止路径
- **问题定义**：`session/validate.ts` 有校验，但“坏记录自愈、不可愈则清晰报错+定位提示以终结重试死循环”的恢复闭环待验证补齐（CC 曾无限重试 tool_use_id 400）。
- **优缺点**：resume 健壮性大幅提升；自愈若改写历史即破 append-only 与前缀缓存（M24 代价最高的一种）。
- **超越点**：自愈只走“标记跳过+桩记录”不改写字节（append-only 保住），resume 到最近完好轮界+暖前缀重放，并记 `cold turn expected` 断裂归因。
- 来源：https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md（2.1.274）

### 6. AGENTS.md 指令文件互通
- **问题定义**：项目指令生态正收敛到 AGENTS.md（CC 2.1.277 新增 fallback，Codex/Crush 原生）；wudao 需确认双读对齐，否则他工具写的项目指令我们读不到。
- **优缺点**：一行 fallback 逻辑极便宜、跨工具复用；代价是动态指令内容若混进 system 前缀需 memoized 处理。
- **超越点**：双文件读（AGENTS.md/CLAUDE.md 优先级可配）+ 指令文件变化时输出**前缀字节 diff 报告**——把“指令变了的缓存代价”显式声明，超 CC 的静默行为。
- 来源：https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md（2.1.277）

### 7. OTel 最小可观测面（带 harness 特有指标）
- **问题定义**：core 零 OTel 埋点（M11 backlog），多 agent 调度与生产部署无遥测。
- **优缺点**：CC 已加 effort span、managed_settings 事件，且专门修了“exporter 静默失败无告警”；代价是初始化与脱敏复杂度。
- **超越点**：span/事件带上**缓存命中率、压缩触发层级、reasoning token 占比**——把 wudao 独有的 M24 不变量与压缩经济学变成可观测指标，业界没有先例。
- 来源：https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md（2.1.274-275）

### 8. 增量 code review（hunk 级 + findings schema 校验）
- **问题定义**：无内置 review 命令/评审 agent（CC 有 /ultrareview 与多代理 Code Review）。
- **优缺点**：多代理评审找 bug 强；CC 自己踩坑——评审 agent 返回格式不齐会**静默丢分析**，超 100 条 review 的 PR 全量重审浪费。
- **超越点**：findings 走结构化 schema 校验（fail loudly 不丢）；干净 merge 只做 hunk 级增量重审；评审结果存为 session 分支可与代码变更对 diff 回溯。
- 来源：https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md（2.1.277 Code Review 节）

## 三、总观察（一条）

CC 8-9 月的修复清单里**约三分之一是 prompt-cache miss 类回归**——这从产业侧强验证了我们 M24“缓存命中是架构不变量”的路线正确性，且说明他们靠生产事故驱动、我们靠字节级断言前置，这一点上我们设计领先。引进项排序建议：**#2 信封与 #6 AGENTS.md（半天级）→ #3 fork 与 #5 自愈（周级）→ #4 auto 权限与 #7 OTel → #1 LSP 与 #8 review（弧级）**。