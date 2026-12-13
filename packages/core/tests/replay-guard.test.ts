// QC r8 §A2（docs/research/42-qwen-code.md）——回放 tool call 检测。
// 场景：会话被重放（resume / rewind / 压缩边界）后，模型有时会把**已应答过**
// 的 tool call 原样再发一次（同 name+args、不同 id）。没有检测时我们会把
// 昂贵工具重执行一遍。replay-guard 是纯模块：指纹 = sha256(name + 规范化
// args)，表 = callId → { fingerprint, respondedAt, result? }；命中「指纹匹配
// 一个**不同的**已应答 callId」即判回放。回放时**不重执行**——有缓存结果回
// 缓存结果，结果被压缩掉了回类型化拒绝。
import { describe, it, expect } from "vitest";
import {
  toolCallFingerprint,
  checkReplay,
  createReplayGuard,
  replayGuardRefusalMessage,
} from "../src/loop/replay-guard.js";
import { runAgentLoop } from "../src/index.js";
import type { AgentMessage, AgentState, AssistantMessage, LoopEvent, ModelClient, ModelInput, Terminal, Tool, ToolCall } from "../src/index.js";

const call = (name: string, args: Record<string, unknown>, id = name): ToolCall => ({ id, name, arguments: args });

// ---------------------------------------------------------------------------
// fingerprint：sha256(name + canonical args)——键序不敏感、深度规范化
// ---------------------------------------------------------------------------

describe("toolCallFingerprint", () => {
  it("same name + same args → same fingerprint", () => {
    expect(toolCallFingerprint("read_file", { path: "a.txt" }))
      .toBe(toolCallFingerprint("read_file", { path: "a.txt" }));
  });

  it("different args → different fingerprint", () => {
    expect(toolCallFingerprint("read_file", { path: "a.txt" }))
      .not.toBe(toolCallFingerprint("read_file", { path: "b.txt" }));
  });

  it("different name, same args → different fingerprint", () => {
    expect(toolCallFingerprint("read_file", { path: "a.txt" }))
      .not.toBe(toolCallFingerprint("grep", { path: "a.txt" }));
  });

  it("argument key ORDER is irrelevant (canonical serialization)", () => {
    expect(toolCallFingerprint("t", { a: 1, b: [2, 3] }))
      .toBe(toolCallFingerprint("t", { b: [2, 3], a: 1 }));
  });

  it("nested object key order is irrelevant too", () => {
    expect(toolCallFingerprint("t", { x: { p: 1, q: { r: 2 } } }))
      .toBe(toolCallFingerprint("t", { x: { q: { r: 2 }, p: 1 } }));
  });
});

// ---------------------------------------------------------------------------
// checkReplay：指纹匹配一个不同的已应答 callId → replay
// ---------------------------------------------------------------------------

describe("checkReplay / ReplayGuard", () => {
  it("an unseen call is never a replay", () => {
    const guard = createReplayGuard();
    expect(checkReplay("c1", "read_file", { path: "a" }, guard)).toEqual({ replay: false });
  });

  it("same fingerprint under a DIFFERENT id is a replay (names the previous id)", () => {
    const guard = createReplayGuard();
    guard.record("c1", "read_file", { path: "a" }, 3, { content: "hello", isError: false });
    const v = checkReplay("c9", "read_file", { path: "a" }, guard);
    expect(v.replay).toBe(true);
    expect(v.previousId).toBe("c1");
  });

  it("the SAME id re-emitted with the same fingerprint is also a replay (Qwen id semantics)", () => {
    const guard = createReplayGuard();
    guard.record("c1", "read_file", { path: "a" }, 3, { content: "hello" });
    expect(checkReplay("c1", "read_file", { path: "a" }, guard).replay).toBe(true);
  });

  it("same id re-emitted with DIFFERENT args is a fresh call (id collision ≠ replay)", () => {
    const guard = createReplayGuard();
    guard.record("c1", "read_file", { path: "a" }, 3, { content: "hello" });
    expect(checkReplay("c1", "read_file", { path: "b" }, guard).replay).toBe(false);
  });

  it("different args under a different id is not a replay", () => {
    const guard = createReplayGuard();
    guard.record("c1", "read_file", { path: "a" }, 3, { content: "hello" });
    expect(checkReplay("c9", "read_file", { path: "b" }, guard).replay).toBe(false);
  });

  it("the recorded result snapshot is retrievable for cache-answer (compaction loss = absent)", () => {
    const guard = createReplayGuard();
    guard.record("c1", "read_file", { path: "a" }, 7, { content: "cached", isError: false });
    const entry = guard.entries.get("c1");
    expect(entry?.respondedAt).toBe(7);
    expect(entry?.result?.content).toBe("cached");
    guard.record("c2", "shell", { cmd: "x" }, 8);
    expect(guard.entries.get("c2")?.result).toBeUndefined();
  });

  it("replayed alias: the NEW id also answers future re-emissions with the cached result", () => {
    const guard = createReplayGuard();
    guard.record("c1", "read_file", { path: "a" }, 3, { content: "cached" });
    guard.record("c2", "read_file", { path: "a" }, 4, { content: "cached" }); // replay alias
    expect(checkReplay("c3", "read_file", { path: "a" }, guard).replay).toBe(true);
    expect(guard.entries.get("c2")?.result?.content).toBe("cached");
  });

  it("first-occurrence semantics: record never redefines an existing id's entry", () => {
    const guard = createReplayGuard();
    guard.record("c1", "read_file", { path: "a" }, 3, { content: "first" });
    guard.record("c1", "read_file", { path: "b" }, 9, { content: "second" });
    expect(guard.entries.get("c1")?.result?.content).toBe("first");
  });
});

// ---------------------------------------------------------------------------
// 历史重建（resume）：从持久化历史扫描 assistant toolCalls + 其后 tool 结果
// ---------------------------------------------------------------------------

describe("createReplayGuard(history)", () => {
  const history: AgentMessage[] = [
    { role: "user", content: "go" },
    { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a" } }] },
    { role: "tool", toolCallId: "c1", name: "read_file", content: "answer-a" },
    { role: "assistant", content: "", toolCalls: [{ id: "c2", name: "shell", arguments: { cmd: "ls" } }] },
    { role: "tool", toolCallId: "c2", name: "shell", content: "answer-ls", isError: true },
    // 压缩吞掉了 c3 的结果（assistant 仍在、tool 结果没了）
    { role: "assistant", content: "", toolCalls: [{ id: "c3", name: "grep", arguments: { pattern: "x" } }] },
    { role: "user", content: "again" },
  ];

  it("rebuilds responded entries from assistant toolCalls + following tool results", () => {
    const guard = createReplayGuard(history);
    expect(checkReplay("fresh", "read_file", { path: "a" }, guard)).toEqual({ replay: true, previousId: "c1" });
    expect(guard.entries.get("c1")?.result?.content).toBe("answer-a");
    expect(guard.entries.get("c2")?.result?.isError).toBe(true);
  });

  it("a call whose result was compacted away still registers (refusal lane, no result)", () => {
    const guard = createReplayGuard(history);
    const v = checkReplay("fresh", "grep", { pattern: "x" }, guard);
    expect(v.replay).toBe(true);
    expect(v.previousId).toBe("c3");
    expect(guard.entries.get("c3")?.result).toBeUndefined();
  });

  it("empty/absent history → empty table", () => {
    expect(createReplayGuard().entries.size).toBe(0);
    expect(createReplayGuard([]).entries.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 拒绝文案（类型化、字节稳定）
// ---------------------------------------------------------------------------

describe("replayGuardRefusalMessage", () => {
  it("names the tool, the turn, and the do-not-re-execute directive", () => {
    expect(replayGuardRefusalMessage("read_file", 7))
      .toBe("[replay-guard] tool call read_file was already answered at turn 7; result compacted — do not re-execute");
  });
});

// ---------------------------------------------------------------------------
// loop 集成：executeGuardedToolCall 缝
// ---------------------------------------------------------------------------

const SYSTEM = "You are a deterministic test agent.";

function stateWith(tools: readonly Tool[], messages?: AgentMessage[]): AgentState {
  return { systemPrompt: SYSTEM, messages: messages ?? [{ role: "user", content: "do the thing" }], tools: [...tools], status: "idle" };
}

function recordingModel(responses: readonly AssistantMessage[]): ModelClient & { inputs: ModelInput[] } {
  const inputs: ModelInput[] = [];
  let i = 0;
  return {
    inputs,
    async generate(input: ModelInput): Promise<AssistantMessage> {
      inputs.push({ ...input, messages: input.messages.map((m) => ({ ...m })) });
      const r = responses[i];
      i += 1;
      if (!r) throw new Error("scripted responses exhausted");
      return r;
    },
  };
}

async function drain(gen: AsyncGenerator<LoopEvent, Terminal>): Promise<{ events: LoopEvent[]; terminal: Terminal }> {
  const events: LoopEvent[] = [];
  for (;;) {
    const { done, value } = await gen.next();
    if (done) return { events, terminal: value };
    events.push(value);
  }
}

function echoTool(spy: { count: number }, tag = "run"): Tool {
  return {
    name: "echo",
    description: "echoes",
    parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    execute: async (args: { text: string }) => {
      spy.count += 1;
      return { content: `${tag}-${spy.count}` };
    },
  };
}

describe("runAgentLoop — replay guard integration", () => {
  it("model re-emits a PRE-RUN answered call with the SAME id (default id lane) → cached result, NO second execution", async () => {
    const spy = { count: 0 };
    const tool = echoTool(spy);
    const seeded: AgentMessage[] = [
      { role: "user", content: "go" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "echo", arguments: { text: "same" } }] },
      { role: "tool", toolCallId: "c1", name: "echo", content: "old-answer" },
      { role: "user", content: "resume please" },
    ];
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "echo", arguments: { text: "same" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([tool], seeded);
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 10, gates: { todo: false, verify: false } }));

    expect(terminal.reason).toBe("completed");
    expect(spy.count).toBe(0); // same-id re-send answered from cache, never executed
    const again = state.messages.filter((m) => m.role === "tool" && m.toolCallId === "c1");
    expect(again).toHaveLength(2); // 历史里的原始应答 + 本次缓存回应
    expect(again[1]?.content).toBe("old-answer");
  });

  it("model re-emits a PRE-RUN answered call (different id) → cached result, NO second execution [fingerprint lane opt-in]", async () => {
    const spy = { count: 0 };
    const tool = {
      name: "expensive",
      description: "expensive",
      parameters: { type: "object", properties: { q: { type: "string" } }, required: ["q"] },
      execute: async () => {
        spy.count += 1;
        return { content: `expensive-result-${spy.count}` };
      },
    } as Tool;
    // 重放面：历史里 c1 已应答（resume/rewind 后的重发是回放的本体）。
    const seeded: AgentMessage[] = [
      { role: "user", content: "go" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "expensive", arguments: { q: "same" } }] },
      { role: "tool", toolCallId: "c1", name: "expensive", content: "expensive-result-1" },
      { role: "user", content: "resume please" },
    ];
    const ask = (id: string): AssistantMessage => ({
      role: "assistant", content: "", toolCalls: [{ id, name: "expensive", arguments: { q: "same" } }],
    });
    const model = recordingModel([ask("c2"), { role: "assistant", content: "done" }]);
    const state = stateWith([tool], seeded);
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 10, gates: { todo: false, verify: false }, replayGuardFingerprint: true }));

    expect(terminal.reason).toBe("completed");
    expect(spy.count).toBe(0); // NEVER re-executed — answered from the rebuilt table's cache
    const toolMsg = state.messages.find((m) => m.role === "tool" && m.toolCallId === "c2");
    expect(toolMsg).toMatchObject({ toolCallId: "c2", content: "expensive-result-1" });
    expect((toolMsg as { isError?: boolean }).isError).not.toBe(true);
  });

  it("within-run re-emission (same run, different id) is the repetition domain — NOT intercepted by the guard", async () => {
    const spy = { count: 0 };
    const tool = echoTool(spy);
    const ask = (id: string): AssistantMessage => ({
      role: "assistant", content: "", toolCalls: [{ id, name: "echo", arguments: { text: "same" } }],
    });
    const model = recordingModel([ask("c1"), ask("c2"), { role: "assistant", content: "done" }]);
    const state = stateWith([tool]);
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 10, gates: { todo: false, verify: false } }));

    expect(terminal.reason).toBe("completed");
    // 两轮都真实执行（threshold-3 熔断不触发）——run 内相同调用归重复熔断/
    // loop-safety 管；守卫表只认本 run 之前已应答的调用（见 replay-guard.ts 头注：
    // run 内缓存道会破坏权限面「新同参调用重新询问」与写后重读新鲜性）。
    expect(spy.count).toBe(2);
  });

  it("after compaction (result gone from seeded history) → typed refusal, no execution", async () => {
    const spy = { count: 0 };
    const tool = echoTool(spy);
    // 历史里 c1 已应答但结果被压缩吞掉（无 tool 消息）——resume 重建出的表走拒绝道。
    const seeded: AgentMessage[] = [
      { role: "user", content: "go" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "echo", arguments: { text: "same" } }] },
    ];
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "echo", arguments: { text: "same" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([tool], seeded);
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 10, gates: { todo: false, verify: false } }));

    expect(terminal.reason).toBe("completed");
    expect(spy.count).toBe(0); // never executed
    const toolMsg = state.messages.find((m) => m.role === "tool");
    expect(toolMsg).toMatchObject({ toolCallId: "c1", isError: true });
    expect(toolMsg?.content)
      .toBe("[replay-guard] tool call echo was already answered at turn 1; result compacted — do not re-execute");
  });

  it("resume: guard is rebuilt from persisted history (answered call + cached result)", async () => {
    const spy = { count: 0 };
    const tool = echoTool(spy);
    const seeded: AgentMessage[] = [
      { role: "user", content: "go" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "echo", arguments: { text: "same" } }] },
      { role: "tool", toolCallId: "c1", name: "echo", content: "old-answer" },
      { role: "user", content: "resume please" },
    ];
    const ask = (id: string): AssistantMessage => ({
      role: "assistant", content: "", toolCalls: [{ id, name: "echo", arguments: { text: "same" } }],
    });
    const model = recordingModel([ask("fresh-id"), { role: "assistant", content: "done" }]);
    const state = stateWith([tool], seeded);
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 10, gates: { todo: false, verify: false }, replayGuardFingerprint: true }));

    expect(terminal.reason).toBe("completed");
    expect(spy.count).toBe(0); // replay answered from the rebuilt table's cached result
    const newTool = state.messages.filter((m) => m.role === "tool" && m.toolCallId === "fresh-id");
    expect(newTool).toHaveLength(1);
    expect(newTool[0]?.content).toBe("old-answer");
  });

  it("different args → no replay detection (both execute)", async () => {
    const spy = { count: 0 };
    const tool = echoTool(spy);
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "echo", arguments: { text: "a" } }] },
      { role: "assistant", content: "", toolCalls: [{ id: "c2", name: "echo", arguments: { text: "b" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([tool]);
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 10, gates: { todo: false, verify: false } }));

    expect(terminal.reason).toBe("completed");
    expect(spy.count).toBe(2);
  });

  it("replayGuard: false ablates the guard (a seeded pre-run call re-executes)", async () => {
    const spy = { count: 0 };
    const tool = echoTool(spy);
    const seeded: AgentMessage[] = [
      { role: "user", content: "go" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "echo", arguments: { text: "same" } }] },
      { role: "tool", toolCallId: "c1", name: "echo", content: "old-answer" },
      { role: "user", content: "resume please" },
    ];
    const ask = (id: string): AssistantMessage => ({
      role: "assistant", content: "", toolCalls: [{ id, name: "echo", arguments: { text: "same" } }],
    });
    const model = recordingModel([ask("fresh-id"), { role: "assistant", content: "done" }]);
    const state = stateWith([tool], seeded);
    const { terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 10, gates: { todo: false, verify: false }, replayGuard: false, replayGuardFingerprint: true,
    }));

    expect(terminal.reason).toBe("completed");
    expect(spy.count).toBe(1); // ablated → the re-emission really executes
  });
});
