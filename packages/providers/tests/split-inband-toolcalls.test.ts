import { describe, it, expect } from "vitest";
import {
  InbandToolCallHealer,
  buildStringArgsResolver,
  resolveHealInbandToolCalls,
} from "../src/split-inband-toolcalls.js";
import { createOpenAICompatibleProvider } from "../src/index.js";
import type { ModelToolDefinition, ToolCall } from "@wudao-org/core";

// 调研 137 B1 (2026-12-14, omp f6f96850/a728c545/79b564fc): Qwen3-Coder 经
// Ollama/OpenAI 兼容网关服务时把 chat-template 工具调用标记当可见文本泄漏进
// content（<tool_call><function=name><parameter=k>v</function>…而非结构化
// tool_calls）——治疗器在文本流里增量识别并治愈成真 tool call。三条硬纪律
// （omp 生产实证）：① 声明为 string 类型的参数永不 JSON 解码、逐字保留；
// ② 治疗不出调用的段是字面文本不是要吞的调用；③ 未终止段 flush 时原样可见。

const WRITE_TOOL: ModelToolDefinition = {
  name: "write",
  description: "d",
  parameters: {
    type: "object",
    properties: { path: { type: "string" }, content: { type: "string" }, mode: { type: "number" } },
    required: ["path"],
  },
};

const READ_TOOL: ModelToolDefinition = {
  name: "read",
  description: "d",
  parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
};

/** Single-push run: aggregate visible text + healed calls. */
function runHealer(
  input: string,
  tools: readonly ModelToolDefinition[] = [],
  maxSectionChars?: number,
): { visible: string; calls: ToolCall[] } {
  const healer = new InbandToolCallHealer(buildStringArgsResolver(tools), maxSectionChars);
  let visible = healer.push(input).content ?? "";
  const tail = healer.finish();
  visible += tail.content ?? "";
  return { visible, calls: [...tail.calls] };
}

/** Chunked run over arbitrary splits — the doc-134 equivalence harness. */
function runHealerChunks(
  chunks: readonly string[],
  tools: readonly ModelToolDefinition[] = [],
): { visible: string; calls: ToolCall[] } {
  const healer = new InbandToolCallHealer(buildStringArgsResolver(tools));
  let visible = "";
  for (const chunk of chunks) visible += healer.push(chunk).content ?? "";
  const tail = healer.finish();
  visible += tail.content ?? "";
  return { visible, calls: [...tail.calls] };
}

const SINGULAR_LEAK =
  "<tool_call>\n<function=bash>\n<parameter=command>\necho PROBE-COMMENT-TRICK\n</parameter>\n<parameter=timeout>15</parameter>\n</function>\n</tool_call>";

describe("InbandToolCallHealer — the three leak shapes", () => {
  it("heals a singular function block; multi-line parameter values strip one boundary newline per edge", () => {
    const out = runHealer(SINGULAR_LEAK);
    expect(out.visible).toBe("");
    expect(out.calls.length).toBe(1);
    expect(out.calls[0]!.name).toBe("bash");
    expect(out.calls[0]!.arguments).toEqual({ command: "echo PROBE-COMMENT-TRICK", timeout: 15 });
    expect(out.calls[0]!.id).toMatch(/^call_[0-9a-f]{24}$/);
  });

  it("heals self-closing tool elements inside a plural section (attribute values stay verbatim strings)", () => {
    const out = runHealer('<tool_calls>\n<read path="/etc/hostname" />\n</tool_calls>');
    expect(out.visible).toBe("");
    expect(out.calls.map((c) => [c.name, c.arguments])).toEqual([["read", { path: "/etc/hostname" }]]);
  });

  it("heals a singular section carrying the hermes-JSON call shape", () => {
    const out = runHealer('<tool_call>\n{"name": "bash", "arguments": {"command": "ls"}}\n</tool_call>');
    expect(out.visible).toBe("");
    expect(out.calls.map((c) => [c.name, c.arguments])).toEqual([["bash", { command: "ls" }]]);
  });

  it("heals parallel calls back-to-back and tolerates doubled function close tags", () => {
    const doubled =
      "<tool_call>\n<function=bash>\n<parameter=command>\necho one\n</parameter>\n</function=bash>\n</function=bash>\n</tool_call><tool_call>\n<function=bash>\n<parameter=command>\necho two\n</parameter>\n</function>\n</tool_call>";
    const out = runHealer(doubled);
    expect(out.visible).toBe("");
    expect(out.calls.map((c) => c.arguments)).toEqual([{ command: "echo one" }, { command: "echo two" }]);
    expect(new Set(out.calls.map((c) => c.id)).size).toBe(2);
  });

  it("keeps prose around complete sections visible", () => {
    const out = runHealer(`Before\n${SINGULAR_LEAK}\nAfter`);
    expect(out.visible).toBe("Before\n\nAfter");
    expect(out.calls.length).toBe(1);
  });
});

describe("InbandToolCallHealer — the stringArgs discipline (omp a728c545)", () => {
  it("keeps a string-typed parameter verbatim even when it parses as JSON", () => {
    const call =
      '<tool_call>\n<function=write>\n<parameter=path>\n123\n</parameter>\n<parameter=content>\n{"a": 1}\n</parameter>\n<parameter=mode>420</parameter>\n</function>\n</tool_call>';
    const out = runHealer(call, [WRITE_TOOL]);
    expect(out.visible).toBe("");
    expect(out.calls.map((c) => [c.name, c.arguments])).toEqual([
      ["write", { path: "123", content: '{"a": 1}', mode: 420 }],
    ]);
  });

  it("JSON-decodes non-string parameters when they parse, keeps them raw when they do not", () => {
    // No tools declared → no string args → every value decodes-if-parses.
    const call =
      '<tool_call>\n<function=write>\n<parameter=path>\n123\n</parameter>\n<parameter=flag>true</parameter>\n<parameter=note>  plain words  </parameter>\n</function>\n</tool_call>';
    const out = runHealer(call);
    expect(out.calls[0]!.arguments).toEqual({ path: 123, flag: true, note: "  plain words  " });
  });

  it("buildStringArgsResolver indexes top-level type:string parameter names per tool", () => {
    const resolve = buildStringArgsResolver([WRITE_TOOL, READ_TOOL]);
    expect(resolve("write")).toEqual(new Set(["path", "content"]));
    expect(resolve("read")).toEqual(new Set(["path"]));
    expect(resolve("unknown")).toEqual(new Set());
    expect(buildStringArgsResolver()("any")).toEqual(new Set());
    expect(buildStringArgsResolver([])("any")).toEqual(new Set());
  });
});

describe("InbandToolCallHealer — the honesty discipline (never swallow)", () => {
  it("shows a singular section that parses as no call as literal text (tags included)", () => {
    const literal = "Wrap calls like <tool_call>name and args</tool_call> in replies.";
    const out = runHealer(literal);
    expect(out.visible).toBe(literal);
    expect(out.calls).toEqual([]);
  });

  it("flushes an unterminated section as literal text (opener included)", () => {
    const cut = "<tool_call>\n<function=bash>\n<parameter=command>\necho par";
    const out = runHealer(cut);
    expect(out.visible).toBe(cut);
    expect(out.calls).toEqual([]);
  });

  it("flushes a partial opener held back at stream end as literal content (never was a tag)", () => {
    const healer = new InbandToolCallHealer(buildStringArgsResolver([]));
    expect(healer.push("prose and <tool_c")).toEqual({ content: "prose and " });
    expect(healer.finish().content).toBe("<tool_c");
    // A stray close tag outside any section is plain text, never a closer.
    expect(runHealer("ends with </tool_call> stray").visible).toBe("ends with </tool_call> stray");
  });

  it("withholds bytes while inside a section (no premature text), then heals on close", () => {
    const healer = new InbandToolCallHealer(buildStringArgsResolver([]));
    expect(healer.push("ok <tool_call>\n<function=bash>")).toEqual({ content: "ok " });
    expect(healer.push("\n<parameter=command>\necho x\n</parameter>")).toEqual({});
    expect(healer.push("\n</function>\n</tool_call>done")).toEqual({ content: "done" });
    const tail = healer.finish();
    expect(tail.content).toBeUndefined();
    expect(tail.calls.map((c) => [c.name, c.arguments])).toEqual([["bash", { command: "echo x" }]]);
  });

  it("keeps a <br/> inside a parameter value from becoming a phantom call (singular sections scan no elements)", () => {
    const html =
      '<tool_call>\n<function=write>\n<parameter=content>\nline one<br/>line two<img src="x.png" />\n</parameter>\n</function>\n</tool_call>';
    const out = runHealer(html, [WRITE_TOOL]);
    expect(out.visible).toBe("");
    expect(out.calls.map((c) => [c.name, c.arguments])).toEqual([
      ["write", { content: 'line one<br/>line two<img src="x.png" />' }],
    ]);
  });
});

/** Ids are freshly minted UUIDs per run — equivalence compares everything BUT them. */
function normalize(out: { visible: string; calls: ToolCall[] }): { visible: string; calls: unknown[] } {
  return { visible: out.visible, calls: out.calls.map((c) => ({ name: c.name, arguments: c.arguments })) };
}

describe("InbandToolCallHealer — chunk equivalence (doc 134 paradigm)", () => {
  const rich =
    'Before prose.\n<tool_call>\n<function=bash>\n<parameter=command>\necho one\n</parameter>\n</function>\n</tool_call>\nMid <tool_call>literal words</tool_call> text.\n<tool_calls><read path="/tmp/x" /></tool_calls>\nAfter.';
  const cut = "<tool_call>\n<function=bash>\n<parameter=command>\necho par";

  it("every two-way split and a byte-by-byte push yield the same visible text and calls as a single push", () => {
    const wholeRich = runHealer(rich);
    expect(wholeRich.visible).toBe(
      "Before prose.\n\nMid <tool_call>literal words</tool_call> text.\n\nAfter.",
    );
    expect(normalize(wholeRich)).toEqual({
      visible: wholeRich.visible,
      calls: [
        { name: "bash", arguments: { command: "echo one" } },
        { name: "read", arguments: { path: "/tmp/x" } },
      ],
    });
    const wholeCut = runHealer(cut);
    expect(wholeCut.visible).toBe(cut);
    expect(wholeCut.calls).toEqual([]);
    for (const input of [rich, cut, `${rich}\n${cut}`]) {
      const whole = runHealer(input);
      for (let i = 1; i < input.length; i++) {
        expect(normalize(runHealerChunks([input.slice(0, i), input.slice(i)])), `split at ${i}`).toEqual(normalize(whole));
      }
      expect(normalize(runHealerChunks([...input]))).toEqual(normalize(whole));
    }
  });
});

describe("InbandToolCallHealer — the honest cap (unclosed section over budget)", () => {
  it("releases an oversized unclosed section as literal text and disables healing for the rest of the stream", () => {
    const healer = new InbandToolCallHealer(buildStringArgsResolver([]), 50);
    expect(healer.push("<tool_call>\n<function=bash>\n")).toEqual({});
    const degraded = healer.push("x".repeat(60));
    expect(degraded.content).toBe("<tool_call>\n<function=bash>\n" + "x".repeat(60));
    // Disabled lane: later bytes pass through verbatim — even a section that
    // WOULD have healed (诚实降级，永不静默丢，也不再赌一个失控段).
    expect(healer.push("</tool_call>\nmore <tool_call>")).toEqual({ content: "</tool_call>\nmore <tool_call>" });
    const tail = healer.finish();
    expect(tail.content).toBeUndefined();
    expect(tail.calls).toEqual([]);
  });
});

describe("resolveHealInbandToolCalls — model-derived default, explicit override both ways", () => {
  const base = { apiKey: "k", baseURL: "https://x/v1" } as const;
  it("qwen-named models default the lane on", () => {
    expect(resolveHealInbandToolCalls({ ...base, model: "qwen3-coder" })).toBe(true);
    expect(resolveHealInbandToolCalls({ ...base, model: "Qwen3-Coder-30B" })).toBe(true);
  });
  it("non-qwen models stay off", () => {
    expect(resolveHealInbandToolCalls({ ...base, model: "deepseek-v4-flash" })).toBe(false);
    expect(resolveHealInbandToolCalls({ ...base, model: "glm-4.6" })).toBe(false);
  });
  it("an explicit flag beats the model default in BOTH directions", () => {
    expect(resolveHealInbandToolCalls({ ...base, model: "qwen3-coder", healInbandToolCalls: false })).toBe(false);
    expect(resolveHealInbandToolCalls({ ...base, model: "deepseek-v4-flash", healInbandToolCalls: true })).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Engine wiring (openai-engine.ts): the healer sits AFTER the think peel on
// both faces — streaming streamOnce (content path) and non-streaming
// generateOnce. Healed calls ride the done message's toolCalls (ModelStreamEvent
// has no tool event), appended after any structured delta.tool_calls through
// the one id dedupe.
// ─────────────────────────────────────────────────────────────────────────────
function sseBody(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

describe("调研 137 B1 — engine integration", () => {
  it("streaming: a leaked block split across content deltas heals into done.toolCalls; visible text keeps only the prose", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      status: 200,
      body: sseBody([
        'data: {"choices":[{"delta":{"content":"I\'ll read it.\\n"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"<tool_ca"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"ll>\\n<function=read>\\n<para"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"meter=path>\\n/tmp/report.md\\n</parameter>\\n</function>\\n</tool_"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"call>\\nDone."}}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    })) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "qwen3-coder" },
      { fetch: fakeFetch },
    );
    const text: string[] = [];
    let done: any;
    for await (const ev of model.stream!({ systemPrompt: "s", messages: [], tools: [READ_TOOL] })) {
      if (ev.type === "text_delta") text.push(ev.text);
      else done = ev.message;
    }
    expect(text.join("")).toBe("I'll read it.\n\nDone.");
    expect(done.content).toBe("I'll read it.\n\nDone.");
    expect(done.toolCalls.length).toBe(1);
    expect(done.toolCalls[0].name).toBe("read");
    expect(done.toolCalls[0].arguments).toEqual({ path: "/tmp/report.md" });
    expect(done.content).not.toContain("<tool_call>");
  });

  it("non-streaming generateOnce heals the same leaked block", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              role: "assistant",
              content: "Checking.\n<tool_call>\n<function=read>\n<parameter=path>\n/tmp/x\n</parameter>\n</function>\n</tool_call>",
            },
          },
        ],
      }),
    })) as unknown as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "qwen3-coder" },
      { fetch: fakeFetch },
    );
    const msg = await model.generate({ systemPrompt: "s", messages: [], tools: [READ_TOOL] });
    expect(msg.content).toBe("Checking.\n");
    expect(msg.toolCalls!.length).toBe(1);
    expect(msg.toolCalls![0]!.name).toBe("read");
    expect(msg.toolCalls![0]!.arguments).toEqual({ path: "/tmp/x" });
  });

  it("lane off (explicit false on a qwen model): the leaked markup stays byte-identical visible text", async () => {
    const leaked = "Note: <tool_call>not a call here</tool_call> end";
    const fakeFetch = (async () => ({
      ok: true,
      status: 200,
      body: sseBody([
        `data: {"choices":[{"delta":{"content":${JSON.stringify(leaked)}}}]}\n\n`,
        "data: [DONE]\n\n",
      ]),
    })) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "qwen3-coder", healInbandToolCalls: false },
      { fetch: fakeFetch },
    );
    const text: string[] = [];
    let done: any;
    for await (const ev of model.stream!({ systemPrompt: "s", messages: [], tools: [READ_TOOL] })) {
      if (ev.type === "text_delta") text.push(ev.text);
      else done = ev.message;
    }
    expect(text.join("")).toBe(leaked);
    expect(done.content).toBe(leaked);
    expect(done.toolCalls).toBeUndefined();
  });

  it("lane off (non-qwen model, no flag): plain content is byte-identical, no healing machinery", async () => {
    const prose = "<tool_call>mentioned in prose</tool_call> stays visible";
    const fakeFetch = (async () => ({
      ok: true,
      status: 200,
      body: sseBody([
        `data: {"choices":[{"delta":{"content":${JSON.stringify(prose)}}}]}\n\n`,
        "data: [DONE]\n\n",
      ]),
    })) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "deepseek-v4-flash" },
      { fetch: fakeFetch },
    );
    let done: any;
    const text: string[] = [];
    for await (const ev of model.stream!({ systemPrompt: "s", messages: [], tools: [] })) {
      if (ev.type === "text_delta") text.push(ev.text);
      else done = ev.message;
    }
    expect(text.join("")).toBe(prose);
    expect(done.content).toBe(prose);
    expect(done.toolCalls).toBeUndefined();
  });
});
