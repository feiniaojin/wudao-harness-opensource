// ω-1b — the loop-level generic large-result guard (goose
// large_response_handler.rs:5-14, digest 98a): EVERY tool's string result —
// not just shell's (M46) — gets the head/tail + spill treatment before
// it enters history, over looser thresholds (1000 lines / 50KB). read_file is
// exempt (the M24 clause: it IS the paging primitive). Spill rides the M24
// seam (.wudao/spill/<session>/, sha256-named); a failed spill write means no
// shaping (fail-open, M46's fallback doctrine). Loop integration: the shaped
// text is what lands in state.messages and on the finished event.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, readFile, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  shapeGenericToolResult,
  boundFailureText,
  UNSHAPED_TOOLS,
  DEFAULT_GENERIC_RESULT_CONFIG,
  type GenericResultShaping,
} from "../src/tools/generic-result.js";
import { runAgentLoop } from "../src/index.js";
import type { AgentState, AssistantMessage, LoopEvent, ModelClient, ModelInput, Terminal, Tool } from "../src/index.js";

let root: string;
let spillDir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "grs-"));
  spillDir = join(root, ".wudao", "spill", "test-session");
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function lines(n: number): string {
  return Array.from({ length: n }, (_, i) => `line-${i + 1}`).join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// pure shaping
// ---------------------------------------------------------------------------

describe("shapeGenericToolResult", () => {
  it("exports the generic thresholds and the M24 exemption list", () => {
    expect(DEFAULT_GENERIC_RESULT_CONFIG.lineThreshold).toBe(1_000);
    expect(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold).toBe(50_000);
    expect(UNSHAPED_TOOLS).toContain("read_file");
  });

  it("shapes over the line lane: marker + spill path + guidance + receipt, spill holds the full text", async () => {
    const raw = lines(1_200);
    const res = shapeGenericToolResult(raw, { spillDir });
    if (res === undefined) throw new Error("expected shaping");
    expect(res.shaped).toContain("[省略 1000 行");
    const spillPath = /完整输出已保存至 (.+?)\] \.\.\./.exec(res.shaped)?.[1];
    if (spillPath === undefined) throw new Error(`no spill path in:\n${res.shaped}`);
    expect(spillPath).toContain(spillDir);
    expect(res.shaped).toContain("如需完整输出");
    expect(res.shaped).toContain("[shaped h100/t100, +1000 lines spilled]");
    // Head 100 / tail 100 around the marker — nothing in between.
    const out = res.shaped.split("\n");
    expect(out[0]).toBe("line-1");
    expect(out[99]).toBe("line-100");
    expect(out[100]).toContain("省略 1000 行");
    expect(out[101]).toBe("line-1101");
    expect(out[200]).toBe("line-1200");
    expect(res.shaped).not.toContain("\nline-101\n");
    expect(res.shaped).not.toContain("\nline-1100\n");
    // The spill file holds the FULL raw output verbatim.
    expect(await readFile(spillPath, "utf8")).toBe(raw);
  });

  it("shapes over the byte lane alone (under the line threshold)", async () => {
    // 600 lines × ~120B ≈ 72KB: under 1000 lines, over 50KB.
    const raw = Array.from({ length: 600 }, (_, i) => `L${String(i + 1).padStart(6, "0")} ${"x".repeat(110)}`).join("\n") + "\n";
    const res = shapeGenericToolResult(raw, { spillDir });
    if (res === undefined) throw new Error("expected shaping");
    expect(res.shaped).toContain("省略 400 行");
    const spillPath = /完整输出已保存至 (.+?)\] \.\.\./.exec(res.shaped)?.[1];
    expect(await readFile(spillPath ?? "/none", "utf8")).toBe(raw);
  });

  it("returns undefined under both thresholds (and spills nothing)", async () => {
    expect(shapeGenericToolResult(lines(1_000), { spillDir })).toBeUndefined(); // AT the line threshold
    expect(shapeGenericToolResult("x".repeat(50_000), { spillDir })).toBeUndefined(); // AT the byte threshold
    expect(await readdir(spillDir).catch(() => [])).toEqual([]); // dir may not exist — nothing spilled
  });

  it("absent spillDir = shaping OFF (the M46 config-absent kill-switch pattern)", () => {
    expect(shapeGenericToolResult(lines(2_000), {})).toBeUndefined();
    expect(shapeGenericToolResult(lines(2_000))).toBeUndefined();
  });

  it("a failed spill write returns undefined (fail-open: the raw result passes through)", async () => {
    await writeFile(join(root, "blocker"), "not a directory", "utf8");
    const blocked: GenericResultShaping = { spillDir: join(root, "blocker", "spill") }; // mkdir fails
    expect(shapeGenericToolResult(lines(1_200), blocked)).toBeUndefined();
  });

  it("honors an injected custom config", () => {
    const res = shapeGenericToolResult(lines(20), { spillDir, config: { lineThreshold: 10, byteThreshold: 50_000, headLines: 2, tailLines: 3 } });
    if (res === undefined) throw new Error("expected shaping");
    expect(res.shaped.split("\n")).toEqual([
      "line-1",
      "line-2",
      expect.stringContaining("省略 15 行"),
      "line-18",
      "line-19",
      "line-20",
      "如需完整输出,用 read_file 读取该文件",
      expect.stringContaining("[shaped h2/t3, +15 lines spilled]"),
    ]);
  });

  // -----------------------------------------------------------------------
  // 调研引入弧 R2（r3 §1.4 verdict）：JSON 形结果先走结构化缩短阶梯——
  // 骨架（键名/数组形状）inline 保留，只缩长字符串；FULL 原文照旧 spill，
  // 模型两者兼得。head/tail 降为兜底（解析失败/骨架超预算）。
  // 旧「JSON 也一律 head/tail」无既有 pin（两套测试里无 JSON 用例——迁移
  // 面 = 0，此处直接立新行为）。
  // -----------------------------------------------------------------------

  it("oversized JSON result: skeleton inline (all keys kept) + json-shortened line + full raw spilled", async () => {
    const big = JSON.stringify({
      session: "s-1",
      results: Array.from({ length: 30 }, (_, i) => ({ id: i, body: "y".repeat(1_800) })),
    });
    const res = shapeGenericToolResult(big, { spillDir });
    if (res === undefined) throw new Error("expected shaping");
    expect(res.shaped).toContain("json-shortened: ");
    expect(res.shaped).toContain("如需完整输出");
    // 骨架：全部 30 个 id 字段可见（head/tail 只会剩头尾几个）。
    expect(res.shaped).toContain('"session":"s-1"');
    const ids = (res.shaped.match(/"id":\d+/g) ?? []).length;
    expect(ids).toBe(30);
    // inline 骨架在 byte 预算内。
    expect(res.shaped.length).toBeLessThanOrEqual(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold);
    // FULL 原文照旧 spill（模型两者兼得）。
    const spillPath = /已保存至 (.+?)(\]| )/.exec(res.shaped)?.[1];
    if (spillPath === undefined) throw new Error(`no spill path in:\n${res.shaped}`);
    expect(await readFile(spillPath, "utf8")).toBe(big);
  });

  it("broken JSON falls back to legacy head/tail shaping (multi-line), single-line stays fail-open", async () => {
    const broken = `{"partial": [\n${lines(1_500).trimEnd()},\n`; // 解析失败 + 1502 行
    const res = shapeGenericToolResult(broken, { spillDir });
    if (res === undefined) throw new Error("expected shaping");
    expect(res.shaped).not.toContain("json-shortened:");
    expect(res.shaped).toContain("省略"); // head/tail 旧行为
    const spillPath = /完整输出已保存至 (.+?)\] \.\.\./.exec(res.shaped)?.[1];
    expect(await readFile(spillPath ?? "/none", "utf8")).toBe(broken);
    // 单行破损 JSON（无行粒度可切）= 既有 fail-open 透传（M46 doctrine 原样）。
    const oneLiner = `{"partial": ${"z".repeat(60_000)}`;
    expect(shapeGenericToolResult(oneLiner, { spillDir })).toBeUndefined();
  });

  it("compact JSON under both thresholds: untouched", () => {
    const small = JSON.stringify({ ok: true, note: "x".repeat(200) });
    expect(shapeGenericToolResult(small, { spillDir })).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// loop integration: shaping rides the executeToolCall seam, before history.
// ---------------------------------------------------------------------------

const SYSTEM = "You are a deterministic test agent.";

function stateWith(tools: readonly Tool[]): AgentState {
  return { systemPrompt: SYSTEM, messages: [{ role: "user", content: "do the thing" }], tools: [...tools], status: "idle" };
}

function recordingModel(responses: readonly AssistantMessage[]): ModelClient {
  let i = 0;
  return {
    async generate(input: ModelInput): Promise<AssistantMessage> {
      void input;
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

describe("runAgentLoop — generic result shaping integration", () => {
  it("an oversized web_fetch result lands in history shaped, with the full text spilled", async () => {
    const bigTool: Tool = {
      name: "web_fetch",
      description: "fetches",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      execute: async () => ({ content: lines(1_200) }),
    };
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "web_fetch", arguments: { url: "https://x" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([bigTool]);
    const { events, terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      genericResultShaping: { spillDir },
    }));

    expect(terminal.reason).toBe("completed");
    const msg = state.messages.find((m) => m.role === "tool");
    expect(msg?.content).toContain("省略 1000 行");
    const spillPath = /完整输出已保存至 (.+?)\] \.\.\./.exec(msg?.content ?? "")?.[1];
    if (spillPath === undefined) throw new Error("no spill path");
    expect(await readFile(spillPath, "utf8")).toBe(lines(1_200));
    // The finished event carries the shaped text (what the model saw).
    const finished = events.find((e): e is Extract<LoopEvent, { type: "tool_call_finished" }> => e.type === "tool_call_finished");
    expect(finished?.result).toContain("省略 1000 行");
  });

  it("read_file is exempt (M24: it IS the paging primitive — its results are never shaped)", async () => {
    const readFileLike: Tool = {
      name: "read_file",
      description: "reads",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      execute: async () => ({ content: lines(1_200) }),
    };
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.txt" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([readFileLike]);
    const { terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      genericResultShaping: { spillDir },
    }));

    expect(terminal.reason).toBe("completed");
    const msg = state.messages.find((m) => m.role === "tool");
    expect(msg?.content.split("\n").length).toBe(1_201); // 1200 lines + trailing newline — everything inline
    expect(msg?.content).not.toContain("省略");
    expect(await readdir(spillDir).catch(() => [])).toEqual([]); // nothing spilled
  });

  it("an MCP-style oversized JSON result lands in history as the shortened skeleton (R2 ladder)", async () => {
    const mcpTool: Tool = {
      name: "mcp__search__query",
      description: "queries",
      parameters: { type: "object", properties: { q: { type: "string" } }, required: ["q"] },
      execute: async () => ({
        content: JSON.stringify({
          hits: Array.from({ length: 40 }, (_, i) => ({ rank: i, snippet: "w".repeat(1_500) })),
        }),
      }),
    };
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "mcp__search__query", arguments: { q: "x" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([mcpTool]);
    const { terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      genericResultShaping: { spillDir },
    }));

    expect(terminal.reason).toBe("completed");
    const msg = state.messages.find((m) => m.role === "tool");
    expect(msg?.content).toContain("json-shortened: ");
    // 骨架不丢：全部 40 个 rank 字段可见（head/tail 只剩头尾）。
    expect((msg?.content.match(/"rank":\d+/g) ?? []).length).toBe(40);
    expect(msg?.content).toContain("如需完整输出");
  });
});

// ---------------------------------------------------------------------------
// D13（调研 139 §D13，opencode a735823acab4 同形）——失败工具输出与成功输出
// 同限额：isError 产出口（工具异常文本 / hook 拒绝 reason / 权限拒绝 reason）
// 过同一阈值的预算。终端形态与成功路径刻意不同形：超限 → 截断 + 头尾保留 +
// 注明「失败输出截断(原 N 字节)」，**不落盘**（失败文本多为瞬态，spill 价值
// 低）。正常长度失败输出原样；成功路径字节零变化；read_file 豁免面零触碰。
// ---------------------------------------------------------------------------

describe("boundFailureText", () => {
  it("under both thresholds → undefined (normal-length failure text passes through verbatim)", () => {
    expect(boundFailureText(`tool x threw: ENOENT: no such file`)).toBeUndefined();
    expect(boundFailureText(lines(1_000))).toBeUndefined(); // AT the line threshold
    expect(boundFailureText("x".repeat(50_000))).toBeUndefined(); // AT the byte threshold
  });

  it("absent shaping gate is not this function's concern (callers gate; pure pass-through under thresholds)", () => {
    // The gate (genericResultShaping presence) lives in the loop seam; the pure
    // function only answers "is this over the shared thresholds".
    expect(boundFailureText("boom")).toBeUndefined();
  });

  it("over the byte lane, multi-line: head lines + note + tail lines, ≤ cap, no spill path, middle gone", () => {
    // 600 lines × ~120B ≈ 72KB: under the 1000-line threshold, over 50KB.
    const raw = Array.from({ length: 600 }, (_, i) => `L${String(i + 1).padStart(6, "0")} ${"x".repeat(110)}`).join("\n") + "\n";
    const out = boundFailureText(raw);
    if (out === undefined) throw new Error("expected bounding");
    expect(out).toContain(`失败输出截断(原 ${raw.length} 字节)`);
    expect(out).not.toContain("省略"); // NOT the success 省略/spill dialect
    expect(out).not.toContain("已保存至"); // never spilled
    expect(out.length).toBeLessThanOrEqual(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold);
    // Head/tail doctrine: first line (error type) and last line (most recent frame) survive.
    expect(out.startsWith("L000001")).toBe(true);
    expect(out.split("\n").at(-1)?.startsWith("L000600")).toBe(true);
    // The middle is gone.
    expect(out).not.toContain("L000300");
  });

  it("over the line lane alone (under byte threshold): still truncated — same thresholds as the success lane", () => {
    const raw = lines(1_200); // ~8.6KB, 1200 lines > 1000
    const out = boundFailureText(raw);
    if (out === undefined) throw new Error("expected bounding");
    expect(out).toContain(`失败输出截断(原 ${raw.length} 字节)`);
    expect(out.startsWith("line-1\n")).toBe(true);
    expect(out.trimEnd().endsWith("line-1200")).toBe(true);
    expect(out).not.toContain("\nline-600\n");
  });

  it("single giant line (the success lane's fail-open hole): byte-mode head+note+tail, ≤ cap, surrogate-safe", () => {
    // 200KB one-liner — the case line-granularity shaping cannot cut, where the
    // success lane fail-opens and passes the whole thing through.
    const raw = `Error: crash ${"z".repeat(200_000)} [final frame]`;
    const out = boundFailureText(raw);
    if (out === undefined) throw new Error("expected bounding");
    expect(out.length).toBeLessThanOrEqual(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold);
    expect(out).toContain(`失败输出截断(原 ${raw.length} 字节)`);
    // Head carries the error type, tail the final frame.
    expect(out.startsWith("Error: crash")).toBe(true);
    expect(out.trimEnd().endsWith("[final frame]")).toBe(true);
    // No spill happened anywhere.
    // (spill dir assertion lives in the loop tests below)
    // A surrogate pair straddling the cut is never severed (113-A4 primitive).
    const emoji = `💣${"e".repeat(200_000)}💣`;
    const cut = boundFailureText(emoji);
    if (cut === undefined) throw new Error("expected bounding");
    expect(() => JSON.stringify(cut)).not.toThrow();
    expect(cut).not.toMatch(/[\uD800-\uDBFF]$/); // never ends on a lone high surrogate
  });

  it("multi-line with giant lines (head/tail lines alone over budget): falls to byte mode, ≤ cap", () => {
    // 300 lines × 1KB = 300KB: head 100 + tail 100 lines would be 200KB > 50KB.
    const raw = Array.from({ length: 300 }, (_, i) => `${"k".repeat(1_023)} ${i + 1}`).join("\n");
    const out = boundFailureText(raw);
    if (out === undefined) throw new Error("expected bounding");
    expect(out.length).toBeLessThanOrEqual(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold);
    expect(out).toContain(`失败输出截断(原 ${raw.length} 字节)`);
  });

  it("honors an injected custom config (the caller's thresholds are the budget)", () => {
    const raw = lines(20);
    const out = boundFailureText(raw, { lineThreshold: 10, byteThreshold: 50_000, headLines: 2, tailLines: 3 });
    if (out === undefined) throw new Error("expected bounding");
    const outLines = out.split("\n");
    expect(outLines[0]).toBe("line-1");
    expect(outLines[1]).toBe("line-2");
    expect(outLines[2]).toContain(`失败输出截断(原 ${raw.length} 字节)`);
    expect(outLines.slice(-3)).toEqual(["line-18", "line-19", "line-20"]);
  });

  it("writes NOTHING to the spill dir — truncate, never spill (deliberately different from the success lane)", async () => {
    const raw = Array.from({ length: 2_000 }, (_, i) => `boom-${i}`).join("\n");
    void boundFailureText(raw);
    expect(await readdir(spillDir).catch(() => [])).toEqual([]);
  });
});

describe("runAgentLoop — D13 failure-output budget integration", () => {
  it("a tool throwing a giant exception text: the model receives a bounded isError result with head+tail+note, nothing spilled", async () => {
    const boom: Tool = {
      name: "web_fetch",
      description: "fetches",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      execute: async () => { throw new Error(`upstream exploded: ${"e".repeat(200_000)} [last frame]`); },
    };
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "web_fetch", arguments: { url: "https://x" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([boom]);
    const { events, terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      genericResultShaping: { spillDir },
    }));

    expect(terminal.reason).toBe("completed");
    const msg = state.messages.find((m): m is Extract<AgentMessage, { role: "tool" }> => m.role === "tool");
    expect(msg?.isError).toBe(true);
    if (msg === undefined) throw new Error("no tool message");
    expect(msg.content.length).toBeLessThanOrEqual(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold);
    expect(msg.content).toContain("失败输出截断(原 ");
    expect(msg.content.startsWith("tool web_fetch threw: upstream exploded:")).toBe(true);
    expect(msg.content.trimEnd().endsWith("[last frame]")).toBe(true);
    expect(msg.content).not.toContain("已保存至"); // truncated, not spilled
    expect(await readdir(spillDir).catch(() => [])).toEqual([]); // no spill file
    // The finished event carries the bounded text (what the model saw).
    const finished = events.find((e): e is Extract<LoopEvent, { type: "tool_call_finished" }> => e.type === "tool_call_finished");
    expect(finished?.result).toContain("失败输出截断(原 ");
  });

  it("a tool throwing a normal-length exception: byte-identical to the pre-D13 text", async () => {
    const boom: Tool = {
      name: "shell",
      description: "runs",
      parameters: { type: "object", properties: { cmd: { type: "string" } }, required: ["cmd"] },
      execute: async () => { throw new Error("exit status 1: make: nothing to be done"); },
    };
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "shell", arguments: { cmd: "make" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([boom]);
    const { terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      genericResultShaping: { spillDir },
    }));

    expect(terminal.reason).toBe("completed");
    const msg = state.messages.find((m): m is Extract<AgentMessage, { role: "tool" }> => m.role === "tool");
    expect(msg?.isError).toBe(true);
    expect(msg?.content).toBe("tool shell threw: exit status 1: make: nothing to be done");
  });

  it("an oversized isError RESULT (tool returns isError rather than throwing) is bounded the same way", async () => {
    const grumpy: Tool = {
      name: "web_fetch",
      description: "fetches",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      execute: async () => ({ content: `BAD REQUEST\n${"d".repeat(120_000)}\ntrailing diag`, isError: true }),
    };
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "web_fetch", arguments: { url: "https://x" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([grumpy]);
    const { terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      genericResultShaping: { spillDir },
    }));

    expect(terminal.reason).toBe("completed");
    const msg = state.messages.find((m): m is Extract<AgentMessage, { role: "tool" }> => m.role === "tool");
    expect(msg?.isError).toBe(true);
    if (msg === undefined) throw new Error("no tool message");
    expect(msg.content.length).toBeLessThanOrEqual(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold);
    expect(msg.content.startsWith("BAD REQUEST")).toBe(true);
    expect(msg.content.trimEnd().endsWith("trailing diag")).toBe(true);
    expect(msg.content).toContain("失败输出截断(原 ");
  });

  it("a hook blocking with a giant reason: the denial text is bounded with head+tail+note (same law)", async () => {
    const touch: Tool = {
      name: "shell",
      description: "runs",
      parameters: { type: "object", properties: { cmd: { type: "string" } }, required: ["cmd"] },
      execute: async () => ({ content: "ran" }),
    };
    const giantReason = `policy says no because ${"p".repeat(150_000)} end of policy`;
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "shell", arguments: { cmd: "ls" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([touch]);
    const { terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      hooks: { onPreToolUse: async () => ({ block: true, reason: giantReason }) },
      genericResultShaping: { spillDir },
    }));

    expect(terminal.reason).toBe("completed");
    const msg = state.messages.find((m): m is Extract<AgentMessage, { role: "tool" }> => m.role === "tool");
    expect(msg?.isError).toBe(true);
    if (msg === undefined) throw new Error("no tool message");
    expect(msg.content.length).toBeLessThanOrEqual(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold);
    expect(msg.content.startsWith("blocked by hook: policy says no because")).toBe(true);
    expect(msg.content.trimEnd().endsWith("end of policy")).toBe(true);
    expect(msg.content).toContain(`失败输出截断(原 ${`blocked by hook: ${giantReason}`.length} 字节)`);
  });

  it("a permission denial with a giant reason is bounded the same way; a short reason stays byte-identical", async () => {
    const touch: Tool = {
      name: "shell",
      description: "runs",
      parameters: { type: "object", properties: { cmd: { type: "string" } }, required: ["cmd"] },
      execute: async () => ({ content: "ran" }),
    };
    const giantReason = `denied: matches rule ${"r".repeat(150_000)} rule end`;
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "shell", arguments: { cmd: "ls" } }] },
      { role: "assistant", content: "done" },
    ]);
    let state = stateWith([touch]);
    let terminal = (await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      canUseTool: async () => ({ behavior: "deny", reason: giantReason }),
      genericResultShaping: { spillDir },
    }))).terminal;
    expect(terminal.reason).toBe("completed");
    let msg = state.messages.find((m): m is Extract<AgentMessage, { role: "tool" }> => m.role === "tool");
    if (msg === undefined) throw new Error("no tool message");
    expect(msg.isError).toBe(true);
    expect(msg.content.length).toBeLessThanOrEqual(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold);
    expect(msg.content.startsWith("permission denied: denied: matches rule")).toBe(true);
    expect(msg.content.trimEnd().endsWith("rule end")).toBe(true);
    expect(msg.content).toContain("失败输出截断(原 ");

    // Short reason: byte-identical (no note, no truncation) with shaping ON.
    state = stateWith([touch]);
    terminal = (await drain(runAgentLoop(state, recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "shell", arguments: { cmd: "ls" } }] },
      { role: "assistant", content: "done" },
    ]), {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      canUseTool: async () => ({ behavior: "deny", reason: "not in this mode" }),
      genericResultShaping: { spillDir },
    }))).terminal;
    expect(terminal.reason).toBe("completed");
    msg = state.messages.find((m): m is Extract<AgentMessage, { role: "tool" }> => m.role === "tool");
    expect(msg?.content).toBe("permission denied: not in this mode");
  });

  it("a todo task-hook blocking with a giant reason is bounded the same way (fourth gate site)", async () => {
    const boardTool: Tool = {
      name: "todo_write",
      description: "stub board",
      parameters: {
        type: "object",
        properties: { todos: { type: "array", items: { type: "object", properties: { content: { type: "string" }, status: { type: "string" } }, required: ["content", "status"] } } },
        required: ["todos"],
      },
      execute: async () => ({ content: "board written" }),
    };
    const giantReason = `out of scope because ${"s".repeat(150_000)} scope end`;
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "todo_write", arguments: { todos: [{ content: "forbidden", status: "pending" }] } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([boardTool]);
    const { terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      hooks: { onTaskCreated: () => ({ block: true, reason: giantReason }) },
      genericResultShaping: { spillDir },
    }));

    expect(terminal.reason).toBe("completed");
    const msg = state.messages.find((m): m is Extract<AgentMessage, { role: "tool" }> => m.role === "tool");
    if (msg === undefined) throw new Error("no tool message");
    expect(msg.isError).toBe(true);
    expect(msg.content.length).toBeLessThanOrEqual(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold);
    expect(msg.content.startsWith("todo_write blocked by hook: out of scope because")).toBe(true);
    expect(msg.content.trimEnd().endsWith("scope end")).toBe(true);
    expect(msg.content).toContain("失败输出截断(原 ");
  });

  it("shaping OFF (no genericResultShaping): failure texts pass through unchanged — the config gate is shared with the success lane", async () => {
    const boom: Tool = {
      name: "web_fetch",
      description: "fetches",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      execute: async () => { throw new Error(`x`.repeat(80_000)); },
    };
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "web_fetch", arguments: { url: "https://x" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([boom]);
    const { terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
    }));

    expect(terminal.reason).toBe("completed");
    const msg = state.messages.find((m): m is Extract<AgentMessage, { role: "tool" }> => m.role === "tool");
    expect(msg?.content).toBe(`tool web_fetch threw: ${"x".repeat(80_000)}`);
  });

  it("read_file stays exempt even for failures (exemption surface zero-touch): a giant read_file error passes unshaped", async () => {
    const reader: Tool = {
      name: "read_file",
      description: "reads",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      execute: async () => { throw new Error(`ELOOP: ${"l".repeat(80_000)}`); },
    };
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.txt" } }] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([reader]);
    const { terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      genericResultShaping: { spillDir },
    }));

    expect(terminal.reason).toBe("completed");
    const msg = state.messages.find((m): m is Extract<AgentMessage, { role: "tool" }> => m.role === "tool");
    expect(msg?.content).toBe(`tool read_file threw: ELOOP: ${"l".repeat(80_000)}`);
  });

  it("success-path byte-zero regression: an oversized success result still spill-shapes byte-identically alongside bounded failures", async () => {
    const big: Tool = {
      name: "web_fetch",
      description: "fetches",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      execute: async (args: Record<string, unknown>) =>
        args["url"] === "big"
          ? { content: lines(1_200) }
          : { content: `boom ${"b".repeat(120_000)}`, isError: true },
    };
    const model = recordingModel([
      { role: "assistant", content: "", toolCalls: [
        { id: "c1", name: "web_fetch", arguments: { url: "big" } },
        { id: "c2", name: "web_fetch", arguments: { url: "err" } },
      ] },
      { role: "assistant", content: "done" },
    ]);
    const state = stateWith([big]);
    const { terminal } = await drain(runAgentLoop(state, model, {
      maxTurns: 6,
      gates: { todo: false, verify: false },
      genericResultShaping: { spillDir },
    }));

    expect(terminal.reason).toBe("completed");
    const toolMsgs = state.messages.filter((m): m is Extract<AgentMessage, { role: "tool" }> => m.role === "tool");
    expect(toolMsgs.length).toBe(2);
    // Success: the M46/ω-1b dialect, untouched.
    expect(toolMsgs[0]?.content).toContain("省略 1000 行");
    const spillPath = /完整输出已保存至 (.+?)\] \.\.\./.exec(toolMsgs[0]?.content ?? "")?.[1];
    if (spillPath === undefined) throw new Error("no spill path");
    expect(await readFile(spillPath, "utf8")).toBe(lines(1_200));
    // Failure: the D13 dialect.
    expect(toolMsgs[1]?.content).toContain("失败输出截断(原 ");
    expect(toolMsgs[1]?.content.length).toBeLessThanOrEqual(DEFAULT_GENERIC_RESULT_CONFIG.byteThreshold);
  });
});
