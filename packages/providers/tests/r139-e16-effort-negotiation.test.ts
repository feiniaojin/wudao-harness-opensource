// 调研 139 E16 — reasoning-effort 400 协商阶梯（hermes dc5648d2d4 +
// 9f2d219a85 + fb54707aad 同形，wudao 分层）。服务端拒 reasoning_effort
// （400：不支持该档 / 不认识参数）时，此前只有发送前静态校验
//（effort-catalog / MODEL_EFFORT_PINS / 引擎 preflight），自定义
// vLLM / llama-server / GLM-5.3 端点全是「未验证」——一次 400 就砖死。
// 验收车道：
//   ① 匹配 + 接受档解析 + 钳档（纯单元）
//   ② 协商阶梯：钳最近档重试一次（vLLM 结构体 / llama-server 散文两律）
//   ③ 解析不出接受集 → 丢参重试一次（成功后「本会话 effort 已弃」）
//   ④ 二次拒 → 丢参重试；两次机会用尽 → 原错上抛（绝不锤死梯子）
//   ⑤ 与 ω99-42 mandatory repair 共存：互不吞并、各自一次
//   ⑥ 负控 + 共享梯预算 + 流式车道 + 会话内生效（levels/dropped 预置）
import { describe, it, expect } from "vitest";
import {
  createOpenAICompatibleProvider,
  isRetryableProviderError,
  ProviderHttpError,
  ContextLengthError,
  ReasoningMandatoryError,
  // 调研 139 E16 additions
  ReasoningEffortRejectedError,
  isReasoningEffortRejection,
  EFFORT_REJECTION_BODY_SIGNATURES,
  parseAcceptedEfforts,
  clampEffortToAccepted,
  REASONING_EFFORTS,
  type ProviderConfig,
  type RetryObserver,
} from "../src/index.js";
import { isModelFallbackEligible } from "../src/openai-compatible.js";

/** vLLM 结构化错误体（hermes 9f2d219a85 / #165192 活体录制同形）：接受档
 *  走 structured `supported` 列表（code unsupported_value），不是
 *  llama-server 的散文。 */
const VLLM_STRUCTURED_400 = JSON.stringify({
  error: {
    message: "reasoning_effort: 'high' is not a level this model's chat template takes. It takes 'low' and 'medium'",
    type: "invalid_request_error",
    param: "reasoning_effort",
    code: "unsupported_value",
    supported: ["low", "medium"],
  },
});

/** llama-server 散文错误体（hermes dc5648d2d4 / #164122，Qwen4-35B-A3B
 *  活体录制）：接受档走 "supported levels:" 散文。 */
const LLAMA_PROSE_400 =
  'reasoning_effort "medium" is not supported by the chat template, supported levels: low, high, xhigh';

/** 认不出参数、又不列接受档的中继体（hermes #112781 族）：解析不出接受集
 *  → 丢参重试。 */
const UNPARSEABLE_400 = JSON.stringify({
  error: { message: "Unrecognized request argument supplied: reasoning_effort", type: "invalid_request_error" },
});

const OK_JSON = { choices: [{ message: { role: "assistant", content: "ok" } }] };
const OK_SSE = ["data: " + JSON.stringify({ choices: [{ delta: { content: "ok" } }] }) + "\n\n", "data: [DONE]\n\n"];

interface CallScript {
  readonly status?: number;
  readonly text?: string;
  readonly ok?: boolean;
  readonly sse?: string[];
}

/** Fake fetch playing a script, one entry per call, recording every body. */
function scriptedFetch(script: readonly CallScript[]): { fetch: typeof fetch; calls: () => number; bodies: () => string[] } {
  let n = 0;
  const bodies: string[] = [];
  const doFetch = (async (_url: unknown, init: unknown) => {
    bodies.push(String((init as { body?: unknown })?.body));
    const step = script[n];
    n += 1;
    if (step === undefined) throw new Error("scripted fetch exhausted");
    if (step.ok) return { ok: true, status: 200, json: async () => OK_JSON };
    if (step.sse) {
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          for (const chunk of step.sse!) c.enqueue(enc.encode(chunk));
          c.close();
        },
      });
      return { ok: true, status: 200, body };
    }
    return { ok: false, status: step.status, text: async () => step.text ?? "" };
  }) as typeof fetch;
  return { fetch: doFetch, calls: () => n, bodies: () => bodies };
}

const INPUT = { systemPrompt: "s", messages: [{ role: "user" as const, content: "hi" }], tools: [] };

/** Instant ladder (deterministic waits); observable retry log. */
const INSTANT = { sleep: async (): Promise<void> => {}, random: (): number => 0.5 } as const;

function recordedRetries(): { onRetry: RetryObserver; reasons: () => string[] } {
  const log: string[] = [];
  return { onRetry: (_n, _d, reason) => void log.push(reason), reasons: () => log };
}

/** The messages segment of a posted body, re-serialized canonically — the
 *  byte-pin for "the negotiation may touch ONLY the request-level reasoning
 *  fields" (the prefix-cache invariant). */
function messagesOf(body: string): string {
  return JSON.stringify(JSON.parse(body).messages);
}

function reasoningOf(body: string): unknown {
  const parsed = JSON.parse(body) as Record<string, unknown>;
  const { model: _m, messages: _msg, tools: _t, tool_choice: _tc, max_tokens: _mt, stream: _s, stream_options: _so, ...rest } = parsed;
  return rest;
}

/** 自定义 OpenAI 兼容端点（vLLM/llama-server 形）：无内置 provider =
 *  目录「未验证」，deepseek 格式 effort rider（reasoning_effort 字段）。 */
const VLLM: ProviderConfig = {
  baseURL: "https://vllm.internal:8000/v1",
  apiKey: "k",
  model: "Qwen4-35B-A3B",
  reasoningEffort: "high",
};

// ---------------------------------------------------------------------------
// ① 匹配 + 接受档解析 + 钳档（纯单元）
// ---------------------------------------------------------------------------

describe("① isReasoningEffortRejection — 400 + 两种错误体形态 + 参数名族", () => {
  it("vLLM 结构体与 llama-server 散文都命中", () => {
    expect(isReasoningEffortRejection(400, VLLM_STRUCTURED_400)).toBe(true);
    expect(isReasoningEffortRejection(400, LLAMA_PROSE_400)).toBe(true);
  });

  it("认不出参数的中继体（unknown/unsupported parameter 族点名 reasoning_effort）命中", () => {
    expect(isReasoningEffortRejection(400, UNPARSEABLE_400)).toBe(true);
    expect(isReasoningEffortRejection(400, "Unknown parameter: 'reasoning_effort'.")).toBe(true);
    expect(isReasoningEffortRejection(400, JSON.stringify({ error: { param: "reasoning_effort", code: "invalid_reasoning_effort" } }))).toBe(true);
  });

  it("状态门：仅 400 分类（5xx/429 同文保持既有运输路径）", () => {
    expect(isReasoningEffortRejection(500, VLLM_STRUCTURED_400)).toBe(false);
    expect(isReasoningEffortRejection(429, LLAMA_PROSE_400)).toBe(false);
  });

  it("体门：无关 400 不命中——点名别的参数 / mandatory 体 / 上下文体", () => {
    expect(isReasoningEffortRejection(400, "unknown parameter 'temperature'")).toBe(false);
    expect(isReasoningEffortRejection(400, JSON.stringify({ error: { message: "Reasoning is mandatory for this endpoint and cannot be disabled" } }))).toBe(false);
    expect(isReasoningEffortRejection(400, "This model's maximum context length is 65536 tokens. However, you requested 109645 tokens")).toBe(false);
    expect(isReasoningEffortRejection(400, "")).toBe(false);
    expect(EFFORT_REJECTION_BODY_SIGNATURES.length).toBeGreaterThan(0);
  });
});

describe("① parseAcceptedEfforts — 接受档解析（两种形态，档名词过滤）", () => {
  it("vLLM 结构化 supported 列表 → 消息序去重过滤到本仓档词汇表", () => {
    expect(parseAcceptedEfforts(VLLM_STRUCTURED_400)).toEqual(["low", "medium"]);
    const xhigh = JSON.stringify({
      error: {
        message: "reasoning_effort: 'max' is not a level this model's chat template takes",
        param: "reasoning_effort",
        code: "unsupported_value",
        supported: ["none", "minimal", "low", "high", "xhigh"],
      },
    });
    // minimal/xhigh 不在本仓五档词汇表内——过滤掉，none 保留（钳函数自会避开）
    expect(parseAcceptedEfforts(xhigh)).toEqual(["none", "low", "high"]);
  });

  it("llama-server 散文 supported levels: → 同律", () => {
    expect(parseAcceptedEfforts(LLAMA_PROSE_400)).toEqual(["low", "high"]);
  });

  it("unsupported levels: 绝不读成接受集（hermes 钉律）", () => {
    expect(parseAcceptedEfforts("reasoning_effort 'high' rejected, unsupported levels: medium, low")).toEqual([]);
    expect(parseAcceptedEfforts("unsupported levels: medium; supported levels: low, high")).toEqual(["low", "high"]);
  });

  it("列表里没有档词汇 → 空；大小写归一；解析不出 → 空；整词律 + 引号键律（hermes 钉律）", () => {
    expect(parseAcceptedEfforts('{"error": {"supported": ["chat", "low-latency"]}}')).toEqual([]);
    expect(parseAcceptedEfforts('{"error": {"message": "x", "supported": ["LOW", "high"]}}')).toEqual(["low", "high"]);
    expect(parseAcceptedEfforts(UNPARSEABLE_400)).toEqual([]);
    expect(parseAcceptedEfforts("totally unstructured complaint")).toEqual([]);
    expect(parseAcceptedEfforts("")).toEqual([]);
    // 整词律：low-latency 不析出 low（散文与结构体同律）
    expect(parseAcceptedEfforts("supported levels: low-latency, high")).toEqual(["high"]);
    // 引号键律：散文 "not supported: ['max']" 点名的是被拒档，绝不读成接受集
    expect(parseAcceptedEfforts("values not supported: ['max']")).toEqual([]);
  });
});

describe("① clampEffortToAccepted — 钳最近档（永不升档、绝不钳到 none）", () => {
  it("high + [low,medium] → medium（最近的更弱档）；medium + [low,high] → low", () => {
    expect(clampEffortToAccepted("high", ["low", "medium"])).toBe("medium");
    expect(clampEffortToAccepted("medium", ["low", "high"])).toBe("low");
  });

  it("没有更弱档 → 接受集地板（最近的更强档，绝不锤死）", () => {
    expect(clampEffortToAccepted("low", ["medium", "high"])).toBe("medium");
    expect(clampEffortToAccepted("max", ["low", "high"])).toBe("high");
  });

  it("请求档已在接受集 → 原档（不再钳）；只含 none 的集合 / 请求 none → 钳不出（mandatory 的地盘）", () => {
    expect(clampEffortToAccepted("high", ["low", "high"])).toBe("high");
    expect(clampEffortToAccepted("high", ["none"])).toBeUndefined();
    expect(clampEffortToAccepted("none", ["low", "high"])).toBeUndefined();
    expect(clampEffortToAccepted("high", [])).toBeUndefined();
  });

  it("单调律：更强的请求绝不解析成比更弱请求更弱的档", () => {
    const levels = ["low", "medium", "high", "max"] as const;
    for (const weaker of levels) {
      for (const stronger of levels) {
        if (levels.indexOf(stronger) <= levels.indexOf(weaker)) continue;
        const a = clampEffortToAccepted(weaker, ["low", "medium", "high", "max"]);
        const b = clampEffortToAccepted(stronger, ["low", "medium", "high", "max"]);
        if (a !== undefined && b !== undefined) {
          expect(levels.indexOf(b)).toBeGreaterThanOrEqual(levels.indexOf(a));
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// ② 协商阶梯 — 钳最近档重试一次（两种错误体同律）
// ---------------------------------------------------------------------------

describe("② 钳档重试 — vLLM 结构体列 [low,medium] + 请求 high → 重试带 medium", () => {
  it("钳档重试一次且成功：第二请求带 medium，messages 字节不变，回执 onEffortClamped 一次", async () => {
    const rr = recordedRetries();
    const clamps: unknown[] = [];
    const sf = scriptedFetch([{ status: 400, text: VLLM_STRUCTURED_400 }, { ok: true }]);
    const model = createOpenAICompatibleProvider(VLLM, {
      fetch: sf.fetch,
      retry: { ...INSTANT, onRetry: rr.onRetry },
      onEffortClamped: (r) => void clamps.push(r),
    });
    const msg = await model.generate(INPUT);
    expect(msg.content).toBe("ok");
    expect(sf.calls()).toBe(2);
    expect(rr.reasons()).toEqual(["effort-rejected"]);
    expect(reasoningOf(sf.bodies()[0])).toEqual({ reasoning_effort: "high" });
    expect(reasoningOf(sf.bodies()[1])).toEqual({ reasoning_effort: "medium" });
    expect(messagesOf(sf.bodies()[0])).toBe(messagesOf(sf.bodies()[1]));
    expect(clamps).toEqual([
      { provider: "https://vllm.internal:8000/v1", model: "Qwen4-35B-A3B", from: "high", to: "medium", accepted: ["low", "medium"] },
    ]);
  });

  it("llama-server 散文同律：请求 medium + 接受 [low,high] → 重试带 low", async () => {
    const sf = scriptedFetch([{ status: 400, text: LLAMA_PROSE_400 }, { ok: true }]);
    const model = createOpenAICompatibleProvider({ ...VLLM, reasoningEffort: "medium" }, { fetch: sf.fetch, retry: INSTANT });
    await model.generate(INPUT);
    expect(sf.calls()).toBe(2);
    expect(reasoningOf(sf.bodies()[0])).toEqual({ reasoning_effort: "medium" });
    expect(reasoningOf(sf.bodies()[1])).toEqual({ reasoning_effort: "low" });
    expect(messagesOf(sf.bodies()[0])).toBe(messagesOf(sf.bodies()[1]));
  });

  it("流式车道：钳档重试发生在首个 delta 之前", async () => {
    const sf = scriptedFetch([{ status: 400, text: VLLM_STRUCTURED_400 }, { sse: OK_SSE }]);
    const model = createOpenAICompatibleProvider(VLLM, { fetch: sf.fetch, retry: INSTANT });
    const events: string[] = [];
    for await (const ev of model.stream(INPUT)) {
      if (ev.type === "done") events.push(ev.message.content);
    }
    expect(events).toEqual(["ok"]);
    expect(sf.calls()).toBe(2);
    expect(reasoningOf(sf.bodies()[1])).toEqual({ reasoning_effort: "medium" });
  });

  it("钳档判决会话内生效：后续请求预钳，不再先吃一次 400", async () => {
    const sf = scriptedFetch([{ status: 400, text: VLLM_STRUCTURED_400 }, { ok: true }, { ok: true }]);
    const model = createOpenAICompatibleProvider(VLLM, { fetch: sf.fetch, retry: INSTANT });
    await model.generate(INPUT);
    await model.generate(INPUT);
    expect(sf.calls()).toBe(3);
    expect(reasoningOf(sf.bodies()[2])).toEqual({ reasoning_effort: "medium" });
  });
});

// ---------------------------------------------------------------------------
// ③ 解析不出接受集 → 丢参重试一次
// ---------------------------------------------------------------------------

describe("③ 丢参重试 — 解析不出接受集 / 二次拒", () => {
  it("解析不出 → 丢弃 effort 参数重试一次且成功：第二请求无任何 effort 字段，回执 onEffortDropped", async () => {
    const drops: unknown[] = [];
    const sf = scriptedFetch([{ status: 400, text: UNPARSEABLE_400 }, { ok: true }]);
    const model = createOpenAICompatibleProvider(VLLM, {
      fetch: sf.fetch,
      retry: INSTANT,
      onEffortDropped: (r) => void drops.push(r),
    });
    const msg = await model.generate(INPUT);
    expect(msg.content).toBe("ok");
    expect(sf.calls()).toBe(2);
    expect(reasoningOf(sf.bodies()[0])).toEqual({ reasoning_effort: "high" });
    expect(reasoningOf(sf.bodies()[1])).toEqual({});
    expect(messagesOf(sf.bodies()[0])).toBe(messagesOf(sf.bodies()[1]));
    expect(drops).toEqual([{ provider: "https://vllm.internal:8000/v1", model: "Qwen4-35B-A3B", effort: "high" }]);
  });

  it("二次拒（钳档重试也被拒）→ 升级丢参重试一次且成功", async () => {
    const sf = scriptedFetch([{ status: 400, text: VLLM_STRUCTURED_400 }, { status: 400, text: VLLM_STRUCTURED_400 }, { ok: true }]);
    const model = createOpenAICompatibleProvider(VLLM, { fetch: sf.fetch, retry: INSTANT });
    const msg = await model.generate(INPUT);
    expect(msg.content).toBe("ok");
    expect(sf.calls()).toBe(3);
    expect(reasoningOf(sf.bodies()[0])).toEqual({ reasoning_effort: "high" });
    expect(reasoningOf(sf.bodies()[1])).toEqual({ reasoning_effort: "medium" });
    expect(reasoningOf(sf.bodies()[2])).toEqual({});
    expect(messagesOf(sf.bodies()[0])).toBe(messagesOf(sf.bodies()[2]));
  });

  it("丢参判决会话内生效：后续请求不再携带 effort 字段", async () => {
    const sf = scriptedFetch([{ status: 400, text: UNPARSEABLE_400 }, { ok: true }, { ok: true }]);
    const model = createOpenAICompatibleProvider(VLLM, { fetch: sf.fetch, retry: INSTANT });
    await model.generate(INPUT);
    await model.generate(INPUT);
    expect(sf.calls()).toBe(3);
    expect(reasoningOf(sf.bodies()[2])).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// ④ 两次机会用尽 → 原错上抛（绝不砖死梯子）
// ---------------------------------------------------------------------------

describe("④ 终态 — 两次机会用完，类型化错误带指引上抛", () => {
  it("钳档拒 + 丢参也拒 → 第三个 400 上抛 ReasoningEffortRejectedError（terminal，不再重试）", async () => {
    const clamps: unknown[] = [];
    const drops: unknown[] = [];
    const sf = scriptedFetch([{ status: 400, text: VLLM_STRUCTURED_400 }, { status: 400, text: VLLM_STRUCTURED_400 }, { status: 400, text: VLLM_STRUCTURED_400 }]);
    const model = createOpenAICompatibleProvider(VLLM, {
      fetch: sf.fetch,
      retry: { ...INSTANT, maxRetries: 4 },
      onEffortClamped: (r) => void clamps.push(r),
      onEffortDropped: (r) => void drops.push(r),
    });
    const err = await model.generate(INPUT).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ReasoningEffortRejectedError);
    const typed = err as ReasoningEffortRejectedError;
    expect(typed.name).toBe("ReasoningEffortRejectedError");
    expect(typed.repairable).toBe(false);
    expect(typed.accepted).toEqual(["low", "medium"]);
    expect(typed.effortSent).toBe("high");
    expect(typed.provider).toBe("https://vllm.internal:8000/v1");
    expect(isRetryableProviderError(typed)).toBe(false);
    expect(isModelFallbackEligible(typed)).toBe(false);
    expect(sf.calls()).toBe(3);
    expect(typed.message).toMatch(/provider request failed: 400/);
    expect(typed.message).toMatch(/\/effort/);
    // 未验证的协商绝不发回执
    expect(clamps).toEqual([]);
    expect(drops).toEqual([]);
  });

  it("repairable 味可上梯但绝不模型 fallback（路由语义，不是模型健康）", async () => {
    const sf = scriptedFetch([{ status: 400, text: VLLM_STRUCTURED_400 }]);
    const model = createOpenAICompatibleProvider(VLLM, { fetch: sf.fetch, retry: { ...INSTANT, maxRetries: 0 } });
    const err = await model.generate(INPUT).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ReasoningEffortRejectedError);
    expect((err as ReasoningEffortRejectedError).repairable).toBe(true);
    expect(isRetryableProviderError(err)).toBe(true);
    expect(isModelFallbackEligible(err)).toBe(false);
    expect(sf.calls()).toBe(1);
  });

  it("共享梯预算：maxRetries=0 无预算 → 协商重试不跑，一次 fetch 后 repairable 错浮出（mandatory ⑥ 同律）", async () => {
    const sf = scriptedFetch([{ status: 400, text: VLLM_STRUCTURED_400 }]);
    const model = createOpenAICompatibleProvider(VLLM, { fetch: sf.fetch, retry: { ...INSTANT, maxRetries: 0 } });
    const err = await model.generate(INPUT).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ReasoningEffortRejectedError);
    expect(sf.calls()).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// ⑤ 与 ω99-42 mandatory repair 共存 — 互不吞并、各自一次
// ---------------------------------------------------------------------------

describe("⑤ mandatory repair 共存 — effort 拒先、mandatory 拒后，各自修复", () => {
  const MANDATORY_400 = JSON.stringify({
    error: { message: "Reasoning is mandatory for this endpoint and cannot be disabled", code: 400 },
  });

  it("丢参重试撞 mandatory 400 → mandatory repair 接管（reasoning 打开），三段各自一次", async () => {
    let armed = 0;
    const sf = scriptedFetch([{ status: 400, text: UNPARSEABLE_400 }, { status: 400, text: MANDATORY_400 }, { ok: true }]);
    const model = createOpenAICompatibleProvider(VLLM, {
      fetch: sf.fetch,
      retry: INSTANT,
      onMandatoryRepairApplied: () => { armed += 1; },
    });
    const msg = await model.generate(INPUT);
    expect(msg.content).toBe("ok");
    expect(sf.calls()).toBe(3);
    // 第①段：effort high 被拒（解析不出接受集）
    expect(reasoningOf(sf.bodies()[0])).toEqual({ reasoning_effort: "high" });
    // 第②段：丢参重试——无任何 effort 字段
    expect(reasoningOf(sf.bodies()[1])).toEqual({});
    // 第③段：mandatory repair——deepseek 格式的显式 enable（ω99-42 的 medium）
    expect(reasoningOf(sf.bodies()[2])).toEqual({ reasoning_effort: "medium" });
    expect(messagesOf(sf.bodies()[0])).toBe(messagesOf(sf.bodies()[2]));
    expect(armed).toBe(1);
  });

  it("先钳档成功、后续独立调用再撞 mandatory → 两张修复脸互不吞并（ω99-42 ③ 钉律不松动）", async () => {
    let armed = 0;
    let drops = 0;
    const sf = scriptedFetch([
      // 调用 1：effort 拒（vLLM 列表）→ 钳 medium → 成功
      { status: 400, text: VLLM_STRUCTURED_400 },
      { ok: true },
      // 调用 2（用户显式 per-input none）：mandatory 拒 → ω99-42 的终态味
      //（显式 none 是钉，绝不静默改写）——原错浮出，不重试
      { status: 400, text: MANDATORY_400 },
      // 调用 3（effort 恢复 high）：钳档判决仍在会话内生效，直接 medium 过
      { ok: true },
    ]);
    const model = createOpenAICompatibleProvider(VLLM, {
      fetch: sf.fetch,
      retry: { ...INSTANT, maxRetries: 4 },
      onMandatoryRepairApplied: () => { armed += 1; },
      onEffortDropped: () => { drops += 1; },
    });
    await model.generate(INPUT);
    // 调用 2：mandatory 分类原样生效——effort 协商不吞 mandatory 的钉律
    const err = await model.generate({ ...INPUT, reasoningEffort: "none" }).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ReasoningMandatoryError);
    expect((err as ReasoningMandatoryError).repairable).toBe(false);
    // 调用 3：mandatory 终态没有扰动钳档判决
    const msg = await model.generate(INPUT);
    expect(msg.content).toBe("ok");
    expect(sf.calls()).toBe(4);
    expect(reasoningOf(sf.bodies()[3])).toEqual({ reasoning_effort: "medium" });
    expect(armed).toBe(0);
    // 调用 1 走的是钳档，不是丢参——丢参回执一次都不发
    expect(drops).toBe(0);
  });

  it("钳档协商不吞 mandatory 分类：mandatory 体永不分类成 effort 拒", () => {
    expect(isReasoningEffortRejection(400, MANDATORY_400)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// ⑥ 负控 — 既有家族字节零变化
// ---------------------------------------------------------------------------

describe("⑥ 负控 — 非 effort 拒形状保持既有行为", () => {
  it("点名别的参数的 400 仍是 ProviderHttpError（单 fetch，不重试，不类型化）", async () => {
    const sf = scriptedFetch([{ status: 400, text: "invalid_request_error: unknown parameter 'temperature'" }]);
    const model = createOpenAICompatibleProvider(VLLM, { fetch: sf.fetch, retry: { ...INSTANT, maxRetries: 4 } });
    const err = await model.generate(INPUT).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect(err).not.toBeInstanceOf(ReasoningEffortRejectedError);
    expect(isRetryableProviderError(err)).toBe(false);
    expect(sf.calls()).toBe(1);
  });

  it("上下文溢出 400 仍先分类 ContextLengthError（分类次序不变）", async () => {
    const sf = scriptedFetch([{ status: 400, text: "This model's maximum context length is 65536 tokens. However, you requested 109645 tokens" }]);
    const model = createOpenAICompatibleProvider(VLLM, { fetch: sf.fetch, retry: INSTANT });
    const err = await model.generate(INPUT).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ContextLengthError);
    expect(sf.calls()).toBe(1);
  });

  it("健康路径字节零变化：无协商时 effort 字段照常、max_tokens 缺席", async () => {
    const sf = scriptedFetch([{ ok: true }]);
    const model = createOpenAICompatibleProvider(VLLM, { fetch: sf.fetch });
    await model.generate(INPUT);
    const body = JSON.parse(sf.bodies()[0]) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["model", "messages", "tools", "tool_choice", "reasoning_effort"]);
    expect(body["reasoning_effort"]).toBe("high");
  });

  it("mandatory 400 仍分类 ReasoningMandatoryError（ω99-42 面不动——显式 none 终态，单 fetch）", async () => {
    const sf = scriptedFetch([{ status: 400, text: JSON.stringify({ error: { message: "Reasoning is mandatory for this endpoint and cannot be disabled" } }) }]);
    const model = createOpenAICompatibleProvider({ ...VLLM, reasoningEffort: "none" }, { fetch: sf.fetch, retry: { ...INSTANT, maxRetries: 4 } });
    const err = await model.generate(INPUT).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ReasoningMandatoryError);
    expect(sf.calls()).toBe(1);
  });
});
