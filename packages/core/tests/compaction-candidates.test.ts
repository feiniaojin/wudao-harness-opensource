// 调研引入弧 R1（MiniMax Code 对比 §2.3 + §4 R1，docs/research/
// 34-minimax-code-comparison.md）——「摘要器塞不下」候选阶梯的确定性验收。
// 全部确定性：脚本化/静态模型，无网络。七件（任务书 TDD 清单）：
//   1. 闭包切分：call+results 成组，边界永不拆对。
//   2. 保护集：含 user 的闭包 + closure 0 在每个候选里存活。
//   3. middle-out：删除序从中间起、向两侧交替。
//   4. 二分：fits 可注入，断言调用次数 O(log n) 且结果 fitting。
//   5. 阶梯端到端（summarizeSpan + 脚本模型）：3×帽 span → 摘要输入 ≤ 帽、
//      含最新 user 与头部、配对完整；tier2Compact 落盘 summary 形状不变。
//   6. hmin：病态 span → 最小查询候选就是摘要输入。
//   7. REGRESSION：帽内 span → replay 输入与改动前逐字节相同（h0 直通）。
import { describe, it, expect } from "vitest";
import {
  buildHistoryClosures,
  protectedClosures,
  middleOutOrder,
  buildMiddleDeletionCandidate,
  buildAllToolResultsCandidate,
  buildMinimalQueryCandidate,
  selectSummaryCandidate,
  SUMMARY_TOOL_RESULT_MARKER,
} from "../src/compaction/compaction-candidates.js";
import { isSyntheticUserNote } from "../src/loop/synthetic-user-notes.js";
import {
  OUTPUT_LIMIT_NUDGE,
  EMPTY_FINAL_NUDGE,
  TURN_RECOVERY_NOTE,
  CONTENT_FILTER_GUIDANCE,
} from "../src/loop/loop-synthetics.js";
import { messageCharLength } from "../src/compaction/compaction-estimation.js";
import { summarizeSpan } from "../src/compaction/compaction-summarizer.js";
import { tier2Compact } from "../src/compaction/compaction.js";
import { SUMMARY_MARKER } from "../src/compaction/compaction-markers.js";
import type { AgentMessage } from "../src/types.js";
import type { ModelClient, ModelInput } from "../src/ports/model-client.js";

/** 脚本化记录模型：捕获每次 ModelInput，回一条固定回复。 */
function recordingModel(reply = "S"): ModelClient & { inputs: ModelInput[] } {
  const inputs: ModelInput[] = [];
  return {
    inputs,
    async generate(input: ModelInput) {
      inputs.push(input);
      return { role: "assistant", content: reply };
    },
  };
}

const chars = (ms: readonly AgentMessage[]): number => ms.reduce((n, m) => n + messageCharLength(m), 0);

/** 一轮工具往返：assistant(toolCalls) + 对应 tool 结果。 */
function round(id: number, resultChars = 200): AgentMessage[] {
  return [
    {
      role: "assistant",
      content: `thinking ${id}`,
      toolCalls: [{ id: `c${id}`, name: "read_file", arguments: { path: `f${id}.ts` } }],
      stopReason: "tool_calls",
    },
    { role: "tool", toolCallId: `c${id}`, name: "read_file", content: `r${id}-`.repeat(resultChars / 3) },
  ];
}

// 混合历史：user → round(0) → assistant 文本 → round(1) → user → round(2)。
const mixedHistory: AgentMessage[] = [
  { role: "user", content: "task: fix the parser" },
  ...round(0),
  { role: "assistant", content: "the parser bug is in tokenize()", stopReason: "stop" },
  ...round(1),
  { role: "user", content: "also add tests" },
  ...round(2),
];

// ---------------------------------------------------------------------------
// 1 — 闭包切分
// ---------------------------------------------------------------------------

describe("R1 closures", () => {
  it("groups assistant tool_call + its results into ONE closure; boundaries never split a pair", () => {
    const closures = buildHistoryClosures(mixedHistory);
    // 7 条消息 → user | round0(assistant+tool) | assistant 文本 | round1 | user | round2 = 6 个闭包。
    expect(closures).toHaveLength(6);
    expect(closures.map((c) => c.messageIndexes)).toEqual([
      [0],           // user
      [1, 2],        // round 0：call + result 不可拆
      [3],           // assistant 纯文本
      [4, 5],        // round 1
      [6],           // user
      [7, 8],        // round 2
    ]);
    // 每个闭包内部都不以未配对的 tool 结果独立存在：含 tool 消息的闭包必含其 assistant。
    for (const c of closures) {
      const roles = c.messageIndexes.map((i) => mixedHistory[i]!.role);
      if (roles.includes("tool")) {
        expect(roles[0]).toBe("assistant");
        const head = mixedHistory[c.messageIndexes[0]!]!;
        expect(head.role === "assistant" && (head.toolCalls?.length ?? 0) > 0).toBe(true);
      }
    }
  });

  it("a tool result whose toolCallId does NOT belong to the preceding assistant starts its own closure", () => {
    const stray: AgentMessage[] = [
      ...round(0),
      { role: "tool", toolCallId: "other", name: "read_file", content: "orphan" },
    ];
    const closures = buildHistoryClosures(stray);
    expect(closures.map((c) => c.messageIndexes)).toEqual([[0, 1], [2]]);
  });
});

// ---------------------------------------------------------------------------
// 2 — 保护集
// ---------------------------------------------------------------------------

describe("R1 protection", () => {
  it("closures containing a USER message plus closure 0 are protected and survive EVERY candidate", () => {
    const closures = buildHistoryClosures(mixedHistory);
    const prot = protectedClosures(mixedHistory, closures);
    // closure 0（首闭包，恰含 user）+ 下标 4（"also add tests" 的 user 闭包）。
    expect([...prot].sort((a, b) => a - b)).toEqual([0, 4]);
    expect(prot.has(0)).toBe(true);
    expect(prot.has(4)).toBe(true);

    // hall：结果清空但每条消息（含 user 与头部）原位存活。
    const hall = buildAllToolResultsCandidate(mixedHistory).messages;
    expect(hall).toHaveLength(mixedHistory.length);
    expect(hall[0]).toBe(mixedHistory[0]);
    expect(hall[6]).toBe(mixedHistory[6]);

    // hmid：删到只剩保护集也保留 user 闭包 + closure 0。
    const onlySkeleton = buildMiddleDeletionCandidate(mixedHistory, () => false);
    expect(onlySkeleton).toBeUndefined(); // 连保护集都塞不下 → undefined
    const fitsWhenSmall = buildMiddleDeletionCandidate(mixedHistory, (ms) => ms.length <= 5);
    expect(fitsWhenSmall).toBeDefined();
    // 保留的消息必须全部来自保护闭包。
    const keptRoles = fitsWhenSmall!.map((m) => m.role);
    expect(keptRoles).toContain("user");
    expect(fitsWhenSmall![0]).toBe(mixedHistory[0]);
  });
});

// ---------------------------------------------------------------------------
// 3 — middle-out 序
// ---------------------------------------------------------------------------

describe("R1 middle-out order", () => {
  it("starts at the middle and alternates outward", () => {
    // 7 个未保护闭包 10..16：middle = 下标 3（值 13），然后 12,14,11,15,10,16。
    expect(middleOutOrder([10, 11, 12, 13, 14, 15, 16])).toEqual([13, 12, 14, 11, 15, 10, 16]);
    // 偶数个：8 个，middle = floor(7/2)=3（值 23），交替 22,24,21,25,20。
    expect(middleOutOrder([20, 21, 22, 23, 24, 25, 26, 27])).toEqual([23, 22, 24, 21, 25, 20, 26, 27]);
    expect(middleOutOrder([])).toEqual([]);
    expect(middleOutOrder([7])).toEqual([7]);
  });
});

// ---------------------------------------------------------------------------
// 4 — 二分查找
// ---------------------------------------------------------------------------

describe("R1 binary search", () => {
  it("finds a fitting prefix in O(log n) fits() calls — not one per deletion step", () => {
    // 60 个未保护 assistant 文本轮（每个 ~100 字符）+ 受保护的 user 闭包在首尾。
    const messages: AgentMessage[] = [
      { role: "user", content: "head task" },
    ];
    for (let i = 0; i < 60; i += 1) {
      messages.push({ role: "assistant", content: `bulk ${i} `.repeat(20) });
    }
    messages.push({ role: "user", content: "latest ask" });

    let calls = 0;
    const budget = 1500; // chars 预算：总 ~12000+，需要删掉大多数中段轮。
    const candidate = buildMiddleDeletionCandidate(messages, (ms) => {
      calls += 1;
      return chars(ms) <= budget;
    });
    expect(candidate).toBeDefined();
    expect(chars(candidate!)).toBeLessThanOrEqual(budget);
    // 二分与「逐闭包向上线性扫描」产出**同一**最短 fitting 删除前缀（单调性
    // 保证首达即最短）；差异只在调用次数——线性要 ~数十次 fits()，二分 ≤9。
    // R1 评审修复项 (b)：删掉旧注释里「结果可能短于线性等价物」的错误暗示。
    expect(calls).toBeLessThanOrEqual(9);
    // 受保护闭包存活：head task 与 latest ask 都在。
    const texts = candidate!.map((m) => m.content);
    expect(texts).toContain("head task");
    expect(texts).toContain("latest ask");
    // 删的是中段：candidate 比「线性删除等价物」（同一预算下的逐闭包删除）不长。
    //（同预算 fitting 的最短前缀必 ≤ 任何 fitting 的删除集大小——这里以结果 fitting 断言代表。）
  });
});

// ---------------------------------------------------------------------------
// 5 — 阶梯端到端（summarizeSpan，脚本模型）
// ---------------------------------------------------------------------------

describe("R1 ladder end-to-end via summarizeSpan", () => {
  it("a span of 3x the cap: summarizer input <= cap, carries the LATEST user message and the head, pairs complete", async () => {
    const trace: { tier?: string } = {};
    // 3× 帽的 span：user 开头 + 大量工具轮（bulk 在结果里）+ 最新 user。
    const span: AgentMessage[] = [{ role: "user", content: "original task: migrate the auth module" }];
    for (let i = 0; i < 30; i += 1) span.push(...round(i, 2400));
    span.push({ role: "user", content: "LATEST ask: finish the migration" });
    expect(chars(span)).toBeGreaterThan(72000);

    const model = recordingModel();
    await summarizeSpan({ systemPrompt: "s", tools: [], messages: span }, model, undefined, trace);
    const sent = model.inputs[0]!.messages;
    // 尾指令之外全部 ≤ 帽。
    const replay = sent.slice(0, -1);
    expect(chars(replay)).toBeLessThanOrEqual(24000);
    // 最新 user 与头部都在。
    const texts = replay.map((m) => (m.role === "user" ? m.content : ""));
    expect(texts).toContain("original task: migrate the auth module");
    expect(texts).toContain("LATEST ask: finish the migration");
    // 配对完整：每个 assistant toolCalls 后紧跟全部对应 tool 结果，且序列
    // 绝不以未配对的 assistant toolCalls 结尾。
    for (let i = 0; i < replay.length; i += 1) {
      const m = replay[i]!;
      if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
        for (const tc of m.toolCalls) {
          const answered = replay.slice(i + 1).some(
            (r) => r.role === "tool" && r.toolCallId === tc.id,
          );
          expect(answered, `call ${tc.id} must be paired with its result`).toBe(true);
        }
      }
    }
    expect(trace.tier).toBe("hall");
    // 请求投影：源 span 不被改写（append-only 不变量——阶梯只动摘要器读到的那份）。
    expect(span.find((m) => m.role === "tool")!.content).not.toContain(SUMMARY_TOOL_RESULT_MARKER);
  });

  it("hmid fires when even cleared tool results exceed the cap (bulk lives in assistant text)", async () => {
    const trace: { tier?: string } = {};
    const span: AgentMessage[] = [{ role: "user", content: "original task" }];
    for (let i = 0; i < 25; i += 1) {
      span.push(...round(i, 50));
      span.push({ role: "assistant", content: `narrative ${i} `.repeat(400), stopReason: "stop" });
    }
    span.push({ role: "user", content: "final ask" });
    expect(chars(span)).toBeGreaterThan(72000);

    const model = recordingModel();
    await summarizeSpan({ systemPrompt: "s", tools: [], messages: span }, model, undefined, trace);
    const replay = model.inputs[0]!.messages.slice(0, -1);
    expect(chars(replay)).toBeLessThanOrEqual(24000);
    expect(trace.tier).toBe("hmid");
    // 头尾 user 都活着（保护闭包）。
    const texts = replay.map((m) => (m.role === "user" ? m.content : ""));
    expect(texts).toContain("original task");
    expect(texts).toContain("final ask");
  });

  it("tier2Compact persists the summary through the NORMAL path — shape unchanged (SUMMARY_MARKER head, single boundary message)", async () => {
    const span: AgentMessage[] = [{ role: "user", content: "task 0 " + "z".repeat(3000) }];
    for (let i = 0; i < 20; i += 1) span.push(...round(i, 1500));
    span.push({ role: "user", content: "go" });
    span.push({ role: "assistant", content: "final answer" });
    const model = recordingModel("SUMMARY BODY");
    const out = await tier2Compact(span, model, { keepRecent: 1, zeroLlmDigest: false });
    expect(out).not.toBeNull();
    const summaryMsg = out!.messages[0]!;
    expect(summaryMsg.role).toBe("user");
    expect(summaryMsg.content.startsWith(SUMMARY_MARKER)).toBe(true);
    expect(summaryMsg.content).toContain("SUMMARY BODY");
    // 落盘消息里没有请求级标记——阶梯是 REQUEST-ONLY。
    expect(summaryMsg.content).not.toContain(SUMMARY_TOOL_RESULT_MARKER);
    // 源历史不被改写。
    expect(span.find((m) => m.role === "tool")!.content).not.toBe(SUMMARY_TOOL_RESULT_MARKER);
  });
});

// ---------------------------------------------------------------------------
// 6 — hmin（病态角）
// ---------------------------------------------------------------------------

describe("R1 hmin", () => {
  it("a pathological span whose protected closures alone exceed the cap: the minimal-query candidate IS the summarizer input", async () => {
    const trace: { tier?: string } = {};
    // 唯一的真实 user 消息本身超帽 → hall 清不完、hmid 删不掉（保护闭包），
    // hmin 成为唯一活路。
    const hugeQuery = "q".repeat(30000);
    const span: AgentMessage[] = [
      { role: "user", content: hugeQuery },
      ...round(0, 2000),
      ...round(1, 2000),
      ...round(2, 2000),
    ];
    const model = recordingModel();
    await summarizeSpan({ systemPrompt: "s", tools: [], messages: span }, model, undefined, trace);
    const sent = model.inputs[0]!.messages;
    expect(trace.tier).toBe("hmin");
    // 摘要输入 = 那条 user + 尾指令，别无其他。
    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual({ role: "user", content: hugeQuery });
  });

  it("genuine means: not a SUMMARY_MARKER message, not an internalContinuation injection, not blank", () => {
    const span: AgentMessage[] = [
      { role: "user", content: `${SUMMARY_MARKER} frozen prior summary` },
      { role: "user", content: "[internal] continue slice 3", internalContinuation: { sliceIndex: 3 } },
      { role: "user", content: "   " },
      ...round(0, 100),
    ];
    expect(buildMinimalQueryCandidate(span)).toBeUndefined();
    const withGenuine = [...span, { role: "user" as const, content: "real question" }];
    expect(buildMinimalQueryCandidate(withGenuine)).toEqual([{ role: "user", content: "real question" }]);
    // 取最新：两条 genuine 时取靠后那条。
    const two = [...withGenuine, { role: "user" as const, content: "newer question" }];
    expect(buildMinimalQueryCandidate(two)).toEqual([{ role: "user", content: "newer question" }]);
  });
});

// ---------------------------------------------------------------------------
// 7 — REGRESSION：帽内 span 逐字节原样（h0 直通）
// ---------------------------------------------------------------------------

describe("R1 regression — under-cap spans", () => {
  it("replay input is byte-identical to the pre-R1 shape (h0: every message kept, same references)", async () => {
    const fitting: AgentMessage[] = [
      { role: "user", content: "q" },
      ...round(0, 100),
      { role: "assistant", content: "done", stopReason: "stop" },
    ];
    const model = recordingModel();
    const trace: { tier?: string } = {};
    await summarizeSpan({ systemPrompt: "s", tools: [], messages: fitting }, model, undefined, trace);
    const sent = model.inputs[0]!.messages.slice(0, -1);
    // 长度、顺序、逐条同引用（无任何投影/替换发生）。
    expect(sent).toHaveLength(fitting.length);
    for (let i = 0; i < fitting.length; i += 1) expect(sent[i]).toBe(fitting[i]);
    expect(trace.tier).toBe("h0");
  });

  it("hall is idempotent: a cleared result is not re-cleared (bytes stable across repeated projections)", () => {
    const once = buildAllToolResultsCandidate(mixedHistory);
    const twice = buildAllToolResultsCandidate(once.messages);
    expect(twice.trimmedResultCount).toBe(0);
    expect(twice.messages).toEqual(once.messages);
    // 标记保真：toolCallId/name/isError 原样，仅 content 换标记。
    const clearedTool = once.messages.find((m) => m.role === "tool")!;
    expect(clearedTool.content).toBe(SUMMARY_TOOL_RESULT_MARKER);
    expect(clearedTool.toolCallId).toBe("c0");
  });

  it("cache-cost declaration (M24): an over-cap ladder turn keeps system/tools bytes and message 0 verbatim — the drift starts at the first rewritten/deleted byte, never byte 0", async () => {
    const span: AgentMessage[] = [{ role: "user", content: "head task (closure 0)" }];
    for (let i = 0; i < 30; i += 1) span.push(...round(i, 2400));
    const model = recordingModel();
    await summarizeSpan({ systemPrompt: "SP", tools: [{ name: "t", description: "d", parameters: { type: "object", properties: {} } }], messages: span }, model);
    const sent = model.inputs[0]!;
    // 系统提示词与工具表逐字节不变（阶梯只动 messages 区）。
    expect(sent.systemPrompt).toBe("SP");
    expect(sent.tools).toEqual([{ name: "t", description: "d", parameters: { type: "object", properties: {} } }]);
    // closure 0 受保护 → 消息 0 原引用存活（冷转从第一个被改写/删除的字节起，
    // 不是从 byte 0 起）。
    expect(sent.messages[0]).toBe(span[0]);
    expect(sent.messages[0]!.content).toBe("head task (closure 0)");
  });
});

// ---------------------------------------------------------------------------
// R1 评审修复——hmid 复合 hall 输出 + 真实用户判据拒合成注入
// ---------------------------------------------------------------------------

describe("R1 review fix 1 — hmid composes on hall's output", () => {
  it("middle deletion runs on the CLEARED history: far fewer deletions than on the original, and surviving rounds keep the marker form", () => {
    // 12 个大结果轮 + 12 段大叙事：hall 清空后仍超帽（叙事 ~36k > 24k）→ hmid
    // 在 hall 输出上删 ~4-5 个叙事闭包即可；在原始 span 上则要删 ~16 个闭包
    //（整段工具往返被毁——评审指出的错误形状）。
    const span: AgentMessage[] = [{ role: "user", content: "original task" }];
    for (let i = 0; i < 12; i += 1) {
      span.push(...round(i, 3000));
      span.push({ role: "assistant", content: `narrative ${i} `.repeat(400), stopReason: "stop" });
    }
    span.push({ role: "user", content: "final ask" });
    expect(chars(span)).toBeGreaterThan(72000);

    const trace: { tier?: string } = {};
    const picked = selectSummaryCandidate(span, 24000, trace)!;
    expect(trace.tier).toBe("hmid");
    expect(chars(picked)).toBeLessThanOrEqual(24000);

    // 复合序证据一：幸存的 tool 结果全是标记形——hmid 若在原始 span 上删，
    // 幸存轮会保留原始结果字节。
    for (const m of picked) {
      if (m.role === "tool") expect(m.content).toBe(SUMMARY_TOOL_RESULT_MARKER);
    }
    // 复合序证据二：删除量远小于「在原始 span 上做同样的中段删除」。
    const hmidOnOriginal = buildMiddleDeletionCandidate(
      span,
      (ms) => chars(ms) <= 24000,
    )!;
    expect(hmidOnOriginal.length).toBeGreaterThan(0);
    expect(picked.length, "hall-then-delete keeps strictly more closures than delete-on-original").toBeGreaterThan(hmidOnOriginal.length);
    // 受保护闭包存活。
    const texts = picked.map((m) => (m.role === "user" ? m.content : ""));
    expect(texts).toContain("original task");
    expect(texts).toContain("final ask");
  });

  it("terminal head-truncate fallback is its OWN tier label, not h0 (no genuine user + protected closure alone over cap)", () => {
    // 无任何真实 user；closure 0（受保护的 assistant 文本）单独超帽 → hall/
    // hmid 皆塞不下、hmin undefined → 终局头部截断，trace 标 "h0-trunc"。
    const span: AgentMessage[] = [
      { role: "assistant", content: "a".repeat(30000), stopReason: "stop" },
      ...round(0, 100),
      ...round(1, 100),
    ];
    const trace: { tier?: string } = {};
    const picked = selectSummaryCandidate(span, 24000, trace);
    expect(trace.tier).toBe("h0-trunc");
    expect(picked.length).toBeGreaterThanOrEqual(1);
    expect(picked[0]).toBe(span[0]);
  });
});

describe("R1 review fix 2 — genuine-user heuristic rejects synthetic injections", () => {
  it("the latest user-role message being a NUDGE is skipped; the genuine query beneath it is chosen", () => {
    const span: AgentMessage[] = [
      { role: "user", content: "please migrate the auth module" },
      ...round(0, 100),
      { role: "user", content: TURN_RECOVERY_NOTE },
      { role: "user", content: "[stop blocked] the stop hook requested one more turn" },
      { role: "user", content: "/compact" },
    ];
    expect(buildMinimalQueryCandidate(span)).toEqual([{ role: "user", content: "please migrate the auth module" }]);
  });

  it("the shared reject list covers the loop's synthetic families (single registry, loop/synthetic-user-notes.ts)", () => {
    for (const synthetic of [
      OUTPUT_LIMIT_NUDGE,
      EMPTY_FINAL_NUDGE,
      TURN_RECOVERY_NOTE,
      CONTENT_FILTER_GUIDANCE,
      "[prompt blocked] policy reason",
      "[stop blocked] reason",
      "[context rule api-style] keep answers terse",
      "[system note: todo board has 2 incomplete item(s) — continue working through them]",
      "[system note: your turn budget is exhausted — this is ONE final grace turn.]",
      "<system_note>\nturn budget: 5 turns left\n</system_note>",
      "[current time: 2026-12-11 23:00 +08:00 Thursday (local)]",
    ]) {
      expect(isSyntheticUserNote(synthetic), synthetic.slice(0, 40)).toBe(true);
    }
    // 真实用户输入不误伤（前缀才命中——句中出现的注入词形不算）。
    expect(isSyntheticUserNote("use the [system note: tag] sparingly")).toBe(false);
    expect(isSyntheticUserNote("fix the parser bug in tokenize()")).toBe(false);
    expect(isSyntheticUserNote("/compactly write the summary")).toBe(false); // 非 /compact 命令
  });

  it("hmin end-to-end: a nudge-tailed span still summarizes the genuine query", async () => {
    // 真实问题本身超帽（保护闭包塞不下 → hall/hmid 必败）→ hmin；尾部挂着
    // loop 的输出截断注入——旧判据会把它当「最新真实问题」选中。
    const genuine = "genuine task: port the eval suite\n" + "z".repeat(30000);
    const span: AgentMessage[] = [
      { role: "user", content: genuine },
      ...round(0, 2000),
      ...round(1, 2000),
      { role: "user", content: OUTPUT_LIMIT_NUDGE },
    ];
    const model = recordingModel();
    const trace: { tier?: string } = {};
    await summarizeSpan({ systemPrompt: "s", tools: [], messages: span }, model, undefined, trace);
    expect(trace.tier).toBe("hmin");
    const sent = model.inputs[0]!.messages;
    expect(sent[0]).toEqual({ role: "user", content: genuine });
    expect(sent.some((m) => m.content === OUTPUT_LIMIT_NUDGE)).toBe(false);
  });
});
