# 40 · 增量跟踪（已读项目新提交 + 新项目候选）

> 2026-12-12。Task1 = 五个高优项目自上轮调研以来（本轮调研时间：minimax docs 34/36/37 → 2026-12-11；docs 38/39 → 2026-12-12，均按本地 HEAD 读）的新机制提交。Task2 = GitHub 上不在参考库内的新 harness 候选。
> 纪律：参考仓只读未动——fetch 只更新 remote refs，工作树与本地分支未改。

## 1. 已读项目增量

### minimax-code — 无新提交
本地 HEAD `eccd4e06`（2026-12-10）= origin/HEAD，三轮调研（docs 34/36/37，12-11 完成）读的正是这个 HEAD。0.8.5 sync（`bafeb382`）与 arXiv 技术报告（`eccd4e06`）均已在库内版本覆盖。**Nothing new。**

### codex — 3,572 个新提交（2026-09-28 → 12-11），5 个新机制族
doc 38 读的是 9-28 HEAD。抽样（12-05 至 12-11，关键词全量 grep）后按机制族归类：

1. **Guardian（异步审查/审批子系统，全新）**：异步 scorer 的 elastic context budgeting（#66443）、prior-review 预算（#66993）、可配 denial thresholds（#66194）、checkpoint recovery 语义（#66624）、加密 MCP 调用的审查准备（#66308）、重叠审查的 v3 会话 fork（#66285）。「审查者也是 agent、其上下文有独立预算与弹性段」是全新架构面。
2. **Steering 队列 × 压缩边界**：`turn/steer`（#67261）+ 「auto-compaction 后首个请求里补发排队的 steers」（#66531）——压缩边界与 steering 的交互我们未编目。
3. **懒加载工具**：deferred tools 出现在 incremental tool updates（#67030）、按需发现 `request_user_input`/环境详情（#65952/#65950）、Code Mode 内推迟 current-time 工具发现（#66580）。
4. **凭据安全车道**：Seatbelt 凭据文件保护（#67262）、host 轮换期间保持掩码（#67043）、Bearer/Basic 文件凭据占位符（#66987）、HTTPS 代理代理凭据（#66968）、沙箱子进程内才装配命令环境（#67107）。
5. **压缩细节**：音频历史压缩至 Responses 输入上限（#66469）、独立子代理压缩不回报（#66839）、required compaction 走流重试策略（#66419）。
另：managed worktree 源信任与权限解耦（#66994）、skill catalog 按模型配置布局（#67076）。
> 3,572 个提交只做了关键词抽样；若要全量挖 Guardian/steer，建议单独一轮。

### opencode — 23,330 个新提交（09-28 → 12-11），2 个大件
1. **ai-rs：@opencode/ai 的 Rust 重写**（#69922–#70137 系列约 20 个 PR）：closed typed provider options、replayer、统一 Tool builder、agent loop、OpenAI Responses（HTTP+WS）、Bedrock/Azure/Vertex 全家。**repo 正在向 Rust 内核迁移**，TS 侧同步演进。
2. **Code Mode**（与 codex/pi 同名收敛，见下）：shell 命令批处理取代 parallel-tool 指引（#69826）、REPL 真 globalThis（#69834）、shell 超时即停（#69797）、truncated 标志（#69788）。
小件：cross-session tools（`session_tools` flag，#69582）、默认加载 MCP server skills（#69563）、Kong AI Gateway/LiteLLM/Portkey provider、cli-rs 子代理选择器+子会话 chrome（#69960）。

### pi — 5,678 个新提交（09-25 → 12-11），1 个大件 + p4 产品面
1. **Code Mode 车道**（最重要）：工具以代码调用——命名空间工具 `<noun>__<verb>`、工具自声明 code-mode namespace、`api()` vs `tool_search` 的 evals 对比（#7bfd08bd2）、REPL 状态无需 globalThis 的语义澄清（#6b26b3890）。
2. p4 桌面应用（产品层但含机制）：**steer-or-queue 到工作中的 agent**、kept terminals（连接断开后程序存活，`c4f758c56`）、prompt templates `/` 触发。durable：未打 tag 的 prompt section 接受任意非空 key（`72a81685f`）。
> **三家收敛信号**：codex / opencode / pi 在 2026 Q4 各自独立上了「Code Mode」（模型写代码编排工具，替代 N 次并行 tool_use）。这是 docs 34-39 未编目的新机制族，值得单独一篇研究笔记。

### hermes-agent — 61,079 个新提交（08-29 → 12-11），其中 feat/perf 4,721 个；内核机制 4 条，其余为产品面
fetch（--filter=blob:none，只动 refs）后全量过滤。近期提交大头是 plugin-catalog 收录与 Desktop/Web UI（占比极高，直接忽略）。内核相关新机制：
1. **缓存断裂归因遥测**（`36eac4b52b2`）：cold cache read 时点名「Hermes 的 prompt 在哪变了」——与我们 M24 前缀缓存不变量的「断裂归因」补偿同款，值得对读实现。
2. **段式 lineage 读取**（`32ca0c45913` + `5040bbf7e27`）：长 lineage 的最新页直接从最新 segment 读；压缩会话的 lineage 行按需转页。cursor 分页取代 offset（`a8215d9a750`）。
3. **session 拥有的孤儿分支回收**（`cfd03da7f15`）：worktree 分支按 owning session 回收，age 只是兜底——会话所有权优先于时间的老化策略。
4. **device="user" 工具路由**（`7887037d80b`/`c76de1819c5`）：网关可把特定工具调用路由到用户自己的机器执行，关闭执行时撤回设备而非断连。
另有：one-shot 启动 sessions-only gateway（`b2241955ecc`）、会话列表走 side reader（`8bef4ccb93d`）、包管理器按依赖波并发安装（`21ad7f733f8`）。

## 2. 新项目候选（GitHub，2025-2026，不在参考库）

| 项目 | URL | 数据（API 实测 12-12） | 为什么值得 | 建议 |
| --- | --- | --- | --- | --- |
| **Omp (oh-my-pi)** | github.com/can1357/oh-my-pi | **41.0k★** TS + Rust 核心（~55k 行），日推 | Pi 的重装 fork（Stencil Labs）：LSP/DAP 直接接入 harness、hindsight memory、hashline edits、time-traveling rules、subagents。与我们目标画像最接近且热度最高 | **clone，最高优先** |
| **Kimi Code CLI** | github.com/MoonshotAI/kimi-code | 8.4k★ TS，日推 | Moonshot 官方 TS harness：subagents、MCP/ACP、`mcode exec` 流式契约；国产推理模型原生适配（正中我们的差异化目标） | **clone** |
| **Qwen Code** | github.com/QwenLM/qwen-code | 31.3k★ TS，日推 | gemini-cli 深改 + Qoder 内核合并为 1.0 preview；4.1M 装机。适合挖「相对 gemini-cli 改了什么」 | clone（选择性读 diff） |
| Trae Agent | github.com/bytedance/trae-agent | 12.2k★ Python，**末推 2026-02（停滞 10 个月）** | SWE-bench test-time scaling 论文（75.20% Pass@1）配套 | 可选；停滞，低优先 |
| Qwen-Live-Harness | github.com/QwenLM/Qwen-Live-Harness | 324★ TS | 「把工作交给后台 harness（Qwen Code/Codex/CC/Gemini）」的 handoff 概念 | watch，暂不 clone |

未确认线索：DeepSeek "Deep Code CLI"（V4 配套，Node，多篇提及但 repo URL 未定位）；google-gemini/gemini-cli 历来不在库内（非新增，但若从未编目是个缺口）。

## 3. 一句话结论

增量侧真正的信号是 **Code Mode 三家收敛**（codex/opencode/pi）、**codex Guardian 审查子系统**、以及 **hermes 的缓存断裂归因遥测**；新项目侧首推 **Omp（41k★）** 与 **Kimi Code CLI（8.4k★，国产+TS）**。
