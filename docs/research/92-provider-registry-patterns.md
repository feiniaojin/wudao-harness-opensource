# 92 — Provider 注册表 / 模型目录 / 每模型元数据：参考项目调研（r7）

**日期**: 2026-08-23 · **Agent**: r7（READ-ONLY）· **对象**: `2026-08-23-provider-management-design.md`（provider 管理升级 spec）的 6 个调研问题
**方法**: 只读扫描 8 个指定参考项目 + 2 个强相关补充（`opencode`、`claude-code-sourcemap`——前者是"~100 provider 规模"的最佳对照，后者是 spec 设计 DNA 的权威源）。所有结论附 `路径:行号` 坐标（相对各项目根）。零参考项目被修改。

---

## 1. 每项目发现

### 1.1 pi（`pi/`）— 三层组合的运行时注册表，本调研最强先例

**注册机制（Q1）**：三层组合，`builtin Provider（代码）⊕ models.json（用户配置）⊕ extension（插件 API）`。
- 底座是**运行时可变注册表**：`MutableModels.setProvider/deleteProvider/clearProviders`（`packages/ai/src/models.ts:225-230`），provider 以 `createProvider({id, name, baseUrl, auth, models, api})` 构造（`packages/ai/src/providers/deepseek.ts:6-17`）。
- 用户配置层 `models.json`：`{providers: Record<string, ProviderConfig>}`，**key 是任意字符串**——命中内置 id 即 overlay，新 key 即自定义 provider（`packages/coding-agent/src/core/model-config.ts:208-210`）。typebox schema 校验 + 深冻结快照（`model-config.ts:237-299`），schema 不过则整个文件作废并保留 error 串供 UI 展示（`model-config.ts:271-278`，`cli/list-models.ts:34-37` 以 warning 呈现）。
- 插件层：`ModelRegistry.registerProvider(provider | name, ProviderConfigInput)` 双签名（`packages/coding-agent/src/core/model-registry.ts:131-156`）；`ProviderConfigInput` 允许带 `streamSimple`（完全自定义流实现）与 `refreshModels`（`packages/coding-agent/src/core/provider-composer.ts:46-71`）。

**字段面（Q2）**：models.json 的 `ProviderConfigSchema` = `name/baseUrl/apiKey/api/oauth/headers/compat/authHeader/models[]/modelOverrides{}`（`model-config.ts:195-206`）；`ModelDefinitionSchema` = `id/name/api/baseUrl/reasoning/thinkingLevelMap/input/cost/contextWindow/maxTokens/samplingParams/headers/compat`（`model-config.ts:158-172`）。`apiKey` 支持 env 引用与命令取值（AuthStatus source 枚举 `models_json_key/models_json_command/environment`，`provider-composer.ts:73-77`）。

**模型目录（Q3）**：**静态目录 + 动态刷新并存**。静态：每 provider 一份 JSON 目录经 `flattenModelCatalog` 展平（`packages/ai/src/model-catalog.ts:17-27`、`packages/ai/src/providers/deepseek.models.ts`），由 `scripts/generate-models.ts` 从 OpenRouter 公共目录生成——`contextWindow = model.top_provider?.context_length || model.context_length || 4096`（`scripts/generate-models.ts:1080`）。动态：`Provider.refreshModels?(context)` / `fetchModels` 钩子（`packages/ai/src/models.ts:119-127, 750`），配持久化 `ModelsStore`（按 providerId 存 `models + lastModified + etag`，回放 `If-None-Match`，`packages/ai/src/models-store.ts:11-45`）——即 HTTP 条件请求缓存。pi 刷的是**远端中央目录**（models.dev 族），不是各 provider 自己的 `/models`。

**每模型元数据（Q4）**：`Model<TApi>` 接口 `contextWindow: number; maxTokens: number` 为必填（`packages/ai/src/types.ts:821-850`，另含 cost 四费率/tiers、samplingParams、compat）。自定义模型默认 `contextWindow ?? 128000`、`maxTokens ?? 16384`（`provider-composer.ts:160-161`），`<=0` 报错（`provider-composer.ts:144-149`）。

**规模 UI（Q5）**：`pi --models` 列表：fuzzy 过滤键 = `` `${m.provider} ${m.id}` ``（`packages/coding-agent/src/cli/list-models.ts:49`），按 provider→model 排序，表格列含 **context（200K/1M 人性化）与 max-out**（`list-models.ts:65-72`，`formatTokenCount` 12-24）。

**Overlay（Q6）**：`composeModelProvider` 明确组合次序与注释："models.json modelOverrides are the topmost user-config layer"（`provider-composer.ts:431-446`）：base → `applyModelsJson`（自定义模型按 id **原地 upsert**，`provider-composer.ts:198-204`；缺省字段从同 id 内置模型继承，否则从 `models[0]` 继承，`provider-composer.ts:200`）→ extension 替换 → `modelOverrides` 逐字段覆盖（`applyModelOverride`，contextWindow 在 `provider-composer.ts:121`）。注册时**立即执行一次 getModels() 做饥饿校验**，让结构性错误在注册/reload 时报出（`provider-composer.ts:447-448`）。注意：**pi 允许用户配置覆盖 compat（含 thinkingFormat）**——`mergeCompat` 浅合并 + 路由嵌套对象深合并（`provider-composer.ts:81-101`）。

### 1.2 claude-code（CCB 复刻，`claude-code/packages/@ant/model-provider`）— 编译期静态表的对照组

- 4 个 provider（Anthropic/OpenAI/Gemini/Grok）编译期固定，DI 仅注入 client 工厂与 hooks（`packages/@ant/model-provider/src/index.ts:13-21`、`src/client/index.ts:5-21`）。
- 模型映射 = 静态 `DEFAULT_MODEL_MAP` + env 覆盖链：`OPENAI_MODEL > OPENAI_DEFAULT_{FAMILY}_MODEL > ANTHROPIC_DEFAULT_{FAMILY}_MODEL > DEFAULT_MODEL_MAP > 透传`（`src/providers/openai/modelMapping.ts:8-55`）。
- 无注册表、无目录、无 contextWindow 元数据、无用户自定义 provider。**定位：这是"不做 provider 管理"时长什么样的样本**——wudao 现状（闭合并集 + 硬编码成员表）与之同构。

### 1.3 claude-code-sourcemap（真 CC，补充扫描）— 单厂商封闭 + 运行时 /models 拉取（意外发现）

- provider = 闭合四值并集 `'firstParty'|'bedrock'|'vertex'|'foundry'`，由 env 布尔选择（`restored-src/src/utils/model/providers.ts:4-13`）。**没有自定义 provider 概念**（单厂商产品）。
- **但模型能力目录是运行时拉的**：`refreshModelCapabilities()` 调 `anthropic.models.list()`（Anthropic Models API，即厂商 /models 等价物），解析 `{id, max_input_tokens, max_tokens}` 写入 `~/.claude/cache/model-capabilities.json`（0600、带 timestamp、内容不变跳写，`restored-src/src/utils/model/modelCapabilities.ts:83-116`）；读取走 memoized 同步 + **最长 id 优先精确匹配、失配退化为子串匹配**（`modelCapabilities.ts:55-80`）。仅 first-party + 内部用户启用（`modelCapabilities.ts:45-50`）。
- 上下文窗口变体编码进模型名：`[1m]` 后缀约定（`utils/model/model.ts:183,440`）。
- **教训**：即便单厂商封闭如真 CC，"从 /models 拉 + 落盘缓存 + 按模型查窗口"也是已上线的生产形态；wudao 的 `settingsListModels` 不是冒险设计。

### 1.4 CodeWhale（Rust）— 静态 ~35 provider 注册表 + extras 自定义表 + models.dev 目录 + 最强 picker

**注册机制（Q1）**：内置 = `provider::all_providers()` 静态注册表，`Provider` trait 暴露 `kind/id/display_name/default_base_url/default_model/env_vars/provider_config_key/aliases/wire_policy/credential_help`（`crates/config/src/provider.rs:150-195`；credential_help 含每厂商取钥 URL/文档/指引，`provider.rs:196+`）。自定义 = 配置文件 `[providers.<id>]` 任意 TOML 表，落 `ProvidersToml::extras`，**必须 `kind = "openai-compatible"`**（`crates/config/src/lib.rs:940-948`（key 解析）、`lib.rs:2610-2645`（校验 + 报错文案））。选中自定义 id 时要求对应表存在，否则启动报错（`lib.rs:2616-2623`）。

**字段面（Q2）**：`CUSTOM_PROVIDER_FIELD_HINT = "api_key, base_url, model, context_window, mode, wire, auth_mode, insecure_skip_tls_verify, http_headers, path_suffix, kind"`（`lib.rs:954-956`）；运行时合并结构 `merge_provider_config` 另含 `reasoning_stream_style/max_concurrency/oauth_credential_generation/external_credentials`（`crates/tui/src/config.rs:10190-10216`）。

**模型目录（Q3）**：上游分类法 = models.dev（`MODELS_DEV_API_URL/MODELS_URL/CATALOG_URL`，`crates/config/src/models_dev.rs:26-30`）；模块刻意 network-free（"Runtime fetch/cache policy belongs above this layer"，`models_dev.rs:1-16`），配套 bundled snapshot（`catalog.rs`）。关键边界照抄 models.dev：**provider-agnostic 模型事实 vs provider-scoped wire offering 分离**，`base_model` 显式 join 才认定同源，禁止从 id 前缀推断归属（`models_dev.rs:10-16, 60-78`）。

**每模型元数据（Q4）**：`RouteLimits {context_tokens, input_tokens, output_tokens}` 全 Option——"None = unknown, not zero"（`crates/config/src/route/offering.rs:23-43`）；models.dev `limit.context → context_tokens`（`models_dev.rs:334-338`）。解析链：**route 目录 limits > 静态能力矩阵**（`crates/tui/src/route_budget.rs:20-35`）；静态矩阵内部再分：目录 → 模型名后缀提示（`qwen3-32b-256k` → 256K，`crates/tui/src/models.rs:166-193, 600-609`）→ 厂商启发（deepseek v4=1M/legacy=128K）→ 已知表 → claude 200K。用户覆盖：`[providers.<id>].context_window`（`>0` 校验，`lib.rs:1000-1007`；`context_window_for_provider_config` 读取，`crates/tui/src/config.rs:5609-5625`），作为 `CapabilityOverride` 注入（`crates/tui/src/tui/model_picker.rs:2092-2096`）。展示层 `ModelReferenceCard.context_window + humanize "1M"/"131K"/"unknown"`（`crates/config/src/model_reference.rs:103-147`）。

**规模 UI（Q5）— 全场最佳**：`provider_picker.rs` 8370 行 + `model_picker.rs` 2960 行。**跨字段搜索**：query 匹配 display_name / provider_id / kind / **base_url** / 默认路由 logical model 与 wire model id——"输模型名能浮出能供它的 provider"（`crates/tui/src/tui/provider_picker.rs:859-881`）。自定义 provider 与内置同列表渲染（`from_custom_config_with_runtime_status`，`provider_picker.rs:480-494`）。目录状态徽标 `"N bundled" / "default-only" / "legacy"`（`provider_picker.rs:846-853`）+ 并发徽标 `req:2/8`（`provider_picker.rs:882-899`）。`/provider <name>` 与 `--provider` 免重输 key 切换（`config.example.toml:12-24`）。

**Overlay（Q6）**：`merge_provider_config` 逐字段 `override.or(base)`（`crates/tui/src/config.rs:10190-10216`）；配置重写时保留未知字段（`crates/config/src/config_document.rs:571`）。

### 1.5 open-harness — 反面教材：不拥有目录的 harness

- `packages/core/src/providers/` 是 **Fs/Shell provider**（`index.ts:1-3`），LLM 侧完全委托 Vercel AI SDK：`provider-chatgpt` 单一 OAuth provider、常量硬编码（`packages/provider-chatgpt/src/constants.ts:5-15`）、`languageModel/responses` 工厂（`src/provider.ts:33-64`）。
- 后果：contextWindow 退化为**调用方传入的裸数字** `SessionOptions.contextWindow?: number`（`packages/core/src/session.ts:114-115`），无目录、无 per-model 元数据、无校验。
- **教训**：不拥有模型目录的 harness，上下文预算只能靠用户手填——这正是 wudao 要避免的退化路径，反向印证 spec 建注册表的必要性。

### 1.6 deepseek-harness（dsh）— 与 spec §7 逐字段同构的解析链

- **路由注册表 = settings.yaml providers dict，key 即路由名，不要求命中内置目录**（"A route key is not required to name an installed pi-ai provider"，`packages/llm/llm-pi-ai/src/config.ts:3-11, 87`）；底座是 vendored pi-ai 内置目录（`catalog.ts:157-196`）。
- `PiAiProviderProfile` 字段面：`apiKeyEnv(CredentialRef)/displayName/api/baseURL/models[]/modelOverrides{}/compat/defaultContextWindow/defaultMaxTokens/defaultInput/retryPolicy`（`config.ts:87-140`）。
- **contextWindow 解析链与 spec §7 完全同构**：`entry.contextWindow ?? base?.contextWindow ?? request.defaultContextWindow`，正整数校验，非服务化路由在 resolve 时报错（`packages/llm/llm-pi-ai/src/catalog.ts:851-856`；fail-loud 原则 `catalog.ts:11-15`："an unserviceable route fails while its configuration is being resolved — the earliest point that can name the offending key"）。
- `modelOverrides` 的定位原话："correct one model, keep the other thirty-seven — a three-line edit"（`catalog.ts:572-579`）。`models` 列表**整体替换**目录（`config.ts:102-108`），override 只打补丁。
- 明确不做运行时探测："nothing interrogates a gateway for what it accepts"（`catalog.ts:554-557`）——与 wudao spec 的 /models 拉取形成有意的分歧点。
- 推理字段**必须可覆盖**：`reasoningEfforts?: false | PiAiReasoningEfforts` 允许从目录模型上剥除推理或改写分级词表（`catalog.ts:560-567`）。

### 1.7 hermes-agent（Py）— 插件注册表 + /models 运行时拉取的最直接先例

**注册机制（Q1）**：运行时插件注册表，三个来源：bundled `plugins/model-providers/<name>/`、用户 `$HERMES_HOME/plugins/model-providers/<name>/`、pip entry point；懒发现；**同名时用户插件覆盖内置（last-writer-wins）**（`providers/__init__.py:1-46`）。profile 是声明式 dataclass（"profiles declare behavior; client construction stays on AIAgent"，`providers/base.py:1-16`）。

**字段面（Q2）**：`ProviderProfile`：`api_mode/aliases/display_name/description/signup_url/env_vars/base_url/models_url/auth_type(supports api_key|oauth_device_code|oauth_external|copilot|aws_sdk)/supports_health_check/supports_vision/supports_prompt_cache_key/fallback_models/default_headers/fixed_temperature/default_max_tokens/default_aux_model` + 钩子 `prepare_messages/build_extra_body/build_api_kwargs_extras(reasoning_config)/fetch_models`（`providers/base.py:38-202`）。

**模型目录（Q3）— 与 spec settingsListModels 最像**：`fetch_models()` 一等成员，8s 超时；**三级端点解析**：①调用方传入的自定义 base_url + `/models`（仅当与 profile 默认不同）→ ②`profile.models_url` 显式覆盖（OpenRouter 目录端点 ≠ 推理端点的场景）→ ③`base_url + /models`；Bearer + default_headers；返回 `list[str]` 或 None；**调用方必须在 None 时回落静态 `_PROVIDER_MODELS`**（`providers/base.py:197-240`，docstring 完整写了契约）。doctor 用 /models 探测做健康检查（`base.py:57`）。

**每模型元数据（Q4）**：`context_length` 是**运行时参数**（TOTAL 窗口 = input+output，用于 max_tokens 钳制 `≤ context_length - 1`，`agent/anthropic_adapter.py:2916-2984`）；配置层手动覆盖旋钮，注释明确"Leave unset — auto-detects from provider. Set manually only when auto-detection is wrong (local server with custom num_ctx, or a proxy that doesn't expose /v1/models)"（`cli-config.yaml.example:85-92`）。Bedrock 探测 + 静态回落（`agent/bedrock_adapter.py:1777-1780`）。

**自定义 provider（Q2/Q6）**：yaml `providers:` 具名条目：`base_url/api_mode/model/extra_headers(${ENV} 插值)/api_key|key_env|key_cmd`；**key_cmd = 命令铸造短时凭证**（每请求执行、缓存至临近过期、支持 bare token 或 `{access_token, expires_in}` JSON，`cli-config.yaml.example:139-185`）。

### 1.8 HarnessX（Py，快速扫）— 角色→provider 映射

- `model_config.yaml` 是 **role→provider 映射**而非注册表：`main/small/...` 键 + `_target_` Python 类路径（含 LiteLLM 桥），`ModelConfig.override()` 合并覆盖（`harnessx/core/model_config.py:11-69, 91-140`）。对 wudao 的参考价值：多角色（主模型/小模型）拆分是另一种维度，spec 未涉及、本期也不必涉及。

### 1.9 OpenHarness（Py）— profile 级 context_window + 整卡 overlay

- 内置目录 `default_provider_profiles()` ~10 个 profile（`src/openharness/config/settings.py:196-284`）；`ProviderProfile` 字段：`label/provider/api_format/auth_source/default_model/base_url/last_model/credential_slot/allowed_models(list[str])/context_window_tokens/auto_compact_threshold_tokens`（`settings.py:124-137`）。
- 合并语义：saved profiles **整卡覆盖**内置同名 profile，仅当 saved 缺 base_url 时继承内置的（`merged_profiles`，`settings.py:614-627`）；任意新 key = 自定义 profile。内置 label 永远取当前内置目录（"Built-in profiles always use the current built-in catalog label so old settings stay fresh"，`settings.py:290-299`）——**只冻结展示、不冻结行为**的 overlay 变体。
- 模型管理全手工：`/model` 命令往 `allowed_models` 追加/删除（`ohmo/gateway/provider_commands.py:70-89`）；`/provider show|list|PROFILE` 切换（`provider_commands.py:13-49`）。
- **context_window_tokens 在 profile（provider）级而非模型级** + 相邻的 `auto_compact_threshold_tokens`——即 spec `defaultContextLength` 的直接同构物，但缺少 per-model 层。

### 1.10 opencode（补充）— ~100 provider 规模的生产答案

- 注册机制：models.dev 数据库 ⊕ env key ⊕ auth 存储 ⊕ 插件 auth loader ⊕ 自定义 loader ⊕ config 重放，来源打标 `source: "env"|"config"|"custom"|"api"`（`packages/opencode/src/provider/provider.ts:1546-1630`、`Info` schema `provider.ts:1070-1079`）。
- config `provider.<id>` schema：`api/name/env/id/npm/whitelist/blacklist/options{apiKey, baseURL, timeout, headerTimeout, chunkTimeout...}/models: Record<id, Model>`，**config 级 Model 含 `limit: {context, input?, output}`**（`packages/core/src/v1/config/provider.ts:10-140`）——用户在配置文件里给自定义 provider 写每模型 context 上限的完整先例。whitelist/blacklist 对目录模型做白/黑名单过滤（`provider.ts:1671-1674`）。
- 目录运行时拉取 + 缓存：`https://models.opencode.ai/api.json`，磁盘缓存 `models.json`，**5 分钟 TTL freshness + 跨进程 flock + 原子 tmp+rename + 内嵌 snapshot 兜底 + `OPENCODE_MODELS_URL/PATH/DISABLE_MODELS_FETCH` 旗标 + 后台每 60 分钟刷新 + 指数退避重试 + 10s 超时**（`packages/core/src/models-dev.ts:158-266`）。
- **每 provider 运行时发现**：`discoverModels` 自定义 loader（gitlab duo workflow 模型），返回带 `limit: {context: m.context, output: m.output}` 的活模型（`provider.ts:666-700, 1604-1619`）——运行时发现的结果带 context 元数据的先例。

---

## 2. 六问题逐条结论表

| # | 问题 | 结论 | 最强证据 |
| --- | --- | --- | --- |
| Q1 | 静态表 or 运行时注册表？自定义怎么接入？ | **多厂商 harness 全部是运行时可扩展注册表**；只有单厂商（真 CC）或 adapter 垳（@ant/model-provider、open-harness）停留编译期。接入方式两种：(a) **配置文件 keyed dict**（pi models.json / CodeWhale `[providers.<id>]` / OpenHarness profiles / opencode config / dsh settings.yaml / hermes yaml）——主流；(b) 代码插件（pi extension API、hermes 插件目录、opencode npm loader）。key 命中内置 = overlay、新 key = 自定义，是 pi/OpenHarness/opencode 的共同语义 | pi `model-config.ts:208-210`；CodeWhale `lib.rs:940-948` |
| Q2 | 自定义 provider 字段面？ | 共识核心 = `baseUrl + key(含 env 引用) + wire 格式 + 模型表 + 每模型 limit`；扩展项按频次：headers（pi/hermes/opencode/CodeWhale）、TLS 旗标（CodeWhale `insecure_skip_tls_verify`）、超时族（opencode）、auth_mode/OAuth（CodeWhale/pi）、别名（CodeWhale/hermes）、展示元数据 label/description/signup_url（hermes/CodeWhale/OpenHarness）、能力开关（hermes `supports_*`、pi `compat`、CodeWhale `wire_policy`）、**命令铸造凭证 key_cmd**（hermes 独有） | hermes `base.py:38-102`；CodeWhale `lib.rs:954-956` |
| Q3 | 手工清单 vs /models 拉取？有人运行时拉吗？ | 三种策略各有生产实现：(a) **中央目录**（models.dev）——opencode 运行时拉 + TTL 缓存（`models-dev.ts:158-266`）、CodeWhale 只解析不联网、pi 构建期 codegen；(b) **provider 自己的 /models 运行时拉**——hermes `fetch_models`（三级端点解析 + 静态回落，`base.py:197-240`）、真 CC `models.list()→0600 落盘缓存`（`modelCapabilities.ts:83-116`）、opencode `discoverModels` loader；(c) 纯手工——OpenHarness allowed_models、CodeWhale config model。**手工 + 运行时拉取并存是常态，不是妥协** | hermes `base.py:197-240`；真 CC `modelCapabilities.ts:83-116` |
| Q4 | context window 存哪、什么形状、优先级？ | 形状共识 = **每模型必填数值字段**（pi `contextWindow`、models.dev `limit.context`、opencode `Model.limit.context`、dsh `contextWindow`），Option 语义统一为"None=unknown 而非 0"（CodeWhale `RouteLimits`）。**优先级共识：模型条目 > 内置目录 > provider 级默认 > 静态启发 > 全局/env**——没有任何一家把 env 放在 per-model 元数据之上；env 全是最后兜底。用户手动覆盖旋钮每家都有（hermes `context_length`、CodeWhale `context_window`、pi `modelOverrides.contextWindow`），校验统一为正整数 | dsh `catalog.ts:851`；CodeWhale `route_budget.rs:20-35` |
| Q5 | 几十上百 provider 的 UI？ | **CodeWhale（~35-40 provider）是最佳实现**：跨字段搜索（名称/id/kind/**base_url**/默认模型名——搜模型名浮出 provider）+ 自定义与内置同列表 + 目录状态徽标（N bundled/default-only）+ 并发徽标；pi 是 CLI 版：fuzzy over `provider+id` + context/maxOut 列。master-detail 无一家字面实现（TUI picker 本质即"列表+详情"两栏）；百级列表均不虚拟化 | CodeWhale `provider_picker.rs:859-881`；pi `list-models.ts:49,65-72` |
| Q6 | 用户配置覆盖内置的模式？ | 四种：①**逐字段 `override ?? base`**（CodeWhale `merge_provider_config`、dsh、pi `applyModelOverride`）——主流；②**整卡替换 + 选择性继承**（OpenHarness：整 profile 覆盖、仅继承 base_url、label 永远跟内置走）；③**代码级 last-writer-wins**（hermes 用户插件覆盖内置插件）；④**显式分层组合 + 注册期饥饿校验**（pi：base→models→extension→modelOverrides，`composeModelProvider` 注册即跑一次 getModels 报结构性错误）。附加手段：白/黑名单过滤目录（opencode）、未知字段保真重写（CodeWhale config_document） | CodeWhale `config.rs:10190`；pi `provider-composer.ts:431-448` |

---

## 3. 对 provider-management spec 的印证 / 挑战

### 3.1 有先例支撑的决策（可放心实施）

| spec 决策 | 先例 |
| --- | --- |
| §3 `~/.wudao/providers.json` 全局 keyed dict：命中内置 = overlay、新 key = 自定义 | pi models.json（`model-config.ts:208-210`）、OpenHarness merged_profiles、opencode config providers——三家同语义 |
| §4 `ProviderName` 放宽为 string、内置保留 `BuiltinProviderName` 编译期表 | pi `ProviderId = KnownProvider | string`（`packages/ai/src/types.ts:76`）逐字同构；CodeWhale `ApiProvider::Custom + provider_id 字符串` |
| §4 registry-aware 闸门（`isKnownProvider`）替代闭合并集校验 | CodeWhale `is_builtin_provider_config_id` + named-custom 双路（`lib.rs:946-950, 2600-2645`） |
| §7 `resolveContextWindowTokens` 四级链 `model > provider 默认 > env > 64k` | **dsh 逐字段同构**：`entry.contextWindow ?? base.contextWindow ?? defaultContextWindow`（`catalog.ts:851`）；"env 最后兜底"是全场共识（无一家反例） |
| §7 contextLength 正整数校验 + loop 侧 learned-window `min()` 安全网保留 | 正整数校验全场一致（CodeWhale `lib.rs:1000-1007`、pi `provider-composer.ts:144-149`）；CodeWhale 同样保留静态启发作误配兜底（`models.rs:166-193`） |
| §5 `settingsListModels` 解析 OpenAI 形状、失败分类错误、不进 agent 数据面 | hermes `fetch_models` 返回 `list[str]`/None + 调用方静态回落（`base.py:197-240`）；探测请求与数据面分离 = pi 把动态刷新放 Provider 钩子而非 ModelClient 的同款边界感 |
| §5 key 三级梯子（粘贴 → env → 凭据文件）、key 不进注册表 | OpenHarness `credential_slot` 分离 + CodeWhale `api_key_env` 引用；pi AuthStatus 的 `stored/runtime/environment` source 梯子（`provider-composer.ts:73-77`） |
| §6 搜索 + 列表滚动 + 不虚拟化（百级） | CodeWhale ~40 provider picker 不虚拟化；opencode 上百 provider 同样平面列表 |
| §3 纯函数合并视图 + 读取处注入（不做模块级缓存） | pi `ModelConfig` 不可变快照 + 组合期消费（`model-config.ts:237-299`）；dsh resolve-at-route-build |
| §9 不做 /models 结果缓存 | hermes 同款（按需拉、无缓存、静态回落）——在"探测型请求"定位下成立 |

### 3.2 在参考里找不到先例的决策（原创设计，自担风险）

1. **§3 overlay 白名单把 `reasoningFormat/thinkingLevelMap/supportsReasoningEffort/acceptsReasoningOnlyFinish` 列为不可覆盖**——**无任何先例**。恰恰相反：pi 明确允许用户 merge `compat`（含 `thinkingFormat`，`provider-composer.ts:81-101` + `model-config.ts:83-97` 的 11 值 thinkingFormat 枚举对用户开放）；dsh 把 `reasoningEfforts` 覆盖设计为**必要能力**（剥除/改写目录模型的推理分级，`catalog.ts:560-567`）；CodeWhale 暴露 `reasoning_stream_style` 可配（`merge_provider_config`，`tui/config.rs:10190-10216`）。最近的"冻结"先例是 OpenHarness 的 label-only 冻结（只锁展示不锁行为，`settings.py:290-299`）。wudao 以 evals 冻结面为由收窄 overlay 是自我施加的约束，**代价**：用户接一个"OpenAI 兼容但 reasoning 字段格式不同"的网关时，若 8 值 `ReasoningFormat` 选不对外，只能整卡自建 provider 而无法 overlay 内置。建议：P6 evals 里 pin 一条"overlay 内置 id 时推理字段被拒"的行为测试，把这条原创政策显式锁死（spec §10 已有此意，落到位即可）。
2. **§3 fail-closed 单条跳过（warn + skip，注册表读取失败不阻断 boot）**——参考里两种做法都不是"单条跳过"：dsh fail-loud（resolve 时整体报错并点名 settings key，`catalog.ts:11-15`，其 AGENTS.md 明文 "Misconfiguration fails loud"）；pi 全文件 schema 校验不过即全废 + error 面板（`model-config.ts:271-278`）。单条粒度比两家都细，好处是抗噪，**风险**是"用户改了 reasoningFormat 被静默丢弃却以为生效"——比"整文件报错"更难察觉。建议：被跳过的条目至少在 `settingsStatus` 的 ProviderCard 上可见（如 `invalid registry entry` 徽标），否则 warn 日志对 Web UI 用户不可达。
3. **§5 `settingsListModels` 只解析 `{data:[{id}]}` 丢弃其余字段**——技术上安全（OpenAI /models 确实只有 id），但 OpenRouter 兼容网关的 /models 带 `context_length`（pi codegen 正是从它映射窗口，`generate-models.ts:1080`），opencode 的 discoverModels 也带 `limit.context`（`provider.ts:699`）。**拉取时顺手读 `context_length`（存在则预填）是零成本增强**，见 3.3-1。

### 3.3 参考做法比 spec 更优（具体可抄形态）

1. **/models 拉取时解析可选 `context_length`**：hermes 返回裸 id 列表是"最小可行"，但 pi codegen（`top_provider?.context_length || context_length || 4096`）与 opencode discoverModels（`limit: {context: m.context}`）证明该字段在生态里普遍存在且可用。抄法：`settingsListModels` 返回类型从 `string[]` 升级为 `{name, contextLength?}[]`，前端"差集追加"时把 contextLength 一并预填（用户可改）。成本一个可选字段，收益是 R4（1M 窗口）在最常见场景自动成立。
2. **CodeWhale 跨字段搜索的键集**：wudao §6 只搜"名称/label"。CodeWhale 连 **base_url 和默认模型名**都纳入（`provider_picker.rs:859-881`），理由写在注释里——"输模型名能浮出能供它的 provider"。100 个自定义 provider 场景下用户记得的是网关 URL 或模型名，不是自己起的 id。抄法：前端过滤键 = `id + label + baseUrl + models[].name`。
3. **pi 注册期饥饿校验**：`composeModelProvider` 在注册时立即执行一次模型组合，让配置结构性错误当场报出而非首次请求时（`provider-composer.ts:447-448`）。抄法：`readProviderRegistry()` 生成合并视图时对每个自定义 provider 跑一遍 `resolveProviderConfigResult` 形状的 dry-run 校验，与 3.2-2 的"可见的 skipped 条目"组合成完整反馈回路。
4. **opencode 的目录 TTL 缓存 + flock + 原子写 + snapshot 兜底**（`models-dev.ts:158-266`）：若未来 /models 拉取从"按需探测"升级为"高频操作"，这是现成的完整形态（5min TTL、跨进程锁、tmp+rename、禁网旗标）。**现在不必做**（spec §9 的 YAGNI 判断与 hermes 一致），但把它记为该决策的撤销点（reversal point）。
5. **真 CC 的 model-capabilities 缓存细节**（`modelCapabilities.ts:83-116`）：内容不变跳写（isEqual 比对）、0600、timestamp、最长 id 优先 + 子串回落匹配。若 wudao 未来做"从 /models 学到的窗口记忆"，`[1m]` 后缀约定（`model.ts:183`）与"同名缓存跳写"都可直接移植。
6. **CodeWhale 的模型名后缀窗口提示**（`qwen3-32b-256k` → 256K，`models.rs:600-609`）：本地 vLLM/网关模型名常自带窗口提示，可作为 contextLength 缺省时的启发层。可挂在 §7 解析链的 `defaultContextLength` 与 env 之间（可选，非必需）。

### 3.4 spec 未提但参考提醒的两个缺口（记录，不建议本期做）

- **headers 字段**：8 个参考里 4 家（pi/CodeWhale/hermes/opencode）允许自定义 provider 带额外请求头（企业网关/防火墙场景；hermes 注释写明 WAF 拒绝 SDK 默认 UA 的动机，`cli-config.yaml.example:106-134`）。wudao 自定义 provider 表单没有 headers——接企业网关的用户会卡在这。P1 类型里预留 `headers?: Record<string,string>` 字段（不实现 UI）是便宜的前向兼容。
- **多角色模型**（HarnessX main/small、hermes default_aux_model）：标题生成/压缩等辅助任务用小模型。wudao 当前单默认模型，与 provider 管理正交，仅记录。

---

## 4. 编号与状态

- 本文档编号 **92**（91 已被 r6 的 reference-pull 占用，已核实存在于 `docs/research/91-reference-pull-2026-08-23.md`）。
- 参考项目全部只读；本调研唯一产出为本文件。
- 对 spec 的总评一句话：**核心架构（keyed-dict 注册表 + overlay + 四级 contextLength 链 + 手工/拉取双源模型表）每一项都有生产级先例，其中解析链与 dsh 逐字段同构；最大的两处无先例决策是"overlay 禁改推理字段"与"单条 fail-closed 跳过"，前者建议用 evals pin 显式锁死并接受其表达力代价，后者建议补 UI 可见性防静默丢配。**
