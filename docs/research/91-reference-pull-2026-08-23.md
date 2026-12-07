# 91 — Reference pull + incremental findings (r6)

**日期**: 2026-08-23 · **Agent**: r6 reference-pull · **范围**: 全部 28 个参考项目 `git pull --ff-only`（跳过 4 个重复项与 `wudao-harness/` 自身），对新增 commit 做零信任增量调研（读 diff，不信 commit message）。

**网络说明**: 本轮 github.com 直连超时（curl 28 / HTTP2 framing），系统代理 `127.0.0.1:10808` 可用。所有 pull 走 `git -c http.proxy=http://127.0.0.1:10808 pull --ff-only`（逐命令注入，未改任何持久 git 配置）。前 2 次直连失败的项目（CodeWhale、DeepSeek-Reasonix）走代理后成功。**最终 0 个 pull 失败**。

**总量**: 28 pulled / 11 updated / 17 unchanged / 0 failed。

## 项目总表

| 项目 | 更新? | old → new HEAD | 一行主题 |
| --- | --- | --- | --- |
| CodeWhale | 否 | 75dca2cfb | — |
| **DeepSeek-Reasonix** | 是 (17) | b1f60c813 → b9cf32f81 | 官方 DeepSeek vision SKU + 独立视觉模型 fallback 链 + 桌面 transcript 修复 |
| HarnessX | 否 | bf5f199 | — |
| OpenHarness | 否 | 9b2efd7 | — |
| **ai-agent-book** | 是 (7) | 536ddcf6 → 85ec98f1 | 文档修缮（死链/链接重排）+ Ch5 "为什么是七个工具" + star-history 改 GraphQL |
| awesome-agent-harness | 否 | 6eafe16 | — |
| **awesome-harness-engineering** | 是 (2) | 515197d → 4af982a | 清单加 2 条链接（Google zero-trust ADK 安全指南、Comet） |
| **better-harness** | 是 (21) | a905242 → 32e1852 | Studio artifact 渲染器/外部 provider 运行时（642 行 ADR）+ dsh skill discovery 决策 |
| claude-code | 否 | d010f772 | — |
| claude-code-sourcemap | 否 | a8a678c | — |
| **codex** | 是 (29) | 51ebf5b184 → 1e6185e522 | Guardian 同步审查/托管 deny-read 存续、turn suspension、executor Stop hooks E2E、MCP 连接状态 |
| **deepagents** | 是 (11) | f954cde37 → 23b83ad50 | Auto 审批模式跨会话持久化（含"为何未恢复"通知）、ask_user 参数 pydantic 化、TUI 修缮 |
| deepseek-harness | 否 | b150a551b8 | — |
| harness | 否 | cceac68 | — |
| harness-books | 否 | fbf2b43 | — |
| harness-engineering | 否 | 226c8d3 | — |
| **harness-sdk** | 是 (2) | f6765ab42 → 1fd743a7f | evals v1.2.0 changelog 回填 + CI 依赖 bump（无代码语义变化） |
| **hermes-agent** | 是 (163) | 2584b7c4ec → 7a54ab22e6 | GLM-5.3 分级 reasoning_effort 实测、压缩拒绝后 prune runway 回滚、loop watchdog 旋钮、toolCallId 去重、gateway 控制套接字 |
| hermes-desktop | 否 | 3aaadb0 | — |
| hive | 否 | 54fd8db4 | — |
| **langroid** | 是 (15) | e0c2a343 → 0e3e432b | 上下文溢出三级处理（缩输出→均匀截断→放弃）、Task 墙钟预算、历史快照 JSON 导入导出、MCP 工具命名空间 |
| learn-claude-code | 否 | f9e8b28 | — |
| learn-harness-engineering | 否 | e205c6f | — |
| mini-pi | 否 | e07a248 | — |
| **nanobot** | 是 (9) | 1fe36d5d → 3852956a | turn 可观测统一（usage 语义：request_count/context_tokens）、delta 只作传输不作持久化、cron 心跳退役 |
| open-harness | 否 | 026e8d9 | — |
| opencode | 否 | 3a31c4e (dev) | — |
| **pi** | 是 (9) | f4585b8be → a1f955e9f | CLI `--` end-of-options、启动性能（20 门常用语法先行、其余首帧后懒加载）、Node 运行时打包 |

## 更新项目的增量发现

### hermes-agent（163 commits，其中 ~80% 为 gateway/desktop/平台噪音）

**H1 · GLM-5.3 分级 reasoning_effort 词汇表（实测验证）— 取（本轮第 1 优先）**
`30f9955a44` + `01d8562fce`。GLM-5.3 在 `api.z.ai/api/coding/paas/v4` 上**原生接受分级 `low/medium/high/max` 的 `reasoning_effort`**（issue #91789，2026-08-21 实测：推理 token 单调缩放 low=4 / medium=11 / high=98 / max=125，无 400）；GLM-5.2 只有 `high/max` 两档。hermes 之前把 5.2 的两级词汇表套给 5.3，静默把 low/medium 改写成 high。
- 证据: `plugins/model-providers/zai/__init__.py`（`GLM53_EFFORTS=("low","medium","high","max")`、`GLM53_OVERRIDES={"xhigh":"max"}`、`_is_glm_5_3()` 按模型选词汇表）；`agent/reasoning_effort.py`（+7）。
- 对 wudao: `packages/providers/src/config.ts:69-79` 的 glm profile 现在是 `thinkingLevelMap:{low:"disabled",medium:"disabled",high:"enabled",max:"enabled"}` + `supportsReasoningEffort:false`（bigmodel.cn 无 rider）。若用户走 zai coding 端点配 GLM-5.3，这个折会把 low/medium 折成 disabled——正是 hermes 修掉的静默错配。
- **做法**: 给 profile 增加按模型版本覆盖词汇表的缝（或 glm-zai 端点变体），GLM-5.3@zai 走分级 rider。**注意**: hermes 的实测是 zai 端点；wudao 默认 `open.bigmodel.cn` 的行为未验证，上线前必须实测（wudao 有 `packages/evals` 可承载该确定性验收）。

**H2 · 压缩"会变大"拒绝必须回滚 prune runway — 取（缓存不变量卫生）**
`4c76ec81a9`。`compress_context` 的 anti-growth guard 拒绝压缩结果、保留原 transcript 时，原 transcript 的**缓存前缀是完好的**，但 `compress()` 的成功尾部已把内存里的 `_proactive_prune_rearm_tokens` 清零——导致下一轮 proactive prune 立即改写历史、**在没有应许重生长间隔的情况下打断 prompt cache**（#91830）。修法：拒绝路径用 attempt snapshot 恢复 runway（磁盘副本从未被清，恢复即对齐）。
- 证据: `agent/conversation_compression.py:3460-3482`（restore 注释把缓存代价讲得极清楚）+ 新测试 `tests/agent/test_would_grow_refusal_runway.py`。
- 对 wudao: 这正是 CLAUDE.md M24 的"任何改写历史的特性必须声明其缓存代价与补偿"在**失败路径**上的补丁。`packages/core/src/compaction.ts` 的守卫应对照检查：所有"保留原历史"的退出路径（拒收/中止/异常）都不得留下乐观清零过的内存节流状态。测试模式（snapshot → refuse → restore）可直接照抄。

**H3 · loop-liveness watchdog 容忍瞬断 — 舍（记录给 server 包）**
`aa08cb8ccb` + `3616145723` + `8ee0103ea2`。三旋钮：`loop_watchdog_probe_interval_s=30`、`loop_watchdog_probe_timeout_s=10`、`loop_watchdog_max_strikes` 3→8（容忍 60-120s 的重连停顿，真死锁仍升级重启）。证据: `gateway/config.py`、`gateway/shutdown_watchdog.py`。wudao 目前无常驻 daemon；`packages/server` 将来做多实例/长驻时再取。

**H4 · toolCallId 运行时边界去重 — 舍（核心不需要，web/TUI 记一笔）**
`9f8dca34dc` + `40f3e58f6d`。同一条 assistant 消息里两个 `tool-call` part 共享 `toolCallId` 会把 assistant-ui 渲染器 crash-loop（#87857）；修法 `withUniqueToolCallIdsWithinMessage` 在运行时仓库边界防御性重命名，干净时保持恒等（缓存不受影响）。证据: `apps/desktop/src/lib/chat-messages/tool-parts.ts:50`、`apps/desktop/src/app/chat/runtime-repository.ts:60-70`。wudao core 是单一生产者、ID 自己生成，不需要；`packages/web`/TUI 渲染外来消息时是同款风险。

**H5 · skills_guard `--host` 误报 — 舍（M8 安全扫描落地时再取）**
`13f4cfebfa`。DNS 外泄正则 `\b(dig|nslookup|host)\s+...` 误伤 `llama-server --host 127.0.0.1 --port $PORT`；修法负向后行断言 `(?<![-/])\b(dig|nslookup|host)`。证据: `tools/skills_guard.py:3`。教训一句话：**安全正则要防"标志名伪装成命令"**。

**H6 · bot-mode `message_agent` 工具（agent-to-agent DM）— 舍**
`e26d91dc11`（`tools/bot_mode_dm.py`，384 行）+ `729782d058`（@mention 中间件"只识别不投递"）。多 agent 消息路由的产品形态与 wudao 当前 M9 边界不同，记录形态即可。

### codex（29 commits）

**C1 · 托管 deny-read 规则在权限更新中存续 — 取（M8 加固范式）**
`ad9e8097fd`。app-server 更新 sandbox policy 的路径改为：`clone permissions → set_legacy_sandbox_policy() → 读回 effective_permission_profile()`，取代旧的"can_set + 从运行时权限重建 profile"。要点：**不可信的更新路径不能重建出绕过托管（组织下发）deny-read 规则的 profile**——规则在 set 内部被强制保留。证据: `codex-rs/core/src/config/mod.rs`（+114/-，`set_legacy_sandbox_policy`/`effective_permission_profile`）、`codex-rs/core/src/request_processors/command_exec_processor.rs:22`（简化）、测试 `codex-rs/app-server/tests/suite/v2/command_exec.rs:113`（`command_exec_enforces_managed_deny_read_requirements`）。
- 对 wudao: M8 五层管线的"deny rule 在最前、survive bypass"之外还有第二面：**任何运行时改权限的 API（mode 切换、规则 upsert）都必须走"改→读回生效视图"而非"重建"**，托管规则在写路径内保序。

**C2 · 未完成 root turn 的"suspension"第三态 — 取（session/runtime 演进项）**
`4f39251a01`。`suspend_turn_and_shutdown`：flush 历史 → 停活跃任务 → 关 history writer → 关 session，**不写 terminal turn event**；有活跃后代 agent 子树时拒绝（`HasLiveDescendants`）。语义：turn 既非 complete 也非 aborted，可被另一个 runtime 以**同一 turn ID** 接管恢复。证据: `codex-rs/core/src/session/turn_suspension.rs:16-60`（flush 在 cancel 之前，"flush 失败则原 turn 继续跑"）、`codex-rs/core/src/codex_thread.rs:46`、`codex-rs/protocol/src/turn_input.rs`（`SuspendTurnOutcome`）。
- 对 wudao: `packages/core/src/loop.ts:296` 的 Terminal transition 目前是 complete/aborted 二元。多实例（server 包）接管场景需要同款"suspended"reason + resume 语义；append-only JSONL（`packages/core/src/session/store.ts`）天然支持（不写终止事件即未终止）。排队到 server/多实例里程碑，不进 core 现改。

**C3 · 提权命令强制同步 Guardian 审查 — 取（原则）/ 舍（实现）**
`dbe9dac1ae`。`require_escalated` 的命令**即使非重试也必须全量同步 Guardian 审查**，且绕过 extension approval 与 Guardian V2 快捷路径——宽权限请求不能被任何"快捷放行"层短路。证据: `codex-rs/core/src/guardian/review.rs:319-340`（`requires_synchronous_review = retry.is_some() || escalated`）。原则（**高权限请求跳过一切快捷白名单**）可入 M8 的管线顺序论证；Guardian 本身是 OpenAI 侧产品，不取。

**C4 · 细粒度 sandbox 审批走共享策略检查 — 舍（记录）**
`9445ef227e`。`exec_command.rs:283` 改用 `prompt_is_rejected_by_policy(...)` 而非硬编码 `AskForApproval::OnRequest` 匹配，使 granular `sandbox_approval` 开启时提权命令能弹审批、关闭时仍拒绝。单一策略源的思想与 wudao 已有做法一致，无新可取。

**C5 · 其余 — 舍**
executor Stop hooks E2E（`677cfee000`，426 行测试：hook 载有 session/thread/turn/model/request 元数据、跨 executor 拒绝）——wudao hooks 设计已有等价物，测试体裁可参考；MCP 连接状态上报（`343074d420`，`McpServerConnectionStatus` schema）——MCP 到 M11 再看；Guardian 审查随工具调用取消（`6143217c67`）/异步评分复用（`9949c9eafa`）——Guardian 专属；Bedrock setup、browser/computer-use 配置、`/copy` response target、TUI 光标——产品面。

### langroid（15 commits）

**L1 · 上下文溢出三级处理 — 取（reactive 压缩接口的参考实现）**
`3ea92103`。发请求前检查 `history_tokens + max_output_tokens > context`，按序：**(1)** 先缩请求输出长度到 `chat_context_length - history - CHAT_HISTORY_BUFFER(300)`，若仍 ≥ `min_output_tokens(64)` 则不动历史；**(2)** 否则压历史，`context_overflow_strategy` 二选一：`"truncate"`（**把需要削减的 token 均匀分摊到所有合格消息**，保持消息序列不动——对要求严格 USER/ASSISTANT 交替的 API 至关重要；system 消息与最后一条 user 永不动，截断消息加 `... [Contents truncated!]` 标记，最旧优先）或 `"drop_turns"`（整轮丢弃：一条 USER 起到下一条 USER 之前）；**(3)** 仍不够则抛带可操作建议的 ValueError。证据: `langroid/agent/chat_agent.py:71`（buffer）、`:190`（策略 literal）、`:1910-1917`（缩输出优先）、`:1931`；设计文档 `docs/notes/context-overflow.md`（91 行）；449 行测试 `tests/main/test_context_truncation.py`。
- 对 wudao: M7 的 reactive 层目前"留接口"。这份是同类里把**边界消息保护 + 均匀分摊 + 输出预算优先**讲得最清楚的实现，适合作为 reactive 层的规格参考（不必抄代码，抄三级顺序与保护规则）。

**L2 · Task 协作式墙钟预算 — 取-minor（runner 控制旋钮）**
`b4a7b966`。`max_time`（墙钟秒，NaN 拒绝）：`monotonic()` 起点，**每步完成后**检查，超了置 `StatusCode.TIMEOUT` 退出；关键是超支后**连 strict-result 的 schema 重试也跳过**（预算耗尽时不发起新 LLM 调用）。证据: `langroid/agent/task.py`（+73）、626 行测试。对 wudao: `packages/core/src/runner.ts` 可加同款每步协作检查（非抢占），与现有 abort 信号正交。

**L3 · 便携聊天历史快照（JSON 导出/导入）— 舍（记录）**
`0e25ccaa`。`chat_agent.py`（+192）export/import 全量历史快照，671 行测试。wudao 的 append-only JSONL 本身就是便携格式；导入侧属于查看器/evals 工具职责，暂不取。

**L4 · MCP 多服务器工具命名空间 — 取-minor（M11 落地时）**
`300285ee`。多 MCP server 工具同名冲突用命名空间前缀解决，`chat_agent.py` + `tools/mcp/fastmcp_client.py`。MCP 里程碑时回看。

**L5 · 其余 — 舍**
video_url 内容部件、Milvus 向量库、BM25/模糊阈值、Gemini 模型名路由修复、markdown 长围栏解析——非 harness 内核。

### pi（9 commits）

**P1 · CLI `--` end-of-options — 取-trivial**
`74786a748`。`packages/coding-agent/src/cli/args.ts`：遇到 `--` 后剩余参数全部按位置参数处理（`@file` 仍展开为文件），`--help` 等不再误读。回归测试 `test/suite/regressions/7269-cli-end-of-options.test.ts`。wudao CLI 参数解析长了以后照做（含回归测试）。

**P2 · 语法高亮懒加载 — 取-minor（TUI 启动性能）**
`cec3a91c0` + `faecac2ca`。只预载 20 门常用语言，**首帧 `renderNow()` 之后再后台加载其余语法**、完成后 invalidate 重绘。证据: `packages/coding-agent/src/modes/interactive/interactive-mode.ts`（renderNow → `void loadAllHighlightLanguages().then(invalidate)`）、`src/utils/syntax-highlight.ts`。对 wudao: M10 Ink TUI 若带高亮，同款"首帧优先、重资产后台"模式。

**P3 · Node 运行时打包进安装器 — 舍（分发里程碑再看）**
`7d4c0e05d` + `scripts/build-coding-agent-bundle.mjs` + `packages/tui/src/native-module-path.ts`（原生模块路径解析配套）。分发策略问题，wudao 未到。

**P4 · 精简打包期依赖（`a1f955e9f`）、安装工件修复（`39d869f02`）、托管状态文件权限保持（`c49906ec7`）— 舍/记录**。权限保持一条在 wudao 做状态文件权限加固时可回看。

### deepagents（11 commits）

**D1 · Auto 审批模式跨会话持久化 + "为何未恢复"通知 — 取-minor（CLI 权限 UX）**
`3ac059e15`。选定的审批模式持久化到 config manifest（`save_recent_startup_mode`），下次启动恢复；**不恢复时必须解释**：通知门拒绝恢复存储值、或 sandbox 使 Auto 不可用，两条路径都弹"Auto is unavailable with a sandbox; starting in Manual."级别的 warning。证据: `libs/code/deepagents_code/app.py`（`_persist_startup_approval_mode`、`_notify_auto_mode_not_restored`）、`model_config.py`（notice 消费 `consume_recent_auto_not_restored_notice`）、288 行测试。
- 对 wudao: 原则——**权限模式被静默降级 = 用户感知为"没记住偏好"**。wudao CLI 恢复 permission mode 时若被策略/安全检查压制，要显式说明原因。

**D2 · ask_user 参数校验 pydantic 化（`d5005d3cc`）、`editable` trace 元数据（`23b83ad50`）、TUI 修缮（Shift+click 选择、modal 导航标准化、通知中心合并）— 舍**。wudao 工具已有参数校验；TUI 细节到 M10 再看。

### DeepSeek-Reasonix（17 commits）

**R1 · 官方 DeepSeek vision SKU + 可配视觉 fallback 模型 — 舍（attachments 成长后回看）**
`b1091fdd0`→`53f11f519`→`ffe9885f5`。两条线：(a) 官方 DeepSeek 视觉 SKU 按文档格式发图；(b) 设置项 `visionModel`（含 `"auto"` 解析）作为**独立图像理解 fallback**——主模型无视觉能力时图片走副模型。证据: `desktop/settings_app.go`（`SetVisionModel`）、`desktop/frontend/src/components/SettingsPanel.tsx`、`internal/provider/image.go`。wudao 已有 `packages/core/src/attachments.ts` 与 `packages/providers/src/models.ts` 的 `TEXT_AND_IMAGE` 能力矩阵；将来"文本推理主模型 + 廉价视觉副模型"的组合路由是一个真实产品点，现在不做。其余（transcript 闪烁、lint、release notes）— 舍。

### better-harness（21 commits）

**B1 · Studio artifact 运行时与外部 provider ADR — 舍（记录给 web 包）**
`c5fbc82`（`docs/adrs/studio-artifact-runtime-and-providers.md`，642 行）：markdown/mermaid/React 组件 artifact 的统一渲染器（`1d7297d`、`eb6d99c`）+ 外部 artifact provider SDK 与边界收紧（`00c498f`、`f8b5b4a`）。wudao `packages/web` 做产物面板时的现成参考，非本轮。
**B2 · dsh skill discovery 决策（`6f3081b`，`docs/adapters/decisions/2026-08-22-99-deepseek-harness-skill-discovery.md`）— 舍**。这是 better-harness 把自己的 skill 塞进 DSH 的 `customSkillDirs` 的信任/调用契约；对 wudao 的价值是间接的：它逐条锚定了 deepseek-harness skill 体系（`packages/skill/skill-filesystem/src/index.ts` 的 FileSystemSkillProvider/root 排序）的读法，M11 做 skills 时按图索骥。其余（intent 关联分析、commit history 虚拟化、发布修缮）— 舍。

### nanobot（9 commits）

**N1 · turn usage 语义：request_count + context_tokens 作为"仪表" — 取-minor**
`48eea293`。`nanobot/agent/runner.py` 的 `_accumulate_usage`：`request_count` 每次 +1；**`context_tokens` = 最近一次请求的 prompt_tokens（gauge，不是累加）**；其余（completion 等）累加。这正确区分了"当前上下文多大"与"这轮一共烧了多少 token"——直接累加 prompt_tokens 会把历史重复计费部分错当上下文规模。对 wudao: `packages/core/src/loop.ts:536-583` 已有 usage anchor/校准，但对外（CLI 状态条/evals）若展示"上下文占用"，应采用 gauge 语义并加 request_count。作者贡献墙/文档（5 commits）— 舍。
**N2 · delta 只是传输层，持久化只存完成段 — 舍（wudao 已是此形态，引一句话）**
同 commit 的 `nanobot/webui/transcript.py`：`prepare_and_append_stream_event` 注解每个流事件但**只持久化完成段**——"retaining each token-sized chunk would turn rendering cadence into disk-write cadence"。wudao 的 JSONL 按 message 追加，天然合规；这句话值得进 wudao 的 session 文档作不变量表述。
**N3 · cron 心跳/梦想任务禁用时退役（`e5718d4d` 等 2 commits）— 舍**。wudao 无 cron 常驻（yet）。

### harness-sdk / ai-agent-book / awesome-harness-engineering

- **harness-sdk**（2 commits）: evals v1.2.0 changelog 回填（`1fd743a7f`）+ CI typescript 依赖 bump（`44b4dffd5`）。无代码语义变化 — 舍。
- **ai-agent-book**（7 commits）: Ch5 新增"为什么是七个工具"小节（`1057b783`，13 语言同步）——一句话立场：单 Bash 理论够用（Codex 即如此），拆七件是为了让人看懂能力边界；这**就是** wudao builtin-tools 的既有立场（拆 read/write/edit/grep/glob/bash），无新可取 — 舍。其余是死链修复与 star-history 改 GraphQL 增量拉取（CI 工程）— 舍。
- **awesome-harness-engineering**（2 commits）: 加 Google zero-trust ADK agent 安全指南与 Comet 链接（`4af982a`）。链接级 — 舍；M8 深研时可读该指南。

## Import queue（按价值排序，top 5）

| # | 候选 | 来源 → wudao 落点 | 量级 |
| --- | --- | --- | --- |
| 1 | **GLM-5.3 分级 reasoning_effort 词汇表**（zai 端点实测 low/medium/high/max，GLM-5.2 才是 high/max 两档） | hermes `plugins/model-providers/zai/__init__.py` + `agent/reasoning_effort.py` → `packages/providers/src/config.ts:69-79`（glm profile 增加按模型/端点的词汇表覆盖；bigmodel.cn 未验证，须实测后放开） | 小 diff + evals 验收 |
| 2 | **reactive 上下文溢出三级规格**（缩输出优先 → 均匀截断/整轮丢弃（护 system+末轮、保交替）→ 带建议的报错） | langroid `docs/notes/context-overflow.md` + `langroid/agent/chat_agent.py:190,1910-1931` → `packages/core/src/compaction.ts` reactive 层规格（M7 留的接口） | 规格参考 + 测试 |
| 3 | **压缩拒绝路径的状态回滚不变量**（"保留原历史"的退出不得残留乐观清零的节流/runway 状态；snapshot→refuse→restore 测试模式） | hermes `agent/conversation_compression.py:3460-3482` + `tests/agent/test_would_grow_refusal_runway.py` → `packages/core/src/compaction.ts` 守卫审查 + 对应测试 | 审查 + 小修 |
| 4 | **权限更新走"改→读回"，托管 deny 规则不可被重建路径洗掉** | codex `codex-rs/core/src/config/mod.rs`（`set_legacy_sandbox_policy`/`effective_permission_profile`）+ `app-server/tests/suite/v2/command_exec.rs` → wudao M8 权限写路径（mode 切换/规则 upsert 的不变量测试） | 设计+测试 |
| 5 | **turn "suspended" 第三终态**（flush→cancel→不写 terminal event→同 ID 可被另一 runtime 接管；活跃后代拒绝） | codex `codex-rs/core/src/session/turn_suspension.rs:16-60` → `packages/core/src/loop.ts` Terminal reason 扩展 + `packages/core/src/session/store.ts`（server/多实例里程碑排期，不急） | 暂记录 |

**候补（本轮记账、不排批次）**: pi `--` end-of-options 与语法懒加载（M10）；deepagents 审批模式持久化+降级说明（CLI UX）；langroid max_time 协作预算与 MCP 命名空间（runner / M11）；nanobot usage gauge 语义（`loop.ts` usage 对外展示时）；hermes watchdog 旋钮（server 常驻时）；hermes skills_guard 负向后行断言与 tool-parts 运行时去重（M8 扫描 / web 渲染防御）。

**方法论备忘（给下轮 r7+）**: better-harness 也在做同款"参考拉取→ADR→实现"循环（其 `docs/adapters/decisions/` 目录），其 ADR 体裁（Traceability: Spec ID / Story / Status: Implemented 开头）值得 wudao 的 docs/specs 借鉴。pull 需走 `git -c http.proxy=http://127.0.0.1:10808`（直连超时）。
