// M47 §1 (B1) — the reasoning-replay contract. `reasoningReplay` picks when
// AssistantMessage.reasoning rides back out on the wire as
// `reasoning_content` (the DeepSeek-compatible request field):
//   never         (default) — byte-identical status quo, nothing replayed;
//   toolCallTurns — ONLY assistant messages carrying tool_calls;
//   always        — every assistant message that has reasoning.
// Byte discipline: the replayed bytes are the STORED bytes, verbatim.
import { describe, it, expect } from "vitest";
import { createOpenAICompatibleProvider, resolveProviderConfigResult, resolveReasoningWireConvention } from "../src/index.js";
import { TRUNCATED_MARK } from "../src/openai-messages.js";
import type { ProviderConfig } from "../src/index.js";

const TOOL_CALL = { id: "c1", type: "function", function: { name: "read_file", arguments: "{\"path\":\"a.txt\"}" } };

function historyInput(): Parameters<ReturnType<typeof createOpenAICompatibleProvider>["generate"]>[0] {
  return {
    systemPrompt: "s",
    tools: [],
    messages: [
      { role: "user", content: "do it" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.txt" } }], reasoning: "THINK-BYTES-47" },
      { role: "tool", toolCallId: "c1", name: "read_file", content: "file a" },
      { role: "assistant", content: "interim words", reasoning: "NON-TOOL REASONING" },
      { role: "user", content: "continue" },
    ],
  };
}

/** A fetch that captures the request body and answers a minimal completion.
 *  `cap.body` is read LIVE (the fetch swaps in the parsed object per call). */
function captureBody(): { fetch: typeof fetch; body: Record<string, unknown> } {
  const cap: { fetch?: typeof fetch; body: Record<string, unknown> } = { body: {} };
  cap.fetch = async (_url, init) => {
    cap.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { role: "assistant", content: "ok" } }] }),
    } as unknown as Response;
  };
  return cap as { fetch: typeof fetch; body: Record<string, unknown> };
}

function config(extra: Partial<ProviderConfig>): ProviderConfig {
  return { apiKey: "k", baseURL: "http://provider.test", model: "m", ...extra };
}

function wireMessages(body: Record<string, unknown>): Array<Record<string, unknown>> {
  return (body.messages as Array<Record<string, unknown>>);
}

describe("reasoning replay — request wire shape", () => {
  it("never (default): no reasoning_content anywhere — byte-identical status quo", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({}), { fetch: cap.fetch });
    await provider.generate(historyInput());
    const assistant = wireMessages(cap.body).filter((m) => m.role === "assistant");
    expect(assistant).toHaveLength(2);
    for (const m of assistant) expect("reasoning_content" in m).toBe(false);
    // The tool-call message keeps its pinned shape exactly.
    expect(assistant[0]).toEqual({ role: "assistant", content: "", tool_calls: [TOOL_CALL] });
  });

  it("toolCallTurns: replay rides ONLY the assistant message carrying tool_calls", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({ reasoningReplay: "toolCallTurns" }), { fetch: cap.fetch });
    await provider.generate(historyInput());
    const [toolTurn, textTurn] = wireMessages(cap.body).filter((m) => m.role === "assistant");
    expect(toolTurn?.reasoning_content).toBe("THINK-BYTES-47");
    expect(textTurn && "reasoning_content" in textTurn).toBe(false);
    // Key order: reasoning_content is appended AFTER the pinned fields, so the
    // replay never reshuffles the base message bytes.
    expect(Object.keys(toolTurn ?? {})).toEqual(["role", "content", "tool_calls", "reasoning_content"]);
  });

  it("always: every assistant message with reasoning is replayed", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({ reasoningReplay: "always" }), { fetch: cap.fetch });
    await provider.generate(historyInput());
    const [toolTurn, textTurn] = wireMessages(cap.body).filter((m) => m.role === "assistant");
    expect(toolTurn?.reasoning_content).toBe("THINK-BYTES-47");
    expect(textTurn?.reasoning_content).toBe("NON-TOOL REASONING");
  });

  it("an assistant message with no stored reasoning never gains the field", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({ reasoningReplay: "always" }), { fetch: cap.fetch });
    await provider.generate({
      systemPrompt: "s",
      tools: [],
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
      ],
    });
    expect(wireMessages(cap.body)[2]).toEqual({ role: "assistant", content: "hello" });
  });

  it("the streaming path posts the same replay shape as generate", async () => {
    const holder: { body: Record<string, unknown> } = { body: {} };
    const doFetch: typeof fetch = async (_url, init) => {
      holder.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode("data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n\ndata: [DONE]\n\n"));
          c.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    };
    const provider = createOpenAICompatibleProvider(config({ reasoningReplay: "toolCallTurns" }), { fetch: doFetch });
    const events = [];
    for await (const ev of provider.stream(historyInput())) events.push(ev);
    expect(events.at(-1)).toHaveProperty("type", "done");
    const toolTurn = wireMessages(holder.body).find((m) => m.role === "assistant" && "tool_calls" in m);
    expect(toolTurn?.reasoning_content).toBe("THINK-BYTES-47");
  });
});

// ω-2a GAP 2 — a client-capped reasoning tail (the 2M-char accumulator cap's
// in-band marker) is incomplete and NEVER replayed as complete on the wire.
describe("reasoning replay — capped tail is never replayed as complete (ω-2a)", () => {
  const CAP = 2_000_000;
  const MARK = "[truncated at 2M chars]";

  it("a tail capped by the accumulator never rides back out as reasoning_content", async () => {
    // Step 1: a degenerate 2M+-char reasoning response produces a capped, marked tail.
    const bigTail = "思".repeat(CAP + 1);
    const bigFetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: "assistant",
            content: "",
            reasoning_content: bigTail,
            tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: "{\"path\":\"a.txt\"}" } }],
          },
        }],
      }),
    })) as unknown as typeof fetch;
    const p1 = createOpenAICompatibleProvider(config({ reasoningReplay: "toolCallTurns" }), { fetch: bigFetch });
    const capped = await p1.generate({ systemPrompt: "s", tools: [], messages: [{ role: "user", content: "go" }] });
    expect(capped.reasoning?.endsWith(MARK)).toBe(true);

    // Step 2: the stored capped turn must not be replayed on a later request.
    const cap = captureBody();
    const usages: Array<Record<string, unknown>> = [];
    const p2 = createOpenAICompatibleProvider(config({ reasoningReplay: "toolCallTurns" }), { fetch: cap.fetch });
    await p2.generate({
      systemPrompt: "s",
      tools: [],
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: capped.content, toolCalls: capped.toolCalls, reasoning: capped.reasoning },
        { role: "tool", toolCallId: "c1", name: "read_file", content: "file a" },
        { role: "user", content: "continue" },
      ],
      onUsage: (u) => usages.push(u as unknown as Record<string, unknown>),
    });
    const toolTurn = wireMessages(cap.body).find((m) => m.role === "assistant" && "tool_calls" in m);
    expect(toolTurn && "reasoning_content" in toolTurn).toBe(false); // never replayed as complete
    expect((toolTurn?.tool_calls as unknown[])).toHaveLength(1); // the turn itself stays wire-valid
    // Bytes never sent back out are never billed as replayed.
    expect(usages[0]?.reasoningReplayTokens).toBeUndefined();
  });

  it("a stored tail that merely CONTAINS the marker mid-string still replays verbatim", async () => {
    // Only a TAIL marker means client-capped — the check must not over-match.
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({ reasoningReplay: "toolCallTurns" }), { fetch: cap.fetch });
    const stored = `thoughts ${MARK} and more`;
    await provider.generate({
      systemPrompt: "s",
      tools: [],
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.txt" } }], reasoning: stored },
        { role: "tool", toolCallId: "c1", name: "read_file", content: "file a" },
        { role: "user", content: "continue" },
      ],
    });
    const toolTurn = wireMessages(cap.body).find((m) => m.role === "assistant" && "tool_calls" in m);
    expect(toolTurn?.reasoning_content).toBe(stored);
  });
});

describe("reasoning replay — resolution (WUDAO_REASONING_REPLAY)", () => {
  it("absent env → the key stays off the config (default never)", () => {
    const r = resolveProviderConfigResult({ WUDAO_API_KEY: "k" });
    expect(r.ok && "reasoningReplay" in r.config).toBe(false);
  });

  // ω99-39: the mapping pins on an UNMARKED profile — deepseek caps
  // toolCallTurns/always to "never" (probe-verified drop; the o99-39 file
  // owns that family). The env→config contract itself is unchanged.
  it("env maps the three contract values (unmarked profile)", () => {
    for (const v of ["never", "toolCallTurns", "always"] as const) {
      const r = resolveProviderConfigResult({ WUDAO_API_KEY: "k", WUDAO_PROVIDER: "glm", WUDAO_REASONING_REPLAY: v });
      expect(r.ok ? r.config.reasoningReplay : undefined).toBe(v);
    }
  });

  it("empty string means absent; junk fails fast at resolution time", () => {
    const empty = resolveProviderConfigResult({ WUDAO_API_KEY: "k", WUDAO_REASONING_REPLAY: "" });
    expect(empty.ok && "reasoningReplay" in empty.config).toBe(false);
    expect(() => resolveProviderConfigResult({ WUDAO_API_KEY: "k", WUDAO_REASONING_REPLAY: "sometimes" })).toThrow(/invalid reasoning replay/);
  });
});

// 夜移 011b — the CHAIN pin. The peel (夜移 011) and the replay contract
// (M47) each have their own tests, but the value proposition is the seam
// between them: CoT that arrives IN-BAND as turn-initial <think> in the
// content channel must end up on AssistantMessage.reasoning and ride back
// out as reasoning_content on the tool-call turn. Each half passing in
// isolation does not prove the bytes survive the round trip.
describe("reasoning replay — in-band peel chain (夜移 011b)", () => {
  it("stream-peeled CoT replays verbatim on the following tool-call turn", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const doFetch = (async (_url: unknown, init: { body?: string } | undefined) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      if (bodies.length === 1) {
        // Turn 1 (streaming, qwen-chat-template lane): the think block is
        // in-band CONTENT straddling deltas, then a tool call in the same turn.
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"<think>IN"}}]}\n\n'));
            c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"NER</think>"}}]}\n\n'));
            c.enqueue(enc.encode('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"read_file","arguments":"{\\"path\\":\\"a.txt\\"}"}}]}}]}\n\n'));
            c.enqueue(enc.encode("data: [DONE]\n\n"));
            c.close();
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { role: "assistant", content: "done" } }] }),
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const provider = createOpenAICompatibleProvider(
      config({ reasoningFormat: "qwen-chat-template", reasoningReplay: "toolCallTurns" }),
      { fetch: doFetch },
    );

    // Turn 1: stream; keep the ASSEMBLED message (not hand-typed bytes).
    let doneMsg: { content: string; reasoning?: string; toolCalls?: Array<{ id: string; name: string; arguments: unknown }> } | undefined;
    for await (const ev of provider.stream({ systemPrompt: "s", tools: [], messages: [{ role: "user", content: "go" }] })) {
      if (ev.type === "done") doneMsg = ev.message as typeof doneMsg;
    }
    expect(bodies[0]?.stream).toBe(true);
    expect(doneMsg?.reasoning).toBe("INNER");
    expect(doneMsg?.content).toBe("");
    expect(doneMsg?.toolCalls?.[0]).toMatchObject({ id: "c1", name: "read_file" });
    // The peel also SPARES the missing-reasoning frozen replay: under
    // toolCallTurns a reasoning-less tool turn would have fired a second
    // stream request by now — exactly one request exists, the original.
    expect(bodies).toHaveLength(1);

    // Turn 2: the peeled message goes back into history verbatim.
    await provider.generate({
      systemPrompt: "s",
      tools: [],
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: doneMsg!.content, toolCalls: doneMsg!.toolCalls as { id: string; name: string; arguments: Record<string, unknown> }[], reasoning: doneMsg!.reasoning },
        { role: "tool", toolCallId: "c1", name: "read_file", content: "file a" },
        { role: "user", content: "continue" },
      ],
    });
    const toolTurn = wireMessages(bodies[1]!).find((m) => m.role === "assistant" && "tool_calls" in m);
    // The stored bytes — born in-band, peeled by 011 — replay verbatim.
    expect(toolTurn?.reasoning_content).toBe("INNER");
    expect((toolTurn?.tool_calls as Array<{ function: { name: string } }>)?.[0]?.function.name).toBe("read_file");
  });

  it("without the lane config the same stream leaves no reasoning to replay", async () => {
    // Control: identical wire traffic under a non-lane format peels nothing,
    // so a later replay request must show NO reasoning_content (the block
    // stays in content, untouched — 011's arm rule).
    const bodies: Array<Record<string, unknown>> = [];
    const doFetch = (async (_url: unknown, init: { body?: string } | undefined) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      if (bodies.length === 1) {
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"<think>hidden</think>"}}]}\n\n'));
            c.enqueue(enc.encode('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"read_file","arguments":"{}"}}]}}]}\n\n'));
            c.enqueue(enc.encode("data: [DONE]\n\n"));
            c.close();
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { role: "assistant", content: "done" } }] }),
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const provider = createOpenAICompatibleProvider(
      config({ reasoningFormat: "deepseek", reasoningReplay: "always" }),
      { fetch: doFetch },
    );
    // reasoningEffort "none" is load-bearing: under a replay config a
    // reasoning-less tool turn otherwise triggers the missing-reasoning
    // frozen replay (a second stream fetch), which the none-effort request
    // legitimately suppresses — that branch is the model's no-reasoning shape.
    let doneMsg: { content: string; reasoning?: string; toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }> } | undefined;
    for await (const ev of provider.stream({ systemPrompt: "s", tools: [], messages: [{ role: "user", content: "go" }], reasoningEffort: "none" })) {
      if (ev.type === "done") doneMsg = ev.message as typeof doneMsg;
    }
    expect(doneMsg?.reasoning).toBeUndefined(); // nothing peeled
    expect(doneMsg?.content).toContain("<think>hidden</think>"); // block intact in content
    await provider.generate({
      systemPrompt: "s",
      tools: [],
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: doneMsg!.content, toolCalls: doneMsg!.toolCalls ?? [], reasoning: doneMsg!.reasoning },
        { role: "tool", toolCallId: "c1", name: "read_file", content: "file a" },
      ],
    });
    const assistantTurns = wireMessages(bodies[1]!).filter((m) => m.role === "assistant");
    // MiMo-Code 发现（round 5）：DeepSeek 兼容线在 replay 开启时要求
    // tool-call 轮的 reasoning_content 字段**在场**（空 ≠ 缺席）——没有可
    // 回放思考的工具轮以空串骑行，而非省略字段。
    for (const m of assistantTurns) expect(m.reasoning_content).toBe("");
  });
});

// MiMo-Code 发现（round 5，opencode 对 DeepSeek 的实测）：DeepSeek 的 API
// 在 reasoning 回放里要求**空 reasoning_content 也回传**（empty ≠ absent）。
// 我们的空白归一（reasoning-blank，网关 " " 不是思考）把管线内的空白归
// undefined——正确；但线上层不得因此丢字段：回放契约命中的 tool-call 轮
// 缺存储思考时，线上以 `""` 骑行，保持字段在场。
describe("reasoning replay — blank reasoning_content round-trips on the wire (MiMo-Code)", () => {
  it("全管线：线上入站 reasoning_content:\" \" → 归一 undefined → 回放线上仍带 reasoning_content:\"\"", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const doFetch = (async (_url: unknown, init: { body?: string } | undefined) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      if (bodies.length === 1) {
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            // 网关实测形状：无需思考的轮次回传纯空白 reasoning_content。
            c.enqueue(enc.encode('data: {"choices":[{"delta":{"reasoning_content":" "}}]}\n\n'));
            c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":""}}]}\n\n'));
            c.enqueue(enc.encode('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"read_file","arguments":"{\\"path\\":\\"a.txt\\"}"}}]}}]}\n\n'));
            c.enqueue(enc.encode('data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n'));
            c.enqueue(enc.encode("data: [DONE]\n\n"));
            c.close();
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { role: "assistant", content: "done" } }] }),
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const provider = createOpenAICompatibleProvider(
      config({ reasoningFormat: "deepseek", reasoningReplay: "toolCallTurns" }),
      { fetch: doFetch },
    );
    // Turn 1：入站空白思考 → 管线归一（Task-1 语义：空白不是思考）。
    // reasoningEffort "none"：replay 契约下归一后的无思考工具轮会触发
    // missing-reasoning 冻结回放（第二次流请求）——none 档合法抑制之，
    // 这里考察的是回放线形状而非该电路。
    let doneMsg: { content: string; reasoning?: string; toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }> } | undefined;
    for await (const ev of provider.stream({ systemPrompt: "s", tools: [], messages: [{ role: "user", content: "go" }], reasoningEffort: "none" })) {
      if (ev.type === "done") doneMsg = ev.message as typeof doneMsg;
    }
    expect(doneMsg?.reasoning).toBeUndefined(); // 管线面：空白 = 缺席
    expect(doneMsg?.toolCalls?.[0]).toMatchObject({ id: "c1", name: "read_file" });

    // Turn 2：同一条消息回放——线上面字段必须在场（空串）。
    await provider.generate({
      systemPrompt: "s",
      tools: [],
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: doneMsg!.content, toolCalls: doneMsg!.toolCalls as { id: string; name: string; arguments: Record<string, unknown> }[], reasoning: doneMsg!.reasoning },
        { role: "tool", toolCallId: "c1", name: "read_file", content: "file a" },
        { role: "user", content: "continue" },
      ],
    });
    const toolTurn = wireMessages(bodies[1]!).find((m) => m.role === "assistant" && "tool_calls" in m);
    expect(toolTurn && "reasoning_content" in toolTurn).toBe(true); // 字段在场（empty ≠ absent）
    expect(toolTurn?.reasoning_content).toBe("");
  });

  it("never 模式零变更：缺思考的工具轮不新增字段（字节不变式）", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({}), { fetch: cap.fetch });
    await provider.generate({
      systemPrompt: "s",
      tools: [],
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.txt" } }] },
        { role: "tool", toolCallId: "c1", name: "read_file", content: "file a" },
        { role: "user", content: "continue" },
      ],
    });
    const toolTurn = wireMessages(cap.body).find((m) => m.role === "assistant" && "tool_calls" in m);
    expect(toolTurn && "reasoning_content" in toolTurn).toBe(false);
  });

  it("无工具轮不新增字段：非工具 assistant 消息字节不变", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({ reasoningReplay: "toolCallTurns" }), { fetch: cap.fetch });
    await provider.generate({
      systemPrompt: "s",
      tools: [],
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "hello" },
      ],
    });
    expect(wireMessages(cap.body)[2]).toEqual({ role: "assistant", content: "hello" });
  });
});

// opencode round 4 —— DeepSeek 线约：transform.ts 的取证原文
// "Deepseek requires all assistant messages to have reasoning on them"：
// 字段**在场**是契约（opencode 对含 deepseek 的模型 id 无条件注入空
// reasoning part，无日期门——已核对 transform.ts，其日期门只用在 OpenAI
// effort 档位）。与本仓 ω99-39 的关系：探针证的是**内容**被丢（不计数、
// 不进缓存匹配）→ 内容回放被 cap 在 never；但字段在场是线形态契约，空串
// 骑行零浪费且满足 opencode 实测形态。`reasoningWireConvention`：
//   "always"           —— 每个 assistant 消息都带 reasoning_content（值 =
//                         回放契约命中的存储字节 ?? ""）；
//   "on-reasoning-only"（缺省）—— 现行行为（MiMo-Code 空骑行 + 常规回放），
//                         非 DeepSeek 线字节零变更。
describe("DeepSeek wire convention — ALL assistant messages carry reasoning_content (opencode round 4)", () => {
  /** 一次含三种 assistant 形态的历史：纯文本无思考轮 / 带思考工具轮 /
   *  带思考纯文本轮 —— 覆盖「从未有字段」「内容被 replay 契约放行/拒绝」
   *  的全部正交组合。 */
  function conventionInput(cappedTail?: string): Parameters<ReturnType<typeof createOpenAICompatibleProvider>["generate"]>[0] {
    return {
      systemPrompt: "s",
      tools: [],
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: "plain text answer" },
        { role: "user", content: "and then" },
        { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.txt" } }], ...(cappedTail !== undefined ? { reasoning: cappedTail } : { reasoning: "THINK-BYTES-47" }) },
        { role: "tool", toolCallId: "c1", name: "read_file", content: "file a" },
        { role: "assistant", content: "interim words", reasoning: "NON-TOOL REASONING" },
        { role: "user", content: "continue" },
      ],
    };
  }

  it("convention \"always\"：从未有 reasoning 的纯文本轮也骑行 reasoning_content:\"\"", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({ reasoningWireConvention: "always" }), { fetch: cap.fetch });
    await provider.generate(conventionInput());
    const assistants = wireMessages(cap.body).filter((m) => m.role === "assistant");
    expect(assistants).toHaveLength(3);
    // 每个 assistant 消息字段都在场 —— 这就是「ALL assistant messages」。
    for (const m of assistants) expect("reasoning_content" in m).toBe(true);
    const [textNoReasoning] = assistants;
    expect(textNoReasoning?.reasoning_content).toBe("");
  });

  it("convention \"always\" + replay never：存储思考轮骑行 \"\" —— 内容仍受 cap，在场不受", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({ reasoningWireConvention: "always", reasoningReplay: "never" }), { fetch: cap.fetch });
    await provider.generate(conventionInput());
    const assistants = wireMessages(cap.body).filter((m) => m.role === "assistant");
    // 内容回放被 ω99-39 cap 在 never —— 但 DeepSeek 线约要求的字段在场以
    // 空串保形（在场是线形态，内容是回放策略；两者正交）。
    for (const m of assistants) expect(m.reasoning_content).toBe("");
  });

  it("convention \"always\" + toolCallTurns：契约命中的轮逐字节回放，其余轮 \"\"", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({ reasoningWireConvention: "always", reasoningReplay: "toolCallTurns" }), { fetch: cap.fetch });
    await provider.generate(conventionInput());
    const [textNoReasoning, toolTurn, textWithReasoning] = wireMessages(cap.body).filter((m) => m.role === "assistant");
    expect(toolTurn?.reasoning_content).toBe("THINK-BYTES-47"); // 逐字节（不 trim 不改写）
    expect(textNoReasoning?.reasoning_content).toBe("");
    expect(textWithReasoning?.reasoning_content).toBe(""); // 非工具轮内容不回放，但字段在场
  });

  it("convention \"always\"：ω-2a 截断尾骑行 \"\" —— 不完整的思考不冒充完整", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({ reasoningWireConvention: "always", reasoningReplay: "always" }), { fetch: cap.fetch });
    await provider.generate(conventionInput(`half-thought${TRUNCATED_MARK}`));
    const toolTurn = wireMessages(cap.body).find((m) => m.role === "assistant" && "tool_calls" in m);
    expect(toolTurn?.reasoning_content).toBe(""); // 截断尾的字节永不回放；在场以空串保形
  });

  it("缺省（on-reasoning-only）：无思考纯文本轮不新增字段 —— 非 DeepSeek 线字节零变更", async () => {
    const cap = captureBody();
    const provider = createOpenAICompatibleProvider(config({ reasoningReplay: "always" }), { fetch: cap.fetch });
    await provider.generate(conventionInput());
    const [textNoReasoning, , textWithReasoning] = wireMessages(cap.body).filter((m) => m.role === "assistant");
    expect(textNoReasoning && "reasoning_content" in textNoReasoning).toBe(false);
    expect(textWithReasoning?.reasoning_content).toBe("NON-TOOL REASONING"); // 常规回放不受影响
  });

  it("resolution：deepseek profile 折叠 reasoningWireConvention:\"always\"；glm 不折叠", () => {
    const ds = resolveProviderConfigResult({ WUDAO_API_KEY: "k", WUDAO_PROVIDER: "deepseek" });
    expect(ds.ok && ds.config.reasoningWireConvention).toBe("always");
    const glm = resolveProviderConfigResult({ WUDAO_API_KEY: "k", WUDAO_PROVIDER: "glm" });
    expect(glm.ok && "reasoningWireConvention" in glm.config).toBe(false);
  });

  it("per-model 覆盖优先于 profile 钉（日期门的落点：新模型在目录条目翻面）", () => {
    // 合成目录：一个未来模型条目翻到 on-reasoning-only —— 释放日期边界
    // 出现时，钉在模型条目上，不必动 profile。
    expect(
      resolveReasoningWireConvention(
        [{ name: "deepseek-v4-flash" }, { name: "deepseek-v5-new-wire", reasoningWireConvention: "on-reasoning-only" }],
        "always",
        "deepseek-v5-new-wire",
      ),
    ).toBe("on-reasoning-only");
    expect(resolveReasoningWireConvention([{ name: "deepseek-v4-flash" }], "always", "deepseek-v4-flash")).toBe("always");
    expect(resolveReasoningWireConvention([], undefined, "deepseek-v4-flash")).toBeUndefined();
  });
});
