# 90 — Persona 指纹调研（五家）

> 本文是 persona 层五个内置 persona 的**唯一数据来源**（Task 4 据此编码）。
> 纪律：每行值都来自下方标注的 file:line 或 URL，均可重跑验证；无出处的值一律不写。
> cursor 一节全部标注 `community-reverse-engineered`，只收录 ≥2 个独立社区来源交叉确认（或明确标注单来源）的条目；无法核实的项记"未定"。

## 钉定版本（全部于 2026-08-23 核验）

| 客户端 | 钉定 | 出处 |
|---|---|---|
| claude-code | sourcemap commit `a8a678cb6244e6770e1e421767ff0987a1d95549`；npm 包 `@anthropic-ai/claude-code` `2.1.88` | `git -C claude-code-sourcemap rev-parse HEAD`；`claude-code-sourcemap/package/package.json:2-3` |
| codex (codex-rs) | 工作区克隆 HEAD `51ebf5b1842d44a8e2c955e8b5cd2a589d41e71e`（2026-08-21，`Truncate Guardian instructions…(#39985)`）；workspace `version = "0.0.0"`（rolling dev，发布版本走 tag） | `git -C codex rev-parse HEAD`；`codex/codex-rs/Cargo.toml:140-141` |
| deepseek-harness (dsh) | HEAD `b150a551b8d465e31e418e1b2eaf5e79bbb7d28e`（2026-08-21，release/dsh-0.1.1-rc.2）；UA 版本取自包清单 `0.1.1-rc.2` | `git -C deepseek-harness rev-parse HEAD`；`deepseek-harness/packages/llm/llm/package.json:4` |
| opencode | 新克隆 commit `3a31c4ea801915c0b050df4b3842997ea62b6e93`（2026-08-22，`fix(app): keep model provider headers visible (#44115)`）；包版本 `1.18.21` | `git -C opencode rev-parse HEAD`；`opencode/packages/opencode/package.json:3` |
| cursor | 闭源；社区逆向资料读取于 **2026-08-23**。逆向目标版本：Cursor IDE **v2.6.22**（eisbaw 仓库自述） | 见 cursor 节各来源 URL |

克隆命令（Step 1 原样执行成功，无镜像/tag 替代）：

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project && git clone --depth 1 https://github.com/sst/opencode opencode
```

---

## 1. claude-code（Anthropic Messages 协议）

### 1.1 headers

| 头 | 值/模板 | 条件 | 出处 |
|---|---|---|---|
| `user-agent` | ``claude-cli/${MACRO.VERSION} (${USER_TYPE}, ${CLAUDE_CODE_ENTRYPOINT ?? 'cli'}${agentSdkVersion}${clientApp}${workloadSuffix})``；后缀片段：`, agent-sdk/${CLAUDE_AGENT_SDK_VERSION}`、`, client-app/${CLAUDE_AGENT_SDK_CLIENT_APP}`、`, workload/${workload}` | 恒发（作为 SDK defaultHeaders） | `claude-code-sourcemap/restored-src/src/utils/http.ts:34`（构造 `getUserAgent()`，16-35 行；16-17 行注释声明 `claude-cli` 前缀用于服务端日志过滤，不可改） |
| `x-app` | `cli` | 恒发 | `claude-code-sourcemap/restored-src/src/services/api/client.ts:106` |
| `User-Agent`（defaultHeaders 槽位） | `getUserAgent()` 返回值（同上） | 恒发 | `claude-code-sourcemap/restored-src/src/services/api/client.ts:107` |
| `X-Claude-Code-Session-Id` | `getSessionId()`（会话 UUID） | 恒发 | `claude-code-sourcemap/restored-src/src/services/api/client.ts:108` |
| `x-claude-remote-container-id` | `process.env.CLAUDE_CODE_CONTAINER_ID` | 仅容器环境 | `claude-code-sourcemap/restored-src/src/services/api/client.ts:110` |
| `x-claude-remote-session-id` | `process.env.CLAUDE_CODE_REMOTE_SESSION_ID` | 仅 remote 会话 | `claude-code-sourcemap/restored-src/src/services/api/client.ts:112` |
| `x-client-app` | `process.env.CLAUDE_AGENT_SDK_CLIENT_APP` | 仅 SDK 消费方 | `claude-code-sourcemap/restored-src/src/services/api/client.ts:113-114` |
| `Authorization` | `Bearer ${token}`，token 取 `ANTHROPIC_AUTH_TOKEN` 或 apiKeyHelper | 非订阅者（非 OAuth）路径 | `claude-code-sourcemap/restored-src/src/services/api/client.ts:318-330`（`configureApiKeyHeaders`） |
| `Authorization` + `anthropic-beta: oauth-2025-04-20` | OAuth 订阅者路径 | `claude-code-sourcemap/restored-src/src/utils/http.ts:79-81`；`claude-code-sourcemap/restored-src/src/constants/oauth.ts:36`（`OAUTH_BETA_HEADER = 'oauth-2025-04-20'`） |
| `x-api-key` | `getAnthropicApiKey()` | `getAuthHeaders()` 的 API-key 分支（bridge/teleport 等直连路径） | `claude-code-sourcemap/restored-src/src/utils/http.ts:96` |
| `x-anthropic-additional-protection` | `true` | 仅 `CLAUDE_CODE_ADDITIONAL_PROTECTION` 为真 | `claude-code-sourcemap/restored-src/src/services/api/client.ts:126-129` |
| `x-client-request-id` | 随机 UUID（常量 `CLIENT_REQUEST_ID_HEADER`） | 每请求可选 | `claude-code-sourcemap/restored-src/src/services/api/client.ts:356`；注入点 `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1827-1829` |
| `anthropic-version` | `2023-06-01` | 主链路由 `@anthropic-ai/sdk` 自动携带；源码内显式常量均为 `2023-06-01` | `claude-code-sourcemap/restored-src/src/bridge/codeSessionApi.ts:16`、`remoteBridgeCore.ts:74`、`services/api/filesApi.ts:28`；硬编码字面量另见 `bridge/bridgeApi.ts:80`、`utils/teleport/api.ts:280`、`cli/transports/SSETransport.ts:258` |
| 自定义头透传 | `ANTHROPIC_CUSTOM_HEADERS`，`Name: Value` 按行解析 | 可选 | `claude-code-sourcemap/restored-src/src/services/api/client.ts:330-361`（`getCustomHeaders`） |

`anthropic-beta` 组装（`getAllModelBetas(model)`，随模型/身份条件叠加，非固定全量）：

| beta 值 | 触发条件 | 出处 |
|---|---|---|
| `claude-code-20250219` | 非 haiku 模型恒发 | `claude-code-sourcemap/restored-src/src/constants/betas.ts:3`；push 逻辑 `restored-src/src/utils/betas.ts:234-241` |
| `oauth-2025-04-20` | Claude AI 订阅者 | `claude-code-sourcemap/restored-src/src/constants/oauth.ts:36`；`utils/betas.ts:251-253` |
| `context-1m-2025-08-07` | 1M 上下文模型 | `claude-code-sourcemap/restored-src/src/constants/betas.ts:6` |
| `interleaved-thinking-2025-05-14` | 模型支持 ISP 且未禁用 | `claude-code-sourcemap/restored-src/src/constants/betas.ts:4-5` |
| `redact-thinking-2026-02-12` | firstParty/foundry + ISP + 交互式 + 未开 thinking summaries | `claude-code-sourcemap/restored-src/src/constants/betas.ts:20` |
| `context-management-2025-06-27` | firstParty-only + (ant 开 tool-clearing 或模型支持 thinking 保留) | `claude-code-sourcemap/restored-src/src/constants/betas.ts:7` |
| `structured-outputs-2025-12-15` | 输出格式指定且模型支持 | `claude-code-sourcemap/restored-src/src/constants/betas.ts:8` |
| `web-search-2025-03-05` | 服务端 web-search 工具启用 | `claude-code-sourcemap/restored-src/src/constants/betas.ts:9` |
| `advanced-tool-use-2025-11-20`（1P/Foundry）/ `tool-search-tool-2025-10-19`（Vertex/Bedrock） | 工具搜索 | `claude-code-sourcemap/restored-src/src/constants/betas.ts:11-14` |
| `effort-2025-11-24` | effort 参数生效 | `claude-code-sourcemap/restored-src/src/constants/betas.ts:15`；注入 `services/api/claude.ts:452/456` |
| `task-budgets-2026-03-13` | task budget 生效 | `claude-code-sourcemap/restored-src/src/constants/betas.ts:16`；注入 `services/api/claude.ts:498-499` |
| `prompt-caching-scope-2026-01-05` | 全局缓存 scope | `claude-code-sourcemap/restored-src/src/constants/betas.ts:17-18` |
| `fast-mode-2026-02-01` / `afk-mode-2026-01-31` | 快速模式 / auto-mode（会话内 latch） | `claude-code-sourcemap/restored-src/src/constants/betas.ts:19,27`（fast 值 :19，afk 值 :27，声明行 :26）；latch 机制 `services/api/claude.ts:1405-1462` |
| `token-efficient-tools-2026-03-28` | 实验开关 | `claude-code-sourcemap/restored-src/src/constants/betas.ts:21-22` |
| `cli-internal-2026-02-09` | `USER_TYPE==='ant'` | `claude-code-sourcemap/restored-src/src/constants/betas.ts:30`（值所在行，声明行 :29） |
| `advisor-tool-2026-03-01` | advisor 工具启用 | `claude-code-sourcemap/restored-src/src/constants/betas.ts:31`；注入 `services/api/claude.ts:1071-1077,1304` |

### 1.2 body（`anthropic.beta.messages.create`）

| 字段 | 值/模板 | 条件 | 出处 |
|---|---|---|---|
| `stream` | `true`（`{ ...params, stream: true }`） | 恒发 | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1822-1824` |
| `model` | `normalizeModelStringForAPI(options.model)` | 恒发 | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1700` |
| `messages` | `addCacheBreakpoints(messagesForAPI, …)` | 恒发 | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1701-1709` |
| `system` | `buildSystemPromptBlocks(systemPrompt, enablePromptCaching, …)` | 恒发 | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1710`；block 化在 `:1375-1379` |
| `tools` | `allTools`（toolSchemas + extraToolSchemas） | 恒发 | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1711` |
| `betas` | `betasParams`（见 1.1 表） | `betas.length > 0` 时才发 | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1713` |
| `metadata` | `getAPIMetadata()`；`metadata.user_id` = JSON 字符串 `{…extra, device_id, account_uuid, session_id}` | 恒发 | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1714`；构造 `:505-526`（`user_id: jsonStringify({…})` 在 `:520`） |
| `max_tokens` | `maxOutputTokens`（retry 覆盖 > options 覆盖 > 模型默认） | 恒发 | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1715` |
| `temperature` | `options.temperatureOverride ?? 1` | 仅 thinking 禁用时发送（API 要求开 thinking 时恒为 1，默认即省略） | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1691-1694,1717` |
| `thinking` | `{ type: 'adaptive' }`（支持自适应思考的模型）或 `{ type: 'enabled', budget_tokens }` | 模型支持且未禁用 | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1607-1660`（adaptive 分支 `:1612`） |

### 1.3 prompt

| 项 | 值/模板 | 出处 |
|---|---|---|
| system 首块（计费归因串） | `x-anthropic-billing-header: cc_version=${version}; cc_entrypoint=${entrypoint};`（`version = ${MACRO.VERSION}.${fingerprint}`；可再拼 ` cch=00000;`（native attestation 占位）与 ` cc_workload=${workload};`）。**注意：虽名为 header，实际注入在 system prompt 首块，不是 HTTP 头** | `claude-code-sourcemap/restored-src/src/constants/system.ts:91`（最终串拼接；函数体 `:63-93`，version 组合 `:78`）；注入点 `restored-src/src/services/api/claude.ts:1360` |
| 主 system 前缀（交互） | `You are Claude Code, Anthropic's official CLI for Claude.` | `claude-code-sourcemap/restored-src/src/constants/system.ts:10`；选择逻辑 `:31-47`（`getCLISyspromptPrefix`） |
| 前缀变体 | SDK+appendSystemPrompt：`You are Claude Code, Anthropic's official CLI for Claude, running within the Claude Agent SDK.`；SDK 非交互无 append：`You are a Claude agent, built on Anthropic's Claude Agent SDK.` | `claude-code-sourcemap/restored-src/src/constants/system.ts:11-12` |
| SDK 子 agent 模板 | `You are Claude Code, Anthropic's official CLI for Claude.\n\nCWD: ${getCwd()}\nDate: ${getSessionStartDate()}` | `claude-code-sourcemap/restored-src/src/constants/prompts.ts:452` |
| system 组装序 | `[billing 串, 前缀, …sections, (advisor 指令), (chrome 工具指令)].filter(Boolean)` | `claude-code-sourcemap/restored-src/src/services/api/claude.ts:1358-1366` |

---

## 2. codex（OpenAI Responses 协议，Rust）

### 2.1 headers

| 头 | 值/模板 | 条件 | 出处 |
|---|---|---|---|
| `originator` | 默认 `codex_cli_rs`（`DEFAULT_ORIGINATOR`）；可被 `CODEX_INTERNAL_ORIGINATOR_OVERRIDE` env 或 `set_default_originator` 覆盖 | 进程级 default_headers 恒发 | `codex/codex-rs/login/src/auth/default_client.rs:40`（常量）、`:335-338`（`default_headers()` 注入）、`:63-90`（取值链 `get_originator_value`） |
| `User-Agent` | `{originator}/{CARGO_PKG_VERSION} ({os_type} {os_version}; {arch}) {terminal_token}`；可选尾缀 ` ({suffix})`（MCP 区分用） | 进程级 default_headers 恒发 | `codex/codex-rs/login/src/auth/default_client.rs:163-184`（`get_codex_user_agent`）；terminal token 生成 `codex/codex-rs/terminal-detection/src/lib.rs:178-208,277-279`（如 `Apple_Terminal/2.14`、`iTerm.app/x.y`、`kitty`、`vscode/x.y`） |
| `session-id` | 当前 session id | Responses 请求恒发 | `codex/codex-rs/codex-api/src/requests/headers.rs:5-13`（`build_session_headers`）；调用点 `codex-rs/core/src/client.rs:623-626,1149-1152` |
| `thread-id` | 当前 thread id | 同上 | `codex/codex-rs/codex-api/src/requests/headers.rs:10-12` |
| `x-codex-installation-id` | 安装 id（`responses_metadata.installation_id`） | 有值即发 | 常量 `codex-rs/core/src/client.rs:144`；注入 `:614-616` |
| `x-codex-beta-features` | 逗号分隔的会话 beta feature keys | 非空即发 | `codex/codex-rs/core/src/client.rs:1968-1986`（`build_responses_headers`） |
| `x-codex-turn-state` | turn 内 sticky routing token | 有值即发 | 常量 `codex-rs/core/src/client.rs:146`；`build_responses_headers` `:1980-1986` |
| `x-codex-routing-hint` | 按 auth/model/service_tier 构造 | 可选 | 常量 `codex-rs/core/src/client.rs:145`；注入 `:635,1512`；构造 `build_routing_hint_header` `:1003` |
| `x-oai-attestation` | 客户端 attestation token | `include_attestation` 开启 | `codex/codex-rs/core/src/attestation.rs:7`；注入 `codex-rs/core/src/client.rs:628,670,695,1158,1222` |
| `x-openai-internal-codex-residency` | `us` | 配置了 residency 要求 | `codex/codex-rs/login/src/auth/default_client.rs:42,340-348` |
| `x-openai-internal-codex-responses-lite` | `true` | 模型走 responses-lite | `codex/codex-rs/core/src/client.rs:159-160,1988-1995` |
| `originator`（线程级覆盖） | 仅当线程 originator ≠ 进程默认时 insert | `codex/codex-rs/login/src/auth/default_client.rs:137-153`（`add_originator_header`）；调用点 `codex-rs/core/src/client.rs:621,758,1145,1216` |
| 已知一方 originator 值域 | `codex_cli_rs` / `codex-tui` / `codex_vscode` / `Codex *` 前缀；chat 类：`codex_atlas` / `codex_chatgpt_desktop` | 判别函数 | `codex/codex-rs/login/src/auth/default_client.rs:155-161` |

### 2.2 body（`ResponsesApiRequest`）

| 字段 | 值/模板 | 条件 | 出处 |
|---|---|---|---|
| `model` | `model_info.slug` | 恒发 | `codex/codex-rs/core/src/client.rs:939` |
| `instructions` | base instructions（见 2.3） | 空串时序列化省略 | `codex/codex-rs/codex-api/src/common.rs:254-255` |
| `input` | `Vec<ResponseItem>`（id 去前缀重写） | 恒发 | `common.rs:256`；id 重写 `codex-rs/core/src/client.rs:958-964` |
| `tools` | raw JSON 工具数组 | 有工具才发 | `common.rs:257-258`；`codex-rs/core/src/client.rs:942` |
| `tool_choice` | `"auto"` | 恒发 | `codex/codex-rs/core/src/client.rs:943` |
| `parallel_tool_calls` | `prompt.parallel_tool_calls && !model_info.use_responses_lite` | 恒发 | `codex/codex-rs/core/src/client.rs:944` |
| `reasoning` | `{ effort?: ReasoningEffort, summary?: ReasoningSummary, context?: auto|current_turn|all_turns }` | 恒发（`Some(reasoning)`） | struct `codex-rs/codex-api/src/common.rs:148-155`；构造 `codex-rs/core/src/client.rs:945` |
| `store` | `false` | 恒发 | `codex/codex-rs/core/src/client.rs:946` |
| `stream` | `true` | 恒发 | `codex/codex-rs/core/src/client.rs:947` |
| `stream_options` | `{ reasoning_summary_delivery: "sequential_cutoff" }`（可选） | 可选 | `codex-rs/codex-api/src/common.rs:169-172` |
| `include` | `["reasoning.encrypted_content"]` | 恒发 | `codex/codex-rs/core/src/client.rs:919` |
| `service_tier` / `prompt_cache_key` / `text` / `client_metadata` | 按解析值；`prompt_cache_key` 恒为 `Some(...)` | 可选（`skip_serializing_if`） | `codex-rs/codex-api/src/common.rs:266-274`；`codex-rs/core/src/client.rs:936,950-953` |
| `text.verbosity` | `low|medium|high`（默认 `medium`） | text controls 存在时 | `codex-rs/codex-api/src/common.rs:192-199` |
| compaction 请求体 | `ApiCompactionInput { model, input, instructions, tools, parallel_tool_calls, reasoning, service_tier, prompt_cache_key, text }` | 压缩请求 | `codex/codex-rs/core/src/client.rs:602-613` |

### 2.3 prompt（instructions）

| 项 | 值/模板 | 出处 |
|---|---|---|
| 默认 base instructions | `You are a coding agent running in the Codex CLI, a terminal-based coding assistant. Codex CLI is an open source project led by OpenAI. You are expected to be precise, safe, and helpful.`（+能力清单等） | `codex/codex-rs/protocol/src/models.rs:1438`（`BASE_INSTRUCTIONS_DEFAULT = include_str!("prompts/base_instructions/default.md")`）；文本头 `codex-rs/protocol/src/prompts/base_instructions/default.md:1` |
| models-manager 模板（本地模型注册） | 同上文本（`models-manager/prompt.md`） | `codex/codex-rs/models-manager/src/model_info.rs:17`；`codex-rs/models-manager/prompt.md:1` |
| 人格模板（`gpt-5.2-codex`/`exp-codex-personality`） | `{DEFAULT_PERSONALITY_HEADER}\n\n{{ personality }}\n\n{BASE_INSTRUCTIONS}`，头部 = `You are Codex, a coding agent based on GPT-5. You and the user share the same workspace and collaborate to achieve the user's goals.` | `codex/codex-rs/models-manager/src/model_info.rs:18,22,190-194` |
| 历史 codex 专版提示词（参考） | `You are Codex, based on GPT-5. You are running as a coding agent in the Codex CLI on a user's computer.` | `codex/codex-rs/core/gpt_5_codex_prompt.md:1`（同目录另有 `gpt-5.1-codex-max_prompt.md`、`gpt-5.2-codex_prompt.md`、`gpt_5_1_prompt.md`、`gpt_5_2_prompt.md`、`prompt_with_apply_patch_instructions.md`） |
| BaseInstructions 载体 | `BaseInstructions { text, provenance: Custom|Model }`，对应 Responses API `instructions` 字段 | `codex/codex-rs/protocol/src/models.rs:1453-1469` |

---

## 3. deepseek-harness / dsh（OpenAI 兼容 chat-completions 协议）

### 3.1 headers

| 头 | 值/模板 | 条件 | 出处 |
|---|---|---|---|
| `authorization` | `Bearer ${apiKey}` | 恒发 | `deepseek-harness/packages/llm/llm-deepseek/src/adapter.ts:521` |
| `content-type` | `application/json` | 恒发 | `deepseek-harness/packages/llm/llm-deepseek/src/adapter.ts:522` |
| `accept` | `text/event-stream` | 恒发 | `deepseek-harness/packages/llm/llm-deepseek/src/adapter.ts:523` |
| `user-agent` | `deepseek-harness/${version} (+https://github.com/deepseek-ai/deepseek-harness)`；version 取自 `@deepseek-ai/dsh-llm` 包清单（当前 `0.1.1-rc.2`），禁止手抄 | 恒发（attribution 不可关闭） | 模板 `deepseek-harness/packages/llm/llm/src/attribution.ts:53-54`（`userAgent()`）、`:64-67`（`attributionHeaders()`）；注入 `llm-deepseek/src/adapter.ts:524`；身份 `attribution.ts:40-44`；版本源 `attribution.ts:14-15` |
| `x-deepseek-harness-user-id` | `String(userId)`（匿名用户 id） | 恒发 | `deepseek-harness/packages/llm/llm-deepseek/src/adapter.ts:525` |
| `x-deepseek-harness-session-id` | `String(options.sessionId)` | sessionId 存在时 | `deepseek-harness/packages/llm/llm-deepseek/src/adapter.ts:526-528` |
| `x-deepseek-harness-compact` | `1` | `options.purpose === 'compaction'` | `deepseek-harness/packages/llm/llm-deepseek/src/adapter.ts:529-531` |
| 响应侧读取 | `x-request-id` ?? `x-deepseek-request-id`；`retry-after` | — | `deepseek-harness/packages/llm/llm-deepseek/src/adapter.ts:322-323,649` |
| files API 路径 | 同 attribution + `authorization` | 上传/文件 | `deepseek-harness/packages/llm/llm-deepseek/src/files-api.ts:145-149` |

### 3.2 body（chat-completions wire request）

| 字段 | 值/模板 | 条件 | 出处 |
|---|---|---|---|
| `model` | `options.model` | 恒发 | `deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:354` |
| `messages` | 首条 `{role:'system', content: options.system}`（system 存在时）+ 序列化会话 | 恒发 | `deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:379-386`（`serializeRequest`）、`:355` |
| `stream` | `true` | 恒发 | `deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:356` |
| `stream_options` | `{ include_usage: true }` | 恒发 | `deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:357` |
| `thinking` | `{ type: 'enabled' | 'disabled' }` | 解析出 thinking 时 | `deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:358`；解析规则 `:81-97`（`resolveThinking`：off→disabled；low/high/max→enabled+reasoning_effort；session-title 恒 disabled） |
| `reasoning_effort` | `'low' | 'high' | 'max'` | thinking enabled 时 | `deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:359-361`；类型 `llm-deepseek/src/types.ts:21` |
| `tools` | `[{ type:'function', function:{ name, description, parameters } }]` | 有工具且非空 | `deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:342-350,362` |
| `temperature` / `max_tokens` / `stop` | 透传 options，未设则整体省略（不发 null） | 可选 | `deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:363-365` |
| assistant 消息回放 | `content` 为文本（无文本时 `""`，**绝不发 null**）；`reasoning_content` 在非空时回放（CoT passback）；`tool_calls` 非空时回放 | 序列化规则 | `deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:227-231`（注释含 400 报错教训） |
| tool 结果 | 每个结果独立 `{role:'tool'}` 消息 | 恒发 | `deepseek-harness/packages/llm/llm-deepseek/src/serialize.ts:236-244` |

### 3.3 prompt

| 项 | 值/模板 | 出处 |
|---|---|---|
| harness 身份段（system 首段） | `You are an AI agent powered by DeepSeek Harness.`；section 名 `harness:identity`，order `-100`（最先） | `deepseek-harness/packages/core/system-prompt/src/index.ts:358-363`（文本在 `:361`） |
| persona 段 | `config.persona`（默认空串），独立 section `deployment:persona`（order `0`），紧随身份段 | `deepseek-harness/packages/core/system-prompt/src/index.ts:128,131,342,364-369` |
| 开关 | `includeHarnessIdentity`（默认 true）、`includeRuntimeContext`（默认 true） | `deepseek-harness/packages/core/system-prompt/src/index.ts:340-341,357,370` |
| persona 预设包 | dsh 自带 `packages/preset/persona`（人格预设作为一等概念） | 目录 `deepseek-harness/packages/preset/persona/src/index.ts`（存在性核验；具体预设值不在本次指纹范围） |

---

## 4. opencode（多协议：anthropic-messages / openai-responses / gemini 等）

### 4.1 headers

| 头 | 值/模板 | 条件 | 出处 |
|---|---|---|---|
| `x-session-affinity` | 当前 `session.id` | 每个 LLM 请求恒发 | `opencode/packages/core/src/session/runner/llm.ts:209` |
| `X-Session-Id` | 当前 `session.id` | 恒发 | `opencode/packages/core/src/session/runner/llm.ts:210` |
| `x-parent-session-id` | `session.parentID` | 仅子会话 | `opencode/packages/core/src/session/runner/llm.ts:211` |
| `anthropic-beta` | `interleaved-thinking-2025-05-14,fine-grained-tool-streaming-2025-05-14` | 所有 `@ai-sdk/anthropic` / anthropic 协议 provider | `opencode/packages/core/src/plugin/provider/anthropic.ts:13-14` |
| `User-Agent`（provider OAuth/元数据路径） | `opencode/${InstallationVersion}`（版本取 build 注入 `OPENCODE_VERSION`，缺省 `"local"`） | OAuth token 端点等 | `opencode/packages/core/src/plugin/provider/openai.ts:192`；版本 `packages/core/src/installation/version.ts:5-6`；同型另见 `plugin/xai.ts:50,291`、`plugin/provider/websearch.ts:240` 等 |
| `User-Agent`（models-dev 元数据拉取） | `opencode/${InstallationChannel}/${InstallationVersion}/${Flag.OPENCODE_CLIENT}`（client 缺省 `cli`） | models-dev 请求 | `opencode/packages/core/src/models-dev.ts:23,177`；client 缺省 `packages/core/src/flag/flag.ts:75-77` |
| `User-Agent`（带平台后缀变体） | `opencode/${InstallationVersion} cloudflare-ai-gateway (${os.platform()} ${os.release()}; ${os.arch()})` 等 | 特定 provider 插件 | `opencode/packages/core/src/plugin/provider/cloudflare-ai-gateway.ts:80`；同型 `gitlab.ts:22`、`cloudflare-workers-ai.ts:67` |
| provider 级自定义头 | `provider.request.headers` / model 级 `config.headers` 合并 | 配置驱动 | `opencode/packages/core/src/plugin/provider/opencode.ts:127,151,156` |

### 4.2 body（按协议 lowering）

| 字段 | 值/模板 | 条件 | 出处 |
|---|---|---|---|
| anthropic-messages：body schema | `{ model, system, messages, tools, tool_choice, stream:true, max_tokens, temperature?, top_p?, top_k?, stop_sequences?, thinking? }`；`thinking = { type:'enabled', budget_tokens }` | 该协议恒定形状 | `opencode/packages/llm/src/protocols/anthropic-messages.ts:157-170`（schema）、`:541-552`（组装，`max_tokens: generation?.maxTokens ?? outputLimit`） |
| openai-responses：`store` | `false`（route 级默认 `providerOptions.openai.store=false`，HTTP 与 WS 两条 route 均默认） | 恒发 | `opencode/packages/llm/src/protocols/openai-responses.ts:990-991,1017-1019` |
| openai：`reasoningEffort` | 默认 `'medium'` | 该协议默认 | `opencode/packages/llm/src/providers/openai-options.ts:51` |
| `promptCacheKey`（openai providerOptions） | 由 session id 派生（`ses_` 前缀剥除） | openai 系请求 | `opencode/packages/core/src/session/runner/llm.ts:204,214` |
| 通用 generation options | `maxTokens? / temperature? / topP? / topK? / frequencyPenalty? / presencePenalty? / seed? / stop?`（未设不发送） | 可选 | `opencode/packages/llm/src/schema/options.ts:74-82,94-102` |
| http 级覆写通道 | `HttpOptions { body?, headers?, query? }` 可合并进请求 | 配置驱动 | `opencode/packages/llm/src/schema/options.ts:53-71` |
| gemini：`thinkingConfig` | `{ thinkingBudget? }` 透传 | gemini 协议 | `opencode/packages/llm/src/protocols/gemini.ts:95,105,292-312` |

### 4.3 prompt

| 项 | 值/模板 | 出处 |
|---|---|---|
| build agent 系统提示 | `You are an AI coding agent. Help the user accomplish software engineering tasks by inspecting the workspace, making targeted changes, and using tools according to the configured permissions.`（`BUILD_SYSTEM`） | `opencode/packages/core/src/plugin/agent.ts:12-13` |
| explore agent | `You are a file search specialist. You excel at thoroughly navigating and exploring codebases. …`（glob/grep/read 指南、绝对路径、禁写盘） | `opencode/packages/core/src/plugin/agent.ts:15-30` |
| compaction agent | `You are a context summarization agent. You are given a conversation between a user and an agent. …`（结构化摘要、不续写对话、同语言回复） | `opencode/packages/core/src/plugin/agent.ts:33-37`（txt 同文 `packages/opencode/src/agent/prompt/compaction.txt:1-3`） |
| title agent | `You are a title generator. You output ONLY a thread title. Nothing else.`（≤50 字符等规则） | `opencode/packages/core/src/plugin/agent.ts:39+`（txt `packages/opencode/src/agent/prompt/title.txt`） |
| system 组装 | `system: [agent.info?.system, system.baseline]`（过滤空段）+ 消息 + 工具；最后一步 `toolChoice:'none'` 并注入 max-steps 提醒 | `opencode/packages/core/src/session/runner/llm.ts:221-226` |

---

## 5. cursor（闭源 — 全部 community-reverse-engineered）

> 纪律：本节所有条目均来自社区逆向资料，非官方。凡仅单来源的条目已逐条标注；未能交叉核实的项记"未定"，不做推测。

来源（读取于 2026-08-23）：

- **S1** eisbaw/cursor_api_demo — "Cursor IDE (v2.6.22) backend endpoint API reverse engineered"（逆向目标版本 v2.6.22；代码派生自 2.3.41 逆向笔记并适配 2.6.22 header/auth 行为）：https://github.com/eisbaw/cursor_api_demo（文件 `cursor_agent_client.py`，raw: https://raw.githubusercontent.com/eisbaw/cursor_api_demo/main/cursor_agent_client.py）
- **S2** dcrebbin/cursor-unchained — Tab 补全逆向（README 明确"通过 Cursor 扩展宿主 DevTools Network 面板观察真实请求"获得 bearer token / x-request-id / x-session-id / x-cursor-client-version）：https://github.com/dcrebbin/cursor-unchained（`src/lib/streamCpp.ts`，raw: https://raw.githubusercontent.com/dcrebbin/cursor-unchained/main/src/lib/streamCpp.ts）
- **S3** xwartz/cursor-api — 认证文档（"Look for requests to api2.cursor.sh… headers: Authorization: Bearer、x-cursor-checksum"；checksum 含 machineId，存于 storage.json）：https://github.com/xwartz/cursor-api/blob/main/packages/cursor-api/docs/AUTHENTICATION.md

### 5.1 headers [community-reverse-engineered]

| 头 | 值/模板 | 交叉情况 | 来源 |
|---|---|---|---|
| `authorization` | `Bearer ${auth_token}`（Workos JWT，token 形如 `xxx::yyy` 时取 `::` 后段） | S1+S2+S3 三源一致 | S1 `cursor_agent_client.py` `get_headers()`；S2 `streamCpp.ts` options.headers；S3 AUTHENTICATION.md |
| `content-type` | `application/connect+proto` | S1+S2 双源一致 | 同上 |
| `connect-protocol-version` | `1` | S1+S2 | 同上 |
| `connect-accept-encoding` | `gzip` | S1+S2 | 同上 |
| `connect-content-encoding` | `gzip`（请求体 gzip 压缩时） | S2（S1 有 gzip 压缩能力但头部仅 S2 明确）— 单来源标注 | S2 `streamCpp.ts` |
| `x-cursor-client-version` | IDE 版本串（S1 逆向自 v2.6.22） | S1+S2 | 同上 |
| `x-cursor-client-type` | `ide` | S1+S2 | 同上 |
| `x-session-id` | 会话 id（S1：`uuid5(NAMESPACE_DNS, auth_token)`；S2：从真实请求拷贝） | S1+S2 | S1 `generate_session_id()`；S2 env 说明 |
| `x-request-id` | 随机 UUID（S2：从真实请求拷贝） | S1+S2 | 同上 |
| `x-cursor-checksum` | `<encoded><machineId>`：6 字节时间戳（`time*1000//1000000`）经"Jyh cipher"混淆（`t=165` 起始，`b[i]=((b[i]^t)+(i%256))&255`）后 URL-safe base64，尾接 machineId（缺省 `sha256(token+'machineId')`） | S1（算法）+S3（存在性与 machineId 构成，"checksum that includes your machine identifiers"）双源 | S1 `generate_cursor_checksum()`；S3 AUTHENTICATION.md |
| `x-client-key` | `sha256(token).hexdigest()` | 仅 S1 — 单来源标注 | S1 `generate_hashed_64_hex()` |
| `x-ghost-mode` | `'true' | 'false'` | 仅 S1 — 单来源标注 | S1 `get_headers()` |
| `x-cursor-config-version` | 随机 UUID | 仅 S1 — 单来源标注 | S1 `get_headers()` |
| `x-cursor-timezone` | 客户端时区 | 仅 S1 — 单来源标注 | S1 `get_headers()` |
| `x-cursor-client-os` / `x-cursor-client-arch` / `x-cursor-client-os-version` | 平台三元组（如 darwin/arm64/…） | 仅 S1 — 单来源标注 | S1 `get_headers()` |
| `x-cursor-client-device-type` | `desktop` | 仅 S1 — 单来源标注 | S1 `get_headers()` |
| `x-new-onboarding-completed` | `'true' | 'false'` | 仅 S1 — 单来源标注 | S1 `get_headers()` |
| `x-amzn-trace-id` | `Root=${uuid4()}` | 仅 S1 — 单来源标注 | S1 `get_headers()` |
| `x-conversation-id` | 会话 UUID（agent 轮次） | 仅 S1 — 单来源标注 | S1 `run_agent_loop()` |
| `x-cursor-streaming` | `true` | 仅 S2（tab 补全路径）— 单来源标注 | S2 `streamCpp.ts` |
| `user-agent` | `connect-es/1.6.1`（Connect RPC 客户端库自带） | 仅 S1 — 单来源标注 | S1 `get_headers()` |

### 5.2 body [community-reverse-engineered]

| 项 | 值/模板 | 交叉情况 | 来源 |
|---|---|---|---|
| 传输协议 | Connect RPC over HTTP/2；帧格式 = 1 字节 flags + 4 字节大端长度 + protobuf 载荷（flags&0x02 为 JSON trailer 帧） | S1+S2 双源一致（S2 注释显式解析 Connect envelope） | S1 `frame_message()`；S2 `streamCpp.ts` 帧解析 |
| agent 端点 | `POST {base}/aiserver.v1.ChatService/StreamUnifiedChatWithTools` | 仅 S1 — 单来源标注 | S1 `run_agent_loop()` |
| tab 补全端点 | `POST https://us-only.gcpp.cursor.sh:443/aiserver.v1.AiService/StreamCpp` | 仅 S2 — 单来源标注；S3 记录另一域名 `api2.cursor.sh`（不同端点族） | S2 `streamCpp.ts`；S3 |
| agent 请求体 | protobuf `StreamUnifiedChatWithToolsRequest{ request: StreamUnifiedChatRequest }`；关键字段：`1 messages`（role=1 user；每条带 message_id）`5 model`（名称+空 bytes）`15 cursorSetting`（`cursor\aisettings`）`23 conversationId` `26 metadata{os,arch,os_version,executable,timestamp}` `27 is_agentic=true` `29 supported_tools`（ClientSideToolV2 枚举重复字段）`30 messageIds` `46 chatModeEnum=2` `54 chatMode="agent"` | 仅 S1 — 单来源标注 | S1 `encode_agent_request()` / `encode_stream_unified_chat_request()` |
| 工具协议 | 44 个 `ClientSideToolV2` 枚举（READ_FILE=5、LIST_DIR=6、EDIT_FILE=7、RIPGREP_SEARCH=3、RUN_TERMINAL_COMMAND_V2=15、TASK=32、TODO_WRITE=35…）；结果经 `ClientSideToolV2Result`（tool 枚举=1，tool_call_id=35）回传；完整工具结果回传需 HTTP/2 双向流（S1 用 BidiAppend SSE 回退） | 仅 S1 — 单来源标注 | S1 `ClientSideToolV2` 类、`encode_tool_result()`、`send_bidi_append()` 及文件头 Status 说明 |
| tab 请求体 | protobuf `aiserver.v1.StreamCppRequest`（currentFile.contents 等字段） | 仅 S2 — 单来源标注 | S2 `streamCpp.ts` + `protobuf/streamCppRequest.proto` |

### 5.3 prompt [community-reverse-engineered]

| 项 | 结论 | 来源 |
|---|---|---|
| agent 系统提示 | **未定**。客户端侧 `Instruction` 字段（field 3）在 agent 请求中发送空串；人格/系统提示由服务端注入，客户端二进制不可读，社区资料无可验证文本 → 按"宁缺毋滥"原则不收录任何文本值 | S1 `encode_instruction("")`（空指令观察） |

---

## 抽查验收（Step 4 记录）

被引用的 grep/sed 于 2026-08-23 重跑并逐条核对（值 + file:line）。核对的代表性命令：

1. `grep -rn "anthropic-version" claude-code-sourcemap/restored-src/src/ | grep -v '\.map' | head` → `2023-06-01` 多点命中（含 codeSessionApi.ts:16 等），与 §1.1 一致。
2. `grep -rn "BETA_HEADER\s*=" claude-code-sourcemap/restored-src/src/ | head` → `constants/betas.ts` 全部 beta 值命中，与 §1.1 beta 表逐值一致。
3. `sed -n '20,40p' claude-code-sourcemap/restored-src/src/utils/http.ts` → user-agent 模板 return 语句（http.ts:34，`sed -n '34p'` 复核）与 §1.1 第一行一致。
4. `grep -rn "session_id" codex/codex-rs/core/src/client.rs | head -6` → 命中 488/624/1150/1208 行，`build_session_headers` 注入点（client.rs:623-626,1149-1152）与 §2.1 一致。
5. `grep -rn "headers\|User-Agent\|user-agent" deepseek-harness/.../adapter.ts` → §3.1 全部头（authorization/content-type/accept/user-agent/x-deepseek-harness-*）经 `sed -n '521,531p'` 逐行复核一致（brief 原命令路径 `deepseek-harness/src` 在本工作区不存在，实际代码位于 monorepo `packages/llm/llm-deepseek/src`，已按真实路径标注）。
6. `grep -rn "User-Agent\|user-agent" opencode/packages/*/src --include='*.ts' | head` → 命中 models-dev.ts:177、openai.ts:192 等，与 §4.1 一致。
7. 逐行复核（`sed -n '<N>p'` / `grep -n`）：CC client.ts:106-108、claude.ts:520/1822-1824、system.ts:91；codex default_client.rs:40/163、headers.rs:6-12、client.rs:919/936/939/943-948/1003；dsh attribution.ts:53-54、adapter.ts:521-531、system-prompt index.ts:359-363；opencode anthropic.ts:13-14、llm.ts:209-214、agent.ts:13、anthropic-messages.ts:546 — 均与文中一致。**例外（如实声明）**：§1.1 beta 表的四个引用（redact-thinking / fast+afk / cli-internal / advisor-tool）在首轮**未**逐行开行复核——首轮由整文件 cat 窗口推算行号，未跑 `sed -n '<N>p'` 校验，故出现行号偏差；已在 fix round 1 经 `sed -n` 逐行复核后改正（见下）。

**核对中发现并已重写的条目**（初稿行号偏差，按"不一致=重写该条"处理，现均为直接开行复核值；前 8 条为首轮发现，后 4 条为 fix round 1 发现）：

- CC 计费串拼接行：初稿引 system.ts:104 → 实际 `x-anthropic-billing-header` 模板在 **system.ts:91**。
- dsh userAgent() 行：初稿引 attribution.ts:55-57 → 实际 **attribution.ts:53-54**（:55 起是注释）。
- CC oauth beta push 行：初稿引 utils/betas.ts:242-244 → 实际 **:251-253**。
- codex ResponsesApiRequest 字段行：初稿 model:941/reasoning:946/store:947/stream:948 → 实际 **model:939 / reasoning:945 / store:946 / stream:947**（tool_choice:943、tools:942、include:919、prompt_cache_key 绑定:936 原引无误）。
- codex `prepare_response_items_for_request` 行：初稿引 963-970 → 实际函数在 **:958-964**。
- codex `get_originator_value` / `add_originator_header` 行：初稿 59-90 / 141-153 → 实际 **:63** / **:137-153**。
- opencode `BUILD_SYSTEM` 行：初稿引 agent.ts:8 → 实际 **:12-13**。
- CC `getCustomHeaders` 行：初稿引 332-363 → 实际函数起于 **:330**。
- CC `redact-thinking` beta 行（fix round 1）：初稿引 constants/betas.ts:17 → 实际值在 **:20**（:17 是 prompt-caching-scope 的声明行）。
- CC `fast-mode`/`afk-mode` beta 行（fix round 1）：初稿引 betas.ts:19,24-26 → 实际 **fast 值 :19、afk 值 :27**（afk 声明行 :26；:24-25 属 summarize-connector-text 块）。
- CC `cli-internal` beta 行（fix round 1）：初稿引 betas.ts:25-26 → 实际值在 **:30**（声明行 :29）。
- CC `advisor-tool` beta 行（fix round 1）：初稿引 betas.ts:27 → 实际 **:31**。

另（fix round 1，reviewer Minor）：§1.1 user-agent 模板中 `${VERSION}` 改写为与源码一致的 **`${MACRO.VERSION}`**（http.ts:34 原文）。

**2026-08-31 UA 求值裁定（上线路径）**：§1.1 / §2.1 的 user-agent 模板**不可按原文上线**——`resolveTemplate` 只解析 `{{sessionId}}/{{uuid}}/{{iso8601}}`，`${…}` JS 模板段无 slot，会原样发上线（用户反馈：kimi 后台"来源"显示模板原文；按 UA 白名单认编程工具的供应商直接拒收）。builtins 采用**求值形常量**：

- **claude-code**（http.ts:18-47 `getUserAgent()` 在钉定构建的求值结果）：`claude-cli/2.1.88 (external, cli)`——`${MACRO.VERSION}`→钉定 npm 2.1.88；`USER_TYPE`→`external`（npm 发行；`ant` 仅 Anthropic 员工环境）；入口缺省 `cli`；agent-sdk / client-app / workload 后缀在普通 CLI 运行下为空。
- **codex**（default_client.rs:164-188 求值形，os/arch/terminal 为运行机器值、无 slot 可解析，钉定为常见 macOS/Apple Silicon 形）：`codex_cli_rs/0.0.0 (Mac OS 15.5; arm64) Apple_Terminal`——os_info 在 macOS 报 `Mac OS`/`arm64`；terminal token 为 terminal-detection `user_agent_token()` 的终端名回退形。

registry 级不变量（persona-builtins.test.ts）：任何 builtin header 值不得含未解析 `${…}`。

`git -C /Users/qinyujie/xdev/github/wudao-harness-project/opencode rev-parse HEAD` = `3a31c4ea801915c0b050df4b3842997ea62b6e93`（已记入头部钉定版本）。

## Task 4 使用注意

1. **协议分组**：五家横跨四个协议族——anthropic Messages（CC、opencode 的 anthropic 侧）、OpenAI Responses（codex、opencode 的 openai 侧）、OpenAI chat-completions（dsh）、Connect-RPC/protobuf（cursor）。persona 的 headers/body 断言必须按其目标协议的白名单取值。
2. **条件头**：大量头是条件发的（CC 的 beta 组合按模型/身份；codex 的 residency/lite；dsh 的 compact 头）。内置 persona 编码时"恒发头"与"条件头"要分层，条件头默认不发或按 persona 语义选择。
3. **易错点**：CC 的 `x-anthropic-billing-header` 是 **system prompt 首块而非 HTTP 头**；codex 的 `originator` 进程级恒发、线程级仅差异时覆盖；dsh 的 `user-agent` 版本号来自包清单不可硬编码；cursor 单来源条目（x-client-key 等 9 项）若要编码需在 persona 元数据标注 `single-community-source`。
4. **cursor 空缺**：prompt 列未定（服务端注入，无客户端可验证文本）；若 Task 4 需要 cursor prompt 指纹，只能留空并标注，不可编造。
