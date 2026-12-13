// QC r8 §C1（docs/research/42-qwen-code.md）——缓存保全的注入上下文重排。
// 我们把 steering / skillsDelta / system-reminder 等注入当普通 user 消息推进
// state.messages，注入时机不同 → 它们与真实用户轮交错 → 前缀缓存序不稳。
// 本模块在 buildModelInput 缝做 **request-only** 重排：合成 user 注入（命中
// isSyntheticUserNote 清单）被提升到「其后第一条真实用户消息」之前（尾部
// 注入提升到最新真实用户消息之前），彼此保持相对序；真实用户消息永不移动。
// 两个不动区：(1) 首条真实用户消息（锚定开头），(2) 最新真实用户消息（留在
// 末尾——模型正在回应的就是它）。投影纪律（M24）：只改 wire 副本，state
// .messages 与持久化面永不被改写；同输入恒同输出（确定性）。
import { describe, it, expect } from "vitest";
import { reorderInjectedContext, isRealUserMessage } from "../src/loop/prompt-context-order.js";
import type { AgentMessage } from "../src/index.js";

const u = (content: string): AgentMessage => ({ role: "user", content });
const note = (content: string): AgentMessage => ({ role: "user", content });
const a = (content: string): AgentMessage => ({ role: "assistant", content });
const t = (id: string): AgentMessage => ({ role: "tool", toolCallId: id, name: "x", content: "r" });

const NOTE_STEERING = "[system note: steering update — lane changed]";
const NOTE_SKILL = "[system note: skill delta loaded]";
const NOTE_TIME = "[current time: 2026-12-12T10:00:00Z]";

// ---------------------------------------------------------------------------
// 纯函数：重排语义
// ---------------------------------------------------------------------------

describe("reorderInjectedContext", () => {
  it("no synthetic notes → byte-identical PASSTHROUGH (same array reference)", () => {
    const msgs = [u("first"), a("answer"), u("second"), a("done")];
    expect(reorderInjectedContext(msgs)).toBe(msgs);
  });

  it("no real user message (no anchor) → passthrough", () => {
    const msgs = [a("hi"), note(NOTE_STEERING)];
    expect(reorderInjectedContext(msgs)).toBe(msgs);
  });

  it("empty input → passthrough", () => {
    expect(reorderInjectedContext([])).toEqual([]);
  });

  it("synthetic note BETWEEN two real user messages ends up before the latest real user (adjacent, ordered)", () => {
    const msgs = [u("first"), a("answer"), note(NOTE_STEERING), u("second")];
    const out = reorderInjectedContext(msgs);
    // note 已直接贴在 U2 之前（最新真实用户=末条）——顺序即目标形态，直通。
    expect(out).toEqual([u("first"), a("answer"), note(NOTE_STEERING), u("second")]);
    expect(out[out.length - 1]).toEqual(u("second")); // 最新真实用户留在末尾
  });

  it("a note injected AFTER the latest real user message is hoisted BEFORE it (steering case)", () => {
    const msgs = [u("do the thing"), a("ok"), u("and now"), note(NOTE_STEERING)];
    const out = reorderInjectedContext(msgs);
    expect(out).toEqual([u("do the thing"), a("ok"), note(NOTE_STEERING), u("and now")]);
    // 最新真实用户消息留在末尾（模型回应的就是它）。
    expect(out[out.length - 1]).toEqual(u("and now"));
  });

  it("real user messages NEVER move — first stays anchored at its position, latest stays last", () => {
    const msgs = [
      u("first"),
      a(""),
      note(NOTE_STEERING),
      u("second"),
      a(""),
      note(NOTE_SKILL),
      u("third"),
      note(NOTE_TIME),
    ];
    const out = reorderInjectedContext(msgs);
    const realOut = out.filter(isRealUserMessage).map((m) => (m as { content: string }).content);
    const realIn = msgs.filter(isRealUserMessage).map((m) => (m as { content: string }).content);
    expect(realOut).toEqual(realIn); // 顺序、内容一字不差
    expect(realOut[0]).toBe("first");
    expect(realOut[realOut.length - 1]).toBe("third");
  });

  it("an EARLY note stays pinned before its FOLLOWING user message (prefix stability across turns)", () => {
    // 第 N 轮：[.. U1, note, U2]；第 N+1 轮追加了 [A2, U3] —— note 仍钉在 U2
    // 之前（不被「最新真实用户消息」这个动锚点拖走）。这正是缓存保全点：
    // 旧注入的位置对新用户轮的到达不敏感。
    const turnN = [u("u1"), note(NOTE_STEERING), u("u2")];
    const turnN1 = [...turnN, a("r2"), u("u3")];
    const outN = reorderInjectedContext(turnN);
    const outN1 = reorderInjectedContext(turnN1);
    expect(outN1.slice(0, 3)).toEqual(outN);
    expect(outN1).toEqual([u("u1"), note(NOTE_STEERING), u("u2"), a("r2"), u("u3")]);
  });

  it("multiple notes targeting the same user message keep their RELATIVE order", () => {
    const msgs = [u("u1"), a("r1"), note(NOTE_SKILL), a("r1b"), note(NOTE_STEERING), u("u2"), note(NOTE_TIME)];
    const out = reorderInjectedContext(msgs);
    // 尾部 TIME（紧随最新真实用户 U2）提升到 U2 之前；SKILL/STEERING 与 U2
    // 之间隔着 assistant（已是已计费前缀）不动；被提升的块内相对序保持。
    expect(out).toEqual([
      u("u1"), a("r1"), note(NOTE_SKILL), a("r1b"), note(NOTE_STEERING),
      note(NOTE_TIME),
      u("u2"),
    ]);
  });

  it("a CONTIGUOUS trailing block of several notes hoists together, relative order kept", () => {
    const msgs = [u("u1"), a("r1"), u("u2"), note(NOTE_SKILL), note(NOTE_STEERING)];
    const out = reorderInjectedContext(msgs);
    expect(out).toEqual([u("u1"), a("r1"), note(NOTE_SKILL), note(NOTE_STEERING), u("u2")]);
  });

  it("deterministic: same input twice → identical output bytes", () => {
    const msgs = [u("u1"), a("r1"), note(NOTE_SKILL), u("u2"), note(NOTE_TIME)];
    const s1 = JSON.stringify(reorderInjectedContext(msgs));
    const s2 = JSON.stringify(reorderInjectedContext(msgs));
    expect(s1).toBe(s2);
  });

  it("assistant and tool messages never move (tool-result adjacency is a no-touch region)", () => {
    const msgs = [
      u("u1"),
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "t", arguments: {} }] } as AgentMessage,
      t("c1"),
      note(NOTE_STEERING),
      u("u2"),
    ];
    const out = reorderInjectedContext(msgs);
    expect(out[1]).toEqual(msgs[1]);
    expect(out[2]).toEqual(t("c1")); // tool 仍紧跟 assistant toolCalls
  });
});

// ---------------------------------------------------------------------------
// isRealUserMessage：合成清单命中者不算真实用户输入
// ---------------------------------------------------------------------------

describe("isRealUserMessage", () => {
  it("true for plain user text; false for registry-matched synthetic notes", () => {
    expect(isRealUserMessage(u("hello"))).toBe(true);
    expect(isRealUserMessage(note(NOTE_STEERING))).toBe(false);
    expect(isRealUserMessage(note(NOTE_TIME))).toBe(false);
    expect(isRealUserMessage(a("x"))).toBe(false);
    expect(isRealUserMessage(t("c1"))).toBe(false);
  });
});
