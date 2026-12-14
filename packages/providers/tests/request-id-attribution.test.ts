// 调研 139 C9 (kimi 9eda9fb) — 每步 provider/model/requestId 归因：
// providers 从响应头捕 request id（候选序 x-request-id → request-id，大小写
// 不敏感；Anthropic 走自己的 request-id 拼写），盖进 usage 行随既有收据面
// 落盘。omit-never-null 纪律：无头=字段缺席，绝不捏造、绝不 null。
// 流式取「首个 2xx 响应头」——usage 行虽然随末块到达，id 在响应头里，连接
// 建立时已在手。
import { describe, it, expect } from "vitest";
import { createOpenAICompatibleProvider } from "../src/index.js";
import { createAnthropicProvider } from "../src/anthropic.js";
import { createResponsesProvider } from "../src/responses.js";
import { requestIdFromHeaders } from "../src/request-id.js";
import type { ModelUsage } from "@wudao-org/core";

const INPUT = { systemPrompt: "s", messages: [{ role: "user" as const, content: "hi" }], tools: [] };

function sseBody(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

/** 非流式 2xx 响应（可带头）。 */
const jsonRes = (body: unknown, headers?: Headers): Response =>
  ({ ok: true, status: 200, headers, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;

/** 流式 2xx 响应（可带头）。 */
const sseRes = (chunks: string[], headers?: Headers): Response =>
  ({ ok: true, status: 200, headers, body: sseBody(chunks) }) as unknown as Response;

const collector = (): { rows: ModelUsage[]; onUsage: (u: ModelUsage) => void } => {
  const rows: ModelUsage[] = [];
  return { rows, onUsage: (u) => rows.push(u) };
};

describe("requestId helper (request-id.ts)", () => {
  it("prefers x-request-id over request-id when both are present", () => {
    const h = new Headers({ "x-request-id": "req_x", "request-id": "req_plain" });
    expect(requestIdFromHeaders(h)).toBe("req_x");
  });
  it("falls back to the request-id family (openai echo / anthropic spelling)", () => {
    expect(requestIdFromHeaders(new Headers({ "request-id": "req_plain" }))).toBe("req_plain");
  });
  it("finds case variants (duck-typed case-sensitive get included)", () => {
    expect(requestIdFromHeaders(new Headers({ "X-REQUEST-ID": "req_upper" }))).toBe("req_upper");
    expect(requestIdFromHeaders(new Headers({ "X-Request-Id": "req_cap" }))).toBe("req_cap");
    const duck = { get: (n: string) => (n === "X-Request-Id" ? "req_duck" : null) };
    expect(requestIdFromHeaders(duck)).toBe("req_duck");
  });
  it("omits (undefined) when the header is absent, empty, or whitespace", () => {
    expect(requestIdFromHeaders(new Headers())).toBeUndefined();
    expect(requestIdFromHeaders(undefined)).toBeUndefined();
    expect(requestIdFromHeaders(new Headers({ "x-request-id": "" }))).toBeUndefined();
    expect(requestIdFromHeaders(new Headers({ "x-request-id": "   " }))).toBeUndefined();
  });
  it("trims surrounding whitespace from a real value", () => {
    expect(requestIdFromHeaders(new Headers({ "x-request-id": " req_trim " }))).toBe("req_trim");
  });
});

describe("openai-compatible: requestId rides the usage row", () => {
  it("generate: x-request-id lands on the row (model stamp intact, M70)", async () => {
    const fakeFetch = (async () =>
      jsonRes(
        { choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2 } },
        new Headers({ "x-request-id": "req_gen_1" }),
      )) as typeof fetch;
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    await model.generate({ ...INPUT, onUsage });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.requestId).toBe("req_gen_1");
    expect(rows[0]!.model).toBe("m");
  });

  it("stream: the FIRST 2xx response headers carry the id onto the row", async () => {
    const fakeFetch = (async () =>
      sseRes(
        [
          'data: {"choices":[{"delta":{"content":"par"}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":3}}\n\n',
          "data: [DONE]\n\n",
        ],
        new Headers({ "x-request-id": "req_stream_1" }),
      )) as typeof fetch;
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    for await (const _ev of model.stream!({ ...INPUT, onUsage } as any)) { /* drain */ }
    expect(rows).toHaveLength(1);
    expect(rows[0]!.requestId).toBe("req_stream_1");
  });

  it("generate: no header → the field stays ABSENT (omit-never-null)", async () => {
    const fakeFetch = (async () =>
      jsonRes({ choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 5 } })) as typeof fetch;
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    await model.generate({ ...INPUT, onUsage });
    expect(rows).toHaveLength(1);
    expect("requestId" in rows[0]!).toBe(false);
  });

  it("generate: request-id dialect (no x- prefix) is honored", async () => {
    const fakeFetch = (async () =>
      jsonRes(
        { choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 5 } },
        new Headers({ "request-id": "req_dialect" }),
      )) as typeof fetch;
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    await model.generate({ ...INPUT, onUsage });
    expect(rows[0]!.requestId).toBe("req_dialect");
  });

  it("generate: a case-variant header name is found", async () => {
    const fakeFetch = (async () =>
      jsonRes(
        { choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 5 } },
        new Headers({ "X-Request-Id": "req_case" }),
      )) as typeof fetch;
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    await model.generate({ ...INPUT, onUsage });
    expect(rows[0]!.requestId).toBe("req_case");
  });
});

describe("anthropic: requestId rides the usage row (same law)", () => {
  const cfg = { apiKey: "sk-an", baseURL: "https://api.anthropic.com", model: "claude-sonnet-5" };
  const EV = (o: unknown) => JSON.stringify(o);

  it("generate: anthropic's request-id spelling lands on the row", async () => {
    const fakeFetch = (async () =>
      jsonRes(
        {
          content: [{ type: "text", text: "ok" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 4, output_tokens: 2 },
        },
        new Headers({ "request-id": "req_ant_gen" }),
      )) as typeof fetch;
    const model = createAnthropicProvider(cfg, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    await model.generate({ ...INPUT, onUsage });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.requestId).toBe("req_ant_gen");
  });

  it("generate: x-request-id is honored on anthropic-shaped gateways too", async () => {
    const fakeFetch = (async () =>
      jsonRes(
        { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 4, output_tokens: 2 } },
        new Headers({ "x-request-id": "req_ant_x" }),
      )) as typeof fetch;
    const model = createAnthropicProvider(cfg, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    await model.generate({ ...INPUT, onUsage });
    expect(rows[0]!.requestId).toBe("req_ant_x");
  });

  it("stream: first 2xx response headers carry the id", async () => {
    const fakeFetch = (async () =>
      sseRes(
        [
          `data: ${EV({ type: "message_start", message: { usage: { input_tokens: 6, output_tokens: 0 } } })}\n\n`,
          `data: ${EV({ type: "content_block_start", index: 0, content_block: { type: "text" } })}\n\n`,
          `data: ${EV({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hi" } })}\n\n`,
          `data: ${EV({ type: "content_block_stop", index: 0 })}\n\n`,
          `data: ${EV({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } })}\n\n`,
          `data: ${EV({ type: "message_stop" })}\n\n`,
        ],
        new Headers({ "request-id": "req_ant_stream" }),
      )) as typeof fetch;
    const model = createAnthropicProvider(cfg, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    for await (const _ev of model.stream!({ ...INPUT, onUsage } as any)) { /* drain */ }
    expect(rows).toHaveLength(1);
    expect(rows[0]!.requestId).toBe("req_ant_stream");
  });

  it("stream: no header → the field stays ABSENT", async () => {
    const fakeFetch = (async () =>
      sseRes([
        `data: ${EV({ type: "message_start", message: { usage: { input_tokens: 6, output_tokens: 0 } } })}\n\n`,
        `data: ${EV({ type: "content_block_start", index: 0, content_block: { type: "text" } })}\n\n`,
        `data: ${EV({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hi" } })}\n\n`,
        `data: ${EV({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } })}\n\n`,
        `data: ${EV({ type: "message_stop" })}\n\n`,
      ])) as typeof fetch;
    const model = createAnthropicProvider(cfg, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    for await (const _ev of model.stream!({ ...INPUT, onUsage } as any)) { /* drain */ }
    expect(rows).toHaveLength(1);
    expect("requestId" in rows[0]!).toBe(false);
  });
});

describe("responses API: requestId rides the usage row (same law)", () => {
  it("generate: x-request-id lands on the row", async () => {
    const fakeFetch = (async () =>
      jsonRes(
        {
          output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }],
          usage: { input_tokens: 4, output_tokens: 2 },
        },
        new Headers({ "x-request-id": "req_resp_1" }),
      )) as typeof fetch;
    const model = createResponsesProvider({ apiKey: "k", baseURL: "https://resp.test/v1", model: "gpt-x" }, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    await model.generate({ ...INPUT, onUsage });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.requestId).toBe("req_resp_1");
  });

  it("stream: first 2xx response headers carry the id", async () => {
    const fakeFetch = (async () =>
      sseRes(
        [
          "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hi\"}\n\n",
          "data: {\"type\":\"response.completed\",\"response\":{\"usage\":{\"input_tokens\":2,\"output_tokens\":1},\"output\":[]}}\n\n",
        ],
        new Headers({ "x-request-id": "req_resp_stream" }),
      )) as typeof fetch;
    const model = createResponsesProvider({ apiKey: "k", baseURL: "https://resp.test/v1", model: "gpt-x" }, { fetch: fakeFetch });
    const { rows, onUsage } = collector();
    for await (const _ev of model.stream!({ ...INPUT, onUsage } as any)) { /* drain */ }
    expect(rows).toHaveLength(1);
    expect(rows[0]!.requestId).toBe("req_resp_stream");
  });
});
