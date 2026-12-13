// Omp 调研（第 7 轮，41-omp-kimi-code）两个 M 级件的 TDD 面：
//   1. output budget —— completion 预算 = effectiveWindow − 占用 − reserve
//      （Omp output-budget.ts 形），已在 admissionClip 落地（ω-2b I1-d）；
//      本轮补两块：usage-anchor 校准进 clip 值（占用数取实测而非估算）+
//      「余量连地板都装不下 → 请求发出前先压缩」（而非 400 后被动爬梯）。
//   2. tier-reasoning —— thinking 块整体省略作为 pre-tier-0 的免费压缩层
//      （Omp shake 的 reasoning elision 段）：request-only 投影，持久化历史
//      逐字节不动（M24「模型可见 ≠ 持久化」），最旧优先、近 K 轮保留。
import { describe, it, expect } from "vitest";
import {
  runAgentLoop,
  CLEARED_MARKER,
  REASONING_ELIDED_PREFIX,
  elideReasoning,
} from "../src/index.js";
import type {
  AgentMessage,
  AgentState,
  AssistantMessage,
  LoopEvent,
  ModelClient,
  ModelInput,
  ModelUsage,
} from "../src/index.js";
import type { Tool } from "../src/index.js";

type ScriptStep =
  | { readonly kind: "ok"; readonly content: string; readonly usage?: ModelUsage }
  | { readonly kind: "toolcall"; readonly id: string; readonly usage?: ModelUsage };

function scriptedModel(
  steps: readonly ScriptStep[],
): ModelClient & { calls: number; inputs: ModelInput[] } {
  let calls = 0;
  const inputs: ModelInput[] = [];
  const client: ModelClient & { calls: number; inputs: ModelInput[] } = {
    modelId: "scripted",
    get calls() {
      return calls;
    },
    get inputs() {
      return inputs;
    },
    async generate(input: ModelInput): Promise<AssistantMessage> {
      inputs.push(input);
      const step = steps[calls];
      calls += 1;
      if (step === undefined) throw new Error("scripted responses exhausted");
      if (step.usage !== undefined) input.onUsage?.({ ...step.usage });
      if (step.kind === "toolcall") {
        return { role: "assistant", content: "", toolCalls: [{ id: step.id, name: "echo", arguments: { text: step.id } }] };
      }
      return { role: "assistant", content: step.content };
    },
  };
  return client;
}

const state = (messages: AgentMessage[], tools: readonly Tool[] = []): AgentState => ({
  systemPrompt: "s",
  messages,
  tools,
  status: "idle",
});

const ECHO: Tool = {
  name: "echo",
  description: "trivial",
  parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  execute: async (args) => ({ content: String((args as { text?: string }).text ?? "") }),
};

const bigText = (chars: number): string => "x".repeat(chars);

async function drain(gen: AsyncGenerator<LoopEvent, unknown>): Promise<LoopEvent[]> {
  const events: LoopEvent[] = [];
  for (;;) {
    const r = await gen.next();
    if (r.done) return events;
    events.push(r.value);
  }
}

// ---------------------------------------------------------------------------
// 纯函数面：elideReasoning
// ---------------------------------------------------------------------------

const reasoningMsg = (content: string, reasoning: string): AgentMessage => ({
  role: "assistant",
  content,
  ...(reasoning !== "" ? { reasoning } : {}),
});

describe("elideReasoning — the pre-tier-0 reasoning elision tier (pure)", () => {
  it("elides the OLDEST reasoning past keepRecent, keeps the recent window verbatim", () => {
    const messages: AgentMessage[] = [
      { role: "user", content: "go" },
      reasoningMsg("a1", bigText(5_000)),
      reasoningMsg("a2", bigText(4_000)),
      reasoningMsg("a3", bigText(3_000)),
      reasoningMsg("a4", bigText(2_000)),
      { role: "user", content: "tail" },
    ];
    const out = elideReasoning(messages, { keepRecent: 3 });
    expect(out.elided).toBe(2);
    // Oldest two elided with the frozen marker; a3/a4 + user tail untouched.
    expect((out.messages[1] as AssistantMessage).reasoning).toBe(`${REASONING_ELIDED_PREFIX} — 5000 chars]`);
    expect((out.messages[2] as AssistantMessage).reasoning).toBe(`${REASONING_ELIDED_PREFIX} — 4000 chars]`);
    expect(out.messages[3]).toBe(messages[3]);
    expect(out.messages[4]).toBe(messages[4]);
    // Pure: the input list is not mutated.
    expect(messages[1]).toEqual(reasoningMsg("a1", bigText(5_000)));
  });

  it("skips reasoning below minChars and is idempotent on already-elided markers", () => {
    // ω-3b stub floor: nothing after the LAST assistant degrades — the
    // trailing assistant anchors the floor so the candidates are open.
    const messages: AgentMessage[] = [
      reasoningMsg("small", bigText(100)),
      reasoningMsg("big", bigText(2_000)),
      { role: "user", content: "tail" },
      reasoningMsg("recent", bigText(9_000)),
    ];
    const once = elideReasoning(messages, { keepRecent: 0 });
    expect(once.elided).toBe(1);
    expect((once.messages[0] as AssistantMessage).reasoning).toBe("x".repeat(100));
    const twice = elideReasoning(once.messages, { keepRecent: 0 });
    expect(twice.elided).toBe(0);
    expect(twice.messages).toBe(once.messages);
  });

  it("stops as soon as the reasoning-aware estimate fits the budget", () => {
    const messages: AgentMessage[] = [
      reasoningMsg("a1", bigText(4_000)),
      reasoningMsg("a2", bigText(4_000)),
      reasoningMsg("a3", bigText(4_000)),
      reasoningMsg("a4", bigText(4_000)),
      { role: "user", content: "tail" },
      reasoningMsg("recent", bigText(4_000)),
    ];
    // fitsTokens generous enough that TWO elisions (2000 tokens) suffice —
    // the protected trailing block still counts toward the estimate.
    const out = elideReasoning(messages, { keepRecent: 0, fitsTokens: 3_100 });
    expect(out.elided).toBe(2);
    expect((out.messages[2] as AssistantMessage).reasoning).toBe(bigText(4_000));
    expect((out.messages[3] as AssistantMessage).reasoning).toBe(bigText(4_000));
  });

  it("messages without reasoning pass through by reference", () => {
    const messages: AgentMessage[] = [
      { role: "user", content: "go" },
      reasoningMsg("a", bigText(2_000)),
      { role: "user", content: "tail" },
    ];
    const out = elideReasoning(messages, { keepRecent: 0 });
    expect(out.messages[0]).toBe(messages[0]);
    expect(out.messages[2]).toBe(messages[2]);
  });
});

// ---------------------------------------------------------------------------
// Item 1 —— output budget：usage-anchor 校准 + 地板命中先压缩
// ---------------------------------------------------------------------------

describe("Omp r7 item 1 — the admission clip's budget arithmetic", () => {
  it("the clip value uses the USAGE-ANCHORED occupancy, not the char estimate", async () => {
    // Turn 1 reports a real usage row (promptTokens 53_000 at messageCount 2);
    // the char estimate alone is ~20 tokens. Turn 2's clip must be
    // window − ANCHOR occupancy − reserve — the anchor number, proving the
    // budget rides actual usage, not the estimate.
    const model = scriptedModel([
      { kind: "toolcall", id: "c1", usage: { promptTokens: 53_000, completionTokens: 10 } as ModelUsage },
      { kind: "ok", content: "done" },
    ]);
    await drain(
      runAgentLoop(state([{ role: "user", content: "go" }], [ECHO]), model, {
        maxTurns: 3,
        gates: { todo: false, verify: false },
        compaction: { contextWindowTokens: 64_000, windowMode: "shared" },
      }),
    );
    const clip = model.inputs[1]?.maxTokens;
    expect(clip).toBeDefined();
    // 64_000 − (53_000 + ~2 trailing) − 8_192 ≈ 2_806 — an order of magnitude
    // the char estimate (~20 tokens → no clip at all) can never produce.
    expect(clip).toBeGreaterThan(2_700);
    expect(clip).toBeLessThanOrEqual(64_000 - 53_000 - 8_192);
  });

  it("a floor-hit room (raw clip < MIN_CLIP) compacts BEFORE the request, not after a 400", async () => {
    // ~222_000 units ≈ ~55_5xx tokens: ≥ threshold (51_200) but below the
    // immediate band (59_392) → turn top parks pendingCompaction; the shared
    // arm's raw room = 64_000 − 55_5xx − 8_192 < MIN_CLIP (1_024) → the NEW
    // floor signal fires doCompact(turn,"immediate") BEFORE the request.
    // Tier-0 clears the 72_000-char tool result (index 1, cutoff 4) →
    // occupancy lands under the threshold → the request goes out UNCAPPED.
    const FLOOR_MESSAGES = (): AgentMessage[] => [
      { role: "user", content: "seed" },
      { role: "tool", toolCallId: "c0", name: "echo", content: bigText(72_000) },
      { role: "assistant", content: "ack" },
      { role: "user", content: "mid" },
      { role: "assistant", content: "mid2" },
      { role: "user", content: bigText(50_000) },
      { role: "user", content: bigText(50_000) },
      { role: "user", content: bigText(50_000) },
      { role: "user", content: "filler" },
      { role: "user", content: "go" },
    ];
    const model = scriptedModel([{ kind: "ok", content: "done" }]);
    const events = await drain(
      runAgentLoop(state(FLOOR_MESSAGES()), model, {
        maxTurns: 2,
        gates: { todo: false, verify: false },
        compaction: { contextWindowTokens: 64_000, windowMode: "shared", keepRecent: 6 },
      }),
    );
    // The compaction fired at turn top — BEFORE model_call_started.
    const compactedIdx = events.findIndex((e) => e.type === "compacted");
    const callIdx = events.findIndex((e) => e.type === "model_call_started");
    expect(compactedIdx).toBeGreaterThanOrEqual(0);
    expect(compactedIdx).toBeLessThan(callIdx);
    const compacted = events[compactedIdx];
    if (compacted?.type === "compacted") {
      expect(compacted.tier).toBe(0);
      expect(compacted.trigger).toBe("immediate");
      expect(compacted.afterTokens).toBeLessThan(compacted.beforeTokens);
    }
    // The request rode the POST-compact occupancy: under the threshold → no
    // clip at all (the full default budget — compaction bought it back).
    expect(model.inputs[0]?.maxTokens).toBeUndefined();
    // The tier-0 clear observably landed (the marker is in the request).
    const toolMsg = model.inputs[0]?.messages.find((m) => m.role === "tool");
    expect(toolMsg && toolMsg.role === "tool" && toolMsg.content.startsWith(CLEARED_MARKER)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Item 2 —— tier-reasoning：request-only 的 thinking 整体省略
// ---------------------------------------------------------------------------

describe("Omp r7 item 2 — tier-reasoning (request-only whole elision)", () => {
  // ~211_000 content units ≈ ~52_8xx tokens ≥ threshold 51_200；两条旧
  // assistant 各带 5_000 字符 reasoning（occupancy 估算不计 reasoning——压力
  // 来自 content），elide 后 decision 占用 ≈ 52_8xx − 2_500 < 51_200 →
  // 免费层独自救回，压缩不再触发。keepRecent 2（定制：默认 6 会把 a2 也
  // 划进保留窗）——「近 K 轮保留」的可配置面正是这个字段。
  const REASONING_MESSAGES = (): AgentMessage[] => [
    { role: "user", content: "seed" },
    reasoningMsg("a1", bigText(5_000)),
    reasoningMsg("a2", bigText(5_000)),
    { role: "user", content: bigText(70_000) },
    { role: "user", content: bigText(70_000) },
    { role: "user", content: bigText(70_000) },
    reasoningMsg("recent", bigText(3_000)),
    { role: "user", content: "go" },
  ];

  it("arms the elision projection: old reasoning becomes the frozen marker, recent kept, history byte-identical", async () => {
    const seed = REASONING_MESSAGES();
    const s = state(structuredClone(seed));
    const model = scriptedModel([{ kind: "ok", content: "done" }]);
    const events = await drain(
      runAgentLoop(s, model, {
        maxTurns: 2,
        gates: { todo: false, verify: false },
        compaction: { contextWindowTokens: 64_000, reasoningElision: true, keepRecent: 2 },
      }),
    );
    // The tier fired — observably.
    const elided = events.filter((e) => e.type === "reasoning_elided");
    expect(elided).toHaveLength(1);
    if (elided[0]?.type === "reasoning_elided") {
      expect(elided[0].elided).toBe(2);
      expect(elided[0].elidedTokens).toBeGreaterThan(0);
    }
    // The cheapest tier won: no compaction fired at all.
    expect(events.filter((e) => e.type === "compacted")).toHaveLength(0);
    // The model saw markers on the two OLD assistant messages…
    const sent = model.inputs[0]?.messages ?? [];
    const a1 = sent.find((m) => m.role === "assistant" && m.content === "a1") as AssistantMessage | undefined;
    const a2 = sent.find((m) => m.role === "assistant" && m.content === "a2") as AssistantMessage | undefined;
    expect(a1?.reasoning).toBe(`${REASONING_ELIDED_PREFIX} — 5000 chars]`);
    expect(a2?.reasoning).toBe(`${REASONING_ELIDED_PREFIX} — 5000 chars]`);
    // …the RECENT assistant (inside the keep window) keeps its reasoning…
    const recent = sent.find((m) => m.role === "assistant" && m.content === "recent") as AssistantMessage | undefined;
    expect(recent?.reasoning).toBe(bigText(3_000));
    // …the request's reasoning bytes actually shrank (context shrink)…
    const sentReasoningChars = sent.reduce((n, m) => n + (m.role === "assistant" ? (m.reasoning?.length ?? 0) : 0), 0);
    expect(sentReasoningChars).toBe(2 * `${REASONING_ELIDED_PREFIX} — 5000 chars]`.length + 3_000);
    // …while the PERSISTED history (state.messages — the JSONL source)
    // keeps the full reasoning, byte-identical (M24 pin).
    expect(s.messages.slice(0, seed.length)).toEqual(seed);
  });

  it("absent the flag, requests carry the full reasoning (status-quo bytes)", async () => {
    const model = scriptedModel([{ kind: "ok", content: "done" }]);
    const events = await drain(
      runAgentLoop(state(REASONING_MESSAGES()), model, {
        maxTurns: 2,
        gates: { todo: false, verify: false },
        compaction: { contextWindowTokens: 64_000, keepRecent: 6 },
      }),
    );
    expect(events.filter((e) => e.type === "reasoning_elided")).toHaveLength(0);
    const sent = model.inputs[0]?.messages ?? [];
    const a1 = sent.find((m) => m.role === "assistant" && m.content === "a1") as AssistantMessage | undefined;
    expect(a1?.reasoning).toBe(bigText(5_000));
  });
});
