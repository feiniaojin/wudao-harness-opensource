// 三文件存储 spec（docs/superpowers/specs/2026-12-11-session-three-file-store-design.md）
// §4.1 步骤 1 —— resume 投影只保留最后一条摘要（applyLatestSummaryWindow）。
// 旧链式投影（applySummaryMarkers chain:true = slice(第一条摘要)）会把已被
// 后续摘要折掉的原文整段复活——pet.jsonl 实测 resume 后 live 上下文 ≈2.14M
// token（阈值 800K），随后每个心跳压一次 → 1172 个边界。新函数是 resume 的
// 专属投影：last summary + 其后消息 = 当前窗口。
import { describe, it, expect } from "vitest";
import { applyLatestSummaryWindow, applySummaryMarkers, SUMMARY_MARKER, type AgentMessage } from "../src/index.js";

const marker = (text: string): AgentMessage => ({ role: "user", content: `${SUMMARY_MARKER} ${text}` });
const msg = (text: string): AgentMessage => ({ role: "user", content: text });

describe("applyLatestSummaryWindow（三文件 spec §4.1 / 步骤 1）", () => {
  it("① 3 条 marker → 结果 = 最后一条 marker + 其后消息（前两条不在）", () => {
    const messages: readonly AgentMessage[] = [
      msg("old turn 1"),
      marker("summary one"),
      msg("window one message"),
      marker("summary two"),
      msg("window two message"),
      marker("summary three"),
      msg("tail message"),
      { role: "assistant", content: "tail answer" },
    ];
    const out = applyLatestSummaryWindow(messages);
    expect(out.map((m) => m.content)).toEqual([
      `${SUMMARY_MARKER} summary three`,
      "tail message",
      "tail answer",
    ]);
    // 与旧链式投影对照：旧的从第一条切（8 条里留 7 条——这正是被修的 bug 的形状）。
    expect(applySummaryMarkers(messages, { chain: true })).toHaveLength(7);
  });

  it("② 0 条 marker → 原样返回（字节相同，且是拷贝不是同一引用）", () => {
    const messages: readonly AgentMessage[] = [msg("a"), { role: "assistant", content: "b" }, msg("c")];
    const out = applyLatestSummaryWindow(messages);
    expect(out).toEqual(messages);
    expect(out).not.toBe(messages); // 新数组（浅拷贝，与 applySummaryMarkers 的 [...messages] 同纪律）
    expect(out.length).toBe(messages.length);
  });

  it("③ 唯一 marker 在下标 0 → 整表返回", () => {
    const messages: readonly AgentMessage[] = [marker("the only summary"), msg("after 1"), msg("after 2")];
    expect(applyLatestSummaryWindow(messages).map((m) => m.content)).toEqual([
      `${SUMMARY_MARKER} the only summary`,
      "after 1",
      "after 2",
    ]);
  });

  it("④ assistant 角色的 marker 形文本不算摘要（只认 user 起头的 marker）", () => {
    const messages: readonly AgentMessage[] = [
      marker("real summary"),
      { role: "assistant", content: `${SUMMARY_MARKER} not a boundary` },
      msg("tail"),
    ];
    expect(applyLatestSummaryWindow(messages)).toHaveLength(3);
  });
});

// 2026-12-21 质量事故修（用户报障：全 provider 400「Messages with role 'tool'
// must be a response to a preceding message with 'tool_calls'」）——压缩窗口
// 切分线落在 tool_calls 助手与其 tool 结果之间时，窗内首条成为孤儿
// tool_result，任何 provider 都拒。窗口切分后必须丢弃孤儿 tool 消息。
describe("2026-12-21 窗口孤儿 tool_result 丢弃", () => {
  const marker = (t: string): AgentMessage => ({ role: "user", content: `${SUMMARY_MARKER}${t}` });
  const tool = (id: string): AgentMessage => ({ role: "tool", toolCallId: id, name: "wait", content: "r" });
  const calls = (id: string): AgentMessage => ({ role: "assistant", content: "", toolCalls: [{ id, name: "wait", arguments: {} }], stopReason: "tool_calls" });

  it("标记线切在 calls 与其 tool 结果之间 → 窗内孤儿 tool 丢弃", () => {
    const msgs = [
      marker("#1"),
      { role: "user", content: "q1" },
      calls("c1"),
      marker("#2"),
      tool("c1"), // 孤儿：配对的 calls 在窗前被切掉
      { role: "user", content: "q2" },
      calls("c2"),
      tool("c2"),
      { role: "assistant", content: "答" },
    ];
    const win = applyLatestSummaryWindow(msgs);
    expect(win.some((m) => m.role === "tool" && m.toolCallId === "c1")).toBe(false); // 孤儿被丢
    expect(win.some((m) => m.role === "tool" && m.toolCallId === "c2")).toBe(true); // 完整配对保留
    expect(win[0]?.content.startsWith(SUMMARY_MARKER)).toBe(true); // 窗口锚不动
  });

  it("无标记（未压缩会话）零变化——字节等价", () => {
    const msgs = [
      { role: "user", content: "q" },
      calls("c1"),
      tool("c1"),
    ];
    expect(applyLatestSummaryWindow(msgs)).toEqual(msgs);
  });
});
