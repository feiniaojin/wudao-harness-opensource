// 观测缝（开源调研候选 #2，pi 002fc8385）：provider 配置上的 onRawFrame 旁路。
// 本测钉住三件事：
//   (a) 每个 JSON.parse 成功的帧（含 reasoning-only / usage-only）都到达观察者；
//   (b) 观察者抛错不破坏流（deltas 照常到达，done 消息完整）；
//   (c) 缺席观察者 = 行为不变（事件序列与带 no-op 观察者时完全一致）。
import { describe, it, expect } from "vitest";
import { createOpenAICompatibleProvider } from "../src/index.js";

function sseBody(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

const SCRIPT = [
  'data: {"id":"1","choices":[{"delta":{"reasoning_content":"thin"}}]}\n\n',
  'data: {"id":"1","choices":[{"delta":{"reasoning_content":"king"}}]}\n\n',
  'data: {"id":"1","choices":[{"delta":{"content":"Hi"}}]}\n\n',
  'data: {"id":"1","choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
  'data: {"id":"1","choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n',
  'data: [DONE]\n\n',
];

function fakeFetch(): typeof fetch {
  return (async () => ({ ok: true, status: 200, body: sseBody(SCRIPT) })) as unknown as typeof fetch;
}

async function drain(config: Parameters<typeof createOpenAICompatibleProvider>[0], usages: any[] = []) {
  const model = createOpenAICompatibleProvider(
    { apiKey: "k", baseURL: "https://x/v1", model: "m", ...config },
    { fetch: fakeFetch() },
  );
  const events: unknown[] = [];
  for await (const ev of model.stream!({ systemPrompt: "s", messages: [], tools: [], onUsage: (u) => usages.push(u) })) {
    events.push(ev);
  }
  return events;
}

describe("onRawFrame 观测缝", () => {
  it("(a) 每个解析成功的帧（含 reasoning-only 与 usage-only）都到达观察者，且未归一化", async () => {
    const frames: any[] = [];
    await drain({ onRawFrame: (f) => frames.push(f) });

    // 6 个 data 行里 5 个是 JSON 帧（[DONE] 不是帧，不进观察者）。
    expect(frames).toHaveLength(5);
    // reasoning 原文在观察者手里——这正是「shim 吞 thinking」诊断所需的字节。
    expect(frames[0].choices[0].delta.reasoning_content).toBe("thin");
    expect(frames[1].choices[0].delta.reasoning_content).toBe("king");
    expect(frames[2].choices[0].delta.content).toBe("Hi");
    // usage-only 帧（choices 空）同样送达。
    expect(frames[4].usage).toEqual({ prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 });
  });

  it("(b) 观察者抛错不破坏流——deltas 照常到达，done 与用量完整（Events ≠ Hooks）", async () => {
    const usages: any[] = [];
    const events: any[] = await drain({
      onRawFrame: () => {
        throw new Error("observer boom");
      },
    }, usages);
    const reasoning = events.filter((e) => e.type === "reasoning_delta").map((e) => e.text).join("");
    const text = events.filter((e) => e.type === "text_delta").map((e) => e.text).join("");
    const done = events.find((e) => e.type === "done");
    expect(reasoning).toBe("thinking");
    expect(text).toBe("Hi");
    expect(done?.message.content).toBe("Hi");
    // usage 走 input.onUsage 回执（done 消息本身不带 usage 字段）。
    expect(usages).toHaveLength(1);
    expect(usages[0]).toMatchObject({ promptTokens: 3, completionTokens: 2 });
  });

  it("(c) 缺席观察者 = 行为不变（事件序列与 no-op 观察者逐项一致）", async () => {
    const without = await drain({});
    const withNoop = await drain({ onRawFrame: () => {} });
    expect(withNoop).toEqual(without);
    // 且与历史基线形状一致（3 变体封闭联合，无第 4 种事件混入）。
    expect(without.map((e: any) => e.type)).toEqual([
      "reasoning_delta",
      "reasoning_delta",
      "text_delta",
      "done",
    ]);
    // 金样本：缺席观察者的事件序列逐字段钉死（字面「字节不变」）。
    expect(without).toEqual([
      { type: "reasoning_delta", text: "thin" },
      { type: "reasoning_delta", text: "king" },
      { type: "text_delta", text: "Hi" },
      {
        type: "done",
        message: {
          role: "assistant",
          content: "Hi",
          reasoning: "thinking",
          stopReason: "stop",
        },
      },
    ]);
  });

  it("(d) 观察者改字段不污染后续 usage/delta 读（防御性深拷贝）", async () => {
    const usages: any[] = [];
    const events: any[] = await drain({
      onRawFrame: (frame: any) => {
        // 恶意观察者：直接改写收到的帧——含 usage 与 delta 两路。
        if (frame.usage) frame.usage.completion_tokens = 999;
        for (const c of frame.choices ?? []) {
          if (c.delta?.content) c.delta.content = "CORRUPTED";
          if (c.delta?.reasoning_content) c.delta.reasoning_content = "CORRUPTED";
        }
      },
    }, usages);
    const reasoning = events.filter((e: any) => e.type === "reasoning_delta").map((e: any) => e.text).join("");
    const text = events.filter((e: any) => e.type === "text_delta").map((e: any) => e.text).join("");
    expect(reasoning).toBe("thinking");
    expect(text).toBe("Hi");
    expect(usages[0]).toMatchObject({ promptTokens: 3, completionTokens: 2 });
  });
});
