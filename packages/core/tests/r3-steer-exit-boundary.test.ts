// 调研引入弧 R3（MiniMax Code r3 §1.3 ① 出口边界规则，verdict adopt-now）：
// 用户转向绝不延长已收口的回答。
//
// 缺口：loop 的 steering 一律在下一次模型调用边界 drain——包括「回答已完
// 成、只被 stop 门/stop hook 拉回补课」的那次。用户在最终回答流出期间提交
// 的转向被折进这次「补课延长」，而不是作为下一轮的新查询（四修弧的意图：
// user steer = 排队到下一轮）。
//
// 规则（docs/research/37-minimax-code-round3.md §1.3）：本轮已产生 final
// assistant 文本（stop 门/hook 补课路径）且 steering 仅剩用户来源 → 不消费、
// 留队列、发 steer_held 回执，run 收口后由结算缝起全新轮（M14 既有语义）。
// 机器来源（cron/peer/monitor/task report）照常注入；peekNext 缺席（旧调用
// 方）= 零行为变化。后续模型调用真调了工具（回答被推翻、回到工作态）则重
// 新武装消费。
import { describe, it, expect } from "vitest";
import { runAgentLoop } from "../src/loop/loop.js";
import { buildTool } from "../src/index.js";
import type { ModelClient, ModelInput } from "../src/ports/model-client.js";
import type { AgentState, AssistantMessage, LoopEvent, Terminal, Tool } from "../src/index.js";

/** 每次调用停泊到测试放行的确定性模型（release 可先于停泊到达——记账式
 *  放行，同步连发多次 release 也不丢）。 */
function gated(responses: readonly AssistantMessage[]): {
  model: ModelClient;
  inputs: ModelInput[];
  release: () => void;
} {
  const inputs: ModelInput[] = [];
  const parked: Array<() => void> = [];
  let credits = 0;
  let call = 0;
  const model: ModelClient = {
    async generate(input: ModelInput): Promise<AssistantMessage> {
      inputs.push({ ...input, messages: [...input.messages], tools: [...input.tools] });
      if (credits > 0) credits -= 1;
      else await new Promise<void>((resolve) => { parked.push(resolve); });
      const r = responses[call];
      call += 1;
      if (!r) throw new Error("scripted responses exhausted");
      return r;
    },
  };
  return {
    model,
    inputs,
    release: () => { const r = parked.shift(); if (r !== undefined) r(); else credits += 1; },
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

function stateWith(tools: readonly Tool[]): AgentState {
  return { systemPrompt: "s", messages: [{ role: "user", content: "do it" }], tools: [...tools], status: "idle" };
}

async function drain(gen: AsyncGenerator<LoopEvent, Terminal>): Promise<{ events: LoopEvent[]; terminal: Terminal }> {
  const events: LoopEvent[] = [];
  for (;;) {
    const { done, value } = await gen.next();
    if (done) return { events, terminal: value };
    events.push(value);
  }
}

const finalText = (content: string): AssistantMessage => ({ role: "assistant", content, stopReason: "end_turn" });

describe("R3 — steering 出口边界规则（r3 §1.3 ①）", () => {
  it("回答已收口（stop hook 拉回补课）后：用户转向不消费、留队列、发 steer_held 回执", async () => {
    const q = userQueue();
    const { model, inputs, release } = gated([finalText("the final answer"), finalText("done")]);
    let stops = 0;
    const state = stateWith([]);
    const gen = runAgentLoop(state, model, {
      maxTurns: 8,
      gates: { todo: false, verify: false },
      steering: q,
      hooks: {
        // 第一次 stop：拉回补课（唯一能走到「回答后仍再排模型调用」的路径）。
        onRunStop: async () => { stops += 1; return stops === 1 ? { block: true, reason: "one more look" } : "allow"; },
      },
    });
    const run = drain(gen);
    // 第一次模型调用在飞期间，用户提交转向（= 回答流出期间打字）。
    await new Promise((r) => setTimeout(r, 5));
    q.push("next question please");
    release(); // → final answer → onRunStop block → 下一轮 drain
    release(); // → 补课轮（steer 应被持留）→ onRunStop allow
    const { events, terminal } = await run;

    expect(terminal.reason).toBe("completed");
    expect(model === model).toBe(true);
    // 补课轮的模型输入不含转向文本（出口边界：不延长已收口的回答）。
    expect(inputs).toHaveLength(2);
    expect(inputs[1]?.messages.some((m) => m.role === "user" && m.content.includes("next question please"))).toBe(false);
    // 回执事件在场，带原文。
    const held = events.filter((e): e is Extract<LoopEvent, { type: "steer_held" }> => e.type === "steer_held");
    expect(held.length).toBeGreaterThanOrEqual(1);
    expect(held[0]?.text).toBe("next question please");
    // 未消费：仍在队列（run 收口后由结算缝起全新轮）。
    expect(q.size()).toBe(1);
    expect(events.some((e) => e.type === "steered")).toBe(false);
  });

  it("机器来源照常注入（peekNext 缺席 = 旧调用方零行为变化）", async () => {
    // 机器车道不可窥视：peekNext 恒 undefined，take 出 cron 注入文本。
    const machineLane: string[] = [];
    const steering = {
      take: () => machineLane.shift(),
      peekNext: (): undefined => undefined,
    };
    const { model, inputs, release } = gated([finalText("answer"), finalText("done")]);
    let stops = 0;
    const state = stateWith([]);
    const run = drain(runAgentLoop(state, model, {
      maxTurns: 8,
      gates: { todo: false, verify: false },
      steering,
      hooks: { onRunStop: async () => { stops += 1; return stops === 1 ? { block: true, reason: "again" } : "allow"; } },
    }));
    await new Promise((r) => setTimeout(r, 5));
    machineLane.push("[task report] job settled");
    release();
    release();
    const { events, terminal } = await run;

    expect(terminal.reason).toBe("completed");
    // 补课轮照常消费机器注入（M61 低优先级车道的既有语义原样）。
    expect(inputs[1]?.messages.some((m) => m.role === "user" && m.content.includes("[task report]"))).toBe(true);
    expect(events.some((e) => e.type === "steered")).toBe(true);
    expect(events.some((e) => e.type === "steer_held")).toBe(false);
    expect(machineLane.length).toBe(0);
  });

  it("补课轮真调了工具（回到工作态）→ 持留解除，转向在下一边界照常落地", async () => {
    const q = userQueue();
    const tool = buildTool({
      name: "ping",
      description: "ping",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      async execute() { return { content: "pong" }; },
    });
    const { model, inputs, release } = gated([
      finalText("draft answer"),
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "ping", arguments: {} }] },
      finalText("final"),
    ]);
    let stops = 0;
    const state = stateWith([tool]);
    const run = drain(runAgentLoop(state, model, {
      maxTurns: 8,
      gates: { todo: false, verify: false },
      steering: q,
      hooks: { onRunStop: async () => { stops += 1; return stops === 1 ? { block: true, reason: "verify" } : "allow"; } },
    }));
    await new Promise((r) => setTimeout(r, 5));
    q.push("and also this");
    release(); // final draft → block
    release(); // tool call 轮（steer 持留中）
    release(); // final → allow
    const { terminal } = await run;

    expect(terminal.reason).toBe("completed");
    // 工具轮之后的第三次数调用看到转向（工作态重新武装消费）。
    expect(inputs[2]?.messages.some((m) => m.role === "user" && m.content === "and also this")).toBe(true);
    expect(q.size()).toBe(0);
  });
});
