import { describe, expect, it } from "vitest";
import { createTaskWallBudget, formatTaskWallBudgetNote, formatTaskContextMessage, DEFAULT_DELIVERY_RESERVE_MS } from "../src/context/task-wall-budget.js";

// 「原则进系统提示词，数字进上下文」分层的运行期半边。测试面：
//   · 档位语义：0=首请求全量重述；50%/80% 各一次，全局去重；
//   · 窗口语义：压缩边界切换后 0 号档重述（sessionBudget 同款）；
//   · 文案：80% 档引用配速原则（收缩到最短可验证路径）；
//   · 注入块：机器可读 task_context，含 budget_seconds/started_at/source。
describe("task wall-clock budget", () => {
  const T0 = 1_000_000;
  const MIN = 60_000;

  it("index 0 restates the full budget on a window's first request", () => {
    const b = createTaskWallBudget(10 * MIN, T0, () => T0 + 10_000);
    const r = b.pendingReminder("w0");
    expect(r?.index).toBe(0);
    expect(r?.remainingMs).toBe(9 * MIN + 50_000);
    b.markReminderDelivered("w0", r!);
    // 同窗口不重复
    expect(b.pendingReminder("w0")).toBeUndefined();
    // 新窗口（压缩后）重述
    const again = b.pendingReminder("w1");
    expect(again?.index).toBe(0);
  });

  it("crossing 50% and 80% fires each once, globally", () => {
    let nowMs = T0;
    const b = createTaskWallBudget(10 * MIN, T0, () => nowMs);
    nowMs = T0 + 1_000;
    b.markReminderDelivered("w0", b.pendingReminder("w0")!);
    // 49%：无新档
    nowMs = T0 + 49 / 100 * 10 * MIN;
    expect(b.pendingReminder("w0")).toBeUndefined();
    // 51%：1 号档
    nowMs = T0 + 51 / 100 * 10 * MIN;
    const half = b.pendingReminder("w0");
    expect(half?.index).toBe(1);
    b.markReminderDelivered("w0", half);
    // 70%：仍无
    nowMs = T0 + 7 * MIN;
    expect(b.pendingReminder("w0")).toBeUndefined();
    // 81%：2 号档；跨窗口也不重复
    nowMs = T0 + 81 / 100 * 10 * MIN;
    const eighty = b.pendingReminder("w2");
    expect(eighty?.index).toBe(2);
    b.markReminderDelivered("w2", eighty);
    nowMs = T0 + 95 / 100 * 10 * MIN;
    expect(b.pendingReminder("w3")).toBeUndefined();
  });

  it("remaining clamps at zero and elapsed never negative", () => {
    const b = createTaskWallBudget(MIN, T0, () => T0 + 5 * MIN);
    expect(b.remainingMs()).toBe(0);
    expect(b.elapsedMs(T0 - 100)).toBe(0);
  });

  it("note copy quotes the pacing principle at 80%", () => {
    expect(formatTaskWallBudgetNote({ index: 2, remainingMs: 120_000 })).toContain("shortest verifiable path");
    expect(formatTaskWallBudgetNote({ index: 1, remainingMs: 300_000 })).toContain("half gone");
    expect(formatTaskWallBudgetNote({ index: 0, remainingMs: 600_000 })).toContain("clock tool");
  });

  it("context message is machine-readable and carries source", () => {
    const msg = formatTaskContextMessage(90_000, T0, "cli-flag");
    expect(msg).toContain('<task_context budget_seconds="90"');
    expect(msg).toContain('source="cli-flag"');
    expect(msg).toContain("started_at=");
  });

  it("rejects non-positive budgets (fail-closed)", () => {
    expect(() => createTaskWallBudget(0, T0)).toThrow();
    expect(() => createTaskWallBudget(-5, T0)).toThrow();
    expect(() => createTaskWallBudget(Number.NaN, T0)).toThrow();
  });
});

// 2026-12-09 长程弧：工具截止时间必须给交付留口。根因（Terminal-Bench
// 实测，45/45 个「以未回应工具调用结束」的会话 stdout 全为 0 字节）：
// 预算耗尽时进程正卡在一次工具调用里被外层杀掉，模型连一次交付机会都没有。
describe("task wall budget — tool deadline reserve", () => {
  const T0 = 1_000_000;
  const MIN = 60_000;

  it("caps a tool call at remaining minus the delivery reserve", () => {
    const b = createTaskWallBudget(10 * MIN, T0, () => T0 + 2 * MIN);
    expect(b.toolDeadlineMs(undefined, 2 * MIN)).toBe(6 * MIN);
  });

  it("inside the reserve window the cap is the remaining time, never the tool's own long deadline", () => {
    const b = createTaskWallBudget(10 * MIN, T0, () => T0 + 9 * MIN);
    // 剩 1 分钟 < 保留窗 2 分钟：封顶到剩余 1 分钟（不回退到 600s）
    expect(b.toolDeadlineMs(undefined, 2 * MIN)).toBe(MIN);
    // 剩 1 分钟 vs 保留窗 1 分钟：usable==0 → 用剩余 1 分钟
    expect(b.toolDeadlineMs(undefined, MIN)).toBe(MIN);
  });

  it("returns undefined only once the budget is fully gone", () => {
    const b = createTaskWallBudget(10 * MIN, T0, () => T0 + 10 * MIN);
    expect(b.toolDeadlineMs()).toBeUndefined();
  });

  it("defaults the reserve to min(DEFAULT_DELIVERY_RESERVE_MS, budget × 20%)", () => {
    // 10min 预算：20% = 2min > 120s 默认 → 用 120s
    const big = createTaskWallBudget(10 * MIN, T0, () => T0);
    expect(big.toolDeadlineMs()).toBe(10 * MIN - DEFAULT_DELIVERY_RESERVE_MS);
    // 1s 小预算：20% = 200ms < 120s → 按比例留口，不被固定保留窗吞掉
    const tiny = createTaskWallBudget(1_000, T0, () => T0);
    expect(tiny.toolDeadlineMs()).toBe(800);
  });

  it("stream hard tier never eats more than a third of the task budget", () => {
    expect(createTaskWallBudget(900_000, T0).streamHardMs()).toBe(300_000); // 900s/3 = 300s (cap)
    expect(createTaskWallBudget(600_000, T0).streamHardMs()).toBe(200_000); // 600s/3 = 200s
    expect(createTaskWallBudget(3_600_000, T0).streamHardMs()).toBe(300_000); // 1h → capped at 300s
    expect(createTaskWallBudget(1_000, T0).streamHardMs()).toBe(1_000); // floor 1s
  });

  it("a zero reserve means no reservation", () => {
    const b = createTaskWallBudget(MIN, T0, () => T0 + 10_000);
    expect(b.toolDeadlineMs(undefined, 0)).toBe(MIN - 10_000);
  });
});

// 2026-12-09 长程弧：半程零写入的交付节拍（loop 级，见 loop.ts 的
// deliveryNudged 声明）。make-doom-for-mips 11 轮全在读 vm.js、
// gpt2-codegolf 10 轮全在读二进制，预算烧光产出为零。
import { runAgentLoop } from "../src/loop/loop.js";
import { buildTool } from "../src/index.js";
import { createScriptedModel } from "../src/ports/model-client.js";
import type { AgentMessage } from "../src/types.js";

async function drainLoop(gen: AsyncGenerator<unknown, unknown>) {
  const events: unknown[] = [];
  while (true) {
    const { done, value } = await gen.next();
    if (done) return { events, terminal: value as { reason: string } };
    events.push(value);
  }
}

describe("delivery rhythm — half-budget nudge when nothing has been written", () => {
  const T0 = 1_000_000;
  const MIN = 60_000;

  it("injects the draft-first note once when half the budget is gone with zero writes", async () => {
    const readOnly = buildTool({
      name: "peek",
      description: "read-only probe",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      isReadOnly: () => true,
      execute: async () => ({ content: "some file contents" }),
    });
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "peek", arguments: {} }] },
      { role: "assistant", content: "", toolCalls: [{ id: "c2", name: "peek", arguments: {} }] },
      { role: "assistant", content: "done" },
    ]);
    const state = {
      systemPrompt: "s",
      messages: [{ role: "user", content: "go" }] as AgentMessage[],
      tools: [readOnly],
      status: "idle" as const,
    };
    // Budget already 60% elapsed → the very first model call carries the note.
    const budget = createTaskWallBudget(10 * MIN, T0, () => T0 + 6 * MIN);
    const { events, terminal } = await drainLoop(runAgentLoop(state, model, { maxTurns: 5, taskWallBudget: budget }));
    expect(terminal.reason).toBe("completed");
    const notes = events.filter((e): e is { type: string; text: string } => typeof e === "object" && e !== null && (e as { type?: string }).type === "meta_note");
    expect(notes.some((n) => n.text.includes("NOTHING has been written to the deliverable yet"))).toBe(true);
    // Once only, not on every turn.
    expect(notes.filter((n) => n.text.includes("NOTHING has been written")).length).toBe(1);
  });

  it("does not inject the draft note before the halfway mark", async () => {
    const readOnly = buildTool({
      name: "peek",
      description: "read-only probe",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      isReadOnly: () => true,
      execute: async () => ({ content: "x" }),
    });
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "peek", arguments: {} }] },
      { role: "assistant", content: "done" },
    ]);
    const state = {
      systemPrompt: "s",
      messages: [{ role: "user", content: "go" }] as AgentMessage[],
      tools: [readOnly],
      status: "idle" as const,
    };
    const budget = createTaskWallBudget(10 * MIN, T0, () => T0 + 2 * MIN);
    const { events } = await drainLoop(runAgentLoop(state, model, { maxTurns: 5, taskWallBudget: budget }));
    const notes = events.filter((e): e is { type: string; text: string } => typeof e === "object" && e !== null && (e as { type?: string }).type === "meta_note");
    expect(notes.some((n) => n.text.includes("NOTHING has been written"))).toBe(false);
  });
});
