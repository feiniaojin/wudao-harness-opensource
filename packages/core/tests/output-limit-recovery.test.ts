// 夜移 013 — 输出上限恢复梯（nudge-only）：真 CC 的 tiered max_output_tokens
// recovery（query.ts:1188-1256 escalate→nudge×3→surface）针对 wudao 架构的
// 适配。关键取舍：wudao 的截断 assistant 在 loop.ts 已入史（append-only、
// 前缀纯增长），因此**放弃** tier-1 的「同请求升档重试」（那需要弹掉已入史
// 消息）；阶梯退为纯 append 的续写 nudge——「从中断处继续、拆小步骤」至多
// maxNudges 次（默认 3，连续计数：任一非 length 干净轮清零），escalation
// 变为 nudge 呼叫的可选 maxTokens 提升（LoopOptions 供给，缺省不开——盲目
// 64k 会在 DeepSeek 这类硬上限提供方 400）。恢复耗尽返回新终态
// reason:"output_limit"。M70 边界不动：length+tool_calls 走既有守卫。
import { describe, it, expect } from "vitest";
import { runAgentLoop, buildTool } from "../src/index.js";
import { OUTPUT_LIMIT_NUDGE, DEFAULT_OUTPUT_LIMIT_NUDGES } from "../src/loop/loop.js";
import type { AgentState, AssistantMessage, LoopEvent, ModelClient, ModelInput, Terminal } from "../src/index.js";

/** Scripted model that records every request's input (deep enough for the
 *  prefix-stability assertion; the loop never mutates what it handed out). */
function recordingModel(responses: readonly AssistantMessage[]): ModelClient & { inputs: ModelInput[]; calls: number } {
  const inputs: ModelInput[] = [];
  let calls = 0;
  return {
    get inputs() {
      return inputs;
    },
    get calls() {
      return calls;
    },
    async generate(input: ModelInput): Promise<AssistantMessage> {
      inputs.push({ ...input, messages: input.messages.map((m) => ({ ...m })) });
      calls += 1;
      const r = responses[calls - 1];
      if (!r) throw new Error("scripted responses exhausted");
      return r;
    },
  };
}

async function drain(gen: AsyncGenerator<LoopEvent, Terminal>): Promise<{ events: LoopEvent[]; terminal: Terminal }> {
  const events: LoopEvent[] = [];
  for (;;) {
    const r = await gen.next();
    if (r.done) return { events, terminal: r.value };
    events.push(r.value);
  }
}

const state = (): AgentState => ({
  systemPrompt: "s",
  messages: [{ role: "user", content: "write a long report" }],
  tools: [],
  status: "idle",
});

const truncated = (text: string): AssistantMessage => ({ role: "assistant", content: text, stopReason: "length" });
const done = (text: string): AssistantMessage => ({ role: "assistant", content: text });

describe("output-limit recovery ladder (夜移 013, nudge-only)", () => {
  it("default ON: a length-truncated text answer gets ONE nudge, the continuation completes, history is pure-append", async () => {
    const model = recordingModel([truncated("partial answ"), done("partial answer: finished")]);
    const st = state();
    const { events, terminal } = await drain(runAgentLoop(st, model, { maxTurns: 5 }));

    // The nudge happened: two calls, one nudge event, canonical text in history.
    expect(model.calls).toBe(2);
    const nudges = events.filter((e) => e.type === "output_limit_recovery" && e.kind === "nudge");
    expect(nudges).toHaveLength(1);
    expect(OUTPUT_LIMIT_NUDGE).toContain("从中断处继续");
    expect(st.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    const nudgeMsg = st.messages[2];
    expect(nudgeMsg && nudgeMsg.role === "user" ? nudgeMsg.content : "").toBe(OUTPUT_LIMIT_NUDGE);
    // Recovered: normal completion, the final message is the completed one.
    expect(terminal.reason).toBe("completed");
    expect(terminal.finalMessage?.content).toBe("partial answer: finished");
    expect(events.at(-1)?.type).toBe("turn_finished");
  });

  it("escalateTo: the continuation call carries the raised cap (the first call had none); the nudge event reports it", async () => {
    const model = recordingModel([truncated("p"), done("d")]);
    const { events } = await drain(runAgentLoop(state(), model, { maxTurns: 5, outputLimitRecovery: { escalateTo: 8192 } }));
    expect(model.inputs[0]?.maxTokens).toBeUndefined();
    expect(model.inputs[1]?.maxTokens).toBe(8192);
    const nudge = events.find((e) => e.type === "output_limit_recovery" && e.kind === "nudge");
    expect(nudge).toMatchObject({ kind: "nudge", maxTokens: 8192 });
  });

  // 0.5.7 — 分级阶梯（用户令：默认 32k，撞限后 48k→64k→96k→128k）。
  // 三个契约：逐级爬升、干净轮回落、窗口装不下时取能装下的档。
  it("ladder: consecutive length-stops climb one rung at a time", async () => {
    const model = recordingModel([truncated("p1"), truncated("p2"), done("done")]);
    const { events } = await drain(
      runAgentLoop(state(), model, {
        maxTurns: 8,
        outputLimitRecovery: { ladder: [48_000, 64_000, 96_000, 128_000] },
      }),
    );
    expect(model.inputs[0]?.maxTokens).toBeUndefined();
    expect(model.inputs[1]?.maxTokens).toBe(48_000);
    expect(model.inputs[2]?.maxTokens).toBe(64_000);
    const nudges = events.filter((e) => e.type === "output_limit_recovery" && e.kind === "nudge");
    expect(nudges.map((e) => (e.type === "output_limit_recovery" ? e.maxTokens : undefined))).toEqual([48_000, 64_000]);
  });

  it("ladder: a clean TOOL turn resets the climb — the next truncation starts again at rung 0", async () => {
    // length → nudge(48k) → clean tool turn (resets) → length → nudge(48k),
    // NOT 64k: a non-truncated turn means the model made progress another
    // way, so the episode is over (same discipline as the nudge counter).
    const echo = buildTool({
      name: "echo",
      description: "echo",
      parameters: { type: "object", properties: {} },
      isReadOnly: () => true,
      isConcurrencySafe: () => true,
      isDestructive: () => false,
      isOpenWorld: () => false,
      async execute() {
        return { content: "ok" };
      },
    });
    const callTool = (): AssistantMessage => ({
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "echo", arguments: {} }],
    });
    const model = recordingModel([truncated("p1"), callTool(), truncated("p2"), done("d")]);
    const st = { ...state(), tools: [echo] };
    const { events } = await drain(
      runAgentLoop(st, model, {
        maxTurns: 12,
        outputLimitRecovery: { ladder: [48_000, 64_000, 96_000, 128_000] },
      }),
    );
    const caps = (events.filter((e) => e.type === "output_limit_recovery" && e.kind === "nudge") as { maxTokens?: number }[]).map((e) => e.maxTokens);
    // Two episodes, each starting at rung 0 — never a 64k second episode.
    expect(caps).toEqual([48_000, 48_000]);
  });

  // 0.5.7 — 窗口收缩（服务端把 1M 降到 200K）时，阶梯自身也要收缩：
  // 输出不许吃掉超过 1/4 的窗口，否则既易 400 也易频繁压缩。
  it("ladder: a shrunken window prunes the rungs (no rung above window × 25%)", async () => {
    // 200K window → only ≤50K rungs survive → the ladder is effectively [48K].
    const model = recordingModel([truncated("p1"), truncated("p2"), truncated("p3"), done("d")]);
    const { events } = await drain(
      runAgentLoop(state(), model, {
        maxTurns: 12,
        compaction: { contextWindowTokens: 200_000 },
        outputLimitRecovery: { ladder: [48_000, 64_000, 96_000, 128_000] },
      }),
    );
    const caps = (events.filter((e) => e.type === "output_limit_recovery" && e.kind === "nudge") as { maxTokens?: number }[]).map((e) => e.maxTokens);
    // 200K × 0.25 = 50K → 48K is the only admissible rung, and it repeats.
    expect(caps.every((c) => c === undefined || c <= 50_000)).toBe(true);
    expect(caps).toContain(48_000);
  });

  // 窗口 1M 时四档全部可用（回归：份额过滤不能误伤正常大窗）。
  it("ladder: a 1M window keeps the full ladder available", async () => {
    const model = recordingModel([truncated("p1"), truncated("p2"), done("d")]);
    const { events } = await drain(
      runAgentLoop(state(), model, {
        maxTurns: 10,
        compaction: { contextWindowTokens: 1_000_000 },
        outputLimitRecovery: { ladder: [48_000, 64_000, 96_000, 128_000] },
      }),
    );
    const caps = (events.filter((e) => e.type === "output_limit_recovery" && e.kind === "nudge") as { maxTokens?: number }[]).map((e) => e.maxTokens);
    expect(caps).toEqual([48_000, 64_000]);
  });

  it("ladder: with a tight window only the rungs that actually FIT are used", async () => {
    // window 60k → nothing above 60k fits, so the climb tops out at 48k
    const model = recordingModel([truncated("p1"), truncated("p2"), truncated("p3"), done("d")]);
    const { events } = await drain(
      runAgentLoop(state(), model, {
        maxTurns: 10,
        compaction: { contextWindowTokens: 60_000 },
        outputLimitRecovery: { ladder: [48_000, 64_000, 96_000, 128_000] },
      }),
    );
    const caps = (events.filter((e) => e.type === "output_limit_recovery" && e.kind === "nudge") as { maxTokens?: number }[]).map((e) => e.maxTokens);
    // No rung above the window is ever handed out.
    expect(caps.every((c) => c === undefined || c <= 60_000)).toBe(true);
  });

  it("NO default escalation: absent outputLimitRecovery, the continuation goes out with maxTokens undefined", async () => {
    const model = recordingModel([truncated("p"), done("d")]);
    await drain(runAgentLoop(state(), model, { maxTurns: 5 }));
    expect(model.inputs[1]?.maxTokens).toBeUndefined();
  });

  it("exhaustion: an always-truncating model gets exactly maxNudges+1 calls, then the typed terminal; episodes reset on a clean turn", async () => {
    expect(DEFAULT_OUTPUT_LIMIT_NUDGES).toBe(3);
    const model = recordingModel([truncated("a"), truncated("b"), truncated("c"), truncated("d")]);
    const { events, terminal } = await drain(runAgentLoop(state(), model, { maxTurns: 10 }));
    expect(model.calls).toBe(4); // 1 original + 3 nuded continuations
    expect(events.filter((e) => e.type === "output_limit_recovery" && e.kind === "nudge")).toHaveLength(3);
    expect(events.some((e) => e.type === "output_limit_recovery" && e.kind === "exhausted")).toBe(true);
    expect(terminal.reason).toBe("output_limit");
    expect(terminal.finalMessage?.content).toBe("d");
  });

  it("maxNudges: 0 is the opt-out — single call, no nudges, still the typed terminal", async () => {
    const model = recordingModel([truncated("only")]);
    const { events, terminal } = await drain(runAgentLoop(state(), model, { maxTurns: 5, outputLimitRecovery: { maxNudges: 0 } }));
    expect(model.calls).toBe(1);
    expect(events.filter((e) => e.type === "output_limit_recovery")).toHaveLength(0);
    expect(terminal.reason).toBe("output_limit");
  });

  it("episode reset: any non-length turn — including a TOOL turn — restores the full nudge budget", async () => {
    // Burn the entire budget (3 nudges), bridge with a successful tool-call
    // turn, then truncate again: the 4th nudge fires ONLY if the tool turn
    // reset the episode. Without the reset this run ends output_limit at
    // call 5 with 3 nudges.
    const noop = buildTool({
      name: "noop",
      description: "bridge turn",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => ({ content: "ok" }),
    });
    const model = recordingModel([
      truncated("a"),
      truncated("b"),
      truncated("c"),
      { role: "assistant", content: "bridging", toolCalls: [{ id: "t1", name: "noop", arguments: {} }] },
      truncated("d"),
      done("end"),
    ]);
    const st: AgentState = { ...state(), tools: [noop] };
    const { events, terminal } = await drain(runAgentLoop(st, model, { maxTurns: 10 }));
    expect(model.calls).toBe(6);
    expect(events.filter((e) => e.type === "output_limit_recovery" && e.kind === "nudge")).toHaveLength(4);
    expect(terminal.reason).toBe("completed");
  });

  it("M70 boundary: a length-truncated TOOL call takes the guard path — no nudge, no output_limit events", async () => {
    const model = recordingModel([
      { role: "assistant", content: "", stopReason: "length", toolCalls: [{ id: "t1", name: "noop", arguments: {} }] },
      done("recovered"),
    ]);
    const st: AgentState = { ...state(), tools: [] };
    const { events } = await drain(runAgentLoop(st, model, { maxTurns: 3 }));
    expect(events.some((e) => e.type === "output_limit_recovery")).toBe(false);
    expect(st.messages.some((m) => m.role === "user" && m.content === OUTPUT_LIMIT_NUDGE)).toBe(false);
    expect(model.calls).toBe(2);
  });

  it("prefix stability: the nudge is pure-append — the first request's message array is a byte-prefix of the second's", async () => {
    const model = recordingModel([truncated("p"), done("d")]);
    await drain(runAgentLoop(state(), model, { maxTurns: 5 }));
    const first = JSON.stringify(model.inputs[0]?.messages ?? []);
    const second = JSON.stringify(model.inputs[1]?.messages ?? []);
    // "array A is a byte-prefix of array B": strip A's closing bracket.
    expect(second.startsWith(first.slice(0, -1))).toBe(true);
    expect(second.length).toBeGreaterThan(first.length);
  });

  it("maxTurns boundary: the turn budget caps the ladder — exhausted terminal, not max_turns", async () => {
    const model = recordingModel([truncated("a"), truncated("b")]);
    const { events, terminal } = await drain(runAgentLoop(state(), model, { maxTurns: 2 }));
    expect(model.calls).toBe(2); // original + 1 nudge; turn+1 would exceed maxTurns
    expect(terminal.reason).toBe("output_limit");
    expect(events.some((e) => e.type === "output_limit_recovery" && e.kind === "exhausted")).toBe(true);
  });
});

// 调研 141 #4（goose 3f455b0fc）— output-limit 的 reasoning-consumed 子分类：
// 输出预算被推理思考烧尽而未产答案时（finish_reason=length 且本轮 reasoning
// tokens 占输出侧大头），机械面 013/033 阶梯已覆盖（升档/回落/伪装溢出改道），
// 但对用户的分类告知此前缺失——用户看到空/截断回答不知道是「reasoning 吃光了
// 预算」还是别的故障。判定：截断轮 usage 的 reasoning 占比 > 60%（自定阈值，
// goose 补丁无数字阈——其分类是内容形）；耗尽事件携带 additive 标注
// reasoningConsumed，通知面据此换分类文案与指引；非该形态文案不变。
import { isReasoningConsumedOutputLimit, REASONING_CONSUMED_SHARE } from "../src/loop/loop.js";

/** Scripted model that fires the loop's onUsage with a synthetic row before
 *  returning the scripted response (the provider-simulation pattern — the
 *  loop overwrites input.onUsage, so the row must be DELIVERED through it). */
function usageModel(responses: readonly AssistantMessage[], usages: readonly object[]): ModelClient {
  let calls = 0;
  return {
    async generate(input: ModelInput): Promise<AssistantMessage> {
      const u = usages[calls];
      if (u !== undefined) input.onUsage?.(u as never);
      calls += 1;
      const r = responses[calls - 1];
      if (!r) throw new Error("scripted responses exhausted");
      return r;
    },
  };
}

const row = (completionTokens: number, reasoningTokens?: number) => ({
  promptTokens: 1_000, cacheHitTokens: 0, cacheMissTokens: 1_000,
  completionTokens, ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
});

describe("reasoning-consumed classification (调研 141 #4, goose 3f455b0fc)", () => {
  it("pure predicate: >60% of the output side classifies; ≤60%, absent or zero reasoning does not", () => {
    expect(REASONING_CONSUMED_SHARE).toBe(0.6);
    expect(isReasoningConsumedOutputLimit(7_000, 8_000)).toBe(true); // 87.5%
    expect(isReasoningConsumedOutputLimit(9_000, 3_000)).toBe(true); // gateway exclusive form: reasoning outside completion → ratio capped at 1
    expect(isReasoningConsumedOutputLimit(4_000, 8_000)).toBe(false); // 50%
    expect(isReasoningConsumedOutputLimit(6_000, 10_000)).toBe(false); // exactly 60% — strict majority only
    expect(isReasoningConsumedOutputLimit(undefined, 8_000)).toBe(false); // provider reports no reasoning
    expect(isReasoningConsumedOutputLimit(0, 8_000)).toBe(false);
  });

  it("exhausted + reasoning-heavy truncated turn → the exhausted event carries reasoningConsumed", async () => {
    const model = usageModel([truncated("a"), truncated("b")], [row(8_000, 7_000), row(8_000, 7_000)]);
    const { events, terminal } = await drain(runAgentLoop(state(), model, { maxTurns: 2 }));
    expect(terminal.reason).toBe("output_limit");
    const exhausted = events.find((e) => e.type === "output_limit_recovery" && e.kind === "exhausted");
    expect(exhausted).toMatchObject({ kind: "exhausted", reasoningConsumed: true });
  });

  it("exhausted + reasoning share NOT over the threshold → no field (original copy shape)", async () => {
    const model = usageModel([truncated("a"), truncated("b")], [row(8_000, 4_000), row(8_000, 4_000)]);
    const { events } = await drain(runAgentLoop(state(), model, { maxTurns: 2 }));
    const exhausted = events.find((e) => e.type === "output_limit_recovery" && e.kind === "exhausted");
    expect(exhausted && "reasoningConsumed" in exhausted).toBe(false);
  });

  it("exhausted + usage WITHOUT reasoning tokens (provider does not report) → no field", async () => {
    const model = usageModel([truncated("a"), truncated("b")], [row(8_000), row(8_000)]);
    const { events } = await drain(runAgentLoop(state(), model, { maxTurns: 2 }));
    const exhausted = events.find((e) => e.type === "output_limit_recovery" && e.kind === "exhausted");
    expect(exhausted && "reasoningConsumed" in exhausted).toBe(false);
  });

  it("the classification rides EXHAUSTED only — nudge events stay field-free even when the truncated call was reasoning-heavy", async () => {
    const model = usageModel([truncated("a"), truncated("b")], [row(8_000, 7_000), row(8_000, 7_000)]);
    const { events } = await drain(runAgentLoop(state(), model, { maxTurns: 2 }));
    const nudge = events.find((e) => e.type === "output_limit_recovery" && e.kind === "nudge");
    expect(nudge && "reasoningConsumed" in nudge).toBe(false);
  });

  it("the exhausted seam reads the LAST (truncated continuation) call's usage, not the episode's first", async () => {
    // First truncation reasoning-heavy, final continuation reasoning-light →
    // the classification must follow the truncated turn that settled the run.
    const model = usageModel([truncated("a"), truncated("b")], [row(8_000, 7_000), row(8_000, 1_000)]);
    const { events } = await drain(runAgentLoop(state(), model, { maxTurns: 2 }));
    const exhausted = events.find((e) => e.type === "output_limit_recovery" && e.kind === "exhausted");
    expect(exhausted && "reasoningConsumed" in exhausted).toBe(false);
  });
});
