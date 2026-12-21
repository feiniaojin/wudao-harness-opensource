// packages/providers/src/model-failure.ts — r1b A1：模型故障判定与它们依赖的
// 类型化错误，从 openai-compatible.ts 原样抽出。
//
// 为什么独立成模块：r1a Task 3 把 withModelFallback 抽到 model-fallback.ts 后，
// model-fallback → openai-compatible（isModelFallbackEligible）→ model-fallback
// （withModelFallback）成了环。判定需要 openai-compatible 里的类型化错误类
// （instanceof 判据），所以连同这三个类（及其构造器依赖 sniffOverloadBody）
// 一起下沉到本模块 —— 依赖图变为无环：
//   model-failure（叶依赖：@wudao-org/core + config.js 的 REASONING_EFFORTS
//   词表——139 E16 接受档解析的单一事实源，config 是叶子模块无环）←
//   model-fallback ← openai-compatible（再 re-export）
// openai-compatible.ts 对这些名字逐名 re-export，既有导入方（anthropic/
// responses/测试/index）零改动；类的定义全仓唯一，instanceof 语义逐字节不变。
import { UnsupportedContentError, MAX_TOKENS_THINKING_BUDGET_CONFLICT_CODE, CONFIG_CAP_ALSO_CONFLICTS_FIELD } from "@wudao-org/core";
import { REASONING_EFFORTS, type ReasoningEffort } from "./config.js";

// ---------------------------------------------------------------------------
// M47 §7 (A6): 429 overload body-sniffing. Z.AI / Zhipu (bigmodel.cn) express
// WHOLE-FLEET overload as HTTP 429 with a recognizable body — not a per-key
// quota hit. Those failures classify as `overload`: the ladder backs off on the
// SAME key (never rotates — a fleet-wide signal says nothing about this
// key) with a longer doubling wait, capped at 32s.
// ---------------------------------------------------------------------------

/** The z.ai / zhipu / bigmodel overload vocabulary. The JSON-coded 1301 is
 *  anchored on the `code` key so ordinary numeric fields (token counts) can
 *  never trip it. */
export const OVERLOAD_BODY_SIGNATURES: readonly RegExp[] = [
  /"code"\s*:\s*"?(?:1301)"?/, // zhipu/bigmodel: 集团内部忙 (fleet busy)
  /overload/i, // z.ai: "The server is overloaded …"
  /server is busy/i,
  /当前集团内部忙/,
  /服务器繁忙/,
  /系统繁忙/,
  /负载已满/,
];

/** True when a 429 body carries a known overload signature. */
export function sniffOverloadBody(body: string): boolean {
  return OVERLOAD_BODY_SIGNATURES.some((re) => re.test(body));
}

/** The typed context-overflow failure (M58 §A). Stamped with the duck-type
 *  `name` the core port recognizes (core's isContextLengthError) — core stays
 *  provider-agnostic and never imports this class. ω-2b (I1-a): carries the
 *  trusted-parse observation when the body yielded one (parseContextLimitBody)
 *  — the loop's calibration + clip ladder read it. */
export class ContextLengthError extends Error {
  readonly status: number;
  readonly body: string;
  readonly observed?: { promptTokens: number; windowTokens: number };

  constructor(status: number, body: string, observed?: { promptTokens: number; windowTokens: number }) {
    super(`provider context length exceeded: ${status} ${body}`.trim());
    this.name = "ContextLengthError";
    this.status = status;
    this.body = body;
    this.observed = observed;
  }
}

/** The typed immediate-bail failure for a background query on overload. The
 *  original error rides `cause` (and its message) for diagnostics. */
export class BackgroundOverloadError extends Error {
  readonly source: string;

  constructor(source: string, original: unknown) {
    super(
      `background query '${source}' hit a provider overload — failing immediately instead of retrying ` +
        `(foreground-only retry policy: during a capacity cascade every retry amplifies gateway load and nobody is waiting on this result): ` +
        `${original instanceof Error ? original.message : String(original)}`,
    );
    this.name = "BackgroundOverloadError";
    this.source = source;
    // The base Error's own cause channel carries the original failure.
    this.cause = original;
  }
}

/** The typed provider HTTP failure. The message keeps the pinned
 *  `provider request|stream failed: <status> <body>` format, so every
 *  message-regex consumer (retryReason, tests, the CLI) keeps working.
 *  r1a Task 4: carries the server's Retry-After deadline (ms) when the
 *  response headers had one — OMITTED otherwise (omit-never-null), so the
 *  serialized shape of every pre-existing error is byte-identical.
 *  v7 γ4 (pi 0c7bb7c5c 思想，digest-a C3 搭车件): carries the failing leg's
 *  provider/model identity as STRUCTURED fields — wudao is multi-provider
 *  (悟道/DeepSeek/GLM/Qwen) on one OpenAI-compatible face, and a generic
 *  "provider request failed: 500 …" made every vendor one fingerprint family.
 *  The provider id also appends to the MESSAGE (suffix — the anchored
 *  prefix regexes `^provider (?:request|stream) failed: (\d{3})` in
 *  retryReason/isRetryableProviderError keep matching; the fingerprint's
 *  normalizeFailureCause masks numbers but provider ids are digit-free, so
 *  the attribution SURVIVES normalization — γ2's end-cause ledger groups by
 *  it). Omitted when the config carries no registry identity (a raw
 *  baseURL leg has nothing honest to attribute): byte-identical shape,
 *  identical message. */
export class ProviderHttpError extends Error {
  readonly status: number;
  readonly body: string;
  /** True iff status is 429 AND the body sniffs as overload. */
  readonly overload: boolean;
  /** r1a Task 4: the parsed retry-after / retry-after-ms wait, ms. The ladder
   *  waits EXACTLY this value (no jitter, no exponential) instead of its
   *  backoff; beyond RETRY_AFTER_FAIL_CAP_MS the ladder refuses to retry.
   *  `declare` (useDefineForClassFields): without a deadline the key is
   *  entirely ABSENT from the instance — the serialized shape of every
   *  pre-existing error stays byte-identical. */
  declare readonly retryAfterMs?: number;
  /** v7 γ4: the config's registry provider id (e.g. "deepseek"/"wudao") —
   *  ABSENT on identity-less constructions (omit-never-null). */
  declare readonly provider?: string;
  /** v7 γ4: the failing leg's model id (the fallback chain swaps it — the
   *  identity names the LEG, not the config default). ABSENT likewise. */
  declare readonly model?: string;

  constructor(
    which: "request" | "stream",
    status: number,
    body: string,
    retryAfterMs?: number,
    identity?: { readonly provider?: string; readonly model?: string },
  ) {
    // v7 γ4: identity rides the tail — the pinned prefix bytes are untouched
    // (every anchored-regex consumer and .toBe pin keeps working).
    const tail = identity?.provider !== undefined && identity.provider !== "" ? ` — ${identity.provider}` : "";
    super(`provider ${which} failed: ${status} ${body}${tail}`.trim());
    this.name = "ProviderHttpError";
    this.status = status;
    this.body = body;
    this.overload = status === 429 && sniffOverloadBody(body);
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
    if (identity?.provider !== undefined && identity.provider !== "") this.provider = identity.provider;
    if (identity?.model !== undefined && identity.model !== "") this.model = identity.model;
  }
}

/** wire-r2 follow-up ① — the typed request-construction conflict thrown by
 *  the anthropic adapter when an EXPLICIT maxTokens (input.maxTokens or
 *  config.maxTokens — either is a cap someone chose) sits at/below the
 *  thinking budget implied by reasoningEffort: the wire structurally
 *  requires max_tokens > thinking.budget_tokens, and silently raising a
 *  chosen cap (the pre-narrowing budget+1024 bump) was the fail-closed
 *  tension the wire-r2 review flagged. Only the adapter's own implicit
 *  default cap keeps the historic raise. Deterministic config conflict:
 *  thrown BEFORE the retry ladder (validatedInputEffort's spot — never
 *  sleeps, never hits the wire) and never model-fallback-eligible below
 *  (a sibling model re-hits the identical conflict). */
/** 2026-12-01 provider-page rebuild §4.4 — the key vanished at RUNTIME.
 *
 *  A config built WITH a key (`config.apiKey !== undefined`) whose key pool is
 *  now empty means that key was deleted out from under a live session (the
 *  per-request resolver reads the credentials file every call — §4.1). Sending
 *  anyway would put the full request body on the wire with no `authorization`
 *  header and hand the user a raw 401; this refuses BEFORE the wire, with the
 *  fix named.
 *
 *  Deliberately distinct from the keyless case: a config built with NO key
 *  (`apiKey === undefined`, Ollama/vLLM) is legitimately keyless — an empty
 *  pool there means "omit the header and send". Only the keyed-then-emptied
 *  shape is the anomaly.
 *
 *  Deterministic: a deleted key never recovers on retry, so this is
 *  non-retryable (named explicitly in isRetryableProviderError) and
 *  model-fallback-ineligible (a sibling model hits the identical wall). */
export class MissingRuntimeKeyError extends Error {
  readonly provider: string | undefined;
  constructor(provider: string | undefined) {
    super(
      `供应商 ${provider ?? "(当前)"} 当前没有可用的 Key —— 可能刚被删除。在设置页重新保存 Key，或用 /provider 切换`,
    );
    this.name = "MissingRuntimeKeyError";
    this.provider = provider;
  }
}

/** wire-r2 follow-up ① — the typed request-construction conflict thrown by
 *  the anthropic adapter when an EXPLICIT maxTokens (input.maxTokens or
 *  config.maxTokens — either is a cap someone chose) sits at/below the
 *  thinking budget implied by reasoningEffort: the wire structurally
 *  requires max_tokens > thinking.budget_tokens, and silently raising a
 *  chosen cap (the pre-narrowing budget+1024 bump) was the fail-closed
 *  tension the wire-r2 review flagged. Only the adapter's own implicit
 *  default cap keeps the historic raise. Deterministic config conflict:
 *  thrown BEFORE the retry ladder (validatedInputEffort's spot — never
 *  sleeps, never hits the wire) and never model-fallback-eligible below
 *  (a sibling model re-hits the identical conflict). */
export class MaxTokensThinkingBudgetConflictError extends Error {
  /** F1 (clip-conflict): the stable cross-package stamp. Core's loop duck-
   *  types this string to route COMPUTED-cap conflicts (the ω-2b admission
   *  clip / the ladder's clip-retry physical — context-budget arithmetic, not
   *  a chosen cap) into the reactive compact ladder instead of hard-failing;
   *  core never imports this class. The literal's single source is the core
   *  port constant (imported here so a core rename changes the stamp and the
   *  providers pin goes loud, never silently unfixed). A caller-chosen
   *  config.maxTokens conflict keeps the fail-closed propagation on both
   *  sides of the seam. */
  readonly code = MAX_TOKENS_THINKING_BUDGET_CONFLICT_CODE;
  readonly maxTokens: number;
  readonly budgetTokens: number;
  /** conflict-origin: TRUE when the caller-chosen PERSISTENT cap
   *  (config.maxTokens) ALSO sits at/below the thinking budget — compaction
   *  can never produce a servable request then (the post-compact resend's
   *  cap resolves back to the config cap and re-conflicts before the wire),
   *  so core skips the reactive compact ladder and keeps this typed
   *  fail-closed propagation. The FIELD NAME's single source is the core
   *  port constant (the computed name below); `declare` keeps the key
   *  ENTIRELY ABSENT when false (omit-never-null — the serialized shape of
   *  every pre-existing error stays byte-identical), and core's
   *  hasConfigCapConflict duck-types it without importing this class. */
  declare readonly [CONFIG_CAP_ALSO_CONFLICTS_FIELD]?: true;

  constructor(maxTokens: number, budgetTokens: number, configCapAlsoConflicts = false) {
    super(
      `explicit maxTokens ${maxTokens} conflicts with thinking budget_tokens ${budgetTokens} ` +
        `(the anthropic wire requires max_tokens > budget_tokens, so this body can never be served) — ` +
        `raise maxTokens above the thinking budget or lower reasoningEffort`,
    );
    this.name = "MaxTokensThinkingBudgetConflictError";
    this.maxTokens = maxTokens;
    this.budgetTokens = budgetTokens;
    if (configCapAlsoConflicts) this[CONFIG_CAP_ALSO_CONFLICTS_FIELD] = true;
  }
}

/** Key-class failures (401/403) never fall back — those are the M56 key
 *  pool's domain (model故障 ≠ 凭据故障). */
export function isKeyClassFailure(err: unknown): boolean {
  return err instanceof ProviderHttpError && (err.status === 401 || err.status === 403);
}

// ---------------------------------------------------------------------------
// ω99-42 — the typed mandatory-reasoning rejection (hermes f6bd1633f7 +
// 63279301bc, wudao layering). A reasoning-mandatory route (GLM-5.3 via
// Nous/OpenRouter, kimi-k2.7-code-style deployments) answers a request that
// disabled thinking with HTTP 400 "Reasoning is mandatory for this endpoint
// and cannot be disabled". Before this class that 400 surfaced as a generic
// 4xx — unidentifiable, unhealable, unattributable.
// ---------------------------------------------------------------------------

/** The mandatory-reasoning body vocabulary. The first pattern is the live
 *  recording from hermes f6bd1633f7 (Nous Portal / OpenRouter z-ai/glm-5.3,
 * Sep 2026); the siblings are the same sentence family. Conservative on
 * purpose — the caller may override per provider (the `signatures` param of
 * {@link isMandatoryReasoningRejection}). */
export const MANDATORY_REASONING_BODY_SIGNATURES: readonly RegExp[] = [
  /reasoning is mandatory/i,
  /thinking is mandatory/i,
  /reasoning is required/i,
];

/** True iff the status/body pair is a mandatory-reasoning rejection: HTTP 400
 *  (the class hermes matches in _classify_400; a 5xx/429 carrying the same
 *  text keeps its existing transport path) plus a body signature. `signatures`
 *  overrides the default vocabulary (per-provider calibration seam). */
export function isMandatoryReasoningRejection(
  status: number,
  body: string,
  signatures: readonly RegExp[] = MANDATORY_REASONING_BODY_SIGNATURES,
): boolean {
  return status === 400 && signatures.some((re) => re.test(body));
}

/** The typed mandatory-reasoning rejection. Two flavors, one class:
 *   repairable — the disable on the wire was NOT a user pin (default-sourced
 *     effort, a thinkingLevelMap fold, or a code-defaulted soft none): the
 *     retry ladder re-sends ONCE with reasoning enabled (messages bytes
 *     untouched — the reasoning fields are request-level sampling params, so
 *     the prefix cache key is preserved by construction; the wudao reading of
 *     hermes 63279301bc's "same cache key").
 *   terminal — the disable WAS the user's explicit "none" (never silently
 *     rewritten), the repair already ran and failed, or the wire format
 *     cannot express enablement: the error surfaces with actionable guidance.
 *  Never walks the generic transport ladder as a 400, never compresses,
 *  never falls back to a sibling model (the rejection is route semantics,
 *  not model health). */
export class ReasoningMandatoryError extends Error {
  readonly status: number;
  readonly body: string;
  /** Attribution: the config's provider id (fallback baseURL) + the effort
   *  the rejected request actually carried. */
  readonly provider: string;
  declare readonly effortSent?: ReasoningEffort;
  readonly repairable: boolean;

  constructor(
    which: "request" | "stream",
    status: number,
    body: string,
    provider: string,
    effortSent: ReasoningEffort | undefined,
    repairable: boolean,
  ) {
    super(
      repairable
        ? `provider ${which} failed: ${status} ${body} — reasoning is mandatory on this endpoint; retrying with reasoning enabled (the disable was not user-configured)`.trim()
        : `provider ${which} failed: ${status} ${body} — this endpoint requires reasoning and cannot serve a request that disables it; switch the reasoning effort off "none" (e.g. /effort medium) or use an endpoint that accepts disabled thinking`.trim(),
    );
    this.name = "ReasoningMandatoryError";
    this.status = status;
    this.body = body;
    this.provider = provider;
    if (effortSent !== undefined) this.effortSent = effortSent;
    this.repairable = repairable;
  }
}

// ---------------------------------------------------------------------------
// 调研 139 E16 — the typed reasoning-effort rejection + the accepted-set
// parsers (hermes dc5648d2d4 + 9f2d219a85 + fb54707aad, wudao layering).
// A chat-template-backed endpoint (llama-server, vLLM, GLM-5.3-on-vLLM) can
// REFUSE the reasoning_effort the request carried — HTTP 400, either the
// llama-server prose ('reasoning_effort "medium" is not supported by the
// chat template, supported levels: low, high, xhigh') or vLLM's structured
// body (code unsupported_value + a `supported` list). Before this family the
// 400 surfaced as a generic ProviderHttpError — unidentifiable, unhealable —
// and the ONLY protection was the send-time static catalog (effort-catalog /
// MODEL_EFFORT_PINS / the engine preflight), which covers exactly the
// cataloged providers and degrades to「未验证」for custom endpoints.
// ---------------------------------------------------------------------------

/** The effort-rejection body vocabulary, anchored on the field token (a body
 *  that never names reasoning_effort — the mandatory family, the
 *  context-length family, a complaint about some other parameter — never
 *  classifies here). Two error-body shapes of record plus the
 *  unknown-parameter family; conservative on purpose. */
export const EFFORT_REJECTION_BODY_SIGNATURES: readonly RegExp[] = [
  // llama-server prose (hermes dc5648d2d4 / #164122 live recording):
  // 'reasoning_effort "medium" is not supported by the chat template, …'
  // — and vLLM's message wording: "reasoning_effort: 'high' is not a level
  // this model's chat template takes. …"
  /reasoning_effort[^.\n]{0,160}?(?:not supported|unsupported|not a level|is invalid|invalid value)/i,
  // Word-order twin — the unknown/unsupported-parameter family NAMING the
  // field: "Unknown parameter: 'reasoning_effort'", "Unrecognized request
  // argument supplied: reasoning_effort" (hermes #112781 family).
  /(?:unknown|unsupported|unrecognized|invalid)[^.\n]{0,120}?reasoning_effort/i,
  // Structured param naming the field — message-less relays (hermes #100536):
  // {'error': {'param': 'reasoning_effort', 'code': 'invalid_reasoning_effort'}}
  /["']param["']\s*:\s*["']reasoning_effort["']/,
];

/** True iff the status/body pair is a reasoning-effort rejection: HTTP 400
 *  (same status discipline as the mandatory family — a 5xx/429 carrying the
 *  same text keeps its existing transport path) plus a body signature. */
export function isReasoningEffortRejection(
  status: number,
  body: string,
  signatures: readonly RegExp[] = EFFORT_REJECTION_BODY_SIGNATURES,
): boolean {
  return status === 400 && signatures.some((re) => re.test(body));
}

/** The enabled-effort ladder, weakest first — REASONING_EFFORTS
 *  (config.ts) minus "none": a clamp NEVER targets the disable (clamping a
 *  "minimal"-style ask onto "none" would silently switch thinking off —
 *  hermes' own pinned law). Local to preserve model-failure's zero-package
 *  dependency floor; r139-e16's test pins the family against
 *  REASONING_EFFORTS so a ladder drift goes loud, never silent. */
const EFFORT_LADDER: readonly ReasoningEffort[] = ["low", "medium", "high", "max"];

/** The accepted-set list in an effort-rejection body — vLLM's structured
 *  `supported: [...]` JSON field OR llama-server's `supported levels: …`
 *  prose (message order, deduped, filtered to this repo's effort
 *  vocabulary). EMPTY when neither shape parses — the caller then drops the
 *  effort fields instead of guessing. `\b` keeps "unsupported levels:" from
 *  ever reading as an accepted list (no word boundary inside "unsupported"). */
const REJECTION_SUPPORTED_LEVELS_RE = /\bsupported levels?\s*:\s*([\w ,-]+)/; // never "unsupported levels:"
// vLLM's structured form: a QUOTED JSON key only (escaped when the body is
// nested inside a message string) — prose such as "values not supported:
// ['max']" names the REFUSED levels and must never parse as an accepted list.
const REJECTION_SUPPORTED_FIELD_RE = /\\?["']supported\\?["']\s*:\s*\[([^\]]*)\]/;

export function parseAcceptedEfforts(body: string): readonly ReasoningEffort[] {
  const text = (body ?? "").toLowerCase();
  const match = REJECTION_SUPPORTED_LEVELS_RE.exec(text) ?? REJECTION_SUPPORTED_FIELD_RE.exec(text);
  if (match === null) return [];
  // Whole tokens (hyphens kept): no "low" out of "low-latency".
  const words = (match[1] ?? "").match(/[\w-]+/g) ?? [];
  const vocab = new Set<string>(REASONING_EFFORTS);
  return [...new Set(words.filter((w) => vocab.has(w)))] as readonly ReasoningEffort[];
}

/** Clamp a requested effort onto the levels a rejection said it accepts: the
 *  NEAREST WEAKER accepted level; when nothing weaker exists, the weakest
 *  accepted level (the floor — the closest honest match, never a brick);
 *  never "none" (a disable is never a degradation target); the requested
 *  level itself when already accepted; undefined when no enabled level is
 *  available (an only-none list) or the request was itself a rejected
 *  disable — the mandatory family owns enablement, the clamp never guesses.
 *  Monotonic: a stronger request never resolves weaker than a weaker one. */
export function clampEffortToAccepted(
  requested: ReasoningEffort,
  accepted: readonly ReasoningEffort[],
): ReasoningEffort | undefined {
  const levels: readonly ReasoningEffort[] = accepted.filter((l) => l !== "none");
  if (levels.length === 0) return undefined;
  if (levels.includes(requested)) return requested;
  const idx = EFFORT_LADDER.indexOf(requested);
  if (idx < 0) return undefined; // a rejected "none" — never a clamp target
  const rank = (l: ReasoningEffort): number => EFFORT_LADDER.indexOf(l);
  const below = levels.filter((l) => rank(l) < idx);
  if (below.length > 0) return below.reduce((a, b) => (rank(a) >= rank(b) ? a : b));
  return levels.reduce((a, b) => (rank(a) <= rank(b) ? a : b));
}

/** The typed reasoning-effort rejection (the negotiation ladder's error
 *  face — ReasoningMandatoryError's sister). repairable flavors ride the
 *  existing retry ladder ONCE each, consuming its shared per-turn budget:
 *    clamp — the body listed accepted levels and the nearest one differs
 *      from the request: the retry goes out AT that level (same keys, new
 *      values — messages bytes untouched, prefix-cache safe by
 *      construction).
 *    drop — no parseable list, a refused clamp, or a rejected shape the
 *      clamp cannot express: the retry omits the effort fields entirely
 *      (the route default). Once VERIFIED (2xx) the per-leg verdict keeps
 *      later requests fieldless — 「本会话 effort 已弃」.
 *  terminal — both chances spent (the drop retry was refused too): the
 *  typed error surfaces with actionable guidance; never a third retry,
 *  never a fallback leg (route semantics, not model health), never
 *  compression. */
export class ReasoningEffortRejectedError extends Error {
  readonly status: number;
  readonly body: string;
  /** Attribution: the config's provider id (fallback baseURL) + the effort
   *  the rejected request actually carried. */
  readonly provider: string;
  declare readonly effortSent?: ReasoningEffort;
  /** The accepted levels the body listed (message order); EMPTY when the
   *  body named none (the drop branch's trigger). */
  readonly accepted: readonly ReasoningEffort[];
  /** Which retry the repair arms — "terminal" when both chances are spent. */
  readonly repair: "clamp" | "drop" | "terminal";
  /** The clamp target (repair === "clamp" only). */
  declare readonly clampTo?: ReasoningEffort;

  /** The ladder gate's view: a negotiation chance is still armed. */
  get repairable(): boolean {
    return this.repair !== "terminal";
  }

  constructor(
    which: "request" | "stream",
    status: number,
    body: string,
    provider: string,
    info: {
      readonly effortSent?: ReasoningEffort;
      readonly accepted: readonly ReasoningEffort[];
      readonly repair: "clamp" | "drop" | "terminal";
      readonly clampTo?: ReasoningEffort;
    },
  ) {
    super(
      (info.repair === "clamp"
        ? `provider ${which} failed: ${status} ${body} — the endpoint rejected reasoning effort ${info.effortSent}; retrying at ${info.clampTo} (the nearest level it accepts)`
        : info.repair === "drop"
          ? `provider ${which} failed: ${status} ${body} — the endpoint rejected the reasoning-effort fields; retrying without them (the route default) for this session`
          : `provider ${which} failed: ${status} ${body} — the endpoint rejected the reasoning-effort fields and both negotiation retries failed; set a supported effort (e.g. /effort low) or switch to an endpoint that accepts reasoning effort`).trim(),
    );
    this.name = "ReasoningEffortRejectedError";
    this.status = status;
    this.body = body;
    this.provider = provider;
    if (info.effortSent !== undefined) this.effortSent = info.effortSent;
    this.accepted = info.accepted;
    this.repair = info.repair;
    if (info.clampTo !== undefined) this.clampTo = info.clampTo;
  }
}

/** True when an error may trigger a CROSS-provider fallback leg (2026-11-25，
 *  真机定谳后的新链）：别家的凭据、配额、路由、网关都是独立的——所以同供应商
 *  链里「永不 fallback」的几类（key 类 401/403、账户级配额窗、强制推理路由、
 *  persona 头拒、maxTokens/思考预算冲突、后台过载即退）在这里恰恰是**换厂商
 *  就能过**的；仍然不换的只有跟厂商无关的几类：上下文溢出（同提示词换谁也放
 *  不下）、用户中断、结构性内容错误（角色违规/附件仓缺失——换谁也表达不了）、
 *  JSON 语法错（请求体本身坏了）。 */
export function isCrossProviderFallbackEligible(err: unknown): boolean {
  if (err instanceof ContextLengthError) return false;
  // 2026-12-21 用户裁定：400 invalid_request 是请求级确定性缺陷——换厂商也
  // 是同一份坏请求字节（孤儿 tool 事故：四家全部同样 400）。
  if (err instanceof ProviderHttpError && err.status === 400) return false;
  if (err instanceof Error && err.name === "AbortError") return false;
  if (err instanceof UnsupportedContentError && err.reason !== "model-no-image-modality") return false;
  return !(err instanceof SyntaxError);
}

/** True when an error may trigger the model-fallback chain: model-class
 *  HTTP failures and transport errors — never aborts (user intent), never
 *  context overflow (a prompt that does not fit the primary will not fit a
 *  sibling either; the loop's reactive compaction owns that), never
 *  key-class failures. M79: an UnsupportedContentError is eligible ONLY in
 *  its model-capability form — falling back to a sibling that declares the
 *  image modality is the recovery; the structural forms (role violation,
 *  missing attachment store) can never succeed on another model. */
export function isModelFallbackEligible(err: unknown): boolean {
  if (err instanceof ProviderHttpError) {
    // 2026-12-21 用户裁定（孤儿 tool 事故）：400 invalid_request 是**请求级
    // 确定性缺陷**——同一份请求字节在任何兄弟模型上都回同一个 400（事故实
    // 测：全链每条腿同样死法，徒增噪音掩盖真因）。模型能力类的 400 有各自
    // 的类型化错误（UnsupportedContent/ReasoningMandatory/EffortRejected——
    // 上面已各自排除）；剩余的裸 400 全是结构性请求缺陷——不走链，主腿错误
    // 如实上抛。
    if (err.status === 400) return false;
    return !isKeyClassFailure(err);
  }
  if (err instanceof ContextLengthError) return false;
  // 2026-12-01 §4.4: a key deleted mid-session is key-class — a sibling model
  // on the SAME provider rides the identical empty pool and hits the identical
  // wall, so same-provider model fallback is futile (the 401/403 rule). The
  // cross-provider chain (isCrossProviderFallbackEligible) still runs: a
  // sibling PROVIDER carries its own key and can recover.
  if (err instanceof MissingRuntimeKeyError) return false;
  // ω99-42: a mandatory-reasoning rejection is ROUTE semantics, not model
  // health — a sibling model on the same mandatory route re-hits the
  // identical 400 (and the repairable flavor already rode the ladder once).
  // The recovery is the typed guidance (or the repair), never a fallback.
  if (err instanceof ReasoningMandatoryError) return false;
  // 139 E16: an effort-rejection is ROUTE semantics, not model health — a
  // sibling model on the same chat-template endpoint re-hits the identical
  // 400 (and the negotiation already rode the ladder once per chance). The
  // recovery is the clamp/drop (or the typed guidance), never a fallback.
  if (err instanceof ReasoningEffortRejectedError) return false;
  // 113-B3: an account-level quota window is PROVIDER-scoped — a sibling
  // model on the same capped account burns the same quota. The park lane
  // (the CLI's parked run + reset wake) owns the recovery, never a fallback.
  // Name-armed like HeaderValidationError below (no import edge to
  // quota-park.ts at model-failure's zero-dependency floor).
  if (err instanceof Error && err.name === "QuotaParkError") return false;
  // M70 §3: a background overload's immediate bail is final — re-issuing the
  // call on a sibling model is the same cascade amplification the allowlist
  // exists to stop.
  if (err instanceof BackgroundOverloadError) return false;
  // wire-r2 follow-up ①: an explicit maxTokens/thinking-budget conflict is
  // a deterministic config conflict — a sibling model hits the identical
  // body rejection. Never falls back.
  if (err instanceof MaxTokensThinkingBudgetConflictError) return false;
  // ω99-50: an unrepresentable persona header rides the config, not the
  // model — a sibling leg re-hits the identical named rejection. Never
  // falls back (name-armed: the class lives in header-validation.ts, no
  // import edge to model-failure's zero-dependency floor).
  if (err instanceof Error && err.name === "HeaderValidationError") return false;
  if (err instanceof UnsupportedContentError) return err.reason === "model-no-image-modality";
  if (err instanceof Error && err.name === "AbortError") return false;
  return err instanceof Error && err.name !== "AbortError" && !(err instanceof SyntaxError);
}
