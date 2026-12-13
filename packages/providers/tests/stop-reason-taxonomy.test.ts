import { describe, it, expect } from "vitest";
import {
  OPENAI_FINISH_REASON_TAXONOMY,
  classifyOpenAiFinishReason,
  normalizeOpenAiFinishReason,
} from "../src/openai-wire.js";
import { createOpenAICompatibleProvider } from "../src/index.js";

// 采纳队列末批 Item 4（Qwen Code r8 形）：stop-reason 分类学纪律。
// Qwen Code 维护一套各有专门处理的停因分类学；wudao 的对位：openai 兼容
// wire 边界上唯一一个 finish_reason 分类器——穷举 OpenAI/DeepSeek/GLM/Qwen
// 实际会回的词表（stop/length/tool_calls/content_filter + 遗留 function_call），
// 每个类的预期行为在 openai-wire.ts 的分类学注释里逐条钉死；遗留拼写
// function_call 在 wire 边界归一为 tool_calls（此前它会被原样透传到
// stopReason，下游 summaryStopReasonOf 的 fail-closed 默认把一次健康的
// 工具调用完成误判成 error）。未映射值原样透传（对 wire 诚实；下游
// fail-closed 拒绝，绝不静默当 stop）。

const INPUT = { systemPrompt: "s", messages: [{ role: "user" as const, content: "hi" }], tools: [] };

const jsonRes = (status: number, body: unknown): Response =>
  ({ ok: status === 200, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;

describe("stop-reason taxonomy (Qwen Code r8)", () => {
  it("every wire reason in the taxonomy is classified — nothing swallowed", () => {
    // The closed enumeration of finish_reason values the OpenAI-compatible
    // endpoints (OpenAI/DeepSeek/GLM/Qwen) actually return.
    expect(OPENAI_FINISH_REASON_TAXONOMY).toEqual([
      "stop",
      "length",
      "tool_calls",
      "function_call",
      "content_filter",
    ]);
    expect(classifyOpenAiFinishReason("stop")).toBe("stop");
    expect(classifyOpenAiFinishReason("length")).toBe("length");
    expect(classifyOpenAiFinishReason("tool_calls")).toBe("tool_calls");
    // legacy spelling → the tool_calls class (a HEALTHY tool-call completion)
    expect(classifyOpenAiFinishReason("function_call")).toBe("tool_calls");
    expect(classifyOpenAiFinishReason("content_filter")).toBe("content_filter");
  });

  it("normalization maps only the legacy spelling; unknown values pass through verbatim (honest to the wire)", () => {
    expect(normalizeOpenAiFinishReason("stop")).toBe("stop");
    expect(normalizeOpenAiFinishReason("length")).toBe("length");
    expect(normalizeOpenAiFinishReason("tool_calls")).toBe("tool_calls");
    expect(normalizeOpenAiFinishReason("function_call")).toBe("tool_calls");
    expect(normalizeOpenAiFinishReason("content_filter")).toBe("content_filter");
    // unknown / falsy: never fabricated, never silently coerced to "stop"
    expect(normalizeOpenAiFinishReason("some_gateway_quirk")).toBe("some_gateway_quirk");
    expect(normalizeOpenAiFinishReason(undefined)).toBeUndefined();
    expect(normalizeOpenAiFinishReason("")).toBeUndefined();
  });

  it("generate: a legacy function_call endpoint stamps stopReason=tool_calls (the miscategorization fix)", async () => {
    const fakeFetch = (async () =>
      jsonRes(200, {
        choices: [{
          message: { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: "{}" } }] },
          finish_reason: "function_call",
        }],
        usage: { prompt_tokens: 5, completion_tokens: 5 },
      })) as typeof fetch;
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: fakeFetch });
    const msg = await model.generate(INPUT);
    // Previously "function_call" rode verbatim → downstream summaryStopReasonOf
    // fail-closed it to "error" (a healthy tool-call completion misjudged).
    expect(msg.stopReason).toBe("tool_calls");
    expect(msg.toolCalls).toHaveLength(1);
  });

  it("stream: the same normalization rides the final chunk's finish_reason", async () => {
    const enc = new TextEncoder();
    const sse = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'));
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{},"finish_reason":"function_call"}]}\n\n'));
        controller.enqueue(enc.encode("data: [DONE]\n\n"));
        controller.close();
      },
    });
    const fakeFetch = (async () => ({ ok: true, status: 200, body: sse })) as unknown as typeof fetch;
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: fakeFetch });
    let done: { stopReason?: string } | undefined;
    for await (const ev of model.stream!(INPUT)) {
      if (ev.type === "done") done = ev.message as { stopReason?: string };
    }
    expect(done?.stopReason).toBe("tool_calls");
  });

  it("generate: content_filter still passes through verbatim (the loop's guided-retry keys on it)", async () => {
    const fakeFetch = (async () =>
      jsonRes(200, {
        choices: [{ message: { role: "assistant", content: "filt" }, finish_reason: "content_filter" }],
      })) as typeof fetch;
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: fakeFetch });
    const msg = await model.generate(INPUT);
    expect(msg.stopReason).toBe("content_filter");
  });
});
