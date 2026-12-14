// 调研 139 C11（codex 9b04ebb905 "Send queued steers in the first request
// after auto-compaction" 同形钉测）—— 压缩 await 窗口的 steer 补发语义。
//
// 我方 C3 结构（steering 队列 × 压缩轮界）已等价实现该语义：loop 的轮内
// 顺序是「轮顶压缩检查（tier-2 摘要是一次真实 model.generate await）→
// beforeModelCall → model_call_started → steering drain → 模型输入构建」。
// steer 在压缩摘要 await 期间入队 → drain 位于 await 之后 → 压缩完成后的
// 第一个模型请求必然携带它。codex #66531 修的正是这个缝（压缩期间入队的
// steer 被丢弃、follow-up 请求不含它）；本文件把我方语义钉死，回归时静默
// 漂移立刻红。
//
// 剧本（codex steer_during_compaction_is_sent_after_compaction 的 wudao 对位）：
//   stream 调用 1（turn 1）：大文本 + echo 工具调用 → 占用越过 immediate 线；
//   turn 2 轮顶：immediate 压缩 → tier-2 摘要走 model.generate（主调用走
//   stream，两者天然分流）——停泊到测试放行，制造确定性的压缩 await 窗口；
//   停泊期间：steer 入队（= 压缩 await 窗口内到达）；
//   放行摘要 → 压缩落地 → drain 取走 steer → stream 调用 2 = 压缩完成后
//   的第一个模型请求。
//
// 断言族（不丢 / 不重复 / 不早于压缩完成）：
//   · 恰好 2 次主请求（stream）+ 1 次摘要请求（generate）——codex 三请求对位；
//   · steer 只出现在压缩后第一个主请求的 user 消息里，恰好一次（摘要请求
//     与压缩前的主请求都不含——全请求面计数，不重复也不丢失）；
//   · 携带 steer 的请求同时携带 [compacted summary]——该请求的字节是压缩
//     后状态构建的（「不早于压缩完成」的结构证明）；
//   · 队列清空、steered 事件恰好一次（带原文）、compacted（tier 2）在场。
//
// 夹具范式抄 r3-steer-exit-boundary.test.ts（gated model + userQueue +
// runAgentLoop 直驱）——steering 语义族的既有惯例。
import { describe, it, expect } from "vitest";
import { runAgentLoop, buildTool, SUMMARY_MARKER } from "../src/index.js";
import type { ModelClient, ModelInput, ModelStreamEvent } from "../src/ports/model-client.js";
import type { AgentState, AssistantMessage, LoopEvent, Terminal } from "../src/index.js";

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------

/** 双面脚本模型：主请求走 stream()（脚本响应，永不停泊）；压缩摘要走
 *  generate()（summarizeSpan 的专用通道，querySource:"summarizer"）——
 *  停泊到测试放行，制造确定性的压缩 await 窗口（r3 gated() 的记账式放行：
 *  release 先于停泊到达也不丢）。所有请求的输入逐字记账，供「不丢/不重/
 *  不早于」三面断言。 */
function compactionWindowModel(mainResponses: readonly AssistantMessage[]): {
  model: ModelClient;
  mainInputs: ModelInput[];
  summaryInputs: ModelInput[];
  summaryParked: () => boolean;
  releaseSummary: () => void;
} {
  const mainInputs: ModelInput[] = [];
  const summaryInputs: ModelInput[] = [];
  const parked: Array<() => void> = [];
  let credits = 0;
  const model: ModelClient = {
    async generate(input: ModelInput): Promise<AssistantMessage> {
      summaryInputs.push({ ...input, messages: [...input.messages], tools: [...input.tools] });
      if (credits > 0) credits -= 1;
      else await new Promise<void>((resolveP) => { parked.push(resolveP); });
      return { role: "assistant", content: "压缩摘要：任务推进与工具证据的确定性回放。" };
    },
    async *stream(input: ModelInput): AsyncGenerator<ModelStreamEvent> {
      mainInputs.push({ ...input, messages: [...input.messages], tools: [...input.tools] });
      const r = mainResponses[mainInputs.length - 1];
      if (!r) throw new Error("scripted responses exhausted");
      yield { type: "done", message: r };
    },
  };
  return {
    model,
    mainInputs,
    summaryInputs,
    summaryParked: () => parked.length > 0,
    releaseSummary: () => { const r = parked.shift(); if (r !== undefined) r(); else credits += 1; },
  };
}

/** 带来源窥视的用户 steering 队列（驱动层 lanes.ts peekNext 的测试面）。 */
function userQueue(): { take(): string | undefined; peekNext(): { text: string; source: "user" | "machine" } | undefined; push(t: string): void; size(): number } {
  const items: string[] = [];
  return {
    take: () => items.shift(),
    peekNext: () => (items[0] === undefined ? undefined : { text: items[0], source: "user" as const }),
    push: (t) => { items.push(t); },
    size: () => items.length,
  };
}

/** 合法形态的种子历史：纯文本（无大 tool result——tier-0/1 只碰 tool 消息，
 * 纯文本占用才能确定性地落到 tier-2 的 LLM 摘要臂）。24K chars ≈ 6K token，
 * 低于 8K 触发线（turn 1 轮顶不压、不武装 pending）。 */
function seededState(): AgentState {
  return {
    systemPrompt: "s",
    messages: [
      { role: "user", content: "do the long task" },
      { role: "assistant", content: "S".repeat(24_000) },
      { role: "user", content: "continue" },
    ],
    tools: [],
    status: "idle",
  };
}

const echoTool = buildTool({
  name: "echo",
  description: "echo",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  async execute() { return { content: "ok" }; },
});

async function drain(gen: AsyncGenerator<LoopEvent, Terminal>): Promise<{ events: LoopEvent[]; terminal: Terminal }> {
  const events: LoopEvent[] = [];
  for (;;) {
    const { done, value } = await gen.next();
    if (done) return { events, terminal: value };
    events.push(value);
  }
}

const tick = () => new Promise((r) => setTimeout(r, 5));
async function until(cond: () => boolean, what: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await tick();
  }
}

/** 主脚本：turn 1 大文本（80K chars ≈ 20K token）+ 工具调用——占用推过
 *  immediate 线（≈26K ≥ 8K 触发线 + 8192 缓冲带）；turn 2（压缩后第一个
 *  请求）终答。 */
const mainScript: readonly AssistantMessage[] = [
  { role: "assistant", content: "W".repeat(80_000), toolCalls: [{ id: "c1", name: "echo", arguments: {} }] },
  { role: "assistant", content: "final answer", stopReason: "end_turn" },
];

const userTexts = (input: ModelInput | undefined): string[] =>
  (input?.messages ?? []).filter((m) => m.role === "user").map((m) => String((m as { content: string }).content));

describe("139 C11 — 压缩 await 窗口的 steer 补发（codex 9b04ebb905 同形）", () => {
  it("steer 在压缩摘要 await 窗口内到达：压缩后第一个模型请求补发——不丢、恰好一次、不早于压缩完成", async () => {
    const q = userQueue();
    const fake = compactionWindowModel(mainScript);
    const state = seededState();
    state.tools = [echoTool];
    const run = drain(runAgentLoop(state, fake.model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      steering: q,
      // 窗 10K → 触发线 0.8×10K = 8K；immediate 线 = 8K + 8192 = 16_192。
      // zeroLlmDigest:false = 强制 LLM 摘要臂（digest 缺省 TRUE 会跳过
      // model.generate，await 窗口就不存在了）。
      compaction: { contextWindowTokens: 10_000, keepRecent: 2, zeroLlmDigest: false },
    }));
    // turn 1 完成（大文本 + echo）→ turn 2 轮顶 immediate 压缩 → 摘要停泊。
    await until(fake.summaryParked, "compaction summarizer parked (the await window)");
    // 停泊即压缩 await 窗口打开：此刻 steer 入队（codex 测试的 "old steer"）。
    q.push("old steer");
    expect(q.size()).toBe(1);
    // 窗口期间零主请求补发（drain 在 await 之后）——压缩前只有第一次主请求。
    expect(fake.mainInputs).toHaveLength(1);
    expect(userTexts(fake.mainInputs[0])).not.toContain("old steer");
    // 放行摘要：压缩落地 → drain 取走 steer → 压缩后第一个主请求发出。
    fake.releaseSummary();
    const { events, terminal } = await run;

    expect(terminal.reason).toBe("completed");
    // 请求面：恰好 2 次主请求 + 1 次摘要请求（codex 三请求对位）。
    expect(fake.mainInputs).toHaveLength(2);
    expect(fake.summaryInputs).toHaveLength(1);
    // 不丢 + 不重复：全请求面恰好一次（摘要请求、压缩前主请求都不含）。
    const allRequests = [...fake.mainInputs, ...fake.summaryInputs];
    const occurrences = allRequests.reduce(
      (n, inp) => n + userTexts(inp).filter((t) => t === "old steer").length, 0,
    );
    expect(occurrences).toBe(1);
    expect(userTexts(fake.mainInputs[1])).toContain("old steer");
    // 不早于压缩完成：携带 steer 的请求同时携带压缩摘要标记——它的字节是
    // 压缩后状态构建的（压缩前主请求无标记）。
    expect(userTexts(fake.mainInputs[1]).some((t) => t.startsWith(SUMMARY_MARKER))).toBe(true);
    expect(userTexts(fake.mainInputs[0]).some((t) => t.startsWith(SUMMARY_MARKER))).toBe(false);
    expect(fake.summaryInputs[0]?.messages.some((m) => m.role === "user" && m.content.startsWith(SUMMARY_MARKER))).toBe(false);
    // 事件面：compacted（tier 2）在场、steered 恰好一次带原文、无 steer_held。
    const compacted = events.filter((e): e is Extract<LoopEvent, { type: "compacted" }> => e.type === "compacted");
    expect(compacted).toHaveLength(1);
    expect(compacted[0]?.tier).toBe(2);
    const steered = events.filter((e): e is Extract<LoopEvent, { type: "steered" }> => e.type === "steered");
    expect(steered).toHaveLength(1);
    expect(steered[0]?.text).toBe("old steer");
    expect(events.some((e) => e.type === "steer_held")).toBe(false);
    // 队列清空（消费而非持留）。
    expect(q.size()).toBe(0);
  });

  it("多 steer 同窗叠加：同窗到达的两条都在压缩后第一个请求里、按提交序、各恰好一次", async () => {
    const q = userQueue();
    const fake = compactionWindowModel(mainScript);
    const state = seededState();
    state.tools = [echoTool];
    const run = drain(runAgentLoop(state, fake.model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      steering: q,
      compaction: { contextWindowTokens: 10_000, keepRecent: 2, zeroLlmDigest: false },
    }));
    await until(fake.summaryParked, "compaction summarizer parked (the await window)");
    // 同一个压缩 await 窗口内叠加两条。
    q.push("old steer");
    q.push("second steer in the same window");
    expect(fake.mainInputs).toHaveLength(1);
    fake.releaseSummary();
    const { events, terminal } = await run;

    expect(terminal.reason).toBe("completed");
    expect(fake.mainInputs).toHaveLength(2);
    expect(fake.summaryInputs).toHaveLength(1);
    // 两条都在压缩后第一个主请求里，按提交序排列。
    const first = userTexts(fake.mainInputs[1]);
    const order = first.filter((t) => t === "old steer" || t === "second steer in the same window");
    expect(order).toEqual(["old steer", "second steer in the same window"]);
    // 全请求面各恰好一次（不丢、不重）。
    const allRequests = [...fake.mainInputs, ...fake.summaryInputs];
    for (const text of ["old steer", "second steer in the same window"]) {
      const n = allRequests.reduce((acc, inp) => acc + userTexts(inp).filter((t) => t === text).length, 0);
      expect(n).toBe(1);
    }
    const steered = events.filter((e): e is Extract<LoopEvent, { type: "steered" }> => e.type === "steered");
    expect(steered.map((e) => e.text)).toEqual(["old steer", "second steer in the same window"]);
    expect(q.size()).toBe(0);
  });
});
