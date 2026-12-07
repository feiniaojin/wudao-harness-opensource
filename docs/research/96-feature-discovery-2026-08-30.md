# 96 · 特性发现扫描（2026-08-30，永续迭代重启首轮）

> 用户指令（2026-08-30）：「启动永续迭代优化，继续从其他的harness agent中，发现新特性并且移植过来。」
> 本轮 = R1 参考拉取（16 仓：11 有更新 / 4 最新 / 3 补拉成功）+ 双路发现扫描（生产 TS 路 + Py/Go/SDK 路，各一 Explore 子代理，只读）。
> 底图核对先行：wudao 已具备 permissions 分层 / compaction 管线 / role roster / workflow+MEA+journal / peer 协议 / teams / memory+dream / monitor / CJK 检索 / 38 斜杠命令 / 21 core 工具 / docker 沙箱 / /cost 估算 / fork-session / cold-cache 预警——以下候选均经"wudao 确实没有"核实（grep + 对照源码）。
> 证据路径前缀：`CC=` claude-code-sourcemap/restored-src/src，`PI=` pi/packages/coding-agent/src，`DSH=` deepseek-harness/packages，其余为各仓根相对路径。

## P0 · 首轮移植批（低风险高价值，S/M 工作量）

| # | 特性 | 一句话价值 | 证据 | wudao 落点 | 量 | 风险 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **per-turn cache 浪费归因通知** | 每轮显示"这轮浪费 N token/$X，因 idle>TTL / 换模型"——M24 缓存不变量变成用户可见的钱账 | PI `core/cache-stats.ts:8,11,14-23`（TTL 5min / 1024 噪声底 / CacheMiss{missedTokens,missedCost,idleMs,modelChanged}）+ `modes/interactive/interactive-mode.ts:3311,3692-3696` | `packages/cli/src/cache-report.ts`（cold-cache.ts 旁），消费既有 onUsage 通道 | S/M | providers 多家 usage 字段差异 |
| 2 | **MCP resources 面** | MCP 服务器的 resources（文件/模板/数据）对模型可用，不止 tools | CC `tools/ReadMcpResourceTool/ReadMcpResourceTool.ts:25` + ListMcpResourcesTool | `packages/cli/src/mcp/tools.ts` + json-rpc 加 resources/list、resources/read，结果套 output-caps | S/M | 低 |
| 3 | **HTML 会话导出** | 可分享带主题、折叠工具调用的 HTML transcript | PI `core/export-html/index.ts:15-17`（ToolHtmlRenderer 每工具自定义渲染）+ template/assets | `packages/cli/src/commands/export.ts` 加 html 分支 | S | 低 |
| 4 | **钱包余额 + 跨会话花费账本** | 状态栏实时余额 + 按 model×usage×pricing fingerprint 聚合的持久账 | DeepSeek-Reasonix `internal/billing/balance.go:1-9`（无 balance_url 静默跳过）+ `ledger.go:11-30` | providers 加 pricing catalog + balance 端点声明；`.wudao` 下账本走 onUsage | S | 仅 DeepSeek 有文档化 balance API，其余 graceful omit |

## P1 · 第二批（M 工作量）

| # | 特性 | 价值 | 证据 | 落点 | 风险 |
| --- | --- | --- | --- | --- | --- |
| 5 | **工作区信任门**（双路交叉主题：pi trust + CodeWhale 章程属同族） | cd 进陌生仓库，repo 携带的 skills/hooks/settings 先过信任决策——防"克隆即注入" | PI `core/trust-manager.ts:30-41,191` + `interactive/components/trust-selector.ts` | 新 `cli/src/trust.ts`，gate 在 skills/plugins/hooks/settings 加载前（现无条件加载，skills.ts:7-14） | 首访摩擦；需持久化决策 + 逃逸口 |
| 6 | **网关投递账本** | 最终回复在"生成完成→平台 ACK"间崩溃即无痕丢失；pending/attempting/delivered 三检查点 + 启动 sweep 重投（recovered 标记，at-least-once 诚实） | hermes-agent `gateway/delivery_ledger.py:1-40`；对照 slack-channel.ts:191,324 裸 postMessage 零追踪 | slack 包加小账本包在 postMessage 外围 | 账本失败不得阻塞发送（best-effort 纪律） |
| 7 | **顶层 worktree 工具** | 一句"在 worktree 里做"，主会话整体切隔离工作区（keep/remove） | CC `tools/EnterWorktreeTool/prompt.ts:3-19` + ExitWorktree | core/src/tools 新工具 + cli 运行时；子 agent 层已有（agents/core-bind.ts §D），delta 仅主会话交互面 | 低 |
| 8 | **Mermaid 终端渲染** | 模型画的架构图在 TUI 真成 ASCII 框线图 | PI `modes/interactive/components/mermaid.ts:1-30` | `cli/src/tui/markdown.tsx` mermaid 块分支 | 依赖 grok-mermaid 需 vendor 审查 |

## P2 · 大弧（M/L，按需排期）

| # | 特性 | 价值 | 证据 | 备注 |
| --- | --- | --- | --- | --- |
| 9 | **LSP 代码智能工具**（双路交叉确认 ↑价值） | definitions/references/hover/call-hierarchy 替代盲 grep | CC `tools/LSPTool/prompt.ts:3`（9 操作）+ DSH `lsp/README.zh.md:12,31`（按扩展名选 provider、三包拆分）+ OpenHarness `src/openharness/tools/lsp_tool.py:1-35` | 工具定义 byte-stable 不破 M24；语言服务器生命周期是主风险 |
| 10 | **对话级 rewind + 范围选择器**（双路交叉确认） | /rewind 升级三档：只文件 / 对话到某轮 / 从某轮 fork 重试 | CC `components/MessageSelector.tsx:96,102,142` + Reasonix `internal/cli/rewind.go:13-23`、`internal/checkpoint/checkpoint.go:1-12` | 与 M52/M53 压缩边界对齐；原件字节不动（fork 副本上截断） |
| 11 | **Sentinel 无人值守升级回路** | stuck 分类器（continue/needs_human/done 单发 LLM）+ 带外人工回信 HMAC 路由回挂起 run | hive `core/framework/sentinel/classifier.py:1-13,32-34` + `manager.py:12-16` + `token.py:1-16` | 与 ask-reviewer 分工（授权 vs 停滞）；挂起语义过 M24 |
| 12 | **持久 PTY 终端工具** | shell 状态跨工具调用存活，跑交互式 CLI/长驻服务 | DSH `terminal/README.zh.md:12,41` | stdin 安全面最大，复用 run-command 沙箱姿态 |
| 13 | **条款级批准的用户章程** | 模型只能 SUGGEST 条款，人类批准（digest 防陈旧）后进 cache 稳定前缀 | CodeWhale `crates/config/src/user_constitution.rs:1-37` | 与 #curator 联动；schema 演进需迁移 |
| 14 | **Skill 策展人** | 后台 aux-model 定期评审 agent 自建技能：归档/合并/修补，永不自动删除 | hermes-agent `agent/curator.py:1-22`（四硬不变量） | v1 只做"归档建议+人工确认"；挂 run-settle 接缝（报告 84） |
| 15 | **OTel 导出** | turn/tool/span+usage 直进 Jaeger/Langfuse | Strands `strands-py/src/strands/telemetry/tracer.py:1-10` + HarnessX `tracing/otel_tracer.py:15-31` | 可零依赖手写 OTLP HTTP/JSON；redaction 先行 |
| 16 | **MCP OAuth 流** | 需 OAuth 的远程 MCP 从"装了连不上"变可用 | CC `tools/McpAuthTool/McpAuthTool.ts:38-50`（伪工具占位→回调换真工具） | 本地回调服务器与 token 存储安全 |
| 17 | **Vim 输入模式** | 终端模态编辑（motions/operators/text-objects） | CC `src/vim/{motions,operators,textObjects,transitions}.ts` + `commands/vim/index.ts:4` | input-state 状态机改造面大 |
| 18 | **A2A 协议服务端** | wudao agent 发布为标准 A2A agent（AgentCard/TaskStore/push） | Strands `strands-py/src/strands/multiagent/a2a/server.py:1-30` | 纯前瞻投资，生态需求定 |
| 19 | **ACP 服务器面** | 标准协议进 Zed/Neovim 生态 + 跨 harness 互操作 | DSH `acp/README.md:12,34` + CCB `packages/acp-link` | 协议面维护与权限语义映射 |
| 20 | **RL 轨迹一等公民** | 轨迹=显式 Δz_t 状态差分+奖励+PRM，配 verl/slime 直通训练 | HarnessX `harnessx/core/trajectory.py:28-50` + `rl/task.py:68-78` | 格式一次定稳；不改 loop 主路径（旁路读 JSONL） |

## 已核否决（防重复扫描）

- **TS 路**：CC 后台任务族（wudao agent_await/status/cancel 已覆盖）、ToolSearch（core/src/defer.ts 已有）、CC fast/thinkback/buddy/voice（订阅/噱头）、usage 5h block（Anthropic 计费制）、pi session-query-sqlite（/search 已有）、CCB remote-control/cloud-artifacts/weixin（自有 server/web/slack 同位，重造非移植）、open-harness React SDK（分发策略非特性）。
- **Py/Go 路**：langroid done_sequences DSL（workflow scorers+MEA 已覆盖终止语义）、hive 任务提醒 hub（task-focus 已落）、OpenHarness personalization（memory/dream 覆盖）、hermes turn_lease（并入 #6 风险项）、hive 社交限速器（领域特定）、OpenHarness docker 沙箱（已有同款）、better-harness 5 维（M48 已移植）。

## 执行纪律（沿既有）

TDD（RED→最小修复→复验）；聚焦测试（全量/打包待用户明示）；git 显式路径；参考项目只读；subagent ≤3；每弧落 ledger。P0 四项先行，每项独立弧。
