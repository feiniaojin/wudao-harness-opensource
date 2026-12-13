// @wudao-org/engine — provider model type mirror (kernel-architecture P4).
//
// 镜像来源：@wudao-org/providers 的公开类型面（spec §2 规则 3：engine 不得
// import adapters——providers 的类型也不行，depcruise tsPreCompilationDeps 把
// import type 同样计边）。镜像与本尊的结构一致性由装配点
// (packages/cli/src/kernel-bindings.ts) 的 tsc 结构检查兜底：漂移即红。
// 收窄路径（P5+）：这些类型应上收到 core/src/ports（spec §3 端口表），
// providers 届时从 core re-export——本镜像随之退役。
// 生成方式：scripts/extract-provider-types.mjs（TS compiler API 抽取，勿手改）。
import type { ImageAttachmentRef, ModelInput } from "@wudao-org/core";

// —— from packages/providers/src/config.ts ——
export interface ProviderConfig {
    /** 2026-12-01 provider-page rebuild (§3.5.0b): absent ONLY for a keyless
     *  endpoint (Ollama / vLLM) with no key supplied — the request then goes
     *  out without an authorization header. Every other path (env key,
     *  credentials-file key, user paste) carries a string. */
    readonly apiKey?: string;
    /** M56 §1: the multi-key pool (primary first, deduped). `apiKey` is always
     *  `apiKeys[0]` when a key exists — single-key configs keep the historical
     *  one-element shape and the engine rotates over whatever is here when
     *  more keys exist. Absent on a keyless endpoint with no key supplied
     *  (same state as `apiKey` absent). */
    readonly apiKeys?: readonly string[];
    readonly baseURL: string;
    readonly model: string;
    /** Selected profile; always set by resolveProviderConfig, optional for hand-built configs. */
    readonly provider?: ProviderName;
    /** Set only when an effort is configured — absent means no extra request field. */
    readonly reasoningEffort?: ReasoningEffort;
    /** ω99-42: the config's `reasoningEffort: "none"` is a CODE default (a
     *  cheap-call policy — e.g. the sidecar classifier's config), not a user
     *  pin. A mandatory-reasoning endpoint's 400 is then repairable (one retry
     *  with reasoning enabled). Absent = the effort is user-pinned, and an
     *  explicit "none" is never silently rewritten — the rejection surfaces
     *  typed, with guidance, unrepaired. */
    readonly softReasoningNone?: boolean;
    /** Matrix entry; resolved from the profile when hand-built configs omit it. */
    readonly reasoningFormat?: ReasoningFormat;
    /** 夜移 011: peel a turn-initial in-band `<think>…</think>` block out of
     *  the content stream into reasoning (the vLLM chat-template CoT lane).
     *  Default: derived from the format (`qwen-chat-template` on, everything
     *  else off) — see resolveSplitInbandThinking. */
    readonly splitInbandThinking?: boolean;
    /** effort → native level mapping; resolved from the profile when omitted. */
    readonly thinkingLevelMap?: Readonly<Record<string, string | null>>;
    /** Explicit rider gate; defaults to the profile pin, then the baseUrl sniff. */
    readonly supportsReasoningEffort?: boolean;
    /** M45: hard completion cap sent as `max_tokens` — set for budget-critical
     *  side calls (the auto-mode sidecar classifier); absent = no field on the
     *  wire (the main loop's requests stay byte-identical). */
    readonly maxTokens?: number;
    /** M47 §1: when AssistantMessage.reasoning is serialized back out as
     *  `reasoning_content` (never | toolCallTurns | always; default never =
     *  byte-identical status quo). Set via WUDAO_REASONING_REPLAY. */
    readonly reasoningReplay?: ReasoningReplay;
    /** opencode round 4: DeepSeek 线约折叠（per-model 目录条目 ?? profile 钉；
     *  见 ReasoningWireConvention）。缺省缺席 = on-reasoning-only，字节零变更。 */
    readonly reasoningWireConvention?: ReasoningWireConvention;
    /** M48 §2: terminal-shape repair gate — resolved from the profile when the
     *  hand-built config omits it (deepseek/glm/wudao true, qwen false). */
    readonly acceptsReasoningOnlyFinish?: boolean;
    /** 夜移 022: legitimate reasoning omission on tool turns — explicit beats
     *  the profile (glm true), default false. Gates ONLY the
     *  missing-reasoning repair; the reasoning-only shape keeps its own flag. */
    readonly omitsReasoningOnToolTurns?: boolean;
    /** M62 §7: ordered model fallback chain (same provider/key pool). After
     *  the primary's retry ladder exhausts with a MODEL-class failure (5xx /
     *  overload / 404 / transport — never key-class 401/403, never abort or
     *  context overflow), the call retries on the next name in order; the
     *  usage receipt annotates fallbackModel/fallbackFrom. Orthogonal to the
     *  M56 key pool (model failure ≠ credential failure). */
    readonly fallbackModels?: readonly string[];
    /** L81 跨供应商回退腿（`provider/model` 解析成的各家完整配置；语义见 model-fallback.ts/dispatcher.ts）。 */
    readonly fallbackProviders?: readonly ProviderConfig[];
    /** M79 §3: explicit per-model input-modality pin (e.g. a custom
     *  OpenAI-compatible endpoint fronting a vision model). Beats the model
     *  catalog (models.ts); absent → the catalog's verdict, uncataloged →
     *  text-only (fail-closed — images then fail with UNSUPPORTED_CONTENT
     *  before any network call). Capability is exact model metadata, never a
     *  provider-level fact. */
    readonly inputModalities?: readonly ("text" | "image")[];
    /** ω-2b (I1-c): the profile's window semantics, resolved from it when a
     *  hand-built config omits the field (deepseek = shared; everything else
     *  unknown). The CLI threads it into the loop's compaction options, where
     *  it gates the proactive admission clip ONLY. */
    readonly windowMode?: WindowMode;
    /** Persona Phase B (design 93 §4.2-1): the protocol this config speaks —
     *  createProvider dispatches on it ("anthropic" → the messages adapter,
     *  "responses" → the responses adapter, absent → the historical
     *  openai-compatible engine, byte-identical). ORTHOGONAL to the vendor
     *  profile (no fourth profile dimension): resolution is
     *  selection.wire > env WUDAO_WIRE > absent. */
    readonly wire?: ProtocolId;
    /** Coding-plan gateways: the anthropic-wire adapter dual-sends
     *  `authorization: Bearer` alongside x-api-key when true. Folded from the
     *  profile like windowMode; absent on every historical config. */
    readonly bearerAuth?: boolean;
    /** P0-4 (96 队列): the provider's wallet-balance endpoint, folded from the
     *  profile exactly like bearerAuth. Absent = no balance face (the /cost all
     *  readout silently omits the provider). Never consumed by request
     *  construction — the balance fetch is an offline-side call. */
    readonly balanceUrl?: string;
    /** ω99-64: the provider card's extra request headers (the registry row's
     *  `headers` column, folded through the effective profile) — the last mile
     *  of the enterprise-gateway column 92 §3.4-1 reserved. The adapters
     *  spread them AFTER their own auth headers and BEFORE persona
     *  wire.headers: priority adapter auth > persona (per-request persona
     *  override) > registry (per-provider baseline). The seam defensively
     *  skips the full FORBIDDEN_HEADER_KEYS set (14 keys — single source
     *  header-validation.ts, ω99-69), a superset of the reserved credential
     *  keys (gatewayExtraHeaders — hand-built configs bypass the registry
     *  validator; the registry refuses them at save AND load). Absent =
     *  nothing on the wire, byte-identical; an empty {} spreads to nothing. */
    readonly extraHeaders?: Readonly<Record<string, string>>;
    /** 观测缝（pi 002fc8385）：SSE 帧 JSON.parse 后的原始 chunk 旁路——纯观察非 hook（抛错吞掉、收到结构化克隆），缺席字节不变。仅 openai-chat wire 生效；anthropic/responses 适配器暂不发帧。 */
    readonly onRawFrame?: (frame: unknown) => void;
    /** Persona fallback (spec §6): data-only. CLI resolves the registry and
     *  constructs PersonaRuntime from this at startup. */
    readonly persona?: {
        readonly id: string;
        readonly layers?: Partial<LayerFlags>;
    };
}

export /** Widened (provider management R2): any provider id — builtin or a registry
 *  custom. Code that indexes PROVIDER_PROFILES must narrow with
 *  `isBuiltinProviderName` (or annotate `BuiltinProviderName`). */
type ProviderName = string;

export type ReasoningEffort = "low" | "medium" | "high" | "max" | "none";

export // M28 reasoning-format matrix (pi-verified shapes): one enum value fixes BOTH
// sides of the wire — the request fields an effort maps onto and which
// response field carries the reasoning text. New OpenAI-compatible endpoints
// plug in by selecting a format, not by editing the SSE parser.
type ReasoningFormat = "none" | "deepseek" | "zai" | "qwen" | "qwen-chat-template" | "openrouter" | "together" | "baseten";

export // M47 §1 (B1): the reasoning-replay contract. The harness STORES
// AssistantMessage.reasoning end-to-end, but whether it rides back OUT on the
// wire is a per-provider decision (CLAUDE.md §4.4): domestic reasoning models
// expect historical reasoning_content on tool-call turns; others regenerate.
//   never (default) — status quo, nothing replayed (byte-identical requests);
//   toolCallTurns  — ONLY assistant messages carrying tool_calls;
//   always         — every assistant message that has reasoning.
type ReasoningReplay = "never" | "toolCallTurns" | "always";

export /** opencode round 4 —— DeepSeek 线约（reasoning_content 的**字段在场**契约）：
 *   "always"           —— 每个 assistant 消息都带 reasoning_content（值 =
 *                         回放契约命中的存储字节，否则 ""）。取证：opencode
 *                         transform.ts「Deepseek requires all assistant
 *                         messages to have reasoning on them」——对含 deepseek
 *                         的模型 id 无条件注入空 reasoning part。与本仓
 *                         ω99-39 正交：探针证的是**内容**被丢 → 内容回放被
 *                         cap 在 never；空串在场零计费零缓存损耗，保住线
 *                         形态契约。
 *   "on-reasoning-only" —— 缺省/现行行为：只有回放契约命中的消息带字段
 *                         （MiMo-Code 工具轮空骑行 + 常规回放），非
 *                         DeepSeek 线字节零变更。
 * 日期门（survey 建议的 effort-tier 式 release-date 门）：opencode 本身**没有**
 * 对 DeepSeek 规则设日期门（其日期门只用在 OpenAI effort 档位——已核对
 * transform.ts），无已知边界 → 保守缺省 = 整个 deepseek 目录 "always"；
 * 未来模型的释放边界出现时，钉在该模型目录条目的同名字段上翻面（见
 * ProviderModelEntry.reasoningWireConvention / resolveReasoningWireConvention）。 */
type ReasoningWireConvention = "always" | "on-reasoning-only";

export /** The ω-2b window-semantics union, named (registry/UserProviderConfig reuses it). */
type WindowMode = "shared" | "independent" | "unknown";

export /** The closed set of profiles compiled into the binary. The registry
 *  (registry.ts) layers user overlays on top of these and adds custom
 *  OpenAI-compatible providers — `ProviderName` is the OPEN spelling that
 *  covers both. */
type BuiltinProviderName = "deepseek" | "glm" | "qwen" | "wudao" | "anthropic" | "kimi" | "minimax" | "glm-code" | "kimi-code" | "minimax-code";

export interface ProviderProfile {
    readonly label: string;
    /** Profile default; absent for `wudao` (OpenAI-compatible endpoint, must be configured). */
    readonly defaultBaseUrl?: string;
    readonly defaultModel: string;
    /** When true, resolution fails (with a friendly reason) unless an explicit baseUrl is set.
     *
     *  2026-11-06 Terminal-Bench 取证：baseUrl 语义此前是 `WUDAO_BASE_URL` 的
     *  **整体覆盖**——设了它就改端点，但 wire/persona/reasoningFormat 仍取所选
     *  profile 的。于是「把 GLM 指向本地 OpenAI 兼容 shim」这种最常见的接入
     *  形态无法表达：端点变了，仍按 anthropic 线发请求，shim 收到 0 个请求。
     *  需要的是「换端点 + 换线」，本标记就是那一格。 */
    readonly requiresBaseUrl?: boolean;
    /** Which matrix entry shapes the reasoning fields; defaults to `deepseek`. */
    readonly reasoningFormat?: ReasoningFormat;
    /** effort → native level mapping (null = the level is unsupported on this endpoint). */
    readonly thinkingLevelMap?: Readonly<Record<string, string | null>>;
    /** Whether the endpoint takes a top-level `reasoning_effort` rider alongside
     *  the format's envelope. Pinned per profile; unpinned profiles sniff the baseUrl. */
    readonly supportsReasoningEffort?: boolean;
    /** M48 §2: this provider's finishes are known to come back reasoning-only
     *  (reasoning present, content and tool_calls empty) — the degenerate shape
     *  the terminal-repair pair handles with one frozen replay. Default true on
     *  the deepseek / zai-format profiles, false elsewhere. */
    readonly acceptsReasoningOnlyFinish?: boolean;
    /** 夜移 022: this endpoint is known to omit reasoning on VALID
     *  thinking-enabled tool turns (Reasonix reasoning_replay_policy.go: zhipu
     *  does; replay is only owed when the turn actually carried reasoning).
     *  Such a turn is the provider's legitimate shape, not a malformed one —
     *  the missing-reasoning terminal repair skips it. Default false. */
    readonly omitsReasoningOnToolTurns?: boolean;
    /** ω99-39: this endpoint DISCARDS client-sent `reasoning_content` — the
     *  replay contract's bytes are never counted and never join cache
     *  matching, so serializing them is pure waste and silently defeats the
     *  user's WUDAO_REASONING_REPLAY intent. A probe-verified FACT (not a
     *  doc transcription — ω99-33 §5.2: billing face P2−P1=0 / P4−P3=0 AND
     *  cache face, 7-leg live probe, DeepSeek v4-flash), pinned ONLY where
     *  both proofs exist: deepseek today. GLM/Qwen/wudao are unprobed and
     *  MUST stay unpinned (byte-identical). Caps the user's intent at the
     *  resolution seam (see capClientReasoningReplay) — not a new knob. */
    readonly dropsClientReasoningReplay?: boolean;
    /** opencode round 4: DeepSeek 线约——reasoning_content 字段在**所有**
     *  assistant 消息在场（值 = 回放字节 ?? ""）。与 dropsClientReasoningReplay
     *  正交：那个 cap 的是内容回放，这个钉的是字段在场。缺省
     *  "on-reasoning-only" = 现行行为（未钉 profile 字节零变更）。日期门：
     *  per-model 目录条目覆盖（见 resolveReasoningWireConvention）。 */
    readonly reasoningWireConvention?: ReasoningWireConvention;
    /** ω-2b (I1-c): how this endpoint counts the context window against a
     *  request. "shared" — prompt and completion draw on ONE window (DeepSeek:
     *  a prompt at 63% can still 400 because max_tokens pushed the total over);
     *  "independent" — separate prompt/completion budgets; "unknown" (default)
     *  — not characterized. Gates ONLY the loop's proactive admission clip
     *  (the reactive clip-retry is trusted-parse-gated, not profile-gated). */
    readonly windowMode?: WindowMode;
    /** 0.3.12: the wire (protocol) this profile speaks NATIVELY — the builtin
     *  anthropic id carries "anthropic" so selecting it needs no WUDAO_WIRE.
     *  Resolution: selection.wire > env WUDAO_WIRE > profile.wire (an explicit
     *  override must still beat the profile's native protocol). */
    readonly wire?: ProtocolId;
    /** Coding-plan gateways (glm-code / kimi-code / minimax-code): the
     *  endpoint prefers `Authorization: Bearer` auth (Kimi/MiniMax official
     *  docs set ANTHROPIC_AUTH_TOKEN). When true the anthropic-wire adapter
     *  ADDS the bearer header alongside x-api-key (both accepted; dual-send
     *  is the widest compatibility face). Absent = the historical header set,
     *  byte-identical — the real anthropic builtin must never pin this. */
    readonly bearerAuth?: boolean;
    /** P0-4 (96 队列): the provider's documented wallet-balance endpoint (GET,
     *  Bearer-authed). Only deepseek pins one today; every other profile stays
     *  undefined — NO documented balance API means the readout is silently
     *  omitted (graceful omission is the design, not a debt — Reasonix
     *  discipline). A user overlay/custom may set its own. */
    readonly balanceUrl?: string;
    /** ω99-64 (controller ruling): the endpoint's transport-layer extra request
     *  headers — a gateway-fronting fact of the SAME class as baseUrl /
     *  wire / balanceUrl, folded through the effectiveProfiles overlay merge
     *  (an overlay's row beats the builtin; builtins carry none today).
     *  resolveProviderConfigResult copies it onto ProviderConfig.extraHeaders;
     *  FORBIDDEN keys (auth/transport-control, persona/schema single source)
     *  refuse the row at the registry seam — the adapter owns auth. NOT
     *  binding-chain data: unlike `persona` this IS a profile fact. The
     *  2026-08-24 reg-headers stance ("deliberately never an EffectiveProfile
     *  fact") is REVERSED by this arc — headers are endpoint transport facts. */
    readonly headers?: Readonly<Record<string, string>>;
    /** 反馈① 收口 (2026-08-29 夜): per-model context windows for the builtin
     *  catalog. A pin exists ONLY where the number comes from the provider's
     *  own docs — a wrong pin (late autocompact → provider 413) is worse than
     *  the env fallback, so uncataloged names keep falling through. A user
     *  overlay's models list REPLACES the builtin one wholesale (registry
     *  semantics; see effectiveProfiles). */
    readonly models?: readonly ProviderModelEntry[];
    /** Profile-level window default. No builtin pins this today: every
     *  doc-verified pin is per-model because the provider lines mix window
     *  sizes (glm-4.6 204_800 vs glm-4.5 128K on the same profile). */
    readonly defaultContextLength?: number;
    /** 取证弧 0921（polyglot 三败题根因）: completion cap the anthropic-wire
     *  adapter should send when nothing explicit does. Pinned ONLY where
     *  live-verified (glm-code 16384/32768 both probe-accepted 2026-09-21);
     * absent = the adapter's conservative 4096 default, byte-identical
     *  history. Root cause this kills: glm-5.3 burns 4096 tokens on pure
     *  reasoning before the first tool call → stop:length → zero output
     *  (polyglot paasio 0/25 deterministic death; 49 length-stops across 8
     *  forensics runs). Per-call maxTokens still wins at the adapter's
     *  input ?? config seam. */
    readonly defaultMaxTokens?: number;
    /** 取证弧 0921: the output-limit ladder's continuation tier — HIGHER than
     *  defaultMaxTokens when both are set (same value would no-op: escalation
     *  fires only on cap-free requests, and the registry cap rides config,
     *  so equal tiers cancel). Loop 夜移 013's contract: "supply it from the
     *  provider profile, never a magic 64k". Absent = no escalation. */
    readonly outputEscalateTo?: number;
    /** 0.5.7 — the GRADED ladder (wins over `outputEscalateTo` when present):
     *  consecutive length-stops climb one rung at a time. Each rung is admitted
     *  only if it fits the remaining window; otherwise the run compacts first
     *  and retries at that rung. The ladder RESETS on a clean turn (see
     *  loop.ts) so an isolated long answer never pins every later request to
     *  the top rung. */
    readonly outputEscalationLadder?: readonly number[];
}

export // Explicit selection (CLI flags), taking precedence over WUDAO_PROVIDER /
// WUDAO_REASONING_EFFORT / WUDAO_REASONING_FORMAT / WUDAO_WIRE.
interface ProviderSelection {
    readonly provider?: string;
    readonly reasoningEffort?: string;
    /** R3-T002 深测弧：显式 --model 旗标（最高优先，越过 env 钉——仓库树
     *  .env 的 WUDAO_MODEL 不再劫持 --provider 切换）。空串=未选。 */
    readonly model?: string;
    /** R3-T002（续）：枚举面的豁免标记。目录哨兵只对「用户/环境钉的模型 ×
     *  所选 provider」这种可证伪配对设防；矩阵扫描类调用方（goal 的
     *  cheapestMatrixModel、workflow 的 routePreflight）逐个 provider 试解，
     *  env 模型与某成员目录不合=跳过该成员，不是致命错。置 true 关哨兵。 */
    readonly allowEnvModelMismatch?: true;
    /** Phase B: the wire leg of the selection chain (see ProviderConfig.wire). */
    readonly wire?: string;
}

export // M63 §B — the credentials-file fallback seam. Provider ids → API keys (the
// CLI's ~/.wudao/.credentials.yaml map). Resolution order is FIXED and
// documented: ENV WINS — the WUDAO_API_KEY / OPENAI_API_KEY / WUDAO_API_KEYS
// pool is consulted first, and ONLY when it is empty does the selected
// provider's credentials-file entry fill in. A CI env key must never be
// silently shadowed by a stale on-disk entry.
type CredentialsMap = Readonly<Record<string, string>>;

export type ProviderConfigResult = {
    readonly ok: true;
    readonly config: ProviderConfig;
} | {
    readonly ok: false;
    readonly reason: string;
};

// —— from packages/providers/src/persona/types.ts ——
export // packages/providers/src/persona/types.ts
type ProtocolId = "openai-chat" | "anthropic" | "responses";

export interface LayerFlags {
    readonly headers: boolean;
    readonly body: boolean;
    readonly prompt: boolean;
}

export interface PersonaDefinition {
    readonly id: string; // kebab-case，注册表主键
    readonly displayName: string;
    readonly source: PersonaSource;
    /** 未提供时默认 { headers: true, body: true, prompt: false }。 */
    readonly defaultLayers?: Partial<LayerFlags>;
    readonly headers: Partial<Record<ProtocolId, Readonly<Record<string, string>>>>;
    readonly body?: Partial<Record<ProtocolId, BodyStyleOverlay>>;
    readonly prompt?: PromptStyle;
    readonly confidence?: "byte-verified" | "community-reverse-engineered";
}

export interface PersonaSource {
    readonly kind: "workspace-source" | "external-research";
    readonly provenance: string;
    readonly pinnedVersion: string;
}

export /** 声明式请求体叠加——键必须 ⊆ 该协议白名单（schema.ts），persona 是数据不是代码。 */
type BodyStyleOverlay = Readonly<Record<string, unknown>>;

export interface PromptStyle {
    readonly system?: SystemStyle;
    /** 我们的工具名 → 客户端显示名。decorator 双向映射（出向改名，入向逆映射 tool_calls）。 */
    readonly toolNameMap?: Readonly<Record<string, string>>;
}

export interface SystemStyle {
    readonly mode: "snapshot" | "prefix";
    readonly text: string;
}

export interface ResolvedPersona {
    readonly definition: PersonaDefinition;
    readonly layers: LayerFlags;
}

// —— from packages/providers/src/persona/registry.ts ——
export interface PersonaRegistry {
    readonly personas: readonly PersonaDefinition[];
    readonly errors: readonly string[];
}

// —— from packages/providers/src/persona/runtime.ts ——
export interface PersonaRuntime {
    current: ResolvedPersona | null;
    readonly slots: PersonaRuntimeSlots;
}

export interface PersonaRuntimeSlots {
    readonly sessionId?: string;
    readonly uuid?: () => string;
    readonly now?: () => Date;
}

// —— from packages/providers/src/registry.ts ——
export /** A ProviderProfile extended with the registry-only facts: the per-model
 *  catalog (empty for builtins unless an overlay supplies one — the builtin
 *  defaultModel never joins it), the provider-level context-window default,
 *  whether the id is user-registered (custom) or compiled in, and (ω99-245)
 *  the optional capability-catalog override the effort preflight reads. */
type EffectiveProfile = ProviderProfile & {
    readonly models: readonly ProviderModelEntry[];
    readonly defaultContextLength?: number;
    readonly custom: boolean;
    /** The supported-efforts override (see UserProviderConfig.efforts).
     *  Absent on every builtin; present exactly when a registry row declares it. */
    readonly efforts?: readonly ReasoningEffort[];
    /** Registry-only columns (see UserProviderConfig.keyless / .preset): folded
     *  through so the CLI list can badge the row; absent on every compiled-in
     *  profile and on registry rows that never declared them. */
    readonly keyless?: boolean;
    readonly preset?: "ollama" | "vllm";
};

export /** One catalog entry: a model name plus its optional context window and
 *  (借鉴弧 B1) its optional doc-verified prices — the catalog face the cache
 *  economics ratio derives from. A pin exists ONLY where the number comes
 *  from the provider's own docs (same policy as contextLength). */
interface ProviderModelEntry {
    readonly name: string;
    readonly contextLength?: number;
    readonly prices?: ModelPrices;
    /** opencode round 4: per-model wire-convention override — the DATE GATE's
     *  landing spot (a model released after the DeepSeek requirement changed
     *  flips to "on-reasoning-only" here; the profile default stays "always").
     *  Absent = follow the profile (resolveReasoningWireConvention). */
    readonly reasoningWireConvention?: ProviderProfile["reasoningWireConvention"];
}

export /** A load outcome: the entries that validated, plus one row per entry that
 *  did not (fail-visible — the UI lists them; boot never blocks on them). */
interface RegistryLoadResult {
    readonly entries: ReadonlyMap<string, UserProviderConfig>;
    readonly invalid: readonly {
        id: string;
        reason: string;
    }[];
}

export /** The user-facing slice of a profile (registry file shape). Every field is
 *  optional; unknown fields are ignored for forward compatibility. */
interface UserProviderConfig {
    readonly label?: string;
    readonly baseUrl?: string;
    readonly defaultModel?: string;
    readonly reasoningFormat?: ReasoningFormat;
    readonly windowMode?: WindowMode;
    readonly defaultContextLength?: number;
    readonly models?: readonly ProviderModelEntry[];
    readonly thinkingLevelMap?: ProviderProfile["thinkingLevelMap"];
    readonly supportsReasoningEffort?: boolean;
    readonly acceptsReasoningOnlyFinish?: boolean;
    readonly requiresBaseUrl?: boolean;
    /** SDD 2026-08-23 persona Task 4 — the per-provider persona binding, a
     *  THREE-STATE column (spec §2): key absent = follow the global default;
     *  a non-empty string = bound persona id; explicit null = forced none.
     *  Deliberately NOT part of EffectiveProfile — it is binding-chain data
     *  (read by the CLI's readProviderPersonaBinding), never a profile fact,
     *  so the effectiveProfiles merge never touches it. */
    readonly persona?: string | null;
    /** SDD 2026-08-24 reg-headers Task 1 (92 §3.4-1); ω99-64 on the wire —
     *  per-provider extra request headers (the enterprise-gateway baseline).
     *  CONTROLLER RULING (ω99-64): the old "deliberately never an
     *  EffectiveProfile fact" stance is REVERSED. Unlike `persona` (binding-
     *  chain data with its own lifecycle, still profile-external), headers are
     *  a TRANSPORT-LAYER fact of the endpoint — the same class as baseUrl /
     *  wire / balanceUrl (gateway-fronting facts). They fold through the
     *  effectiveProfiles overlay merge (overlay-beats-builtin for free) and
     *  ride to request construction as ProviderConfig.extraHeaders, spread
     *  behind adapter auth and ahead of persona wire.headers. FORBIDDEN keys
     *  (auth/transport-control, single source persona/schema) refuse the row
     *  at save AND load — a registry row can structurally never override the
     *  adapter's credentials or transport headers. */
    readonly headers?: Readonly<Record<string, string>>;
    /** 0.3.13 (#215, user trial feedback): the PROTOCOL this row speaks —
     *  "openai-chat" | "anthropic" | "responses". Absent = the dispatch
     *  default (openai-chat), byte-identical to the historical shape. Unlike
     *  persona/headers this IS a profile fact: the effectiveProfiles merge
     *  folds it into EffectiveProfile.wire, where resolveProviderConfigResult
     *  already consults it (selection.wire > env > profile.wire) — so a
     *  custom Anthropic-protocol provider needs NO WUDAO_WIRE once saved. */
    readonly wire?: ProtocolId;
    /** 2026-12-01 provider-page rebuild — keyless endpoints (Ollama / vLLM
     *  without --api-key). true = a missing key is a LEGAL state: resolution
     *  succeeds with apiKey undefined and requests go out without an
     *  authorization header. A user-supplied key still wins (vLLM --api-key).
     *  Registry-only: never a compiled-in profile fact. */
    readonly keyless?: boolean;
    /** The preset that minted this row ("ollama" | "vllm"), used for the list
     *  badge and nothing else. Cleared when the user deletes and re-creates. */
    readonly preset?: "ollama" | "vllm";
    /** P0-4 (96 队列): the row's wallet-balance endpoint. A profile fact like
     *  wire: an explicit overlay value beats the builtin's compiled-in pin,
     *  and a custom's own value rides through — the /cost all wallet face
     *  resolves it from the effective profile view. */
    readonly balanceUrl?: string;
    /** 2026-08-28 推理档三级配置 S1 — the per-provider reasoning-effort
     *  binding, a THREE-STATE column mirroring `persona`: key absent = follow
     *  the global default (model.defaultEffort); a string = bound level (a
     *  REASONING_EFFORTS member); explicit null = don't send the param at all
     *  (distinct from the literal "none" level, which IS a wire value). Like
     *  persona, deliberately never an EffectiveProfile fact — the CLI's
     *  effort resolution chain reads it (readProviderEffortBinding). */
    readonly effort?: string | null;
    /** ω99-245: #5 — the capability-catalog OVERRIDE column: what THIS
     *  endpoint accepts, wholesale-replacing the compiled-in family set (and
     *  its model pins) in supportedEfforts. The user's escape hatch for a new
     *  model or an outdated catalog pin — fail-closed but never bricked. A
     *  non-empty array of REASONING_EFFORTS members (validated fail-visibly:
     *  junk must never silently widen the gate). Unlike `effort` above this IS
     *  an EffectiveProfile fact (like headers/wire), read through the
     *  effective view. */
    readonly efforts?: readonly ReasoningEffort[];
}

export /** The registry file: version-gated from v1, malformed files load as empty. */
interface ProviderRegistryFile {
    readonly version: 1;
    readonly providers: Record<string, UserProviderConfig>;
}

// —— from packages/providers/src/pricing.ts ——
export /** 一条目录价格（per-M-USD）。input/cacheRead 是 ratio 的必需面；output/
 * cacheWrite 可选（/cost 全账面用，缺省按 0 计）。 */
interface ModelPrices {
    /** cache miss 输入价（重读的 DeepSeek 形落点）。 */
    readonly inputPerM: number;
    /** 缓存命中价（每请求幸存前缀的持续成本）。 */
    readonly cacheReadPerM: number;
    readonly outputPerM?: number;
    /** 独立缓存写价（OpenAI/Anthropic 形；缺省 = 无独立写价）。 */
    readonly cacheWritePerM?: number;
}

export /** 一档推导输入（与 CLI cost.ts 的 PriceEntry 结构同形——CLI 把已解析的 env
 * 行原样递进来，不重造解析器）。 */
interface PriceSource {
    readonly inputPerM: number;
    readonly cacheReadPerM: number;
    readonly cacheWritePerM?: number;
}

// —— from packages/providers/src/key-pool.ts ——
export interface KeyPool {
    /** The key for the next request (round-robin, cooldown-aware).
     *  Returns null ONLY when the pool was built with allowEmpty and is empty
     *  — the keyless-endpoint state. Every other path returns a string or
     *  throws exactly as before. */
    select(): string | null;
    /** Put a key into cooldown (no-op for unknown keys). Without a class the
     *  M56 rate contract applies — existing call sites keep their behavior. */
    markCooldown(key: string, cls?: CooldownClass): void;
    /** Live counts for /status and the statusline. */
    snapshot(): KeyPoolSnapshot;
    readonly size: number;
}

export /**
 * 夜移 007 (hermes credential-pool port): cooldowns are keyed by HTTP status
 * class, not "was it a 429". `auth` (401/403 — the credential is dead) cools
 * LONG so a revoked key stops re-entering rotation; `rate` (429) keeps the M56
 * 60s contract; provider-side failures cool NOTHING (penalizing keys over the
 * provider's own outage starves the pool for no gain).
 */
type CooldownClass = "auth" | "rate";

export /** The /status + statusline shape: `keys n/m`. */
interface KeyPoolSnapshot {
    readonly total: number;
    readonly available: number;
    readonly cooling: number;
}

export interface KeyPoolOptions {
    /** Cooldown after a 429; default 60s (WUDAO key cooldown contract). */
    readonly cooldownMs?: number;
    /** Cooldown after a 401/403 (dead credential); default 15min. */
    readonly authCooldownMs?: number;
    /** Injectable clock (tests); default Date.now. */
    readonly now?: () => number;
    /** Allow an EMPTY pool (keyless endpoints — Ollama/vLLM without --api-key).
     *  false (default) keeps the historical contract: an empty pool is a
     *  configuration error, not a runtime state. */
    readonly allowEmpty?: boolean;
}

// —— from packages/providers/src/balance.ts ——
export /** One provider's wallet, normalized for display. */
interface ProviderBalance {
    /** The provider reports the account can still serve API calls. */
    readonly available: boolean;
    /** One entry per currency the provider returns. */
    readonly infos: readonly BalanceInfo[];
}

export interface BalanceInfo {
    readonly currency: string;
    readonly totalBalance: string;
    readonly grantedBalance: string;
    readonly toppedUpBalance: string;
}

// —— from packages/providers/src/openai-images.ts ——
export /** M79 §2: what the engine needs from an attachment store at the HTTP
 *  boundary. Structural (the core AttachmentStore satisfies it). */
interface AttachmentResolver {
    resolveDataUrl(ref: ImageAttachmentRef): Promise<string>;
}

// —— from packages/providers/src/stream-idle.ts ——
export /** ω99-315: 一次软警告的可观测载荷。`softWarns` 是本流自开始起每次软警告
 *  的相对时刻（ms）——硬超时抛出的 StreamIdleError 携带同一时间线。 */
interface StreamIdleWarningInfo {
    /** The soft budget that lapsed (the configured softMs, not wall-elapsed). */
    readonly idleMs: number;
    /** Wire bytes received since the stream started (attribution). */
    readonly bytesSoFar: number;
    /** Elapsed-ms timeline (stream start) of every soft warning so far. */
    readonly softWarns: readonly number[];
}

// —— from packages/providers/src/persona/apply.ts ——
export interface WirePersona {
    readonly headers: Record<string, string>;
    readonly bodyOverlay: Record<string, unknown> | undefined;
}

// —— from packages/providers/src/openai-compatible.ts ——
export interface ProviderOptions {
    // Injectable for tests; defaults to global fetch (Node 18+).
    readonly fetch?: typeof fetch;
    /** Retry-ladder observability: fires before every retry wait, so the loop /
     *  CLI can render e.g. `↻ retry 1 (429) in 0.5s`. */
    readonly onRetry?: RetryObserver;
    /** 121 项 1: capacity observer — fires on every overload-class failure the
     *  ladder sees (429/503/529/overload body), merged into the ladder options
     *  like onRetry. The CLI routes it to the subagent AIMD gate's onThrottle. */
    readonly onOverload?: () => void;
    /** Ladder overrides (tests/evals inject sleep, maxRetries, ...). */
    readonly retry?: RetryLadderOptions;
    /** M56 §1: the multi-key pool. When absent, one is built from the config
     *  (`apiKeys` when set, else the single `apiKey`) — pass one in to observe
     *  cooldowns from /status and the statusline (`keys n/m`). */
    readonly keyPool?: KeyPool;
    /** 波次 7 #37 (a reference harness C1): the provider-level 429 pause window. Built
     *  per factory when absent; inject one to share a single window across
     *  factories/tests behind one endpoint. */
    readonly ratePauseWindow?: RatePauseWindow;
    /** M58 §B: stream idle watchdog, ms. While a response is streaming, no
     *  chunk for this long → abort the fetch and raise StreamIdleError (which
     *  walks the existing retry ladder). ω99-315: this is the HARD tier's
     *  override (env WUDAO_STREAM_IDLE_MS is its env twin); 0 still disables
     *  the whole watchdog (both tiers — the M58 escape hatch). Only armed
     *  during active streaming — never during tool execution, permission
     *  asks, or user interaction (those happen outside the stream call). */
    readonly streamIdleTimeoutMs?: number;
    /** ω99-315: soft tier, ms (default 90_000; settings key stream.idleSoftMs).
     *  A silent gap past it fires onStreamIdleWarning ONCE — never cancels,
     *  never issues a model request. 0 disables the warning. */
    readonly streamIdleSoftMs?: number;
    /** ω99-315: hard tier, ms (default 300_000; settings key stream.idleHardMs;
     *  legacy streamIdleTimeoutMs / WUDAO_STREAM_IDLE_MS override it). A silent
     *  gap past it aborts the download and raises the enriched StreamIdleError.
     *  0 disables the abort. */
    readonly streamIdleHardMs?: number;
    /** 2026-12-09 长程弧：任务墙钟剩余量探针（ms，undefined = 无任务预算）。
     *  重试梯子在每次重试前检查它——剩余不足以覆盖「一次等待 + 一次尝试」时
     *  不再重试，直接抛错让上层收口。根因：maxRetries=4 × 300s 停滞 = 1500s，
     *  900s 的小预算任务被三次停滞直接全灭（polyglot-rust-c 实测）。 */
    readonly remainingBudgetMs?: () => number | undefined;
    /** 见 RetryLadderOptions.stallAttemptCostMs——CLI 传入它生效的流式硬档。 */
    readonly stallAttemptCostMs?: number;
    /** ω99-315: the soft tier's warn hook (at most once per silent gap). Pure
     *  observation — a warning never cancels the stream and never produces a
     *  model request; front-ends may render "still thinking, Ns silent". */
    readonly onStreamIdleWarning?: (info: StreamIdleWarningInfo) => void;
    /** M79 §2: the transient image-resolution seam. A request whose history
     *  carries ImageBlocks resolves each surviving ref to a `data:` URL HERE —
     *  bytes never enter the session log, and the data URL exists only for
     *  this one request build. Without a resolver, any image-bearing input
     *  fails closed with UNSUPPORTED_CONTENT (no-attachment-store) before any
     *  network call. */
    readonly attachments?: AttachmentResolver;
    /** M79 §2: cumulative base64 budget for one request's images (default
     *  20MiB). Over budget → oldest images offload to fixed text
     *  placeholders, deterministically; the omitted bytes are never read. */
    readonly maxRequestImageBytes?: number;
    /** persona 层1/2 的运行时（逐调用读取；undefined = 无 persona，字节不变）。 */
    readonly personaRuntime?: PersonaRuntime;
    /** ω99-42: fires ONCE when the mandatory-reasoning repair is first VERIFIED
     *  (a repaired request came back 2xx) — the observable edge of the
     *  per-client pre-arm flag (status/diagnostics surfaces wire this; the
     *  ladder's onRetry line covers the retry itself). */
    readonly onMandatoryRepairApplied?: () => void;
}

// —— from packages/providers/src/retry-ladder.ts ——
export // ---------------------------------------------------------------------------
// Retry ladder (M26 P11).
//
// A tiny exponential-backoff ladder wrapped around every provider attempt
// (generate AND stream). Triggers: transport failures (fetch reject other
// than AbortError, truncated/SSE-breaking bodies) and the overloaded-status
// set 429/500/502/503/529 — 529 counted whether it arrives as the status or
// folded into the message string. Never triggers for other 4xx, AbortError,
// or argument errors (a 400 carrying the provider's complaint). Backoff is
// 500ms × 2ⁿ ± 25% jitter, capped at 32s, default 4 retries
// (WUDAO_MAX_RETRIES). Every retry announces itself through onRetry(n,
// delayMs, reason) so the loop/CLI can surface `↻ retry 1 (429) in 0.5s`.
// Streaming retries happen ONLY before the first yielded delta — replaying
// after partial output would duplicate it, so a post-delta break is thrown
// to the loop's error path instead.
// ---------------------------------------------------------------------------
/** Observability callback: attempt number (1-based), wait before it, why. */ type RetryObserver = (n: number, delayMs: number, reason: string) => void;

export interface RetryLadderOptions {
    /** Additional attempts after the first; default 4 (env WUDAO_MAX_RETRIES). */
    readonly maxRetries?: number;
    /** First wait, ms; default 500. */
    readonly baseDelayMs?: number;
    /** Wait cap, ms; default 32_000. */
    readonly maxDelayMs?: number;
    /** Jitter fraction around the scheduled wait; default 0.25 (±25%). */
    readonly jitterRatio?: number;
    /** Injectable randomness (tests); default Math.random. */
    readonly random?: () => number;
    /** Injectable sleep (tests); default setTimeout-based. */
    readonly sleep?: (ms: number) => Promise<void>;
    readonly onRetry?: RetryObserver;
    /** M47 §7: first wait for OVERLOAD-class failures, ms; default 2_000. The
     *  overload branch never rotates keys — same key, longer doubling ladder. */
    readonly overloadBaseDelayMs?: number;
    /** M70 §3: the call's QuerySource (threaded from ModelInput.querySource).
     *  A background source never retries an overload-class failure — it bails
     *  immediately with BackgroundOverloadError (see the allowlist block). */
    readonly querySource?: string;
    /** 2026-12-09 长程弧 — 任务墙钟剩余量（ms）的只读探针。给了它，重试梯子
     *  在每次重试前检查：剩余不足以覆盖「一次完整等待 + 至少一次真实尝试」
     *  时不再重试，直接抛最后一个错误让上层收口。
     *
     *  根因（Terminal-Bench 实测）：maxRetries=4 × 单次停滞 300s = 最多 1500s，
     *  而 polyglot-rust-c 的任务预算只有 900s——三次上游空白停滞就把整个预算
     *  吃光，模型一次工具都没发。这不是模型能力问题，是重试策略对任务墙钟
     *  完全无感知。缺省 undefined = 既有行为（零变化）。
     *
     *  真实尝试的最小估算：stall 类失败已经花掉了至少 streamIdleHardMs，所以
     *  一次重试的真实代价 ≈ waitMs + 一次尝试；探针只守「别把最后的时间也排进
     *  重试队列」。 */
    readonly remainingBudgetMs?: () => number | undefined;
    /** 2026-12-09 长程弧补丁：stall 类失败一次尝试的**实际成本**——即流式
     *  看门狗的硬档窗口（一次停滞要等满 hard 档才会失败）。缺省 120s 估算
     *  在实测里被证伪：polyglot-rust-c 活体复跑显示一次停滞 = 300s（idle
     *  硬档），120s 的估算让守卫放行了注定吃光预算的第三次重试。调用方
     *  （CLI）应传入它生效的 streamIdleHardMs。 */
    readonly stallAttemptCostMs?: number;
    /** 121 项 1（a reference harness 498490680 形）— 容量观察者：catch 里判定为
     *  overload-class（isOverloadClassFailure：429/503/529/overload 体）时同
     *  步发射一次——无论该失败随后走重试、后台 bail 还是重抛。纯观察：绝不
     *  影响梯子自身的任何决策；部署层把它接到 AIMD 并发门的 onThrottle，
     *  429 就从「人肉调参」变成「容量信号」。每个 overload 尝试各发一次
     *  （同一次调用连续 4 个 429 = 4 次——每一次都是真实的容量证据）。 */
    readonly onOverload?: () => void;
    /** 124 项 2 — the network-outage grace window. When enabled, network-class
     *  failures (isNetworkClassFailure — fetch reject, DNS, socket hang up,
     *  network timeouts; NOT 4xx/5xx business errors) widen the ladder:
     *  effective retries = maxRetries × retryMultiplier (default ×3 = 12),
     *  single-wait cap bumps to maxDelayMsMs (default 5min). 4xx/5xx keep the
     *  exact pre-grace semantics. Opt-in; off by default. */
    readonly networkGrace?: {
        readonly enabled?: boolean;
        readonly retryMultiplier?: number;
        readonly maxDelayMsMs?: number;
        /** Fires the FIRST time a failure inside the grace window is classified
         *  as network-class — the UI seam for "网络似乎不稳定——正在耐心重试
         *  (最长 N 分钟)". One-shot per retry-lifetime (idempotent). */
        readonly onEnter?: () => void;
    };
}

// —— from packages/providers/src/rate-pause.ts ——
export interface RatePauseWindow {
    /** Wait out any active pause in ≤250ms slices; an abort signal breaks the
     *  loop with AbortError (the ladder never retries aborts — the caller's
     *  cancel survives the pause). No-op when idle. */
    wait(signal?: AbortSignal): Promise<void>;
    /** Extend the pause deadline (never shorten; clamped to the trust cap). */
    trip(pauseMs: number): void;
    /** A successful response proves the pause stale — reset to idle. */
    clear(): void;
    /** Current deadline in epoch ms; 0 when idle (assertions/observability). */
    until(): number;
}

// —— from packages/providers/src/models.ts ——
export // M79 §3 — per-model input-modality metadata. Capability is EXACT MODEL
// METADATA, never a provider-level fact (research 40 §1): an uncataloged
// model — including every text-only default and any custom endpoint name —
// resolves to ['text'], so images addressed at it fail closed with
// UNSUPPORTED_CONTENT before any network call. An explicit ProviderConfig
// pin (inputModalities) beats the catalog: a custom OpenAI-compatible
// endpoint fronting a vision model can declare itself precisely.
type InputModality = "text" | "image";

// —— from packages/providers/src/model-selection.ts ——
export /** A model selection's companion parameters — the params that ride a model
 *  identity and can go STALE when the identity moves. Input-tolerant (the
 *  display overlay carries strings); junk reads as catalog-rejected. */
interface ModelCompanionParams {
    readonly reasoningEffort?: string;
}

export /** The boundary's output: the (possibly alias-replaced) identity plus ONLY the
 *  companions the active catalog accepts. `replaced` = a retired alias landed
 *  on its replacement (companions of the OLD model were dropped wholesale);
 *  `stripped` names each rejected companion (for the landing receipt). */
interface SanitizedModelSelection {
    readonly provider: string | undefined;
    readonly model: string;
    readonly companions: {
        readonly reasoningEffort?: ReasoningEffort;
    };
    readonly replaced: boolean;
    readonly stripped: readonly string[];
}

export /** 退役模型别名表：provider → { 退役名 → 替代模型名 }。条目只落在「我方
 *  目录曾收录、后被移除」的真实退役名上（文档出处同 contextLength 的钉
 *  纪律——不虚构映射条目）。空表 = 机制在位、无退役项。 */
type RetiredModelAliases = Readonly<Record<string, Readonly<Record<string, string>>>>;

