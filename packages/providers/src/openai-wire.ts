// 拆分运动 C：从 openai-compatible.ts 原样外提的 wire 格式域
//（ω99-42 mandatory-reasoning 修复运行时、响应 wire 类型与 usage 映射、
// 请求体装配 toOpenAIRequest/assembleOpenAIBody/buildOpenAIRequestBody）。
import type { ModelInput, ModelUsage } from "@wudao-org/core";
import { offloadRequestFiles } from "@wudao-org/core";
import { mandatoryRepairReasoningBody, reasoningFormatBody, resolveReasoningContext, systemPromptHasContent, type ProviderConfig, type ReasoningEffort, type ReasoningReplay } from "./config.js";
import { clampEffortToAccepted } from "./model-failure.js";
import { isCappedReasoning, toOpenAIMessage } from "./openai-messages.js";
import { inputHasImages, imageWireMessages, type ImageRequestContext } from "./openai-images.js";

// ---------------------------------------------------------------------------
// ω99-42 — the mandatory-reasoning repair runtime. hermes f6bd1633f7/63279301bc
// shape, wudao layering:
//   flag  per-CLIENT (factory closure, shared by every fallback leg — the
//         capability is endpoint-scoped): set only after a repaired request
//         was SERVED (2xx); from then on every request of this client is
//         pre-armed (reasoning fields built enabled, no 400 round-trip first).
//         In-process only, never persisted — hermes' root cause was exactly a
//         per-process capability cache going stale, so the flag lives and dies
//         with the process (restart re-probes the endpoint).
//   call  per-CALL (created in the leg method, shared by every ladder attempt
//         of that one public call): carries the repair body once a repairable
//         rejection classified. The repair retry RIDES the existing ladder
//         (consumes one of its slots — shared per-turn budget, no new retry
//         machinery); the body build swaps ONLY the request-level reasoning
//         fields, so the messages serialization — the prompt-prefix bytes the
//         provider cache keys on — is byte-identical across the repair.
// ---------------------------------------------------------------------------
export interface MandatoryReasoningFlag {
  applied: boolean;
  onApplied?: () => void;
}

/** 139 E16: the per-LEG effort-negotiation verdicts (hermes' route-verdict
 *  shape — the chat template is a MODEL property, so the flag lives inside
 *  the legClient closure next to the missing-reasoning circuit, not on the
 *  factory like the mandatory flag). In-process only, never persisted; a
 *  /model or /provider switch rebuilds the leg and re-probes the template. */
export interface EffortNegotiationFlag {
  /** VERIFIED accepted set (a clamped retry came back 2xx): later requests
   *  of this leg clamp onto it — no 400 round-trip first (hermes
   *  dc5648d2d4's route verdict). */
  levels?: readonly ReasoningEffort[];
  /** VERIFIED drop (a fieldless retry came back 2xx): later requests omit
   *  the effort fields entirely — 「本会话 effort 已弃」. */
  dropped?: boolean;
  /** The clamp receipt (model-switch family shape: fires ONCE, at the
   *  VERIFIED edge — onMandatoryRepairApplied's twin). */
  onClamped?: (from: ReasoningEffort, to: ReasoningEffort, accepted: readonly ReasoningEffort[]) => void;
  /** The abandonment receipt (same once-at-verified discipline). */
  onDropped?: (effort: ReasoningEffort | undefined) => void;
}

/** 139 E16: the per-CALL negotiation state (created with the call, shared by
 *  every ladder attempt of that one public call). At most ONE clamp retry
 *  and ONE drop retry per call — the repair rides the existing ladder
 *  (consuming its shared slots, no new retry machinery), and the build
 *  swaps ONLY the request-level reasoning fields, so the messages bytes —
 *  the prompt-prefix the provider cache keys on — are untouched. */
export interface EffortNegotiation {
  /** The clamp retry's level (armed once by the engine's classification). */
  clamp?: ReasoningEffort;
  /** The accepted set the rejection listed — carried to the VERIFIED
   *  verdict and the clamp receipt. */
  accepted?: readonly ReasoningEffort[];
  /** The effort the rejected request carried (receipt attribution). */
  originalEffort?: ReasoningEffort;
  /** The drop retry: omit the effort fields entirely (the route default). */
  drop?: boolean;
  /** The effort the drop abandoned (receipt attribution). */
  abandonedEffort?: ReasoningEffort;
}

export interface MandatoryReasoningCall {
  readonly flag: MandatoryReasoningFlag;
  /** 139 E16: the leg's negotiation verdicts (pre-arm + verification).
   *  Mutably attached like `body` below — the per-call runtime's pattern. */
  effortFlag?: EffortNegotiationFlag;
  /** The mandatory-repair body once armed (per call); undefined until a
   *  repairable rejection classified or the client came pre-armed. */
  body?: Record<string, unknown>;
  /** 139 E16: the per-call effort-negotiation state; undefined until an
   *  effort rejection classified or the leg came pre-dropped. Independent
   *  one-shots from `body` above — the two repair faces never swallow
   *  each other (mandatory opens reasoning; this un-bricks an effort). */
  effortNegotiation?: EffortNegotiation;
}

/** Create the per-call runtime; a pre-armed client starts with the repair
 *  body already set (the leg's own config shapes it). 139 E16: a leg whose
 *  drop verdict was verified starts fieldless; the levels verdict is applied
 *  lazily at build time (the per-INPUT effort beats the config's, so the
 *  clamp target is request-scoped). */
export function createMandatoryReasoningCall(
  flag: MandatoryReasoningFlag,
  config: ProviderConfig,
  effortFlag?: EffortNegotiationFlag,
): MandatoryReasoningCall {
  const mr: MandatoryReasoningCall = flag.applied
    ? { flag, body: mandatoryRepairReasoningBody(resolveReasoningContext(config)) }
    : { flag };
  if (effortFlag !== undefined) {
    mr.effortFlag = effortFlag;
    if (effortFlag.dropped) mr.effortNegotiation = { drop: true };
  }
  return mr;
}

/** Arm the client flag (idempotent) after a repaired request was served. */
export function armMandatoryReasoningFlag(flag: MandatoryReasoningFlag): void {
  if (flag.applied) return;
  flag.applied = true;
  flag.onApplied?.();
}

/** 139 E16: a 2xx on a negotiated request VERIFIES the clamp/drop — the
 *  per-leg verdict arms (later requests stop paying the 400 round-trip) and
 *  the receipt fires once. Unverified negotiations never arm (hermes'
 *  root-cause discipline: a capability is recorded only after the endpoint
 *  actually served the shape). */
export function verifyEffortNegotiation(mr: MandatoryReasoningCall): void {
  const neg = mr.effortNegotiation;
  const flag = mr.effortFlag;
  if (neg === undefined || flag === undefined) return;
  if (neg.drop === true) {
    if (!flag.dropped) {
      flag.dropped = true;
      flag.onDropped?.(neg.abandonedEffort);
    }
    return;
  }
  if (neg.clamp !== undefined && flag.levels === undefined) {
    flag.levels = neg.accepted ?? [neg.clamp];
    flag.onClamped?.(neg.originalEffort ?? neg.clamp, neg.clamp, flag.levels);
  }
}

/** The request's EFFECTIVE reasoning effort — a per-input effort (already
 *  parsed once at the public boundary) overrides the config's own. The single
 *  source both the request body and the ω-2a repair gates read, so a gate can
 *  never disagree with the bytes that actually went out. */
export function effectiveReasoningEffort(input: Pick<ModelInput, "reasoningEffort">, config: ProviderConfig): ReasoningEffort | undefined {
  return input.reasoningEffort !== undefined && input.reasoningEffort !== ""
    ? (input.reasoningEffort as ReasoningEffort)
    : config.reasoningEffort;
}

export interface ChatCompletionResponse {
  choices?: Array<{
    finish_reason?: string;
    message: {
      role: string;
      content?: string;
      // OpenAI ignores reasoning fields; domestic providers return them under
      // several spellings. The format matrix picks which one to read; we
      // surface it on AssistantMessage.reasoning but never send it back.
      reasoning_content?: string;
      reasoning?: string;
      thinking?: string;
      tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
    };
  }>;
  usage?: WireUsage;
}

// ---------------------------------------------------------------------------
// 末批 Item 4（Qwen Code r8 形）— stop-reason 分类学纪律。
// Qwen Code 维护一套各有专门处理的停因分类学；此前 openai 兼容 wire 对
// finish_reason 只做原样透传，唯一被归一错类的形状是遗留 function_call：
// 它是一次健康的工具调用完成，但原样透传后 core 的 summaryStopReasonOf
// fail-closed 默认把它判成 error（健康完成被误判）。分类器穷举
// OpenAI/DeepSeek/GLM/Qwen 实际会回的词表，每个类的预期行为逐条钉死：
//
//   stop           干净收尾。loop 正常最终化本轮；summary guard accept。
//   length         输出上限截断。M70 截断工具调用守卫（loop.ts 键
//                  stopReason==="length"）、max_tokens 自修复重试
//                  （retry-ladder）、summary guard retry_shorter/
//                  accept_truncated。
//   tool_calls     模型要调工具。loop 的退出信号本来就是「收到一个
//                  tool_use 块」（stop_reason 不可靠），此值只作旁证。
//   function_call  【遗留拼写】同 tool_calls。在 wire 边界归一为
//                  "tool_calls"（唯一的改写值——修的就是这个误分类）。
//   content_filter 内容过滤截断。loop 的 content-filter 引导重试
//                  （arc133）键 stopReason==="content_filter"；summary
//                  guard 归 error。原样透传，绝不吞。
//   其余/未知      原样透传（对 wire 诚实）；下游 fail-closed（如
//                  summaryStopReasonOf 按 error 拒绝），绝不静默当 stop。
//   null/空/缺席   忽略（omit-never-null，M70 review F1）——流式中间
//                  chunk 的 finish_reason:null 从不落 stopReason。
// ---------------------------------------------------------------------------

/** The closed enumeration of finish_reason values the OpenAI-compatible
 *  endpoints (OpenAI/DeepSeek/GLM/Qwen) actually return. Anything else is
 *  an unmapped gateway quirk and passes through VERBATIM. */
export const OPENAI_FINISH_REASON_TAXONOMY = [
  "stop",
  "length",
  "tool_calls",
  "function_call", // legacy spelling — normalized to the tool_calls class
  "content_filter",
] as const;

/** The classification of one wire finish_reason（每个类的行为见上表）。 */
export type OpenAiFinishClass = "stop" | "length" | "tool_calls" | "content_filter";

/** Classify a wire finish_reason. Pure; unknown values return undefined
 *  (unmapped — the caller passes them through verbatim, never silently
 *  coerced to "stop"). */
export function classifyOpenAiFinishReason(reason: string): OpenAiFinishClass | undefined {
  switch (reason) {
    case "stop":
    case "length":
    case "content_filter":
      return reason;
    case "tool_calls":
    case "function_call": // legacy spelling → the tool_calls class
      return "tool_calls";
    default:
      return undefined;
  }
}

/** Normalize the wire's finish_reason to the AssistantMessage.stopReason
 *  vocabulary: the legacy `function_call` spelling maps to `tool_calls`
 *  (the one real fix of the taxonomy audit); every mapped value keeps its
 *  own spelling; unmapped values pass through verbatim (honest to the wire);
 *  falsy (null/""/absent) → undefined (omit-never-null). Pure. */
export function normalizeOpenAiFinishReason(reason: string | undefined): string | undefined {
  if (!reason) return undefined;
  return classifyOpenAiFinishReason(reason) === "tool_calls" ? "tool_calls" : reason;
}

/** Wire usage shapes across OpenAI-compatible servers. */
export interface WireUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  /** DeepSeek spelling. `prompt_tokens` INCLUDES these hits. */
  prompt_cache_hit_tokens?: number;
  /** DeepSeek spelling of the miss count (the tokens this call wrote to / paid
   *  uncached input for). */
  prompt_cache_miss_tokens?: number;
  /** Explicit cache-write spelling (endpoints that report it separately). */
  prompt_cache_write_tokens?: number;
  /** OpenAI spelling of the same quantities. */
  prompt_tokens_details?: { cached_tokens?: number };
  completion_tokens_details?: { reasoning_tokens?: number };
  /** Flat reasoning spelling some gateways use instead of the details object. */
  reasoning_tokens?: number;
}

/** Disjoint-count mapping (dsh rule): `prompt_tokens` includes cache hits, and
 *  the two wire spellings report the SAME quantity — prefer details, fall back
 *  to the flat field, never sum them (no double counting). Miss = the rest
 *  (DeepSeek's explicit miss spelling wins when present).
 *
 *  M56 §2 (turn_usage, omit-never-null): `cacheWriteTokens` is set only when
 *  the wire actually reported a cache split — on DeepSeek-style endpoints
 *  every miss is written, so cache-write ≈ miss; `reasoningTokens` rides the
 *  completion details spelling when the endpoint reports it. Everything
 *  unknown stays OMITTED (never null, never zero-backfilled). */
export function toModelUsage(u: WireUsage): ModelUsage {
  const promptTokens = u.prompt_tokens ?? 0;
  const hit = u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? 0;
  const miss = u.prompt_cache_miss_tokens ?? Math.max(0, promptTokens - hit);
  const cacheReported =
    u.prompt_cache_hit_tokens !== undefined
    || u.prompt_cache_miss_tokens !== undefined
    || u.prompt_cache_write_tokens !== undefined
    || u.prompt_tokens_details?.cached_tokens !== undefined;
  const write = u.prompt_cache_write_tokens ?? (cacheReported ? miss : undefined);
  const reasoning = u.completion_tokens_details?.reasoning_tokens ?? u.reasoning_tokens;
  return {
    promptTokens,
    cacheHitTokens: hit,
    cacheMissTokens: miss,
    completionTokens: u.completion_tokens ?? 0, // M29: workflow budgets bill prompt + completion
    ...(write !== undefined && write > 0 ? { cacheWriteTokens: write } : {}),
    ...(reasoning !== undefined && reasoning > 0 ? { reasoningTokens: reasoning } : {}),
  };
}

/** M56 §2: the receipt's client-side extras — the wall duration measured
 *  around the attempt (always set; a reference harness's duration_ms-always rule) and
 *  the replayed-reasoning estimate (only when the replay contract sent bytes
 *  back out). 调研 139 C9: the optional gateway request id (response-header
 *  capture; absent header → field OMITTED, never null). */
export function enrichUsage(usage: ModelUsage, durationMs: number, replayTokens: number, requestId?: string): ModelUsage {
  return {
    ...usage,
    durationMs: Math.max(0, Math.round(durationMs)),
    ...(replayTokens > 0 ? { reasoningReplayTokens: replayTokens } : {}),
    ...(requestId !== undefined ? { requestId } : {}),
  };
}

/** Client-side estimate of the reasoning tokens sent BACK to the model this
 *  call (the M47 replay contract): CJK chars ≈ 1 token, ~4 others per token.
 *  An estimate by construction — no endpoint reports it. */
export function replayedReasoningTokens(messages: readonly ModelInput["messages"][number][], replay: ReasoningReplay): number {
  if (replay === "never") return 0;
  let cjk = 0;
  let other = 0;
  for (const m of messages) {
    if (m.role !== "assistant" || m.reasoning === undefined) continue;
    if (replay === "toolCallTurns" && (m.toolCalls === undefined || m.toolCalls.length === 0)) continue;
    // ω-2a: a capped tail never rides back out — never billed as replayed.
    if (isCappedReasoning(m.reasoning)) continue;
    for (const ch of m.reasoning) {
      if (ch >= "一" && ch <= "鿿") cjk += 1;
      else other += 1;
    }
  }
  return cjk + Math.ceil(other / 4);
}

function toOpenAIRequest(config: ProviderConfig, input: ModelInput, mr: MandatoryReasoningCall) {
  // 调研 140 #2：空串/纯白白 system → 整条消息省略（OpenAI 兼容网关族对
  // {"role":"system","content":""} 400）；非空照发，content 永不 trim。
  const messages = [
    ...(systemPromptHasContent(input.systemPrompt) ? [{ role: "system", content: input.systemPrompt }] : []),
    ...input.messages.map((m) => toOpenAIMessage(m, config.reasoningReplay ?? "never", config.reasoningWireConvention ?? "on-reasoning-only")),
  ];
  return assembleOpenAIBody(config, input, messages, mr);
}

/** The request tail shared by both build paths: tools, then the
 *  reasoning-effort matrix fields, then the optional completion cap. Key
 *  insertion order is load-bearing (the wire bytes) — unchanged by M79.
 *  ω99-42: `repairBody` (the mandatory-reasoning repair, when armed) merges
 *  AFTER the effort fields — same keys, new values, so the repaired body
 *  differs from the rejected one only in the request-level reasoning
 *  fields; the messages (the prefix-cache key material) are byte-identical.
 *  139 E16: the per-call negotiation shapes the effort fields the same
 *  prefix-safe way — a clamp swaps the level (same keys, new values), a
 *  drop omits the fields entirely, and the leg's VERIFIED levels verdict
 *  pre-clamps later requests (no 400 round-trip first). */
function assembleOpenAIBody(config: ProviderConfig, input: ModelInput, messages: unknown[], mr: MandatoryReasoningCall): Record<string, unknown> {
  const tools = input.tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
  const body: Record<string, unknown> = { model: config.model, messages, tools, tool_choice: "auto" };
  // Reasoning-effort fields are appended only when configured — the default
  // request stays byte-identical (prefix-cache friendly). The single matrix
  // implementation shapes them (M16's per-profile transforms live here now).
  // M58 §C: the per-INPUT effort was already parsed once at the public
  // boundary (validatedInputEffort); ω-2a routes both this and the repair
  // gates through effectiveReasoningEffort so they can never disagree.
  const effort = effectiveReasoningEffort(input, config);
  const neg = mr.effortNegotiation;
  if (effort !== undefined && neg?.drop !== true) {
    let eff = neg?.clamp;
    if (eff === undefined) {
      const learned = mr.effortFlag?.levels;
      eff = learned !== undefined && mr.effortFlag?.dropped !== true ? (clampEffortToAccepted(effort, learned) ?? effort) : effort;
    }
    Object.assign(body, reasoningFormatBody(resolveReasoningContext(config, input), eff));
  }
  if (mr.body !== undefined) {
    Object.assign(body, mr.body);
  }
  // M45: a configured completion cap rides last (budget-critical side calls
  // only; the main loop never sets it). ω-2b (I1-b): a per-INPUT cap overrides
  // the config's for this one call (the reasoningEffort override pattern) —
  // max_tokens is a sampling parameter, never prompt bytes, so the swap is
  // prefix-cache-neutral by construction.
  const maxTokens = input.maxTokens ?? config.maxTokens;
  if (maxTokens !== undefined) {
    body["max_tokens"] = maxTokens;
  }
  return body;
}

/** The one request body builder (M79): the pre-M79 byte-identical
 *  construction when no images ride the input, the image walk above when
 *  they do. ω99-42: threads the mandatory-reasoning repair body through.
 *  ω99-55: FILE blocks project to handle text FIRST (dsh LlmRuntime parity
 *  — no wire ever receives file bytes); the projection is the identity when
 *  nothing rides files, so text/image request bytes are untouched. */
export async function buildOpenAIRequestBody(
  config: ProviderConfig,
  input: ModelInput,
  imageCtx: ImageRequestContext,
  mr: MandatoryReasoningCall,
): Promise<Record<string, unknown>> {
  const projectedMessages = offloadRequestFiles(input.messages);
  const projected: ModelInput = projectedMessages === input.messages ? input : { ...input, messages: projectedMessages };
  if (!inputHasImages(projected)) return toOpenAIRequest(config, projected, mr);
  const messages = await imageWireMessages(config, projected, imageCtx);
  return assembleOpenAIBody(config, projected, messages, mr);
}
