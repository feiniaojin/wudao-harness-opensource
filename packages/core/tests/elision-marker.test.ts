import { describe, it, expect } from "vitest";
import type { AgentMessage } from "../src/index.js";
import {
  tier2Compact,
  staticTier2Compact,
  SUMMARY_MARKER,
} from "../src/index.js";
import {
  staticFallbackSummary,
  digestSummary,
} from "../src/compaction/compaction-tier2-static.js";
import { createScriptedModel } from "../src/ports/model-client.js";
import {
  DIGEST_ASSISTANT_TEXT_CAP_CHARS,
} from "../src/compaction/compaction-tier2-static.js";

// 采纳队列末批 Item 1（Kimi Code r7 形）：压缩输出的诚实省略标记。
// Kimi 的 compactionRetention 给每条被丢弃的消息标注「是否被摘要覆盖」；
// wudao 的简单版：摘要消息正文里带一行省略计数——总共删了多少条、其中
// 多少条没有被摘要覆盖（确定性回退/摘要路径 = 全部未覆盖；LLM 路径 =
// 整段 span 都交给了摘要器，声明性覆盖 0 条未覆盖）。原始字节永远可从
// JSONL 日志重查（append-only 会话），这行只是把「丢了什么」说出口。

const ELISION_LEAD = "已删除";

/** A span whose ASSISTANT narrative is over the digest cap → the LLM lane. */
function thickMessages(): AgentMessage[] {
  const span: AgentMessage[] = [
    { role: "user", content: "refactor the parser" },
    { role: "assistant", content: "a".repeat(DIGEST_ASSISTANT_TEXT_CAP_CHARS + 1) },
    { role: "user", content: "go on" },
    { role: "assistant", content: "more narrative" },
  ];
  const tail: AgentMessage[] = [
    { role: "user", content: "recent" },
    { role: "assistant", content: "recent answer" },
  ];
  return [...span, ...tail];
}

/** A thin span (digest gate passes) + a keep-recent tail. */
function thinMessages(): AgentMessage[] {
  const span: AgentMessage[] = [
    { role: "user", content: "fix the login bug" },
    { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "/w/a.ts" } }] },
    { role: "tool", toolCallId: "c1", name: "read_file", content: "file body" },
    { role: "assistant", content: "read it" },
  ];
  const tail: AgentMessage[] = [
    { role: "user", content: "recent" },
    { role: "assistant", content: "recent answer" },
  ];
  return [...span, ...tail];
}

describe("elision markers — deterministic bodies (pure)", () => {
  it("staticFallbackSummary carries the honest elision count (all uncovered)", () => {
    const span = thickMessages().slice(0, 4);
    const text = staticFallbackSummary(span);
    expect(text).toContain(`${ELISION_LEAD} 4 条消息（其中 4 条未被摘要覆盖`);
    expect(text).toContain("JSONL 日志重查");
  });

  it("digestSummary carries the honest elision count (all uncovered)", () => {
    const span = thinMessages().slice(0, 4);
    const text = digestSummary(span);
    expect(text).toContain(`${ELISION_LEAD} 4 条消息（其中 4 条未被摘要覆盖`);
  });

  it("a zero-message span never emits an elision line (nothing was dropped)", () => {
    // dropped <= 0 → no line at all (a summary that deleted nothing must not
    // claim "已删除 0 条消息" — absence is the honest form).
    expect(staticFallbackSummary([]).includes(ELISION_LEAD)).toBe(false);
    expect(digestSummary([]).includes(ELISION_LEAD)).toBe(false);
  });
});

describe("elision markers — composed boundaries", () => {
  it("staticTier2Compact's summary message carries the elision count", () => {
    const result = staticTier2Compact(thinMessages(), { keepRecent: 2 });
    expect(result).not.toBeNull();
    const summary = result!.messages.find(
      (m) => m.role === "user" && m.content.startsWith(SUMMARY_MARKER),
    );
    expect(summary).toBeDefined();
    expect(summary!.content).toContain(`${ELISION_LEAD} 4 条消息（其中 4 条未被摘要覆盖`);
  });

  it("tier2Compact's LLM lane declares the span handed to the summarizer (0 uncovered)", async () => {
    const model = createScriptedModel([
      { role: "assistant", content: "LLM summary of the span" },
    ]);
    const result = await tier2Compact(thickMessages(), model, { keepRecent: 2 });
    expect(result).not.toBeNull();
    const summary = result!.messages.find(
      (m) => m.role === "user" && m.content.startsWith(SUMMARY_MARKER),
    );
    expect(summary).toBeDefined();
    // The whole span was handed to the summarizer → 0 fully-elided messages.
    expect(summary!.content).toContain(`${ELISION_LEAD} 4 条消息（其中 0 条未被摘要覆盖`);
  });

  it("tier2Compact's digest lane carries the all-uncovered count", async () => {
    const neverCall = createScriptedModel([]);
    const result = await tier2Compact(thinMessages(), neverCall, { zeroLlmDigest: true, keepRecent: 2 });
    expect(result).not.toBeNull();
    const summary = result!.messages.find(
      (m) => m.role === "user" && m.content.startsWith(SUMMARY_MARKER),
    );
    expect(summary!.content).toContain(`${ELISION_LEAD} 4 条消息（其中 4 条未被摘要覆盖`);
  });
});
