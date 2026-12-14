// 调研 139 D15（deepseek ad9c7144d2 "feat(todo): remind agents to reconcile
// stale task lists"）——todo 板腐烂：清单项与实际进度脱节，模型忘了更新或清
// 掉已完成项。落地形状（deepseek 同形，按我方架构）：
//   · 间隔门——不是每轮打扰：距上次板变更 ≥ intervalTurns 个 assistant 轮
//     才有资格提醒（deepseek 64 步统一锚；我方默认 10，阈值/冷却分离可调）；
//   · 有界摘录——只摘 open 项（pending + in_progress），帽 TODO_STALE_EXCERPT_MAX_LINES
//     行 + 省略脚注，绝不整板搬运；
//   · 历史派生节拍——锚从消息链推（最后一条板消息之后的 assistant 数），
//     resume 后自动重建；提醒本身走 MetaNote 投影（永不落盘）→ 上次提醒
//     是 run 内计数（与 lastTimeNoteAt 同性质）。
// 注入通道：轮水位线 note 家族（timeReminder/turnBudget/sessionBudget 同一
// 发射面）——投影进最后 tool_result 尾或降级 user 消息，前缀纪律零触碰，
// persisted 转录零污染。板干净（无未完成项）或无板 → 零提醒。
import { describe, it, expect } from "vitest";
import { runAgentLoop, buildTool, createTodoTool } from "../src/index.js";
import {
  deriveTodoStaleFacts,
  todoStaleReminder,
  DEFAULT_TODO_STALE_INTERVAL_TURNS,
  DEFAULT_TODO_STALE_COOLDOWN_TURNS,
  TODO_STALE_EXCERPT_MAX_LINES,
} from "../src/loop/todo-stale-reminder.js";
import type {
  AgentState, AgentMessage, AssistantMessage, LoopEvent, ModelClient, ModelInput, Terminal, Tool,
} from "../src/index.js";

async function drain(gen: AsyncGenerator<LoopEvent, Terminal>): Promise<{ events: LoopEvent[]; terminal: Terminal }> {
  const events: LoopEvent[] = [];
  for (;;) {
    const { done, value } = await gen.next();
    if (done) return { events, terminal: value };
    events.push(value);
  }
}

/** Records a snapshot of every ModelInput the loop sends. */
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

const toolCall = (id: string, name: string, args: Record<string, unknown> = {}): AssistantMessage =>
  ({ role: "assistant", content: "", toolCalls: [{ id, name, arguments: args }] });

const noopTool = (name: string): Tool =>
  buildTool({
    name,
    description: "no-op",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    isReadOnly: () => true,
    execute: async () => ({ content: "ok" }),
  });

/** A stale-shaped board: 1 done + 3 open (1 in_progress + 2 pending). */
const STALE_BOARD = [
  "[todo board 1/4 done]",
  "☑ shipped the parser",
  "◐ fixing the off-by-one",
  "☐ write tokenizer tests",
  "☐ update the docs",
].join("\n");

/** A clean board: everything done. */
const CLEAN_BOARD = ["[todo board 2/2 done]", "☑ first", "☑ second"].join("\n");

/** Seed a chain: user, [assistant(toolCall)+tool(board)] then `pairs` more
 * [assistant(toolCall)+tool("ok")] pairs — the board rides the first tool
 * result and `pairs` assistant turns follow it. */
function seedChain(board: string, pairs: number): AgentMessage[] {
  const messages: AgentMessage[] = [{ role: "user", content: "go" }];
  let n = 0;
  const pair = (toolContent: string) => {
    const id = `c${n}`;
    n += 1;
    messages.push({ role: "assistant", content: "", toolCalls: [{ id, name: "noop", arguments: {} }] });
    messages.push({ role: "tool", toolCallId: id, name: "noop", content: toolContent });
  };
  pair(board);
  for (let i = 0; i < pairs; i += 1) pair("ok");
  return messages;
}

const stateOf = (messages: readonly AgentMessage[], tools: readonly Tool[]): AgentState => ({
  systemPrompt: "sys",
  messages: [...messages],
  tools: [...tools],
  status: "idle",
});

const metaEventsOf = (events: LoopEvent[]) =>
  events.filter((e): e is Extract<LoopEvent, { type: "meta_note" }> => e.type === "meta_note");

const staleNotesOf = (events: LoopEvent[]) =>
  metaEventsOf(events).filter((e) => e.text.includes("todo board stale"));

// ---------------------------------------------------------------------------
// 纯函数面：facts 派生 + 判定。
// ---------------------------------------------------------------------------
describe("deriveTodoStaleFacts (chain-derived cadence)", () => {
  it("no board on the chain → zero open lines, zero assistants since board", () => {
    const facts = deriveTodoStaleFacts(seedChain("ok", 3));
    expect(facts.openLineCount).toBe(0);
    expect(facts.openLines).toEqual([]);
    expect(facts.assistantSinceBoard).toBe(0);
  });

  it("board with open items → open lines + assistant count after the board message", () => {
    const facts = deriveTodoStaleFacts(seedChain(STALE_BOARD, 12));
    expect(facts.openLineCount).toBe(3);
    expect(facts.openLines).toEqual([
      "◐ fixing the off-by-one",
      "☐ write tokenizer tests",
      "☐ update the docs",
    ]);
    expect(facts.assistantSinceBoard).toBe(12);
    expect(facts.assistantTotal).toBe(13); // 1 before the board + 12 after
  });

  it("clean board → zero open lines (assistant count still derived)", () => {
    const facts = deriveTodoStaleFacts(seedChain(CLEAN_BOARD, 12));
    expect(facts.openLineCount).toBe(0);
    expect(facts.assistantSinceBoard).toBe(12);
  });

  it("the LAST board on the chain is the anchor (a mid-chain board does not shadow a newer one)", () => {
    const messages = seedChain(STALE_BOARD, 2);
    // A newer board lands later: replace the tail pair's tool content.
    const lastTool = messages.length - 1;
    (messages[lastTool] as { content: string }).content = CLEAN_BOARD;
    const facts = deriveTodoStaleFacts(messages);
    expect(facts.openLineCount).toBe(0);
    expect(facts.assistantSinceBoard).toBe(0);
  });
});

describe("todoStaleReminder decision (interval gate + cooldown + bounded excerpt)", () => {
  const facts = (board: string, pairs: number) => deriveTodoStaleFacts(seedChain(board, pairs));

  it("clean board / no board → never reminds, whatever the age", () => {
    expect(todoStaleReminder(facts(CLEAN_BOARD, 99), { assistantSinceReminder: null }).remind).toBe(false);
    expect(todoStaleReminder(facts("ok", 99), { assistantSinceReminder: null }).remind).toBe(false);
  });

  it("under the interval → no reminder (boundary: interval-1 no, interval yes)", () => {
    expect(todoStaleReminder(facts(STALE_BOARD, DEFAULT_TODO_STALE_INTERVAL_TURNS - 1), { assistantSinceReminder: null }).remind).toBe(false);
    const at = todoStaleReminder(facts(STALE_BOARD, DEFAULT_TODO_STALE_INTERVAL_TURNS), { assistantSinceReminder: null });
    expect(at.remind).toBe(true);
    expect(at.note).toBeDefined();
  });

  it("cooldown: within cooldownTurns of the last reminder → no repeat; at/after → repeat", () => {
    const f = facts(STALE_BOARD, 50);
    expect(todoStaleReminder(f, { assistantSinceReminder: DEFAULT_TODO_STALE_COOLDOWN_TURNS - 1 }).remind).toBe(false);
    expect(todoStaleReminder(f, { assistantSinceReminder: DEFAULT_TODO_STALE_COOLDOWN_TURNS }).remind).toBe(true);
  });

  it("never reminded (null) → treated as no cooldown constraint", () => {
    expect(todoStaleReminder(facts(STALE_BOARD, 10), { assistantSinceReminder: null }).remind).toBe(true);
  });

  it("note is bounded: ≤ TODO_STALE_EXCERPT_MAX_LINES excerpt lines + omission footer", () => {
    const many = [
      "[todo board 0/15 done]",
      ...Array.from({ length: 15 }, (_, i) => `☐ open item number ${i + 1}`),
    ].join("\n");
    const decision = todoStaleReminder(deriveTodoStaleFacts(seedChain(many, 20)), { assistantSinceReminder: null });
    expect(decision.remind).toBe(true);
    const note = decision.note ?? "";
    const excerptLines = note.split("\n").filter((l) => /^\d+\. [☐◐]/.test(l));
    expect(excerptLines.length).toBe(TODO_STALE_EXCERPT_MAX_LINES);
    expect(note).toContain(`+${15 - TODO_STALE_EXCERPT_MAX_LINES} more open item`);
    // The note is bounded in absolute chars too (board content ≤200/line ⇒ ≤ ~2K + guidance).
    expect(note.length).toBeLessThan(3000);
  });

  it("note shape: [system note: prefix (rides the existing synthetic-user rejection list), counts, guidance, excerpt", () => {
    const decision = todoStaleReminder(facts(STALE_BOARD, 12), { assistantSinceReminder: null });
    const note = decision.note ?? "";
    expect(note.startsWith("[system note: ")).toBe(true);
    expect(note).toContain("3 open item");
    expect(note).toContain("12 assistant turn");
    expect(note).toContain("todo_write");
    expect(note).toContain("1. ◐ fixing the off-by-one");
    expect(note).toContain("2. ☐ write tokenizer tests");
    expect(note).toContain("3. ☐ update the docs");
  });
});

// ---------------------------------------------------------------------------
// 回路面：note 发射（轮水位线家族同一发射面）。
// ---------------------------------------------------------------------------
describe("todo stale reminder in the loop (139 D15)", () => {
  it("stale board over the threshold → note fires on the boundary, in the LAST tool_result tail, projection-only", async () => {
    const model = recordingModel([toolCall("x1", "noop"), { role: "assistant", content: "done" }]);
    const state = stateOf(seedChain(STALE_BOARD, DEFAULT_TODO_STALE_INTERVAL_TURNS), [noopTool("noop"), createTodoTool({})]);
    const { events } = await drain(runAgentLoop(state, model, {
      maxTurns: 5,
      gates: { todo: false, verify: false },
      todoStale: { intervalTurns: DEFAULT_TODO_STALE_INTERVAL_TURNS, cooldownTurns: DEFAULT_TODO_STALE_COOLDOWN_TURNS },
    }));

    const stale = staleNotesOf(events);
    expect(stale.length).toBe(1);
    expect(stale[0]?.channel).toBe("tool_result");
    expect(stale[0]?.text).toContain("todo board stale");
    expect(stale[0]?.text).toContain("◐ fixing the off-by-one");
    // The note landed in the model's input (last tool_result tail projection).
    const call1 = model.inputs[0]?.messages ?? [];
    const last = call1[call1.length - 1];
    expect(last?.role).toBe("tool");
    expect((last?.content ?? "")).toContain("<system_note>");
    // Projection-only: the persisted transcript keeps the original bytes.
    const persistedBoard = state.messages.find((m) => m.role === "tool" && m.content.startsWith("[todo board"));
    expect(persistedBoard?.content).toBe(STALE_BOARD);
  });

  it("board change resets the cadence: a todo_write mid-run re-anchors, no reminder after", async () => {
    const fresh = toolCall("x1", "todo_write", {
      todos: [
        { content: "shipped the parser", status: "done" },
        { content: "fixing the off-by-one", status: "in_progress", activeForm: "fixing the off-by-one" },
        { content: "write tokenizer tests", status: "pending" },
        { content: "update the docs", status: "pending" },
      ],
    });
    const model = recordingModel([fresh, { role: "assistant", content: "done" }]);
    const state = stateOf(seedChain(STALE_BOARD, DEFAULT_TODO_STALE_INTERVAL_TURNS), [createTodoTool({})]);
    const { events } = await drain(runAgentLoop(state, model, {
      maxTurns: 5,
      gates: { todo: false, verify: false },
      todoStale: { intervalTurns: DEFAULT_TODO_STALE_INTERVAL_TURNS, cooldownTurns: DEFAULT_TODO_STALE_COOLDOWN_TURNS },
    }));

    // Boundary 1: stale (fired once — the board WAS stale before the write).
    // Boundary 2: the fresh board is the new anchor, 0 assistants since → silent.
    const stale = staleNotesOf(events);
    expect(stale.length).toBe(1);
    const call2 = model.inputs[1]?.messages ?? [];
    expect(JSON.stringify(call2)).not.toContain("todo board stale");
  });

  it("cooldown holds: no repeat while fewer than cooldownTurns assistants passed since the last reminder", async () => {
    // Boundary 1 fires; boundaries 2..5 sit at 1..4 assistants since it — silent.
    const responses = Array.from({ length: 4 }, (_, i) => toolCall(`x${i}`, "noop"));
    responses.push({ role: "assistant", content: "done" });
    const model = recordingModel(responses);
    const state = stateOf(seedChain(STALE_BOARD, DEFAULT_TODO_STALE_INTERVAL_TURNS), [noopTool("noop"), createTodoTool({})]);
    const { events } = await drain(runAgentLoop(state, model, {
      maxTurns: 10,
      gates: { todo: false, verify: false },
      todoStale: { intervalTurns: DEFAULT_TODO_STALE_INTERVAL_TURNS, cooldownTurns: DEFAULT_TODO_STALE_COOLDOWN_TURNS },
    }));
    expect(staleNotesOf(events).length).toBe(1); // fired at boundary 1 only
  });

  it("cooldown expiry: a full cooldown of assistants later → fires again", async () => {
    // boundary 1 fires (10 assistants since board); boundaries 2..5 are inside
    // cooldown; boundary 6 (5 assistants since the reminder) fires again.
    const responses = Array.from({ length: 5 }, (_, i) => toolCall(`x${i}`, "noop"));
    responses.push({ role: "assistant", content: "done" });
    const model = recordingModel(responses);
    const state = stateOf(seedChain(STALE_BOARD, DEFAULT_TODO_STALE_INTERVAL_TURNS), [noopTool("noop"), createTodoTool({})]);
    const { events } = await drain(runAgentLoop(state, model, {
      maxTurns: 10,
      gates: { todo: false, verify: false },
      todoStale: { intervalTurns: DEFAULT_TODO_STALE_INTERVAL_TURNS, cooldownTurns: DEFAULT_TODO_STALE_COOLDOWN_TURNS },
    }));
    expect(staleNotesOf(events).length).toBe(2);
  });

  it("clean board → zero reminders; absent option → zero reminders; no todo_write tool → zero reminders", async () => {
    const opts = { intervalTurns: DEFAULT_TODO_STALE_INTERVAL_TURNS, cooldownTurns: DEFAULT_TODO_STALE_COOLDOWN_TURNS };
    const runWith = async (messages: readonly AgentMessage[], tools: readonly Tool[], todoStale?: typeof opts) => {
      const model = recordingModel([{ role: "assistant", content: "done" }]);
      const state = stateOf(messages, tools);
      const { events } = await drain(runAgentLoop(state, model, {
        maxTurns: 3,
        gates: { todo: false, verify: false },
        ...(todoStale === undefined ? {} : { todoStale }),
      }));
      return staleNotesOf(events).length;
    };
    expect(await runWith(seedChain(CLEAN_BOARD, 30), [createTodoTool({})], opts)).toBe(0);
    expect(await runWith(seedChain(STALE_BOARD, 30), [createTodoTool({})], undefined)).toBe(0);
    // A restored stale board but no todo_write tool in the active set: nagging
    // is pointless — the model cannot reconcile what it cannot rewrite.
    expect(await runWith(seedChain(STALE_BOARD, 30), [noopTool("noop")], opts)).toBe(0);
  });
});
