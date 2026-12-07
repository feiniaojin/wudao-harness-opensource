# 93 — Persona 适配器路由与引擎加固移植：参考项目调研（r8）

**日期**: 2026-08-23 · **Agent**: r8（READ-ONLY research）· **对象**: persona 合并（main@a6b2349）后的两项收尾需求
**任务**: ① 把 openai 引擎的加固（空闲超时 / 累积上限 / 重试梯子 / 键池 / fallback）移植到 `packages/providers/src/anthropic.ts` 与 `responses.ts`；② CLI provider 选择按 persona 协议路由（接通已导出但零生产调用的 `createAnthropicProvider` / `createResponsesProvider`）。
**方法**: 先读三处现状（anthropic.ts / responses.ts / persona/）+ 加固源（openai-compatible.ts）+ CLI 全部构造点；再带 6 问扫 7 个参考项目。所有结论附 `路径:行号`（wudao 坐标相对主仓根，参考坐标相对各项目根）。零参考项目被修改。主仓基线 main@b81db88。

---

## 1. 现状（wudao-harness）

### 1.1 anthropic.ts（`packages/providers/src/anthropic.ts`，230 行）

| 坐标 | 内容 |
| --- | --- |
| `:85-117` | `generateAnthropicOnce` — 单次请求；错误路径（`:102-113`）已同构 openai 引擎：429 冷却 → `ContextLengthError` 分类 → `ProviderHttpError("request", status, text)`（消息格式与梯子的 regex 完全一致） |
| `:120-143` | `sseDataLines` — SSE 解析器，**裸 `reader.read()` 无看门狗**；被 responses.ts 复用（`responses.ts:10` import） |
| `:147-218` | `streamAnthropicOnce` — `text`/`reasoning`/tool json 累积器**全部无上限**（`:174`、`:193`）；无梯子、无 idle 看门狗 |
| `:220-229` | `createAnthropicProvider` — 接收 `ProviderOptions` 但只消费 `fetch`/`keyPool`/`personaRuntime`；**忽略 `retry`/`onRetry`/`streamIdleTimeoutMs`/`attachments`/`maxRequestImageBytes`** |

已有：keyPool 选择 + 429 冷却（`:103`、`:165`）、ContextLengthError（`:107-109`、`:169-171`）、persona wire overlay（`:86-88`、`:148-150`）。

### 1.2 responses.ts（`packages/providers/src/responses.ts`，149 行）

| 坐标 | 内容 |
| --- | --- |
| `:75-103` | `postResponses` — generate/stream 共用请求路径；错误路径与 anthropic.ts 同序（`:90-101`） |
| `:105-137` | generate / stream — 同样无梯子、无看门狗、累积无上限（`:118` items、deltas 直通） |
| `:139-148` | `createResponsesProvider` — 与 anthropic.ts 相同的选项缺口 |

### 1.3 加固源：openai-compatible.ts 已有资产（移植清单）

| 坐标 | 资产 | 可移植性 |
| --- | --- | --- |
| `:40-72` | `ProviderOptions`（onRetry/retry/keyPool/streamIdleTimeoutMs/attachments/personaRuntime） | 类型已共享（两个适配器已在 import） |
| `:1135-1182` | `withRetry` / `withRetryStream` — 梯子本体，泛型、与 OpenAI 形状无关 | **直接可用**：`isRetryableProviderError`（`:1111-1129`）按消息 regex `^provider (?:request\|stream) failed: (\d{3})` 分类，两个适配器抛的就是同格式 `ProviderHttpError` |
| `:539-575` | stream idle 看门狗（armIdle/clearIdle/read-race） | **内联在 `streamOnce` 里，不可复用**——需抽出 |
| `:24-38` | `MAX_ACCUM_CHARS` 2M 累积上限 + 截断标记 | 纯函数，直接搬 |
| `:120-164`、`:213` | M62 §7 模型 fallback 链（`FALLBACK_PIN_STREAK=2` sticky） | 在工厂内联——需抽装饰器才能三处共享 |
| `:746-759`、`:1053-1105` | overload 体嗅探 + 双梯（overload 2s 基数） | 纯函数已导出 |
| `:892-909` | max_tokens 溢出自修（parse→单次降 cap 重试） | openai 形状 prose 解析；anthropic/responses 错误体不同，暂缓 |
| `:1322-1482` | M79 图片请求构造（gate/offload/resolver） | gate 与 offload 可共享；content-parts 形状 per-wire |
| `:957-990` | M70 §3 前台重试白名单（BackgroundOverloadError） | 在梯子内部，随梯子自带 |

**两个适配器共同缺口**：① 重试梯子（完全没接）；② idle 看门狗；③ 累积上限；④ fallback 链；⑤ `onRetry` 可观测；⑥ 图片/attachments；⑦ reasoningEffort 未映射到 anthropic `thinking` / responses `reasoning` 参数（超出本次"加固移植"范围，但同属接通 wire 的缺口）。

### 1.4 persona/ 层（`packages/providers/src/persona/`）

| 坐标 | 内容 |
| --- | --- |
| `types.ts:2` | `ProtocolId = "openai-chat" \| "anthropic" \| "responses"` — 三协议枚举已存在 |
| `apply.ts:66-75` | `applyWirePersona(runtime, protocol)` — 层1/2（headers/body overlay）在**每个适配器 fetch 入口逐调用**应用；`mergeBodyOverlay`（`:33-45`）保持 base 键序 |
| `decorator.ts:83-108` | `withPersona(client, runtime)` — 层3（prompt/工具名映射）**协议无关**的 ModelClient 装饰器；出向 transform、入向逆映射 |
| `runtime.ts:25-40` | `parsePersonaSpec`（`<id>` / `<id>:layers`）；`config.ts:390-400` 从 `WUDAO_PERSONA` 解析进 `ProviderConfig.persona`（`:299`，data-only） |
| `schema.ts` | `BODY_WHITELIST[protocol]` 每协议 body 白名单（apply 时兜底再过滤，`apply.ts:56-63`） |

### 1.5 CLI provider 选择现状（路由断点）

- **零生产调用**：`createAnthropicProvider`/`createResponsesProvider` 仅 `index.ts:43-44` 导出 + 4 个测试文件（`packages/providers/tests/anthropic-*.test.ts`、`responses.test.ts`、`persona-config.test.ts`）使用；CLI 与 evals 全部走 `createOpenAICompatibleProvider`。
- 生产构造点 9 处：`cli/src/repl.ts:603`、`cli/src/driver/session-engine.ts:242,574`、`cli/src/tui/app.tsx:619,652`、`cli/src/index.ts:1147`、`cli/src/goal.ts:109`、`cli/src/sidecar.ts:376`、`cli/src/agents/index.ts:97`、`cli/src/workflow/cli.ts:345,483`。
- **热切换缝已存在**：`session-engine.ts:571-591` `onProviderSwitch.build(next)`（换 provider 时重建 client，保持 window 链与 cold 归因）；REPL 是回合间切换（`repl.ts:605-615` `modelRef`）；TUI `switchedModel`（`app.tsx:619`）。
- `config.ts:66-91` `PROVIDER_PROFILES` 四个 profile 全部 openai-chat 单协议；`ProviderConfig`（`:249-300`）**没有 wire/protocol 字段**。
- `repl.ts:595` 注释明说 "openai-chat (the only protocol this CLI's adapter speaks)" —— 路由未接是已知状态。

---

## 2. 每项目发现

### 2.1 pi（`pi/packages/ai` + `pi/packages/coding-agent`）— 重试/超时最成熟，多协议并存原生

**重试双梯（Q2）**：
- `utils/provider-retry.ts:23-35` `isRetryableProviderError` **镜像 OpenAI/Anthropic SDK 策略**：先看 `x-should-retry` 头（true/false 直接定），无头时 transport（status undefined）=可重试，否则 408/409/429/≥500。
- `:37-67` `getRetryDelayMs` **优先级**：`retry-after-ms` 头 → `retry-after` 头（秒数或 HTTP-date 解析）→ 指数 `0.5×2ⁿ` cap 8s × 向下 25% jitter。**服务器要求的延迟 > `maxRetryDelayMs`（默认 60s）→ 立即抛错**（`:37-49` validateServerRetryDelayMs——宁 fail 不盲等）。
- `:75-95` `abortableSleep`：退避 sleep 可被 AbortSignal 打断（SDK 自带重试计时器忽略 signal，所以 SDK 侧 `maxRetries: 0` + 外包，`anthropic-messages.ts:568-580`）。
- `:114` 每次重试是全新 SDK 请求（X-Stainless-Retry-Count 保持 0）。
- `utils/retry.ts:7-24` **quota/billing 类 429 不可重试**（`insufficient_quota`/`billing`/`GoUsageLimitError`…）——429 二分：瞬时限流 vs 账户限额。`:26-90` 可重试词表含流早断（"stream ended before message_stop"）与服务端明示重试（"you can retry your request"）。`:163-212` `retryAssistantCall` 在 AssistantMessage 层（stopReason error/aborted）执行策略循环，退避中的 abort 归一为 aborted 消息。

**流空闲超时（Q1）**：**三层超时分工**（`coding-agent/src/core/settings-manager.ts:25-26,137-138`）：
- `timeoutMs`：SDK/请求级，透传给 SDK `timeout`（`api/anthropic-messages.ts:572`、`api/openai-responses.ts:148` 等 8 处）；
- `httpIdleTimeoutMs`：**全局 undici dispatcher 的 `bodyTimeout`/`headersTimeout`**（`core/http-dispatcher.ts:81-111` `configureHttpDispatcher`，`undici.setGlobalDispatcher`）——默认 **300s**，UI 档位 30s/1m/2m/5m/禁用（`:8-14`），0=禁用。**传输层一处理所有 provider，零 per-adapter 代码**；
- `websocketConnectTimeoutMs`：连接握手独立预算（codex-responses）。

**多协议路由（Q4）**：`packages/ai/src/models.ts:752-790` —— provider 定义带 `api: ProviderStreams | Partial<Record<TApi, ProviderStreams>>`：单个实现覆盖全部模型，或 **map 按 `model.api` 派发**；`apiFor(model)` 查不到即报错（`:785-788`）。即**选择逻辑是模型上的数据字段 + provider 级派发表**，非全局配置。`api/` 下 anthropic-messages / openai-completions / openai-responses / codex-responses / bedrock / google 等十余 wire 并存，每文件一个 `StreamFunction`。

**预算（Q3）**：`api/simple-options.ts:11-16` `clampMaxTokensToContext`（contextWindow − 估算 − 4096 安全垫）；`:55-61` 思考预算夹逼（`MIN_ANSWER_TOKENS=1024`）。无并发闸。

### 2.2 claude-code-sourcemap（真 CC `restored-src/src/`）— 重试梯子与 idle 看门狗的权威实现

**withRetry（`services/api/withRetry.ts`）**：
- `:52-55` 默认 `DEFAULT_MAX_RETRIES=10`、`MAX_529_RETRIES=3`、`BASE_DELAY_MS=500`；`:789-797` env `CLAUDE_CODE_MAX_RETRIES`。
- `:170-178` **withRetry 是 async generator**——每次等待前 `yield SystemAPIErrorMessage`，重试状态直接进用户可见流（`:508-511`）。
- `:62-89` **前台白名单**（529 只对 repl/sdk/agent/compact 等前台来源重试；未标注默认重试）——wudao M70 §3 的出处。
- `:212-251` 鉴权类失败（401/OAuth revoked/Bedrock/Vertex/ECONNRESET-EPIPE 陈旧 keep-alive 连接）→ **重建 client**（401 先强制刷 token；ECONNRESET 可 `disableKeepAlive()`）。
- `:284-304` **fast-mode 的 Retry-After 二分**：`retry-after < 20s` → 保住 fast mode 原样重试（保 prompt cache）；长/无 → 进冷却降标准速度（min 10min，默认 hold 30min）。
- `:326-365` 连续 529 计数达 3 → 抛 `FallbackTriggeredError(originalModel, fallbackModel)` —— **模型 fallback 由梯子内部触发**，且 `initialConsecutive529Errors` 允许流式失败预填计数（`:135-142`：流式 529 后转非流式 fallback 时两段合计不超 MAX_529_RETRIES）。
- `:384-427` max_tokens 溢出自修（prose 解析 `input + max_tokens > contextLimit` → `maxTokensOverride`，safetyBuffer 1000、FLOOR 3000、thinking budget 下限）——wudao M70 §4 出处。
- `:430-463,519-548` 延迟：`getRetryDelay(attempt, retryAfter)` —— **Retry-After 头直接生效**（秒×1000，跳过 cap），否则 `500×2^(attempt-1)` cap 32s + **向上** 25% jitter。
- `:433-447,814-822` **窗口型限流**：`anthropic-ratelimit-unified-reset` 头（unix 秒）→ 等到重置点而非每 5min 空轮询，cap 6h（`PERSISTENT_RESET_CAP_MS`）；unattended 模式（`:96-104`）退避 cap 5min、长 sleep 按 30s 心跳分块并 yield（`:477-503`）。
- `:696-787` `shouldRetry`：`x-should-retry` 头优先（带订阅档位 gating）、`"type":"overloaded_error"` 体嗅探（SDK 流式时常丢 529 状态码）、408/409/429(订阅 gating)/401(清 key 缓存)/OAuth-revoked-403/≥500。

**流空闲看门狗（Q1，`services/api/claude.ts`）**：
- `:1868-1933`：env 门 `CLAUDE_ENABLE_STREAM_WATCHDOG`；`CLAUDE_STREAM_IDLE_TIMEOUT_MS` 默认 **90s**；**两档**：`STREAM_IDLE_WARNING_MS = timeout/2` 先告警日志，到时 `releaseStreamResources()` 主动 abort（注释点明动机：SDK 请求超时只覆盖首 fetch，不覆盖流 body——陈旧连接可挂死会话）。每 chunk `resetStreamIdleTimer()`。
- `:2305-2334` **降级行为**：看门狗 abort 后 for-await 退出 → 抛 `'Stream idle timeout'` 落入 catch → **转非流式重试**（`:796` `fallbackTimeoutMs` per-attempt 超时、`:871,890`），并带 `exit_delay_ms` 埋点证明 abort 传播时延。另有**被动失速检测**互补（`:1931` 注释：只在下一 chunk 到达时才触发，看门狗才是主动杀）。
- `:1781` SDK `maxRetries: 0`（"Disabled auto-retry in favor of manual implementation"）——与 pi 同判：梯子必须自己拥有。

### 2.3 claude-code（CCB 复刻）— 边缘归一 + 优先级链选择

- **多协议路由（Q4）**：`src/utils/model/providers.ts:11-28` `getAPIProvider` 优先级 = **settings.modelType 参数 > env（CLAUDE_CODE_USE_BEDROCK/VERTEX/FOUNDRY/OPENAI/GEMINI/GROK）> 默认 firstParty**——启动期定死、每请求读环境（冷切）。
- **适配器共性（Q5/Q6）**：`packages/@ant/model-provider/src/shared/openaiStreamAdapter.ts:36-356` `adaptOpenAIStreamToAnthropic` —— 把 OpenAI chunk 流**归一成 Anthropic 内部事件**（thinking/text/tool_use 块状态机 + usage 后置到 message_delta），"下游代码完全不改"（CLAUDE.md：所有兼容层均此模式）。即 CCB 的答案是**单一内部 wire + 边缘转换器**，而非 N 个并列适配器；persona/system 注入因此只需一条路径（`src/context.ts` 构造一次）。

### 2.4 deepseek-harness（dsh）— 策略即数据 + 共享重试插件

- **Q2/Q5**：`packages/llm/llm/src/retry-policy.ts` —— 重试策略是 **provider 路由注册时捕获的不可变配置**（Cordis schema，`:100-103`），两模式：`normal`（有界，默认 max 5 / 500ms / cap 10s / jitter 0.1 对称，`:14-24`）与 `always`（**无界重试直到成功/取消/销毁**，`:48-54`）；可重试码是**稳定枚举**（`EMPTY_RESPONSE/RATE_LIMIT/SERVER/TIMEOUT/TRANSPORT`，`:18-24`）而非 HTTP 数字；`MAX_TIMER_DELAY_MS` 夹逼（同 wudao 2^31 防立即触发）。
- 执行者是**独立插件** `packages/llm/llm-retry/src/index.ts:1-7`："provider-routed retry policy on the agent loop's request recovery extension point. **Each scheduled retry is durable before its cancellable wait**" —— 重试发生在 **loop 扩展点**（不在适配器里），且每次重试先落 session 事件再等待；执行器零配置（策略归 provider，`:27-35` 明确拒绝把 retryPolicy 放错层）。抖动指数 `2^min(retry-1,1024)` 防 overflow（`:59-62`）。
- `packages/llm/llm/src/adapter-failure.ts:17-35`：跨包错误归一为 provider-neutral facts（message/code/status/**providerRetryAfterMs**/requestId）——"Cross-package copies preserve own data but not class identity"，用 `getOwnPropertyDescriptor` 防敌意 getter。**重试词汇表与适配器解耦**的标准做法。
- `packages/llm/llm/src/api-key.ts`：仅单 key 合法性校验（可打印 ASCII），无池轮换。

### 2.5 open-harness — 共享中间件的最小范式（Q5）

`packages/core/src/runner.ts:8-15`：`type Runner = (history, input, options) => AsyncGenerator<AgentEvent>`；`type Middleware = (runner: Runner) => Runner`；`:23-31` `pipe(...mw)(runner) === a(b(c(runner)))`（外层在前）。**横切关注点包 Runner，不进适配器**——38 行说清整个模式。

### 2.6 hermes-agent（Py）— 键池轮换 + 限额观测（Q3）

- `agent/agent_runtime_helpers.py:13` `recover_with_credential_pool` —— **429 时轮换池条目**；`:53-56` `_MAX_AUTH_REFRESH_ATTEMPTS=2`：单条目 OAuth 池反复刷新同一 token 会被上游持续拒绝，**不设上限则自旋永远到不了 fallback 链**（issue #26080 教训）。同文件还有 `try_recover_primary_transport`（限流后重建 client）与 `anthropic_prompt_cache_policy`（cache_control 断点）。
- `agent/rate_limit_tracker.py:1-60`：**被动观测** 12 个 `x-ratelimit-*` 头（RPM/RPH/TPM/TPH × limit/remaining/reset），`RateLimitBucket` 带 `captured_at` 时间校正——只做 /usage 展示，不做前置闸。
- `agent/anthropic_adapter.py:2942`："max_tokens too large given prompt" 错误 → 降 cap 重试（与 wudao M70 §4 同型）。

### 2.7 CodeWhale（Rust）— wire 与 provider 身份正交（Q4 最贴题）

- `crates/config/src/provider_kind.rs:225-245`：厂商 kind 与 **wire 方言分离**——"dialect is `wire = openai|anthropic` on the primary provider config"；`deepseek-anthropic` 等双 wire 方言 kind 保留在枚举但**不占目录行**（`:713` "Opt-in DeepSeek route that speaks the Anthropic Messages wire protocol"）。
- `crates/config/src/provider.rs:84-89,179-180`：`WirePolicy` = `Uniform`（该 provider 全模型同 wire）或 **`PerModel`（目录按模型/端点选 wire）**——与 pi 的 `model.api` 派发同构，两种粒度并存。
- `crates/tui/src/llm_client/mod.rs:3-12`：统一 `LlmClient` + **泛型 `with_retry` 包装任意 async 操作** + `RetryConfig`（enabled/max_retries/initial/max delay/exponential_base/jitter/respect_retry_after/retryable_status_codes/请求超时）+ `LlmError` 分类（`:336-452`，`is_retryable`/`suggested_retry_delay`，`:352` 注释区分"普通 429 退避可解"与"重试无解的 429 亚型"）。

---

## 3. 六问逐条结论

| # | 问题 | 结论（一句） | 关键证据 |
| --- | --- | --- | --- |
| 1 | 流空闲超时 | **块间 idle 看门狗是主流**（每 chunk 重置计时器，到时主动 abort 流 body）；CC 两档（半时告警→到时杀）且**降级 = 转非流式重试**（带独立 per-attempt 超时）；pi 走另一路——undici 全局 `bodyTimeout/headersTimeout`（默认 300s）在传输层一次覆盖所有协议，另配请求级 `timeoutMs` 与连接级 `websocketConnectTimeoutMs` 三层分工；动机一致：SDK 超时只管首 fetch 不管流 body | CC `claude.ts:1868-1934,2305-2334`；pi `http-dispatcher.ts:81-111`、`settings-manager.ts:137-138` |
| 2 | 重试梯子 | 共识形态：**429/5xx(含 529 体嗅探)/408/409/transport 可重试，4xx 语义错与 abort 不重试**；指数 500ms×2ⁿ cap 32s + ±25% jitter；**Retry-After 头优先且直接生效**（pi 超 60s 上限宁 fail、CC 跳过 cap、dsh 归一成 `providerRetryAfterMs`）；进阶分型：quota-429 不可重试（pi）、连续 529 计数→模型 fallback（CC）、后台来源重试白名单（CC= wudao M70 出处）、鉴权失败重建 client/刷 token（CC）、overload 同 key 长梯（wudao 已有） | pi `provider-retry.ts:23-67`、`retry.ts:7-24`；CC `withRetry.ts:52-89,519-548,696-787`；dsh `retry-policy.ts:14-24` |
| 3 | 上限/预算 | 请求级 max_tokens 夹逼到 contextWindow（pi `clampMaxTokensToContext`）；**键池轮换 = 429 时轮换 + 冷却**（wudao keyPool 已有；hermes 同型且补了"auth 刷新上限 2 次"防自旋）；限额预算**只做被动观测**（hermes 12 头 tracker、CC unified-reset 等待重置点）；**所有参考项目都没有客户端并发闸**——移植时不必发明 | pi `simple-options.ts:11-16`；hermes `agent_runtime_helpers.py:13,53-56`、`rate_limit_tracker.py:1-60`；CC `withRetry.ts:814-822` |
| 4 | 多协议路由 | 三种先例：① **pi：模型级 `model.api` 字段 + provider 级派发表**（查不到即报错，每请求派发）；② **CodeWhale：wire 与厂商正交的显式 config 字段**（`wire = openai\|anthropic`，WirePolicy Uniform/PerModel 双粒度）；③ CCB：settings.modelType > env > 默认的优先级链（启动期冷切）。切换语义：pi 天然每请求可换；CCB 冷切；**wudao 已有的 `onProviderSwitch.build` 回合间重建缝就是热切落点** | pi `models.ts:752-790`；CodeWhale `provider_kind.rs:225-245`、`provider.rs:84-89`；CCB `providers.ts:11-28`；wudao `session-engine.ts:571-591` |
| 5 | 适配器共性抽取 | **共享层，不复制**：open-harness `Middleware = (runner)=>Runner` + pipe 是范式；dsh 把重试策略做成 provider 配置、执行放独立插件在 **loop 扩展点**（且重试先持久化再等待）；CodeWhale 统一 client + 泛型 `with_retry`；CCB 反向解法——边缘归一成单一内部 wire（stream-adapter），下游只有一条路径。**wudao 的 `withRetry/withRetryStream` 已是该层，缺口只是两个适配器没调用 + 看门狗内联** | open-harness `runner.ts:8-31`；dsh `llm-retry/src/index.ts:1-35`；CodeWhale `llm_client/mod.rs:3-12`；CCB `openaiStreamAdapter.ts:36` |
| 6 | persona/system 注入点 | **统一在协议无关层注入**：pi 的 systemPrompt 在 Context 上、各 wire 实现只做参数映射（anthropic `system` / openai system message / responses `instructions`）；CCB 在 context 构造一次、兼容层转换。wire 特有差异（头/请求体键）在**适配器 fetch 入口做 per-protocol overlay**。**wudao 现有结构正中要害**：层3 `withPersona` 装饰 ModelClient（协议无关）+ 层1/2 `applyWirePersona(protocol)` 在 fetch 入口——无需为多协议改注入模型；`toolNameMap` 双向映射为 wudao 原创（参考项目无等价物） | pi `api/*`（buildParams 读 Context）；CCB `context.ts` + adapter；wudao `decorator.ts:83-108`、`apply.ts:66-75` |

---

## 4. 移植与路由建议

### 4.1 加固项 → 落点

| 加固项 | 落点 | 依据/先例 |
| --- | --- | --- |
| **重试梯子接入**（最高性价比，先做） | **零新代码**：两个工厂的 generate/stream 分别包 `withRetry(() => …)` / `withRetryStream(() => …)`。`isRetryableProviderError` 按消息 regex 分类，而两个适配器抛的 `ProviderHttpError` 消息格式完全一致（§1.1/1.2）；`ContextLengthError`/abort 同样自动排除 | 先例：dsh 重试在 loop 层不在适配器内；CodeWhale 泛型 with_retry；pi `maxRetries:0` + 外包。**注意**：`querySource` 要从 `ModelInput.querySource` 穿进梯子 options（照抄 openai-compatible.ts:155,193） |
| **stream idle 看门狗** | **抽共享 helper**：把 openai-compatible.ts:539-575 的 armIdle/clearIdle/race 模式抽成 `idleWatchdogRead(reader, ms)`（或让 `sseDataLines` 接受 `idleTimeoutMs` 参数、超时抛已导出的 `StreamIdleError`），三个适配器共用——sseDataLines 本就被 anthropic/responses 共享，是天然落点 | 先例：CC 看门狗（告警半值档可一并加）；pi 传输层全局方案（undici bodyTimeout）是备选——但 wudao 测试注入 fetch，per-reader race 更可控。**抽出本身是原创**（CC/pi 都各自内联/全局），部件全有先例 |
| **累积上限（OOM caps）** | `MAX_ACCUM_CHARS`/`capAccumulated`/`isCappedReasoning` 从 openai-compatible 导出，两个适配器的 text/reasoning/tool-json 累积点套用 | wudao 自有先例（OOM fix）；纯函数直接搬 |
| **onRetry 可观测** | 随梯子自带；工厂把 `options.retry`/`options.onRetry` 透传（当前被忽略） | wudao 已有；CC 用 generator yield 系统消息是更强形态（远期可选） |
| **模型 fallback 链（M62 §7）** | **抽装饰器** `withModelFallback(client, config, options): ModelClient`，三工厂共用（现内联在 openai 工厂 :120-164）；`isModelFallbackEligible`/`isKeyClassFailure` 已导出 | 先例：CC `FallbackTriggeredError` 由梯子内 529 计数触发（连续 3 次）；dsh always 模式。抽装饰器是**原创重组**，语义（sticky streak=2）保持 |
| **429 Retry-After 尊重**（顺手补强，三个引擎都缺） | 梯子里读 `res.headers` 的 `retry-after`/`retry-after-ms`，超 60s 上限抛错；`ProviderHttpError` 加 `retryAfterMs` 字段 | 先例强：pi `provider-retry.ts:51-67`（含 HTTP-date 解析与 60s fail 上限）、CC `withRetry.ts:519-548`、dsh `providerRetryAfterMs`。**原创点=把它加进 wudao 现有梯子** |
| **attachments/图片（M79）** | gate（`assertImagesSupported`）与 offload 预算（`offloadRequestImages`）共享；content-parts per-wire：anthropic `{type:"image",source:{…}}` 块、responses `input_image`——各自实现，不可共享 | 先例：dsh attachment 包分层同思路 |
| **reasoningEffort 映射**（anthropic `thinking:{budget}` / responses `reasoning:{effort}`） | 各适配器请求体构造处，走 config 矩阵扩展（`reasoningFormatBody` 增加 anthropic/responses 项或独立小函数） | pi 每 API 自带 thinking 参数映射（`anthropic-messages.ts` buildParams）；**超出本次加固范围，单列防漏** |
| 并发闸 | **不做**——7 个参考项目无一有客户端 LLM 并发闸 | §3 Q3 |

### 4.2 路由建议

1. **config 字段**：`ProviderConfig` 加 `wire?: ProtocolId`（缺省 `"openai-chat"`，向后兼容），解析链 `selection.wire > env WUDAO_WIRE > profile 默认`。先例：CodeWhale `wire = openai|anthropic` 字段（provider_kind.rs:225-245）；pi `model.api`（若将来要 per-model wire，CodeWhale `WirePolicy::PerModel` 是扩展位）。**不新增第四个 profile 维度**——wire 与厂商正交（CodeWhale 教训：双 wire 方言不占目录行）。
2. **派发工厂**：新增 `createProvider(config, options): ModelClient`（可放 index.ts 或新 dispatcher 文件）：`switch (wire) { "anthropic": createAnthropicProvider; "responses": createResponsesProvider; default: createOpenAICompatibleProvider }`。先例：pi `apiFor(model)` 派发表 + 查不到即抛错（models.ts:785-788）。
3. **CLI 接通**：9 个生产构造点把 `createOpenAICompatibleProvider` 换成 `createProvider`（`repl.ts:603`、`session-engine.ts:242,574`、`app.tsx:619,652`、`index.ts:1147`、`goal.ts:109`、`sidecar.ts:376`、`agents/index.ts:97`、`workflow/cli.ts:345,483`）。`session-engine.ts:571-591` 的 `onProviderSwitch.build` 与 REPL `modelRef` 只改一行工厂调用即获得 wire 切换。
4. **冷/热切语义**：**沿用现有 provider 切换语义 = 回合间热切（重建 client），永不流中切**。换 wire 重建后 persona 层1/2 自动按新 `ProtocolId` 取 overlay（`applyWirePersona` 在每个适配器 fetch 入口传自己的协议，无需改）；层3 `withPersona` 协议无关，零改动。冷启动归因沿用 `PROVIDER_SWITCH_COLD_ATTRIBUTION`（wire 变更必然断前缀缓存，cold turn 标注语义一致）。先例：pi 每请求派发（更热）；CCB 启动期冷切——回合间重建是两者之间的合理点，且 wudao 缝已在。
5. **验收**（确定性）：① wire=anthropic 时 CLI 发出的请求体/messages 形状快照；② wire 切换（/provider 或 env）后 persona headers/body 取对应协议 overlay 的 wire 捕获测试（det-55-persona.ts 模式扩展到 anthropic/responses）；③ 两适配器梯子重试（429×2 → 成功）与 idle 看门狗（无 chunk 流超时抛 StreamIdleError 并走梯子）的脚本化 fetch 测试。

### 4.3 先例/原创标注汇总

- **纯先例移植**：梯子包装两个适配器、Retry-After 尊重、fallback 链语义、wire 路由字段、回合间切换语义、persona 注入分层。
- **原创（部件有先例）**：`sseDataLines` 内嵌 idle 看门狗（部件=CC 看门狗 + wudao M58 §B）；`withModelFallback` 装饰器抽取（语义=wudao M62 §7 / CC 529 计数）；`createProvider` 三路派发（模式=pi/CodeWhale）。
- **wudao 独有、无参考等价物**：`withPersona` 的 toolNameMap 双向映射、persona 三层（headers/body/prompt）数据化定义、BODY_WHITELIST 每协议白名单——这些是 persona spec 的原创设计，本次调研未发现需要修改的证据（多协议下注入点选择与所有参考项目一致）。
