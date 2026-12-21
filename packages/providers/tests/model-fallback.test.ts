// packages/providers/tests/model-fallback.test.ts — r1a Task 3（M62 §7 链抽取）。
// 装饰器单测（scripted legs，无 HTTP）+ 三工厂接线 pin（scripted fetch）。
// 语义逐字段照 openai 工厂抽出前的行为：sticky streak=2、eligible 判据、
// usage receipt 标注（fallbackModel/fallbackFrom）、流式 produced 守卫。
import { describe, it, expect } from "vitest";
import type { AssistantMessage, ModelClient, ModelInput, ModelStreamEvent, ModelUsage } from "@wudao-org/core";
import { withModelFallback } from "../src/model-fallback.js";
import { ContextLengthError, ProviderHttpError, createOpenAICompatibleProvider } from "../src/openai-compatible.js";
import { createAnthropicProvider } from "../src/anthropic.js";
import { createResponsesProvider } from "../src/responses.js";
import { createProvider } from "../src/dispatcher.js";
import { isCrossProviderFallbackEligible } from "../src/model-failure.js";
import type { ProviderConfig } from "../src/config.js";

const INPUT = (onUsage?: (u: ModelUsage) => void): ModelInput => ({
  systemPrompt: "s",
  messages: [{ role: "user", content: "go" }],
  tools: [],
  ...(onUsage !== undefined ? { onUsage } : {}),
});

/** A failing leg answer every scripted test can reuse. */
const HTTP_500 = (): ProviderHttpError => new ProviderHttpError("request", 500, "boom");

describe("withModelFallback decorator (scripted legs)", () => {
  it("generate: eligible primary failure falls back to the next model; usage receipt annotated; primary identity kept", async () => {
    const calls: string[] = [];
    const rows: ModelUsage[] = [];
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(input: ModelInput): Promise<AssistantMessage> {
        calls.push(cfg.model);
        if (cfg.model === "primary") throw HTTP_500();
        input.onUsage?.({ promptTokens: 3, cacheHitTokens: 0, cacheMissTokens: 3, completionTokens: 2 });
        return { role: "assistant", content: `from ${cfg.model}` };
      },
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        throw new Error("unused in this test");
      },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1"] } as ProviderConfig);
    expect(client.modelId).toBe("primary");
    const out = await client.generate(INPUT((u) => rows.push(u)));
    expect(out.content).toBe("from fb1");
    expect(calls).toEqual(["primary", "fb1"]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: "fb1", fallbackModel: "fb1", fallbackFrom: "primary", promptTokens: 3, completionTokens: 2 });
  });

  it("generate: sticky — one blip retries the primary next call; two consecutive failures pin to the first fallback", async () => {
    const calls: string[] = [];
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> {
        calls.push(cfg.model);
        if (cfg.model === "primary") throw new ProviderHttpError("request", 503, "overloaded");
        return { role: "assistant", content: "ok" };
      },
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        throw new Error("unused in this test");
      },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1", "fb2"] } as ProviderConfig);
    await client.generate(INPUT()); // primary fail → fb1 ok (streak 1)
    await client.generate(INPUT()); // still starts at primary (one blip) → fail → fb1 ok (streak 2)
    const before = calls.length;
    await client.generate(INPUT()); // streak ≥ 2 → skips straight to fb1
    expect(calls).toEqual(["primary", "fb1", "primary", "fb1", "fb1"]);
    expect(calls.slice(before)).toEqual(["fb1"]);
  });

  it("generate: a primary success resets the streak", async () => {
    const calls: string[] = [];
    let primaryFails = true;
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> {
        calls.push(cfg.model);
        if (cfg.model === "primary" && primaryFails) throw HTTP_500();
        return { role: "assistant", content: "ok" };
      },
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        throw new Error("unused in this test");
      },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1"] } as ProviderConfig);
    await client.generate(INPUT()); // streak 1
    primaryFails = false;
    await client.generate(INPUT()); // primary succeeds → streak 0
    primaryFails = true;
    await client.generate(INPUT()); // starts at primary again → streak 1
    const before = calls.length;
    await client.generate(INPUT()); // streak 1 < 2 → starts at primary again
    expect(calls.slice(before)).toEqual(["primary", "fb1"]);
  });

  it("generate: key-class (401) failures never fall back — the original error is rethrown", async () => {
    const calls: string[] = [];
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> {
        calls.push(cfg.model);
        if (cfg.model === "primary") throw new ProviderHttpError("request", 401, "unauthorized");
        return { role: "assistant", content: "ok" };
      },
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        throw new Error("unused in this test");
      },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1"] } as ProviderConfig);
    const err = await client.generate(INPUT()).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect((err as ProviderHttpError).status).toBe(401);
    expect(calls).toEqual(["primary"]);
  });

  // 2026-12-21 用户裁定（孤儿 tool 事故）：400 invalid_request 是请求级确定性
  // 缺陷——同一份请求字节在任何兄弟模型/厂商上都回同一个 400。不走链（同
  // key-class 同款：主腿错误原样上抛，零额外请求零噪音）。
  it("generate: 400 invalid_request（请求级确定性缺陷）never falls back — 主腿错误原样上抛", async () => {
    const calls: string[] = [];
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> {
        calls.push(cfg.model);
        if (cfg.model === "primary") throw new ProviderHttpError("request", 400, JSON.stringify({ error: { message: "Messages with role 'tool' must be a response to a preceding message with 'tool_calls'" } }));
        return { role: "assistant", content: "ok" };
      },
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        throw new Error("unused in this test");
      },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1"] } as ProviderConfig);
    const err = await client.generate(INPUT()).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect((err as ProviderHttpError).status).toBe(400);
    expect(calls).toEqual(["primary"]); // 链零触发——用户看到的就是主腿真因
  });

  it("generate: aborts and context-overflow failures are rethrown untouched", async () => {
    const abort = new Error("The operation was aborted");
    abort.name = "AbortError";
    for (const fail of [abort, new ContextLengthError(413, "prompt too long")]) {
      const calls: string[] = [];
      const client = withModelFallback((cfg) => ({
        modelId: cfg.model,
        async generate(): Promise<AssistantMessage> {
          calls.push(cfg.model);
          if (cfg.model === "primary") throw fail;
          return { role: "assistant", content: "ok" };
        },
        async *stream(): AsyncGenerator<ModelStreamEvent> {
          throw new Error("unused in this test");
        },
      }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1"] } as ProviderConfig);
      const err = await client.generate(INPUT()).then(() => undefined, (e: unknown) => e);
      expect(err).toBe(fail);
      expect(calls).toEqual(["primary"]);
    }
  });

  it("generate: every leg failing eligible throws the LAST leg's error", async () => {
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> {
        throw new ProviderHttpError("request", 500, `leg-${cfg.model}`);
      },
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        throw new Error("unused in this test");
      },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1", "fb2"] } as ProviderConfig);
    const err = await client.generate(INPUT()).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect((err as ProviderHttpError).body).toBe("leg-fb2");
  });

  it("generate: fallback entries equal to the primary model are filtered out", async () => {
    const calls: string[] = [];
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> {
        calls.push(cfg.model);
        if (cfg.model === "m") throw HTTP_500();
        return { role: "assistant", content: "ok" };
      },
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        throw new Error("unused in this test");
      },
    }), { apiKey: "k", baseURL: "http://x", model: "m", fallbackModels: ["m", "fb"] } as ProviderConfig);
    await client.generate(INPUT());
    expect(calls).toEqual(["m", "fb"]);
  });

  it("stream: eligible failure before the first delta falls back; usage receipt annotated", async () => {
    const calls: string[] = [];
    const rows: ModelUsage[] = [];
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> {
        throw new Error("unused in this test");
      },
      async *stream(input: ModelInput): AsyncGenerator<ModelStreamEvent> {
        calls.push(cfg.model);
        if (cfg.model === "primary") throw new ProviderHttpError("stream", 500, "boom");
        yield { type: "reasoning_delta", text: "think" };
        yield { type: "text_delta", text: "hi" };
        input.onUsage?.({ promptTokens: 1, cacheHitTokens: 0, cacheMissTokens: 1, completionTokens: 1 });
        yield { type: "done", message: { role: "assistant", content: "hi" } };
      },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1"] } as ProviderConfig);
    const events: string[] = [];
    for await (const ev of client.stream(INPUT((u) => rows.push(u)))) events.push(ev.type);
    expect(events).toEqual(["reasoning_delta", "text_delta", "done"]);
    expect(calls).toEqual(["primary", "fb1"]);
    expect(rows[0]).toMatchObject({ model: "fb1", fallbackModel: "fb1", fallbackFrom: "primary" });
  });

  it("stream: a failure AFTER the first delta is rethrown — no fallback (a replay would duplicate output)", async () => {
    const calls: string[] = [];
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> {
        throw new Error("unused in this test");
      },
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        calls.push(cfg.model);
        if (cfg.model === "primary") {
          yield { type: "text_delta", text: "partial" };
          throw new ProviderHttpError("stream", 500, "mid-stream break");
        }
        yield { type: "done", message: { role: "assistant", content: "ok" } };
      },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1"] } as ProviderConfig);
    const seen: string[] = [];
    const err = await (async () => {
      for await (const ev of client.stream(INPUT())) seen.push(ev.type);
    })().then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect((err as ProviderHttpError).body).toBe("mid-stream break");
    expect(seen).toEqual(["text_delta"]);
    expect(calls).toEqual(["primary"]);
  });

  it("stream: sticky after two consecutive primary failures", async () => {
    const calls: string[] = [];
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> {
        throw new Error("unused in this test");
      },
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        calls.push(cfg.model);
        if (cfg.model === "primary") throw new ProviderHttpError("stream", 500, "boom");
        yield { type: "done", message: { role: "assistant", content: "ok" } };
      },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1"] } as ProviderConfig);
    const drain = async (): Promise<void> => {
      for await (const _ev of client.stream(INPUT())) { /* drain */ }
    };
    await drain();
    await drain();
    const before = calls.length;
    await drain();
    expect(calls.slice(before)).toEqual(["fb1"]);
  });
});

// ---------------------------------------------------------------------------
// Factory wiring pins — the decorator is the ONE chain implementation all three
// protocol adapters route through (openai: extraction equivalence; anthropic/
// responses: the new capability's existence proof).
// ---------------------------------------------------------------------------

const NO_SLEEP = { sleep: async (): Promise<void> => {}, maxRetries: 0 };

function sseBody(lines: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const l of lines) controller.enqueue(enc.encode(`data: ${l}\n\n`));
      controller.close();
    },
  });
}

describe("factory wiring — openai-compatible (extraction equivalence)", () => {
  it("the chain switches models end-to-end, annotates the receipt, and pins sticky + key-class semantics", async () => {
    const requested: string[] = [];
    const rows: ModelUsage[] = [];
    const fetchByModel = (statusFor: (m: string) => number): typeof fetch =>
      (async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { model: string };
        requested.push(body.model);
        if (statusFor(body.model) !== 200) return { ok: false, status: statusFor(body.model), text: async () => "boom" };
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { role: "assistant", content: `from ${body.model}` } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
        };
      }) as typeof fetch;
    const config = { apiKey: "k", baseURL: "http://fb.test", model: "primary", fallbackModels: ["fb1", "fb2"] };
    const provider = createOpenAICompatibleProvider(config, {
      fetch: fetchByModel((m) => (m === "primary" || m === "fb1" ? 500 : 200)),
      retry: NO_SLEEP,
    });
    const out = await provider.generate({
      systemPrompt: "s", tools: [], messages: [{ role: "user", content: "go" }],
      onUsage: (u) => rows.push(u),
    });
    expect(out.content).toBe("from fb2");
    expect(requested).toEqual(["primary", "fb1", "fb2"]);
    expect(rows[0]).toMatchObject({ model: "fb2", fallbackModel: "fb2", fallbackFrom: "primary" });
    // Sticky: two consecutive primary failures → the next call starts at fb1.
    await provider.generate({ systemPrompt: "s", tools: [], messages: [{ role: "user", content: "again" }] });
    const before = requested.length;
    await provider.generate({ systemPrompt: "s", tools: [], messages: [{ role: "user", content: "third" }] });
    expect(requested.slice(before)).toEqual(["fb1", "fb2"]);
    // Key-class (401) NEVER falls back.
    const keyRequested: string[] = [];
    const keyProvider = createOpenAICompatibleProvider(config, {
      fetch: (async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { model: string };
        keyRequested.push(body.model);
        return { ok: false, status: 401, text: async () => "unauthorized" };
      }) as typeof fetch,
      retry: NO_SLEEP,
    });
    const keyErr = await keyProvider.generate({ systemPrompt: "s", tools: [], messages: [{ role: "user", content: "go" }] })
      .then(() => undefined, (e: unknown) => e);
    expect(keyErr).toBeInstanceOf(ProviderHttpError);
    expect((keyErr as ProviderHttpError).status).toBe(401);
    expect(keyRequested).toEqual(["primary"]);
  });

  it("stream falls back on an eligible pre-delta failure", async () => {
    const requested: string[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      requested.push(body.model);
      if (body.model === "primary") return { ok: false, status: 500, text: async () => "boom" };
      return {
        ok: true,
        status: 200,
        body: sseBody([
          '{"choices":[{"delta":{"content":"sa"}}]}',
          '{"choices":[{"delta":{"content":"ved"}}]}',
          '[DONE]',
        ]),
      };
    }) as typeof fetch;
    const provider = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "http://fb.test", model: "primary", fallbackModels: ["fb1"] },
      { fetch: fakeFetch, retry: NO_SLEEP },
    );
    const text: string[] = [];
    let done: AssistantMessage | undefined;
    for await (const ev of provider.stream!({ systemPrompt: "s", tools: [], messages: [{ role: "user", content: "go" }] })) {
      if (ev.type === "text_delta") text.push(ev.text);
      else if (ev.type === "done") done = ev.message;
    }
    expect(requested).toEqual(["primary", "fb1"]);
    expect(text.join("")).toBe("saved");
    expect(done?.content).toBe("saved");
  });
});

describe("factory wiring — anthropic (new capability pin)", () => {
  const anthropicOk = (model: string) => ({
    ok: true,
    status: 200,
    json: async () => ({
      content: [{ type: "text", text: `from ${model}` }],
      stop_reason: "end_turn",
      usage: { input_tokens: 3, output_tokens: 2 },
    }),
  });

  it("fallbackModels now drive the chain: 5xx on the primary → answered by the fallback, receipt annotated", async () => {
    const models: string[] = [];
    const rows: ModelUsage[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      models.push(body.model);
      if (body.model === "claude-primary") return { ok: false, status: 500, text: async () => "overloaded" };
      return anthropicOk(body.model);
    }) as typeof fetch;
    const model = createAnthropicProvider(
      { apiKey: "k", baseURL: "https://anth.test", model: "claude-primary", fallbackModels: ["claude-fb"] },
      { fetch: fakeFetch, retry: NO_SLEEP },
    );
    const msg = await model.generate({ systemPrompt: "s", messages: [{ role: "user", content: "go" }], tools: [], onUsage: (u) => rows.push(u) });
    expect(msg.content).toBe("from claude-fb");
    expect(models).toEqual(["claude-primary", "claude-fb"]);
    expect(rows[0]).toMatchObject({ model: "claude-fb", fallbackModel: "claude-fb", fallbackFrom: "claude-primary", promptTokens: 3, completionTokens: 2 });
  });

  it("key-class 401 on the anthropic path never falls back", async () => {
    const models: string[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      models.push(body.model);
      return { ok: false, status: 401, text: async () => "unauthorized" };
    }) as typeof fetch;
    const model = createAnthropicProvider(
      { apiKey: "k", baseURL: "https://anth.test", model: "claude-primary", fallbackModels: ["claude-fb"] },
      { fetch: fakeFetch, retry: NO_SLEEP },
    );
    const err = await model.generate({ systemPrompt: "s", messages: [{ role: "user", content: "go" }], tools: [] })
      .then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect((err as ProviderHttpError).status).toBe(401);
    expect(models).toEqual(["claude-primary"]);
  });

  it("stream: pre-delta 500 on the primary → the fallback streams to done, receipt annotated", async () => {
    const models: string[] = [];
    const rows: ModelUsage[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      models.push(body.model);
      if (body.model === "claude-primary") return { ok: false, status: 500, text: async () => "overloaded" };
      return {
        ok: true,
        status: 200,
        body: sseBody([
          '{"type":"message_start","message":{"usage":{"input_tokens":3,"output_tokens":0}}}',
          '{"type":"content_block_start","index":1,"content_block":{"type":"text"}}',
          '{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"sa"}}',
          '{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"ved"}}',
          '{"type":"content_block_stop","index":1}',
          '{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}',
          '{"type":"message_stop"}',
        ]),
      };
    }) as typeof fetch;
    const model = createAnthropicProvider(
      { apiKey: "k", baseURL: "https://anth.test", model: "claude-primary", fallbackModels: ["claude-fb"] },
      { fetch: fakeFetch, retry: NO_SLEEP },
    );
    const text: string[] = [];
    let done: AssistantMessage | undefined;
    for await (const ev of model.stream!({ systemPrompt: "s", messages: [{ role: "user", content: "go" }], tools: [], onUsage: (u) => rows.push(u) })) {
      if (ev.type === "text_delta") text.push(ev.text);
      else if (ev.type === "done") done = ev.message;
    }
    expect(models).toEqual(["claude-primary", "claude-fb"]);
    expect(text.join("")).toBe("saved");
    expect(done?.content).toBe("saved");
    expect(rows[0]).toMatchObject({ model: "claude-fb", fallbackModel: "claude-fb", fallbackFrom: "claude-primary", promptTokens: 3, completionTokens: 2 });
  });
});

describe("factory wiring — responses (new capability pin)", () => {
  it("fallbackModels now drive the chain (generate): 503 on the primary → answered by the fallback, receipt annotated", async () => {
    const models: string[] = [];
    const rows: ModelUsage[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      models.push(body.model);
      if (body.model === "gpt-primary") return { ok: false, status: 503, text: async () => "unavailable" };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          output: [{ type: "message", content: [{ type: "output_text", text: `from ${body.model}` }] }],
          usage: { input_tokens: 4, output_tokens: 2 },
        }),
      };
    }) as typeof fetch;
    const model = createResponsesProvider(
      { apiKey: "k", baseURL: "https://resp.test/v1", model: "gpt-primary", fallbackModels: ["gpt-fb"] },
      { fetch: fakeFetch, retry: NO_SLEEP },
    );
    const msg = await model.generate({ systemPrompt: "s", messages: [{ role: "user", content: "go" }], tools: [], onUsage: (u) => rows.push(u) });
    expect(msg.content).toBe("from gpt-fb");
    expect(models).toEqual(["gpt-primary", "gpt-fb"]);
    expect(rows[0]).toMatchObject({ model: "gpt-fb", fallbackModel: "gpt-fb", fallbackFrom: "gpt-primary", promptTokens: 4 });
  });

  it("fallbackModels now drive the chain (stream): pre-delta 500 on the primary → the fallback streams to done", async () => {
    const models: string[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      models.push(body.model);
      if (body.model === "gpt-primary") return { ok: false, status: 500, text: async () => "boom" };
      return {
        ok: true,
        status: 200,
        body: sseBody([
          '{"type":"response.output_text.delta","delta":"hi"}',
          '{"type":"response.completed","response":{"usage":{"input_tokens":2,"output_tokens":1},"output":[]}}',
        ]),
      };
    }) as typeof fetch;
    const model = createResponsesProvider(
      { apiKey: "k", baseURL: "https://resp.test/v1", model: "gpt-primary", fallbackModels: ["gpt-fb"] },
      { fetch: fakeFetch, retry: NO_SLEEP },
    );
    const text: string[] = [];
    let done: AssistantMessage | undefined;
    for await (const ev of model.stream!({ systemPrompt: "s", messages: [{ role: "user", content: "go" }], tools: [] })) {
      if (ev.type === "text_delta") text.push(ev.text);
      else if (ev.type === "done") done = ev.message;
    }
    expect(models).toEqual(["gpt-primary", "gpt-fb"]);
    expect(text.join("")).toBe("hi");
    expect(done?.content).toBe("");
  });

  it("key-class 401 on the responses path never falls back", async () => {
    const models: string[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      models.push(body.model);
      return { ok: false, status: 401, text: async () => "unauthorized" };
    }) as typeof fetch;
    const model = createResponsesProvider(
      { apiKey: "k", baseURL: "https://resp.test/v1", model: "gpt-primary", fallbackModels: ["gpt-fb"] },
      { fetch: fakeFetch, retry: NO_SLEEP },
    );
    const err = await model.generate({ systemPrompt: "s", messages: [{ role: "user", content: "go" }], tools: [] })
      .then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect((err as ProviderHttpError).status).toBe(401);
    expect(models).toEqual(["gpt-primary"]);
  });
});

// ═══ L81（2026-11-25）—— 焊死期限 + 全链轨迹 + 跨供应商链 ═══
// 真机定谳：settings 的 fallbackModel 是别家模型名（k3-256k/MiniMax-M3/
// deepseek-v4-flash），同供应商链带 glm key 发去智谱网关 → 每条 [1211] 模型
// 不存在；且 sticky streak 焊死后主腿永不再试——一次瞬时故障即进程级永久失声。
describe("L81 — 焊死有期限（恢复探针）", () => {
  const scripted = (fail: Set<string>, calls: string[], nowRef: { t: number }) =>
    withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> {
        calls.push(cfg.model);
        if (fail.has(cfg.model)) throw HTTP_500();
        return { role: "assistant", content: "ok" };
      },
      async *stream(): AsyncGenerator<ModelStreamEvent> {
        throw new Error("unused");
      },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1"] } as ProviderConfig, {
      now: () => nowRef.t,
      pinRecoveryMs: 60_000,
    });

  it("焊死期内跳主腿；期满后的下一次调用重新先试主腿；主腿恢复即回正", async () => {
    const calls: string[] = [];
    const nowRef = { t: 0 };
    const fail = new Set(["primary"]);
    const client = scripted(fail, calls, nowRef);
    await client.generate(INPUT()); // primary fail → fb1 ok (streak 1)
    nowRef.t += 10_000;
    await client.generate(INPUT()); // primary fail → fb1 ok (streak 2, pinned)
    nowRef.t += 10_000;
    await client.generate(INPUT()); // 焊死期内：直跳 fb1（不试 primary）
    expect(calls).toEqual(["primary", "fb1", "primary", "fb1", "fb1"]);
    // 期满 → 恢复探针：先试主腿（这次它好了）→ 回正。
    nowRef.t += 60_000;
    fail.delete("primary");
    const before = calls.length;
    const out = await client.generate(INPUT());
    expect(out.content).toBe("ok");
    expect(calls.slice(before)).toEqual(["primary"]);
    // 回正后立即再调：仍走主腿（streak 已清零）。
    const b2 = calls.length;
    await client.generate(INPUT());
    expect(calls.slice(b2)).toEqual(["primary"]);
  });

  it("恢复探针失败 → 续焊（重新计时），下一次调用不再反复试探", async () => {
    const calls: string[] = [];
    const nowRef = { t: 0 };
    const client = scripted(new Set(["primary"]), calls, nowRef);
    for (let i = 0; i < 2; i += 1) { await client.generate(INPUT()); nowRef.t += 1000; }
    nowRef.t += 120_000; // 期满
    const b = calls.length;
    await client.generate(INPUT()); // 探针：primary fail（续焊）→ fb1 ok
    expect(calls.slice(b)).toEqual(["primary", "fb1"]);
    nowRef.t += 1000;
    const b2 = calls.length;
    await client.generate(INPUT()); // 仍在新的焊死期内 → 直跳 fb1
    expect(calls.slice(b2)).toEqual(["fb1"]);
  });

  it("单腿链（无 fallback）：行为零变——错误原样、不附轨迹", async () => {
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> { throw new ProviderHttpError("request", 503, "solo"); },
      async *stream(): AsyncGenerator<ModelStreamEvent> { throw new Error("unused"); },
    }), { apiKey: "k", baseURL: "http://x", model: "solo" } as ProviderConfig);
    const err = await client.generate(INPUT()).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect((err as { fallbackTrail?: unknown }).fallbackTrail).toBeUndefined();
  });
});

describe("L81 — 全链失败附轨迹（主腿死因不再被盖）", () => {
  it("多条腿失败：抛最后一条腿的错误对象，附 fallbackTrail（每条腿的标签与错误）", async () => {
    const client = withModelFallback((cfg) => ({
      modelId: cfg.model,
      async generate(): Promise<AssistantMessage> { throw new ProviderHttpError("request", 500, `leg-${cfg.model}`); },
      async *stream(): AsyncGenerator<ModelStreamEvent> { throw new Error("unused"); },
    }), { apiKey: "k", baseURL: "http://x", model: "primary", fallbackModels: ["fb1"] } as ProviderConfig);
    const err = await client.generate(INPUT()).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderHttpError);
    const trail = (err as { fallbackTrail?: { leg: string; error: string }[] }).fallbackTrail;
    expect(trail?.map((t) => t.leg)).toEqual(["primary", "fb1"]);
    expect(trail?.[0]!.error).toContain("leg-primary");
  });
});

describe("L81 — 跨供应商链（dispatcher 组装）", () => {
  it("主供应商 500 → 换到别家腿（自家的 key/网关）作答；usage 标注别家模型名", async () => {
    const seen: { url: string; auth: string; model: string }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { model: string };
      const auth = String((init.headers as Record<string, string>).authorization ?? (init.headers as Record<string, string>)["x-api-key"] ?? "");
      seen.push({ url, auth, model: body.model });
      if (url.includes("primary.example")) {
        return new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({
        id: "m", model: body.model, content: [{ type: "text", text: "from-backup" }],
        stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const primary: ProviderConfig = {
      apiKey: "k-primary", baseURL: "https://primary.example", model: "p-model", wire: "anthropic",
    } as ProviderConfig;
    const backup: ProviderConfig = {
      apiKey: "k-backup", baseURL: "https://backup.example", model: "b-model", wire: "anthropic",
    } as ProviderConfig;
    const client = createProvider({ ...primary, fallbackProviders: [backup] }, { fetch: fakeFetch, retry: { maxRetries: 0, sleep: async () => {} } as never });
    const usages: ModelUsage[] = [];
    const out = await client.generate(INPUT((u) => usages.push(u)));
    expect(out.content).toBe("from-backup");
    // 腿序：主腿打主端点，失败后别家腿打别家端点、带别家的 key。
    expect(seen[0]!.url).toContain("primary.example");
    const last = seen[seen.length - 1]!;
    expect(last.url).toContain("backup.example");
    expect(last.auth).toContain("k-backup");
    expect(last.model).toBe("b-model");
    expect(usages[usages.length - 1]!.fallbackModel).toBe("b-model");
  });
});

describe("L81 — 跨供应商链的边角", () => {
  it("与主腿同 (provider, model) 的跨供应商条目剔除（切换后不重复打同一家）", async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const same = { provider: "glm-code", apiKey: "k", baseURL: "https://primary.example", model: "p-model", wire: "anthropic" } as ProviderConfig;
    const client = createProvider({ ...same, fallbackProviders: [same] }, { fetch: fakeFetch, retry: { maxRetries: 0, sleep: async () => {} } as never });
    await client.generate(INPUT()).then(() => undefined, () => undefined);
    expect(calls).toHaveLength(1); // 只打主腿，没有第二条腿
  });
  it("isCrossProviderFallbackEligible：key 类/配额类换厂商能过；上下文溢出/中断/语法错不换", () => {
    expect(isCrossProviderFallbackEligible(new ProviderHttpError("request", 401, "bad key"))).toBe(true);
    expect(isCrossProviderFallbackEligible(new ProviderHttpError("request", 429, "capped"))).toBe(true);
    expect(isCrossProviderFallbackEligible(new ContextLengthError("too big"))).toBe(false);
    const abort = new Error("aborted"); abort.name = "AbortError";
    expect(isCrossProviderFallbackEligible(abort)).toBe(false);
    expect(isCrossProviderFallbackEligible(new SyntaxError("{"))).toBe(false);
    expect(isCrossProviderFallbackEligible(new Error("ECONNRESET"))).toBe(true);
  });
});
