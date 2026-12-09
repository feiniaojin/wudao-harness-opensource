import { describe, it, expect } from "vitest";
import { runAgentLoop, type LoopEvent, type Terminal } from "../src/loop/loop.js";
import { buildTool } from "../src/index.js";
import { createScriptedModel, type ModelClient } from "../src/ports/model-client.js";
import { createTaskWallBudget } from "../src/context/task-wall-budget.js";
import type { AgentMessage } from "../src/types.js";

// 夜移 002（2026-08-28 night porting，dsh guard/timeout-policy，设计加强）：
// Tool 可声明 timeoutMs —— executor 对调用做兜底竞速，超时返回结构化
// [timeout after Nms] 错误结果（底层 promise 不取消，弃结果不断进程）。
// fail-open：缺省 = 无限等待（既有行为）；interruptBehavior:"block" 工具
// 豁免（"运行必须等它 settle" 是更强的契约，提前弃等破坏它）。

async function drain(
  gen: AsyncGenerator<LoopEvent, Terminal>,
): Promise<{ events: LoopEvent[]; terminal: Terminal }> {
  const events: LoopEvent[] = [];
  while (true) {
    const { done, value } = await gen.next();
    if (done) return { events, terminal: value };
    events.push(value);
  }
}

function mIsTool(m: AgentMessage): m is Extract<AgentMessage, { role: "tool" }> {
  return m.role === "tool";
}

const hangTool = (timeoutMs: number | undefined, extra: { block?: boolean } = {}) =>
  buildTool({
    name: "hang",
    description: "hangs forever",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    execute: () => new Promise<{ content: string }>(() => {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(extra.block ? { interruptBehavior: "block" as const } : {}),
  });

describe("generic tool timeout (夜移 002)", () => {
  it("a tool exceeding timeoutMs gets a structured timeout error result and the run completes", async () => {
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "hang", arguments: {} }] },
      { role: "assistant", content: "recovered" },
    ]);
    const state = {
      systemPrompt: "s",
      messages: [{ role: "user", content: "go" }] as AgentMessage[],
      tools: [hangTool(30)],
      status: "idle" as const,
    };
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 3 }));

    expect(terminal.reason).toBe("completed");
    expect(terminal.finalMessage?.content).toBe("recovered");
    const toolMsg = state.messages.find(mIsTool);
    expect(toolMsg).toBeDefined();
    expect(toolMsg?.isError).toBe(true);
    expect(toolMsg?.content).toContain("[timeout after 30ms]");
    // The abandoned call is named for the model's next-round recovery.
    expect(toolMsg?.name).toBe("hang");
  });

  it("a tool finishing inside timeoutMs returns its real result", async () => {
    const slowButOk = buildTool({
      name: "slowok",
      description: "finishes in time",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => {
        await new Promise((r) => setTimeout(r, 15));
        return { content: "REAL" };
      },
      timeoutMs: 2_000,
    });
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "slowok", arguments: {} }] },
      { role: "assistant", content: "done" },
    ]);
    const state = {
      systemPrompt: "s",
      messages: [{ role: "user", content: "go" }] as AgentMessage[],
      tools: [slowButOk],
      status: "idle" as const,
    };
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 3 }));

    expect(terminal.reason).toBe("completed");
    expect(state.messages.find(mIsTool)?.content).toBe("REAL");
    expect(state.messages.find(mIsTool)?.isError).toBeFalsy();
  });

  it("interruptBehavior:block tools are exempt — the run waits past timeoutMs for the real result", async () => {
    const blocky = buildTool({
      name: "blocky",
      description: "uninterruptible, slow",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => {
        await new Promise((r) => setTimeout(r, 60));
        return { content: "BLOCK-REAL" };
      },
      timeoutMs: 20,
      interruptBehavior: "block",
    });
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "blocky", arguments: {} }] },
      { role: "assistant", content: "done" },
    ]);
    const state = {
      systemPrompt: "s",
      messages: [{ role: "user", content: "go" }] as AgentMessage[],
      tools: [blocky],
      status: "idle" as const,
    };
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 3 }));

    expect(terminal.reason).toBe("completed");
    expect(state.messages.find(mIsTool)?.content).toBe("BLOCK-REAL");
    expect(state.messages.find(mIsTool)?.isError).toBeFalsy();
  });

  it("a normal tool error keeps its own message (timeout machinery stays out of the way)", async () => {
    const boomer = buildTool({
      name: "boomer",
      description: "throws",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => {
        throw new Error("boom");
      },
      timeoutMs: 5_000,
    });
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "boomer", arguments: {} }] },
      { role: "assistant", content: "done" },
    ]);
    const state = {
      systemPrompt: "s",
      messages: [{ role: "user", content: "go" }] as AgentMessage[],
      tools: [boomer],
      status: "idle" as const,
    };
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 3 }));

    expect(terminal.reason).toBe("completed");
    const toolMsg = state.messages.find(mIsTool);
    expect(toolMsg?.isError).toBe(true);
    expect(toolMsg?.content).toContain("boom");
    expect(toolMsg?.content).not.toContain("timeout");
  });
});

// 2026-12-09 长程弧：任务墙钟封顶工具截止——取「工具自述 timeoutMs」与
// 「预算余量 − 交付保留窗」的较小者；预算封顶时超时文案改为「先落交付物」。
describe("tool timeout — task wall-clock budget caps the deadline", () => {
  it("a budget-capped timeout tells the model to deliver, not to retry narrower", async () => {
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "hang", arguments: {} }] },
      { role: "assistant", content: "delivered" },
    ]);
    const state = {
      systemPrompt: "s",
      messages: [{ role: "user", content: "go" }] as AgentMessage[],
      tools: [hangTool(60_000)], // tool's own deadline is far away
      status: "idle" as const,
    };
    // Budget nearly gone: remaining 300ms, reserve 0 → cap 300ms wins over 60s.
    const budget = createTaskWallBudget(1_000, Date.now() - 700);
    const { terminal } = await drain(
      runAgentLoop(state, model, { maxTurns: 3, taskWallBudget: budget }),
    );
    expect(terminal.reason).toBe("completed");
    const toolMsg = state.messages.find(mIsTool);
    expect(toolMsg?.isError).toBe(true);
    expect(toolMsg?.content).toContain("cut by the task wall-clock budget");
    expect(toolMsg?.content).toContain("write the deliverable now");
    expect(toolMsg?.content).not.toContain("retry with a narrower call");
  });

  it("without a task budget the tool's own deadline and wording are unchanged", async () => {
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "hang", arguments: {} }] },
      { role: "assistant", content: "done" },
    ]);
    const state = {
      systemPrompt: "s",
      messages: [{ role: "user", content: "go" }] as AgentMessage[],
      tools: [hangTool(30)],
      status: "idle" as const,
    };
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 3 }));
    expect(terminal.reason).toBe("completed");
    const toolMsg = state.messages.find(mIsTool);
    expect(toolMsg?.content).toContain("exceeded its timeoutMs");
    expect(toolMsg?.content).toContain("retry with a narrower call");
  });
});
